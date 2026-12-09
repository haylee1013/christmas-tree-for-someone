/*
 * gestures.js — hand tracking with MediaPipe Hand Landmarker, plus gesture recognition.
 *
 * Two halves:
 *   GestureEngine  pure logic: feed it hand landmarks + a timestamp each frame and it calls
 *                  onPointer / onPose / onSwipe / onPinch / onFist / onCircle / onHeart.
 *                  It has no browser dependencies, so tests/gestures.test.js runs it in Node.
 *   start / stop   the camera + MediaPipe driver that feeds the engine in the browser.
 *
 * Privacy: frames go from the <video> element straight into MediaPipe's WebAssembly model,
 * which runs locally. Only the library and model files are downloaded; no video ever leaves
 * the device.
 *
 * Landmarks handed to the engine are already mirrored (x = 1 - x) so they match what the
 * user sees in the selfie preview.
 */
(function (root) {
  'use strict';

  const MP_VERSION = '0.10.14';
  const MP_BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}`;
  const MODEL_URL =
    'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

  /* Tuning: distances are in "hand sizes" (wrist → middle-finger knuckle) or in
   * normalised camera units (0–1 across the frame); times are in milliseconds. */
  const T = {
    extendRatio: 1.2,      // finger tip this much farther from the wrist than its middle joint = straight
    curlRatio: 1.05,       // below this = curled
    poseFrames: 4,         // a pose must hold this many frames to count
    pinchOn: 0.3,
    pinchOff: 0.5,         // hysteresis: must open this wide before the next pinch
    pinchFrames: 2,
    pinchCooldown: 700,
    fistHold: 350,
    fistCooldown: 1500,
    swipeWindow: 320,
    swipeDist: 0.16,
    swipeCooldown: 700,
    circleWindow: 2200,
    circleMinPoints: 12,
    circleMinSweep: Math.PI * 1.7,  // ~306°
    circleMinRadius: 0.045,
    circleMaxSpread: 0.45,          // std(radius) / mean(radius)
    circleCooldown: 4000,
    heartTouch: 0.6,
    heartGap: 0.3,
    heartFrames: 6,
    heartCooldown: 2500,
  };

  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

  /* ---------- smoothing: the One Euro filter (Casiez et al. 2012) ---------- */
  class OneEuro {
    constructor(minCutoff = 1.6, beta = 4, dCutoff = 1) {
      this.minCutoff = minCutoff;
      this.beta = beta;
      this.dCutoff = dCutoff;
      this.reset();
    }
    reset() {
      this.x = null;
      this.dx = 0;
      this.t = null;
    }
    static alpha(cutoff, dt) {
      const tau = 1 / (2 * Math.PI * cutoff);
      return 1 / (1 + tau / dt);
    }
    filter(x, t) {
      if (this.x === null) {
        this.x = x;
        this.t = t;
        return x;
      }
      const dt = Math.max(1e-3, (t - this.t) / 1000);
      this.t = t;
      const rawDx = (x - this.x) / dt;
      this.dx += OneEuro.alpha(this.dCutoff, dt) * (rawDx - this.dx);
      const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
      this.x += OneEuro.alpha(cutoff, dt) * (x - this.x);
      return this.x;
    }
  }

  /* ---------- one hand → pose ---------- */
  const FINGERS = [[8, 6], [12, 10], [16, 14], [20, 18]]; // [tip, pip] for index, middle, ring, pinky

  function analyzeHand(lm) {
    const size = Math.max(1e-6, dist(lm[0], lm[9]));
    const ratios = FINGERS.map(([tip, pip]) => {
      const dp = dist(lm[0], lm[pip]);
      return dp > 1e-6 ? dist(lm[0], lm[tip]) / dp : 0;
    });
    const ext = ratios.map((r) => r > T.extendRatio);
    const curl = ratios.map((r) => r < T.curlRatio);
    let pose = 'other';
    if (ext.every(Boolean)) pose = 'open';
    else if (curl.every(Boolean)) pose = 'fist';
    else if (ext[0] && !ext[1] && curl[2] && curl[3]) pose = 'point';
    const palm = [0, 5, 9, 13, 17].reduce(
      (acc, i) => ({ x: acc.x + lm[i].x / 5, y: acc.y + lm[i].y / 5 }),
      { x: 0, y: 0 }
    );
    return { lm, size, ratios, pose, pinch: dist(lm[4], lm[8]) / size, palm, tip: lm[8] };
  }

  function isHeart(a, b) {
    const s = (a.size + b.size) / 2;
    const idx = dist(a.lm[8], b.lm[8]) / s;
    const thb = dist(a.lm[4], b.lm[4]) / s;
    const gap = ((a.lm[4].y + b.lm[4].y) / 2 - (a.lm[8].y + b.lm[8].y) / 2) / s; // thumbs below index tips
    return idx < T.heartTouch && thb < T.heartTouch && gap > T.heartGap && a.pinch > 0.45 && b.pinch > 0.45;
  }

  /* ---------- circle drawn by the index finger ---------- */
  function circleOk(pts) {
    const n = pts.length;
    let cx = 0;
    let cy = 0;
    for (const p of pts) { cx += p.x / n; cy += p.y / n; }
    let mean = 0;
    const radii = pts.map((p) => Math.hypot(p.x - cx, p.y - cy));
    for (const r of radii) mean += r / n;
    if (mean < T.circleMinRadius) return false;
    let v = 0;
    let min = Infinity;
    for (const r of radii) { v += ((r - mean) * (r - mean)) / n; if (r < min) min = r; }
    if (Math.sqrt(v) / mean > T.circleMaxSpread || min < mean * 0.3) return false;
    let sweep = 0;
    let prev = Math.atan2(pts[0].y - cy, pts[0].x - cx);
    for (let i = 1; i < n; i++) {
      const a = Math.atan2(pts[i].y - cy, pts[i].x - cx);
      let d = a - prev;
      if (d > Math.PI) d -= 2 * Math.PI;
      if (d < -Math.PI) d += 2 * Math.PI;
      sweep += d;
      prev = a;
    }
    return Math.abs(sweep) >= T.circleMinSweep;
  }

  function detectCircle(path) {
    const n = path.length;
    for (let k = T.circleMinPoints; k <= n; k += 3) {
      if (circleOk(path.slice(n - k))) return true;
    }
    return false;
  }

  /* ---------- the engine ---------- */
  class GestureEngine {
    /**
     * @param handlers {onPointer, onPose, onSwipe(dir), onPinch, onFist, onCircle, onHeart}
     * @param opts.aspect frame height / width, so circles are measured round on screen
     */
    constructor(handlers = {}, opts = {}) {
      this.h = handlers;
      this.aspect = opts.aspect || 0.75;
      this.lastFire = {};
      this.fx = new OneEuro();
      this.fy = new OneEuro();
      this.resetTracking();
    }

    resetTracking() {
      this.fx.reset();
      this.fy.reset();
      this.prevPt = null;
      this.prevRaw = null;
      this.speed = 0;
      this.poses = [];
      this.stable = null;
      this.pinched = false;
      this.pinchCount = 0;
      this.fistSince = 0;
      this.fistFired = false;
      this.palmHist = [];
      this.path = [];
      this.heartCount = 0;
    }

    ready(name, cooldown, t) {
      const last = this.lastFire[name];
      return last === undefined || t - last >= cooldown;
    }

    fire(name, t, arg) {
      this.lastFire[name] = t;
      const fn = this.h['on' + name];
      if (fn) fn(arg);
    }

    /** hands: array of 21-point landmark arrays (mirrored, normalised); t: ms timestamp */
    update(hands, t) {
      if (!hands || !hands.length) {
        if (this.prevPt) {
          this.resetTracking();
          if (this.h.onPointer) this.h.onPointer(null);
          if (this.h.onPose) this.h.onPose(null);
        }
        return;
      }
      const infos = hands.map(analyzeHand);

      // keep following the same hand when two are visible
      let P = infos[0];
      if (infos.length > 1 && this.prevRaw && dist(infos[1].tip, this.prevRaw) < dist(infos[0].tip, this.prevRaw)) {
        P = infos[1];
      }

      // two-hand heart takes priority over everything else
      if (infos.length >= 2 && isHeart(infos[0], infos[1])) {
        this.heartCount++;
        if (this.heartCount === T.heartFrames && this.ready('Heart', T.heartCooldown, t)) this.fire('Heart', t);
      } else {
        this.heartCount = 0;
      }

      // pointer (smoothed index tip)
      const sx = this.fx.filter(P.tip.x, t);
      const sy = this.fy.filter(P.tip.y, t);
      if (this.prevPt) {
        const dt = (t - this.prevPt.t) / 1000;
        if (dt > 0) {
          const v = Math.hypot(sx - this.prevPt.x, (sy - this.prevPt.y) * this.aspect) / dt;
          this.speed += 0.4 * (v - this.speed);
        }
      }
      this.prevPt = { x: sx, y: sy, t };
      this.prevRaw = P.tip;

      // pose must be stable for a few frames
      this.poses.push(P.pose);
      if (this.poses.length > T.poseFrames) this.poses.shift();
      const stable = this.poses.length === T.poseFrames && this.poses.every((p) => p === P.pose) ? P.pose : null;
      if (stable && stable !== this.stable) {
        this.stable = stable;
        if (this.h.onPose) this.h.onPose(stable);
      }

      if (this.h.onPointer) {
        this.h.onPointer({ x: sx, y: sy, speed: this.speed, pose: this.stable, pinched: this.pinched });
      }

      if (this.heartCount > 0) return; // don't let a heart also read as pinch / swipe / circle

      this.updatePinch(P, t);
      this.updateFist(stable, P, t);
      this.updateSwipe(stable, P, t);
      this.updateCircle(P, sx, sy, t);
    }

    updatePinch(P, t) {
      const closed = P.pinch < T.pinchOn && P.ratios[0] > T.curlRatio; // a fist also brings thumb & index together
      if (!this.pinched) {
        if (closed) {
          this.pinchCount++;
          if (this.pinchCount >= T.pinchFrames) {
            this.pinched = true;
            if (this.ready('Pinch', T.pinchCooldown, t)) this.fire('Pinch', t);
          }
        } else {
          this.pinchCount = 0;
        }
      } else if (P.pinch > T.pinchOff) {
        this.pinched = false;
        this.pinchCount = 0;
      }
    }

    updateFist(stable, P, t) {
      if (stable === 'fist') {
        if (!this.fistSince) this.fistSince = t;
        if (!this.fistFired && t - this.fistSince >= T.fistHold && this.ready('Fist', T.fistCooldown, t)) {
          this.fistFired = true;
          this.fire('Fist', t);
        }
      } else if (P.pose !== 'fist') {
        this.fistSince = 0;
        this.fistFired = false;
      }
    }

    updateSwipe(stable, P, t) {
      const open = stable === 'open' || (P.pose === 'open' && this.palmHist.length > 0);
      if (!open) {
        this.palmHist = [];
        return;
      }
      this.palmHist.push({ x: P.palm.x, t });
      while (this.palmHist.length && t - this.palmHist[0].t > T.swipeWindow) this.palmHist.shift();
      const dx = P.palm.x - this.palmHist[0].x;
      if (Math.abs(dx) >= T.swipeDist && this.ready('Swipe', T.swipeCooldown, t)) {
        this.fire('Swipe', t, dx > 0 ? 1 : -1);
        this.palmHist = [];
      }
    }

    updateCircle(P, sx, sy, t) {
      // drawn with a pointing finger only, so open-hand swipes never count as circles
      const pointing = P.ratios[0] > T.extendRatio && P.pose !== 'open' && P.pose !== 'fist';
      if (!pointing) {
        this.path = [];
        return;
      }
      this.path.push({ x: sx, y: sy * this.aspect, t });
      while (this.path.length && t - this.path[0].t > T.circleWindow) this.path.shift();
      if (this.path.length >= T.circleMinPoints && this.ready('Circle', T.circleCooldown, t) && detectCircle(this.path)) {
        this.fire('Circle', t);
        this.path = [];
      }
    }
  }

  /* ---------- camera + MediaPipe driver (browser only) ---------- */
  let landmarkerPromise = null;
  let state = null;

  function loadLandmarker() {
    if (!landmarkerPromise) {
      landmarkerPromise = (async () => {
        const vision = await import(`${MP_BASE}/vision_bundle.mjs`);
        const fileset = await vision.FilesetResolver.forVisionTasks(`${MP_BASE}/wasm`);
        const options = (delegate) => ({
          baseOptions: { modelAssetPath: MODEL_URL, delegate },
          runningMode: 'VIDEO',
          numHands: 2,
          minHandDetectionConfidence: 0.6,
          minHandPresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
        });
        try {
          return await vision.HandLandmarker.createFromOptions(fileset, options('GPU'));
        } catch (e) {
          return await vision.HandLandmarker.createFromOptions(fileset, options('CPU'));
        }
      })();
      landmarkerPromise.catch(() => { landmarkerPromise = null; });
    }
    return landmarkerPromise;
  }

  async function start(video, handlers = {}) {
    if (state) return state;
    const status = handlers.onStatus || (() => {});
    if (!root.isSecureContext) throw new Error('Gestures need the page on https:// (or localhost).');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('This browser cannot use the camera.');
    }
    status('Asking for the camera…');
    const model = loadLandmarker(); // download the model while the permission prompt is open
    model.catch(() => {});
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
      });
    } catch (e) {
      const denied = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
      throw new Error(denied ? 'Camera permission was declined.' : 'No camera could be opened.');
    }
    video.srcObject = stream;
    video.muted = true;
    video.playsInline = true;
    await video.play();

    status('Loading hand tracking…');
    let landmarker;
    try {
      landmarker = await model;
    } catch (e) {
      stream.getTracks().forEach((tr) => tr.stop());
      video.srcObject = null;
      throw new Error('Hand tracking could not load — check the internet connection.');
    }

    const engine = new GestureEngine(handlers, { aspect: video.videoHeight / video.videoWidth || 0.75 });
    const s = (state = { stream, landmarker, engine, video, raf: 0, lastVideoTime: -1, lastRun: 0, running: true });
    const loop = () => {
      if (!s.running) return;
      s.raf = requestAnimationFrame(loop);
      const now = performance.now();
      if (video.readyState < 2 || video.currentTime === s.lastVideoTime || now - s.lastRun < 30) return;
      s.lastVideoTime = video.currentTime;
      s.lastRun = now;
      let res;
      try {
        res = landmarker.detectForVideo(video, now);
      } catch (e) {
        console.warn('hand tracking frame failed', e);
        return;
      }
      const hands = (res.landmarks || []).map((h) => h.map((p) => ({ x: 1 - p.x, y: p.y, z: p.z })));
      engine.update(hands, now);
      if (handlers.onLandmarks) handlers.onLandmarks(hands);
    };
    loop();
    status('');
    return state;
  }

  function stop() {
    if (!state) return;
    state.running = false;
    cancelAnimationFrame(state.raf);
    state.stream.getTracks().forEach((tr) => tr.stop());
    state.video.srcObject = null;
    state = null;
  }

  const api = {
    GestureEngine, OneEuro, analyzeHand, isHeart, detectCircle, TUNING: T,
    start, stop, get running() { return !!state; },
  };
  root.Gestures = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);

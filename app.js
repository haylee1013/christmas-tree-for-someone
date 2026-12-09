/*
 * app.js — ties everything together: start screen, the scene loop, hand gestures,
 * mouse/touch backup, the photo viewer, the envelope + typed letter, music and hints.
 *
 * Modes:  idle (start screen) → tree ⇄ photo
 *                                tree → magic → letter → tree
 */
(function () {
  'use strict';

  const C = window.TREE_CONFIG || {};
  const $ = (s) => document.querySelector(s);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const now = () => performance.now();
  const fill = (s) =>
    String(s == null ? '' : s)
      .replace(/\{recipient\}/g, C.recipient || 'you')
      .replace(/\{sender\}/g, C.sender || 'me');

  const DWELL_MS = 1500;
  const MODE_SETTLE_MS = 600;   // ignore gestures right after the mode changes
  const HOVER_MEMORY_MS = 400;  // a pinch moves the fingertip; remember what it was over

  /* ================= music: soft generative chimes (Web Audio, no files) ================= */
  class Music {
    constructor(volume) {
      this.volume = volume;
      this.ctx = null;
      this.muted = localStorage.getItem('tree-muted') === '1';
      this.timer = null;
      this.step = 0;
    }

    init() {
      if (this.ctx) return;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ctx = (this.ctx = new AC());
      this.master = ctx.createGain();
      this.master.gain.value = this.muted ? 0 : this.volume;
      this.master.connect(ctx.destination);
      const verb = ctx.createConvolver();
      verb.buffer = this.impulse(3, 2.6);
      const wet = ctx.createGain();
      wet.gain.value = 0.5;
      verb.connect(wet).connect(this.master);
      const dry = ctx.createGain();
      dry.gain.value = 0.75;
      dry.connect(this.master);
      this.bus = ctx.createGain();
      this.bus.connect(dry);
      this.bus.connect(verb);
    }

    impulse(seconds, decay) {
      const ctx = this.ctx;
      const len = Math.floor(ctx.sampleRate * seconds);
      const buf = ctx.createBuffer(2, len, ctx.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const d = buf.getChannelData(ch);
        for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
      }
      return buf;
    }

    bell(freq, t, dur = 2.4, vol = 0.08) {
      const ctx = this.ctx;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(vol, t + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      g.connect(this.bus);
      for (const [mult, amp] of [[1, 1], [2.01, 0.3], [3.0, 0.11], [4.16, 0.06], [5.43, 0.025]]) {
        const o = ctx.createOscillator();
        o.type = 'sine';
        o.frequency.value = freq * mult;
        const og = ctx.createGain();
        og.gain.value = amp;
        o.connect(og).connect(g);
        o.start(t);
        o.stop(t + dur + 0.05);
      }
    }

    pad(freqs, t, dur) {
      const ctx = this.ctx;
      const g = ctx.createGain();
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 900;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.022, t + 1.2);
      g.gain.setValueAtTime(0.022, t + dur - 1.2);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      lp.connect(g).connect(this.bus);
      for (const f of freqs) {
        for (const det of [-4, 4]) {
          const o = ctx.createOscillator();
          o.type = 'triangle';
          o.frequency.value = f;
          o.detune.value = det;
          o.connect(lp);
          o.start(t);
          o.stop(t + dur + 0.1);
        }
      }
    }

    noise(t, dur, f0, f1, vol, type = 'bandpass') {
      const ctx = this.ctx;
      if (!this.noiseBuf) {
        this.noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
        const d = this.noiseBuf.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      }
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.Q.value = 0.8;
      f.frequency.setValueAtTime(f0, t);
      f.frequency.exponentialRampToValueAtTime(f1, t + dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(vol, t + Math.min(0.3, dur * 0.3));
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      src.connect(f).connect(g).connect(this.bus);
      src.start(t);
      src.stop(t + dur + 0.05);
    }

    startLoop() {
      if (!this.ctx || this.timer) return;
      this.ctx.resume();
      this.beat = 0.42;
      this.nextT = this.ctx.currentTime + 0.4;
      this.timer = setInterval(() => this.schedule(), 150);
    }

    schedule() {
      // I – vi – IV – V in C, eight soft steps per chord
      const chords = [
        [261.63, 329.63, 392.0], [220.0, 261.63, 329.63],
        [174.61, 220.0, 261.63], [196.0, 246.94, 293.66],
      ];
      const arp = [0, 2, 1, 2, 0, 1, 2, 1];
      while (this.nextT < this.ctx.currentTime + 0.7) {
        const t = this.nextT;
        const chord = chords[Math.floor(this.step / 8) % 4];
        const pos = this.step % 8;
        if (pos === 0) this.pad(chord.map((f) => f / 2), t, this.beat * 8 + 1);
        const play = pos === 0 || pos === 3 || pos === 5 || Math.random() < 0.3;
        if (play) {
          const oct = Math.random() < 0.18 ? 4 : 2;
          this.bell(chord[arp[pos]] * oct, t + (Math.random() - 0.5) * 0.02, 2.8, oct === 4 ? 0.035 : 0.06);
        }
        this.step++;
        this.nextT += this.beat;
      }
    }

    sfx(name) {
      if (!this.ctx) return;
      const t = this.ctx.currentTime + 0.01;
      const seq = (notes, gap, dur, vol) => notes.forEach((f, i) => this.bell(f, t + i * gap, dur, vol));
      switch (name) {
        case 'open': seq([1046.5, 1318.5, 1568, 2093], 0.07, 1.6, 0.06); break;
        case 'close': seq([1568, 1174.7], 0.09, 1.2, 0.05); break;
        case 'hearts': seq([880, 1108.7, 1318.5], 0.12, 2, 0.06); break;
        case 'magic':
          this.noise(t, 1.8, 300, 4000, 0.1);
          seq([523.25, 659.25, 783.99, 1046.5, 1318.5, 1568, 2093], 0.12, 1.5, 0.045);
          break;
        case 'burst':
          [523.25, 659.25, 783.99, 1046.5].forEach((f) => this.bell(f, t, 3, 0.05));
          this.noise(t, 0.7, 2500, 7000, 0.06);
          break;
        case 'firework':
          this.noise(t, 0.45, 900, 140, 0.16, 'lowpass');
          this.bell([1318.5, 1568, 1760, 2093][(Math.random() * 4) | 0], t + 0.04, 1.4, 0.03);
          break;
        case 'letter': seq([392, 523.25, 659.25, 783.99], 0.18, 2.5, 0.05); break;
        default: break;
      }
    }

    setMuted(m) {
      this.muted = m;
      localStorage.setItem('tree-muted', m ? '1' : '0');
      if (this.master) this.master.gain.setTargetAtTime(m ? 0 : this.volume, this.ctx.currentTime, 0.1);
    }
  }

  /* ================= elements & state ================= */
  const els = {
    canvas: $('#scene'), cursor: $('#cursor'), hud: $('#hud'), toast: $('#toast'),
    start: $('#start'), startTitle: $('#startTitle'), startSub: $('#startSub'), startStatus: $('#startStatus'),
    btnStartCam: $('#btnStartCam'), btnStartNoCam: $('#btnStartNoCam'),
    btnLetter: $('#btnLetter'), btnHearts: $('#btnHearts'), btnCamera: $('#btnCamera'), btnMute: $('#btnMute'),
    hints: $('#hints'), hintsToggle: $('#hintsToggle'), hintBody: $('#hintBody'),
    camBox: $('#camBox'), video: $('#video'), camOverlay: $('#camOverlay'), camStatus: $('#camStatus'),
    letter: $('#letter'), letterText: $('#letterText'), letterClose: $('#letterClose'), letterCard: $('#letterCard'),
  };

  const scene = new window.TreeScene(els.canvas, C);
  const music = new Music(typeof C.musicVolume === 'number' ? clamp(C.musicVolume, 0, 1) : 0.5);

  let mode = 'idle';
  let modeAt = 0;
  let camOn = false;
  let camStarting = false;
  let camError = '';
  let letterTimers = [];
  let typeToken = 0;
  let toastTimer = 0;

  const hand = { visible: false, x: 0, y: 0 };
  let dwell = { id: -1, start: 0 };
  let lockedPhoto = -1;            // photo just closed: needs the dot to leave before it can open again
  let recentHover = { id: -1, t: 0 };
  let lastSwipeAt = 0;
  let mouseHover = -1;

  function setMode(m) {
    mode = m;
    modeAt = now();
    document.body.dataset.mode = m;
  }
  const settled = () => now() - modeAt > MODE_SETTLE_MS;

  /* ================= text & title ================= */
  document.title = fill(C.title || 'Merry Christmas');
  els.startTitle.textContent = fill(C.title || 'Merry Christmas');
  els.startSub.textContent = fill(C.subtitle || '');
  const envTo = document.getElementById('envTo');
  if (envTo) envTo.textContent = fill('for {recipient}');

  function toast(text, ms = 1800) {
    els.toast.textContent = text;
    els.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.remove('show'), ms);
  }

  /* ================= hints ================= */
  // photo hints only appear once the photos are on the tree (after the letter)
  const HAND_HINTS = [
    ['swipe', 'Wave an open hand sideways to turn the tree'],
    ['circle', 'Draw a circle with one finger'],
    ['point', 'Point at a photo, then pinch (or just hold still)', 'photos'],
    ['pinch', 'Pinch again to put it back', 'photos'],
    ['fist', 'Make a fist to close the letter'],
    ['heart', 'Make a heart with both hands'],
  ];
  const TOUCH_HINTS = [
    ['drag', 'Drag to turn the tree'],
    ['letter', 'Draw a circle, or press Letter, for a letter'],
    ['tap', 'Tap a photo to look closer', 'photos'],
    ['hearts', 'Hearts turns the snow into hearts'],
  ];

  function renderHints() {
    const show = (items) => items.filter((h) => h[2] !== 'photos' || scene.revealed);
    const list = (items) => '<ul>' + show(items).map(([k, text]) => `<li data-hint="${k}">${text}</li>`).join('') + '</ul>';
    els.hintBody.innerHTML = camOn
      ? '<h3>With your hands</h3>' + list(HAND_HINTS) + '<h3>Or by touch</h3>' + list(TOUCH_HINTS.slice(0, 3))
      : list(TOUCH_HINTS) + (camError
        ? `<h3>Camera</h3><ul><li>${camError}</li></ul>`
        : '<h3>Camera</h3><ul><li>Press Camera to use your hands instead</li></ul>');
  }

  function flashHint(key) {
    const li = els.hintBody.querySelector(`[data-hint="${key}"]`);
    if (!li) return;
    li.classList.remove('flash');
    void li.offsetWidth;
    li.classList.add('flash');
  }

  function setHintsOpen(open) {
    els.hints.classList.toggle('collapsed', !open);
    els.hintsToggle.setAttribute('aria-expanded', String(open));
  }
  els.hintsToggle.addEventListener('click', () => setHintsOpen(els.hints.classList.contains('collapsed')));

  /* ================= start ================= */
  function begin() {
    if (mode !== 'idle') return;
    music.init();
    if (C.music !== false) music.startLoop();
    updateMuteButton();
    els.start.classList.add('leaving');
    setTimeout(() => els.start.classList.add('hidden'), 800);
    els.hud.classList.remove('hidden');
    renderHints();
    setHintsOpen(window.innerWidth > 640);
    // tuck the hints away after a while so they don't cover the tree ("How to play" brings them back)
    setTimeout(() => { if (!camError) setHintsOpen(false); }, 15000);
    scene.start();
    setMode('tree');
  }

  els.btnStartCam.addEventListener('click', () => {
    begin();
    enableCamera();
  });
  els.btnStartNoCam.addEventListener('click', begin);

  /* ================= camera / gestures ================= */
  async function enableCamera() {
    if (camOn || camStarting) return;
    camStarting = true;
    els.btnCamera.disabled = true;
    els.camBox.classList.remove('hidden');
    els.camStatus.textContent = 'Starting camera…';
    try {
      await window.Gestures.start(els.video, gestureHandlers);
      camOn = true;
      camError = '';
      const vw = els.video.videoWidth;
      const vh = els.video.videoHeight;
      if (vw && vh) els.camBox.style.aspectRatio = `${vw} / ${vh}`;
      els.camStatus.textContent = 'Hold up a hand';
    } catch (e) {
      console.warn(e);
      els.camBox.classList.add('hidden');
      camError = `${e.message} Hand gestures need the page open in Chrome, Edge or Safari with the camera allowed. Touch and mouse still work.`;
      toast('The camera is not available', 3000);
      setHintsOpen(true);
    } finally {
      camStarting = false;
      els.btnCamera.disabled = false;
      els.btnCamera.classList.toggle('active', camOn);
      renderHints();
    }
  }

  function disableCamera() {
    window.Gestures.stop();
    camOn = false;
    els.camBox.classList.add('hidden');
    els.btnCamera.classList.remove('active');
    hideCursor();
    renderHints();
    toast('Camera off');
  }

  els.btnCamera.addEventListener('click', () => (camOn ? disableCamera() : enableCamera()));

  // map the fingertip to the screen with a margin, so the edges are reachable comfortably
  function toScreen(p) {
    const m = 0.14;
    return {
      x: clamp((p.x - m) / (1 - 2 * m), 0, 1) * window.innerWidth,
      y: clamp((p.y - m) / (1 - 2 * m), 0, 1) * window.innerHeight,
    };
  }

  function hideCursor() {
    hand.visible = false;
    els.cursor.classList.add('hidden');
    dwell.id = -1;
    els.cursor.style.setProperty('--p', 0);
    if (scene.hover !== mouseHover) scene.hover = mouseHover;
  }

  function hoveredForPinch() {
    if (scene.hover >= 0) return scene.hover;
    return now() - recentHover.t < HOVER_MEMORY_MS ? recentHover.id : -1;
  }

  const gestureHandlers = {
    onStatus(text) {
      els.camStatus.textContent = text;
    },

    onPointer(p) {
      if (!p) return hideCursor();
      const { x, y } = toScreen(p);
      hand.visible = true;
      hand.x = x;
      hand.y = y;
      els.cursor.classList.remove('hidden');
      els.cursor.style.transform = `translate(${x}px, ${y}px)`;
      els.cursor.classList.toggle('pinch', !!p.pinched);

      let over = -1;
      if (mode === 'tree') {
        over = scene.hitPhoto(x, y);
        if (over >= 0) recentHover = { id: over, t: now() };
        if (over !== lockedPhoto) lockedPhoto = -1;
      }
      scene.hover = over;
      els.cursor.classList.toggle('over', over >= 0);

      // hold still on a photo for 1.5 s to open it
      const calm = p.speed < 0.6 && now() - lastSwipeAt > 900 && !p.pinched;
      if (over >= 0 && over !== lockedPhoto && calm && settled()) {
        if (dwell.id !== over) dwell = { id: over, start: now() };
        const progress = (now() - dwell.start) / DWELL_MS;
        els.cursor.style.setProperty('--p', clamp(progress, 0, 1));
        if (progress >= 1) openPhoto(over, 'hold');
      } else {
        dwell.id = -1;
        els.cursor.style.setProperty('--p', 0);
      }
    },

    onPose(pose) {
      if (!camOn) return;
      const names = { open: 'open hand', fist: 'fist', point: 'pointing', other: 'hand' };
      els.camStatus.textContent = pose ? names[pose] || 'hand' : 'Hold up a hand';
    },

    onSwipe(dir) {
      if (mode !== 'tree' || !settled()) return;
      lastSwipeAt = now();
      scene.flick(dir);
      flashHint('swipe');
    },

    onPinch() {
      if (!settled()) return;
      if (mode === 'photo') {
        closePhoto();
        flashHint('pinch');
      } else if (mode === 'tree') {
        const id = hoveredForPinch();
        if (id >= 0) {
          openPhoto(id, 'pinch');
          flashHint('point');
        }
      }
    },

    onFist() {
      if (!settled()) return;
      if (mode === 'letter') {
        closeLetter();
        flashHint('fist');
      } else if (mode === 'photo') {
        closePhoto();
      }
    },

    onCircle() {
      if (mode !== 'tree' || !settled()) return;
      flashHint('circle');
      startMagic();
    },

    onHeart() {
      if (mode === 'idle') return;
      flashHint('heart');
      toggleHearts();
    },

    onLandmarks: drawLandmarks,
  };

  const BONES = [
    [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12],
    [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17],
  ];
  function drawLandmarks(hands) {
    const c = els.camOverlay;
    const w = c.clientWidth;
    const h = c.clientHeight;
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
    const g = c.getContext('2d');
    g.clearRect(0, 0, w, h);
    for (const lm of hands) {
      g.strokeStyle = 'rgba(255, 214, 140, 0.8)';
      g.lineWidth = 1.5;
      g.beginPath();
      for (const [a, b] of BONES) {
        g.moveTo(lm[a].x * w, lm[a].y * h);
        g.lineTo(lm[b].x * w, lm[b].y * h);
      }
      g.stroke();
      g.fillStyle = '#fff4dc';
      for (const p of lm) g.fillRect(p.x * w - 1.5, p.y * h - 1.5, 3, 3);
      g.fillStyle = '#ff8f9c';
      g.beginPath();
      g.arc(lm[8].x * w, lm[8].y * h, 4, 0, Math.PI * 2);
      g.fill();
    }
  }

  /* ================= actions ================= */
  function openPhoto(id) {
    if (mode !== 'tree' || id < 0) return;
    scene.openPhoto(id);
    setMode('photo');
    dwell.id = -1;
    els.cursor.style.setProperty('--p', 0);
    music.sfx('open');
  }

  function closePhoto() {
    if (mode !== 'photo') return;
    lockedPhoto = scene.focus ? scene.focus.i : -1;
    scene.closePhoto();
    setMode('tree');
    music.sfx('close');
  }

  function startMagic() {
    if (mode !== 'tree') return;
    if (!scene.magic()) return;
    setMode('magic');
    scene.hover = -1;
    music.sfx('magic');
  }

  scene.onEvent = (name) => {
    if (name === 'burst') music.sfx('burst');
    else if (name === 'firework') music.sfx('firework');
    else if (name === 'letter') openLetter();
    else if (name === 'revealDone') {
      setMode('tree');
      renderHints();
      flashHint('tap');
      flashHint('point');
    }
  };

  function toggleHearts() {
    const on = !scene.heartMode;
    scene.setHearts(on);
    els.btnHearts.classList.toggle('active', on);
    music.sfx('hearts');
    toast(on ? 'hearts' : 'snow', 1400);
  }

  /* ----- envelope + letter ----- */
  function openLetter() {
    setMode('letter');
    const L = els.letter;
    letterTimers.forEach(clearTimeout);
    L.className = 'letter';
    els.letterText.innerHTML = '';
    void L.offsetWidth;
    L.classList.add('show');
    music.sfx('letter');
    const at = (ms, fn) => letterTimers.push(setTimeout(fn, ms));
    at(900, () => L.classList.add('open'));
    at(1550, () => L.classList.add('rise'));
    at(2500, () => {
      L.classList.add('reading');
      typeLetter();
    });
  }

  function closeLetter() {
    if (mode !== 'letter') return;
    typeToken++;
    letterTimers.forEach(clearTimeout);
    letterTimers = [];
    els.letter.classList.add('closing');
    music.sfx('close');
    letterTimers.push(setTimeout(() => {
      els.letter.className = 'letter hidden';
      els.letterText.innerHTML = '';
    }, 520));
    // the first time the letter closes, the tree transforms and the photos arrive
    if (!scene.revealed) {
      setMode('reveal');
      letterTimers.push(setTimeout(() => {
        scene.reveal();
        music.sfx('magic');
      }, 450));
    } else {
      setMode('tree');
    }
  }

  function letterParts() {
    const L = C.letter || {};
    const parts = [];
    if (L.greeting) parts.push(['greeting', fill(L.greeting)]);
    (L.paragraphs || []).forEach((p) => parts.push(['', fill(p)]));
    if (L.closing) parts.push(['closing', fill(L.closing)]);
    if (L.signature) parts.push(['signature', fill(L.signature)]);
    return parts;
  }

  function typeLetter() {
    const token = ++typeToken;
    const box = els.letterText;
    const parts = letterParts();
    box.innerHTML = '';
    box.classList.add('typing');
    let pi = 0;
    let ci = 0;
    let p = null;
    const step = () => {
      if (token !== typeToken) return;
      if (pi >= parts.length) {
        box.classList.remove('typing');
        return;
      }
      if (!p) {
        p = document.createElement('p');
        p.className = parts[pi][0];
        box.appendChild(p);
      }
      const text = parts[pi][1];
      if (ci < text.length) {
        const ch = text[ci++];
        p.textContent += ch;
        els.letterCard.scrollTop = els.letterCard.scrollHeight;
        const delay = /[.!?]/.test(ch) ? 160 : /[,;:—]/.test(ch) ? 70 : 12 + Math.random() * 14;
        setTimeout(step, delay);
      } else {
        pi++;
        ci = 0;
        p = null;
        setTimeout(step, 220);
      }
    };
    step();
  }

  function finishTyping() {
    if (!els.letterText.classList.contains('typing')) return;
    typeToken++;
    els.letterText.innerHTML = '';
    for (const [cls, text] of letterParts()) {
      const p = document.createElement('p');
      p.className = cls;
      p.textContent = text;
      els.letterText.appendChild(p);
    }
    els.letterText.classList.remove('typing');
  }

  els.letterClose.addEventListener('click', (e) => {
    e.stopPropagation();
    closeLetter();
  });
  els.letterCard.addEventListener('click', finishTyping);
  els.letter.addEventListener('click', (e) => {
    if (e.target === els.letter && els.letter.classList.contains('reading')) closeLetter();
  });

  /* ----- buttons ----- */
  els.btnLetter.addEventListener('click', () => {
    if (mode === 'photo') {
      closePhoto();
      setTimeout(startMagic, MODE_SETTLE_MS + 100);
    } else {
      startMagic();
    }
  });
  els.btnHearts.addEventListener('click', toggleHearts);
  function updateMuteButton() {
    els.btnMute.textContent = music.muted ? 'Sound off' : 'Sound on';
    els.btnMute.setAttribute('aria-label', music.muted ? 'Unmute music' : 'Mute music');
  }
  els.btnMute.addEventListener('click', () => {
    music.init();
    if (C.music !== false) music.startLoop();
    music.setMuted(!music.muted);
    updateMuteButton();
  });
  updateMuteButton();

  /* ================= mouse / touch ================= */
  let ptr = null;
  const DRAG_K = 0.007;

  els.canvas.addEventListener('pointerdown', (e) => {
    if (mode === 'idle') return;
    try { els.canvas.setPointerCapture(e.pointerId); } catch (err) { /* synthetic or already-released pointer */ }
    ptr = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, t: now(), moved: false, vel: 0, path: [] };
  });

  // drawing a circle with the mouse or a finger on the screen does the same as the hand circle
  function trackDrawnCircle(e, t) {
    const unit = Math.min(window.innerWidth, window.innerHeight);
    ptr.path.push({ x: e.clientX / unit, y: e.clientY / unit, t });
    while (ptr.path.length && t - ptr.path[0].t > 2200) ptr.path.shift();
    if (ptr.path.length >= 12 && mode === 'tree' && window.Gestures.detectCircle(ptr.path)) {
      ptr.path = [];
      scene.dragging = false;
      flashHint('circle');
      startMagic();
    }
  }

  els.canvas.addEventListener('pointermove', (e) => {
    if (!ptr) {
      if (e.pointerType === 'mouse' && mode === 'tree') {
        mouseHover = scene.hitPhoto(e.clientX, e.clientY);
        if (!hand.visible) scene.hover = mouseHover;
        els.canvas.style.cursor = mouseHover >= 0 ? 'pointer' : 'grab';
      }
      return;
    }
    if (e.pointerId !== ptr.id) return;
    if (!ptr.moved && Math.hypot(e.clientX - ptr.x0, e.clientY - ptr.y0) > 8) ptr.moved = true;
    const t = now();
    const dx = e.clientX - ptr.x;
    if (ptr.moved && mode === 'tree') trackDrawnCircle(e, t);
    if (ptr.moved && mode === 'tree') {
      scene.dragging = true;
      scene.rot += dx * DRAG_K;
      const dt = Math.max(1, t - ptr.t) / 1000;
      ptr.vel += 0.5 * ((dx * DRAG_K) / dt - ptr.vel);
      els.canvas.style.cursor = 'grabbing';
    }
    ptr.x = e.clientX;
    ptr.t = t;
  });

  function endPointer(e, cancelled) {
    if (!ptr || e.pointerId !== ptr.id) return;
    if (!ptr.moved && !cancelled) tap(e.clientX, e.clientY);
    if (scene.dragging) {
      scene.dragging = false;
      scene.vel = now() - ptr.t > 120 ? scene.autoVel : clamp(ptr.vel, -8, 8);
    }
    els.canvas.style.cursor = '';
    ptr = null;
  }
  els.canvas.addEventListener('pointerup', (e) => endPointer(e, false));
  els.canvas.addEventListener('pointercancel', (e) => endPointer(e, true));
  els.canvas.addEventListener('pointerleave', () => {
    mouseHover = -1;
    if (!hand.visible && mode === 'tree') scene.hover = -1;
  });

  function tap(x, y) {
    if (mode === 'photo') return closePhoto();
    if (mode !== 'tree') return;
    const id = scene.hitPhoto(x, y);
    if (id >= 0) openPhoto(id);
  }

  window.addEventListener('keydown', (e) => {
    if (mode === 'idle' || e.repeat) return;
    const k = e.key.toLowerCase();
    if (k === 'escape') {
      if (mode === 'letter') closeLetter();
      else if (mode === 'photo') closePhoto();
    } else if (k === 'l') els.btnLetter.click();
    else if (k === 'h') toggleHearts();
    else if (k === 'm') els.btnMute.click();
    else if (k === 'arrowleft' && mode === 'tree') scene.flick(-1);
    else if (k === 'arrowright' && mode === 'tree') scene.flick(1);
  });

  /* ================= main loop ================= */
  let last = now();
  function frame() {
    const t = now();
    const dt = Math.min(0.1, (t - last) / 1000); // slow phones still finish the intro on time
    last = t;
    scene.update(dt);
    scene.draw();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // a small handle for testing in the console
  window.__tree = { scene, gestures: gestureHandlers, get mode() { return mode; }, begin, openLetter, closeLetter };
})();

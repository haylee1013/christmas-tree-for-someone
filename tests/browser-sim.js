/*
 * In-browser gesture simulator — tests the whole chain (GestureEngine → app handlers → scene/UI)
 * without a camera. Open the page, start it, then paste this file into the DevTools console and run:
 *
 *     await sim.runAll()
 *
 * It plays synthetic hands in real time and prints PASS / FAIL for each gesture.
 */
(function () {
  const MCP = { index: [-0.35, -0.95], middle: [0, -1.0], ring: [0.3, -0.95], pinky: [0.55, -0.8] };
  const LEN = { index: 1, middle: 1.1, ring: 1, pinky: 0.8 };
  const finger = (n, st) => {
    const [mx, my] = MCP[n];
    const L = LEN[n];
    return st === 'ext'
      ? [[mx, my], [mx, my - 0.45 * L], [mx, my - 0.75 * L], [mx, my - L]]
      : [[mx, my], [mx, my - 0.35], [mx, my - 0.2], [mx, my + 0.15]];
  };
  function hand(o = {}) {
    const { x = 0.5, y = 0.6, s = 0.12, index = 'ext', middle = 'ext', ring = 'ext', pinky = 'ext', thumbIn = false, pinch = false } = o;
    const p = [[0, 0]];
    (thumbIn ? [[-0.3, -0.25], [-0.45, -0.45], [-0.3, -0.65], [-0.1, -0.7]] : [[-0.3, -0.25], [-0.55, -0.45], [-0.75, -0.65], [-0.9, -0.85]])
      .forEach((q, i) => (p[1 + i] = q));
    const f = { index, middle, ring, pinky };
    ['index', 'middle', 'ring', 'pinky'].forEach((n, k) => finger(n, f[n]).forEach((q, i) => (p[5 + k * 4 + i] = q)));
    if (pinch) {
      p[6] = [-0.45, -1.35]; p[7] = [-0.6, -1.5]; p[8] = [-0.7, -1.55];
      p[2] = [-0.55, -0.6]; p[3] = [-0.65, -1.1]; p[4] = [-0.68, -1.52];
    }
    return p.map(([a, b]) => ({ x: x + a * s, y: y + b * s, z: 0 }));
  }
  const POINT = { middle: 'curl', ring: 'curl', pinky: 'curl', thumbIn: true };
  const FIST = { index: 'curl', middle: 'curl', ring: 'curl', pinky: 'curl', thumbIn: true };
  const PINCH = { pinch: true };

  // fingertip lands on screen point (sx, sy): invert app.js toScreen() mapping
  function tipAt(sx, sy, pose, s = 0.12) {
    const m = 0.14;
    const nx = m + (sx / innerWidth) * (1 - 2 * m);
    const ny = m + (sy / innerHeight) * (1 - 2 * m);
    const tipOff = pose.pinch ? [-0.7, -1.55] : [-0.35, -1.95];
    return hand({ ...pose, s, x: nx - tipOff[0] * s, y: ny - tipOff[1] * s });
  }

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  let engine;
  async function play(framesFn, ms) {
    const t0 = performance.now();
    let t;
    while ((t = performance.now()) - t0 < ms) {
      engine.update(framesFn((t - t0) / ms), t);
      await wait(33);
    }
  }
  const T = () => window.__tree;
  const frontPhoto = () => {
    const s = T().scene;
    let best = null;
    s.photos.forEach((p, i) => {
      const c = { i, x: p.scr.x, y: p.scr.y + p.scr.str + p.scr.h / 2 };
      if (s.hitPhoto(c.x, c.y) === i && (!best || p.scr.z < s.photos[best.i].scr.z)) best = c;
    });
    return best;
  };
  const results = [];
  const check = (name, ok, info = '') => {
    results.push([name, ok]);
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} ${info}`);
  };

  async function runAll() {
    const app = T();
    if (app.mode === 'idle') app.begin();
    while (!app.scene.ready) await wait(200);
    app.scene.autoVel = 0; // hold the tree still so the fingertip stays on a photo
    app.scene.vel = 0;
    engine = new Gestures.GestureEngine(app.gestures, { aspect: 0.75 });
    results.length = 0;

    // 1. swipe
    let r0 = app.scene.rot;
    await play(() => [hand({ x: 0.3 })], 300);
    await play((u) => [hand({ x: 0.3 + 0.35 * u })], 260);
    await play(() => [], 100);
    check('1. open-hand swipe → turns tree', app.scene.vel > 2, `vel=${app.scene.vel.toFixed(2)}`);
    await wait(1500);
    app.scene.vel = 0;

    check('photos are hidden on the plain tree', frontPhoto() === null);

    // 3. circle → magic → letter
    await play(() => [hand({ ...POINT, x: 0.75, y: 0.3 })], 300);
    await play((u) => {
      const a = u * Math.PI * 2.1;
      return [hand({ ...POINT, x: 0.65 + Math.cos(a) * 0.12 + 0.042, y: 0.5 + Math.sin(a) * 0.12 + 0.234 })];
    }, 1300);
    await play(() => [], 100);
    check('3. index circle → magic starts', app.mode === 'magic');
    for (let i = 0; i < 300 && app.mode !== 'letter'; i++) await wait(100);
    check('3. … ends with the letter', app.mode === 'letter');
    await wait(3000);
    check('3. letter is typing', document.querySelector('#letterText').textContent.length > 5);

    // 4. fist closes the letter
    await play(() => [hand(FIST)], 700);
    check('4. fist → letter closes', app.mode === 'reveal' || app.mode === 'tree');
    await play(() => [], 300);

    // after the letter: background, ornaments and photos arrive
    for (let i = 0; i < 300 && app.mode !== 'tree'; i++) await wait(100);
    check('reveal finishes and photos are on the tree', app.scene.revealed && frontPhoto() !== null);
    app.scene.vel = 0;
    await wait(1500);
    app.scene.vel = 0;

    // 2a. hover + hold 1.5 s
    let ph = frontPhoto();
    await play(() => [tipAt(ph.x, ph.y, POINT)], 600);
    check('2. dot over photo → glows', app.scene.hover === ph.i, `hover=${app.scene.hover}`);
    await play(() => [tipAt(ph.x, ph.y, POINT)], 1300);
    check('2. hold 1.5 s → photo opens', app.mode === 'photo');
    // 2b. pinch to close
    await play(() => [tipAt(ph.x, ph.y, POINT)], 400);
    await play(() => [tipAt(ph.x, ph.y, PINCH)], 250);
    check('2. pinch → photo closes', app.mode === 'tree');
    await play(() => [tipAt(ph.x, ph.y, POINT)], 1000);
    check('2. closed photo does not re-open while dot stays', app.mode === 'tree');
    await play(() => [], 900);
    // 2c. point + pinch to open
    ph = frontPhoto();
    await play(() => [tipAt(ph.x, ph.y, POINT)], 400);
    await play(() => [tipAt(ph.x, ph.y, PINCH)], 250);
    check('2. point + pinch → photo opens', app.mode === 'photo');
    await play(() => [tipAt(ph.x, ph.y, POINT)], 500);
    await play(() => [tipAt(ph.x, ph.y, PINCH)], 250);
    check('2. pinch again → closes', app.mode === 'tree');
    await play(() => [], 900);


    // 5. two-hand heart
    const before = app.scene.heartMode;
    await play(() => {
      const L = hand({ x: 0.4, y: 0.7, s: 0.1 });
      const R = hand({ x: 0.6, y: 0.7, s: 0.1 });
      L[8] = { x: 0.495, y: 0.45, z: 0 }; R[8] = { x: 0.505, y: 0.45, z: 0 };
      L[4] = { x: 0.495, y: 0.6, z: 0 }; R[4] = { x: 0.505, y: 0.6, z: 0 };
      return [L, R];
    }, 600);
    check('5. two-hand heart → hearts toggle', app.scene.heartMode !== before);
    await play(() => [], 100);

    app.scene.autoVel = 0.16;
    const failed = results.filter((r) => !r[1]).length;
    console.log(`${results.length - failed}/${results.length} passed`);
    return results;
  }

  window.sim = { hand, tipAt, runAll, POINT, FIST, PINCH };
})();

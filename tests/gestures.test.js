/*
 * Gesture recognition tests — run with:  node tests/gestures.test.js
 *
 * Builds synthetic 21-point hands (open, fist, point, pinch, two-hand heart) and plays
 * them through GestureEngine frame by frame at 30 fps, checking which events fire.
 */
'use strict';
const assert = require('assert');
const G = require('../gestures.js');

const FPS = 30;
const DT = 1000 / FPS;

/* ---------- synthetic hand ---------- */
// coordinates in "hand units" (wrist → middle knuckle ≈ 1), y grows downward, hand upright
const MCP = { index: [-0.35, -0.95], middle: [0, -1.0], ring: [0.3, -0.95], pinky: [0.55, -0.8] };
const LEN = { index: 1, middle: 1.1, ring: 1, pinky: 0.8 };

function finger(name, state) {
  const [mx, my] = MCP[name];
  const L = LEN[name];
  if (state === 'ext') {
    return [[mx, my], [mx, my - 0.45 * L], [mx, my - 0.75 * L], [mx, my - 1.0 * L]];
  }
  // curled: folds back down toward the palm
  return [[mx, my], [mx, my - 0.35], [mx, my - 0.2], [mx, my + 0.15]];
}

function makeHand({ x = 0.5, y = 0.6, s = 0.12, index = 'ext', middle = 'ext', ring = 'ext', pinky = 'ext', thumb = 'out', pinch = false }) {
  const pts = [];
  pts[0] = [0, 0];
  const thumbPts = thumb === 'in'
    ? [[-0.3, -0.25], [-0.45, -0.45], [-0.3, -0.65], [-0.1, -0.7]]
    : [[-0.3, -0.25], [-0.55, -0.45], [-0.75, -0.65], [-0.9, -0.85]];
  thumbPts.forEach((p, i) => (pts[1 + i] = p));
  const fingers = { index, middle, ring, pinky };
  ['index', 'middle', 'ring', 'pinky'].forEach((name, f) => {
    finger(name, fingers[name]).forEach((p, i) => (pts[5 + f * 4 + i] = p));
  });
  if (pinch) {
    // index half-bent, thumb tip touching index tip
    pts[6] = [-0.45, -1.35];
    pts[7] = [-0.6, -1.5];
    pts[8] = [-0.7, -1.55];
    pts[2] = [-0.55, -0.6];
    pts[3] = [-0.65, -1.1];
    pts[4] = [-0.68, -1.52];
  }
  return pts.map(([px, py]) => ({ x: x + px * s, y: y + py * s, z: 0 }));
}

const OPEN = {};
const FIST = { index: 'curl', middle: 'curl', ring: 'curl', pinky: 'curl', thumb: 'in' };
const POINT = { index: 'ext', middle: 'curl', ring: 'curl', pinky: 'curl', thumb: 'in' };
const PINCH = { pinch: true, middle: 'ext', ring: 'ext', pinky: 'ext' };

/* ---------- harness ---------- */
function run(frames) {
  const events = [];
  const pointer = [];
  const engine = new G.GestureEngine({
    onSwipe: (d) => events.push('swipe' + (d > 0 ? '+' : '-')),
    onPinch: () => events.push('pinch'),
    onFist: () => events.push('fist'),
    onCircle: () => events.push('circle'),
    onHeart: () => events.push('heart'),
    onPointer: (p) => p && pointer.push(p),
  });
  let t = 1000;
  for (const hands of frames) {
    engine.update(hands, t);
    t += DT;
  }
  return { events, pointer };
}
const hold = (hand, n) => Array.from({ length: n }, () => [hand]);
const nothing = (n) => Array.from({ length: n }, () => []);

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('  ✓ ' + name);
  } catch (e) {
    console.log('  ✗ ' + name + '\n      ' + e.message);
    process.exitCode = 1;
  }
}

/* ---------- poses ---------- */
console.log('poses');
test('open hand reads as open', () => assert.strictEqual(G.analyzeHand(makeHand(OPEN)).pose, 'open'));
test('fist reads as fist', () => assert.strictEqual(G.analyzeHand(makeHand(FIST)).pose, 'fist'));
test('pointing reads as point', () => assert.strictEqual(G.analyzeHand(makeHand(POINT)).pose, 'point'));
test('pinch has a small thumb–index gap', () => assert.ok(G.analyzeHand(makeHand(PINCH)).pinch < 0.3));
test('poses are scale-invariant (tiny, far-away hand)', () => {
  assert.strictEqual(G.analyzeHand(makeHand({ ...FIST, s: 0.04 })).pose, 'fist');
  assert.strictEqual(G.analyzeHand(makeHand({ ...OPEN, s: 0.04 })).pose, 'open');
});

/* ---------- 1. swipe ---------- */
console.log('1. open-hand swipe');
function swipeFrames(from, to, ms, pose = OPEN) {
  const n = Math.round(ms / DT);
  return Array.from({ length: n + 1 }, (_, i) => [makeHand({ ...pose, x: from + ((to - from) * i) / n })]);
}
test('fast swipe right turns right', () => {
  const { events } = run([...hold(makeHand({ x: 0.3 }), 6), ...swipeFrames(0.3, 0.65, 250)]);
  assert.deepStrictEqual(events, ['swipe+']);
});
test('fast swipe left turns left', () => {
  const { events } = run([...hold(makeHand({ x: 0.7 }), 6), ...swipeFrames(0.7, 0.35, 250)]);
  assert.deepStrictEqual(events, ['swipe-']);
});
test('slow drift is not a swipe', () => {
  const { events } = run([...hold(makeHand({ x: 0.3 }), 6), ...swipeFrames(0.3, 0.6, 2500)]);
  assert.deepStrictEqual(events, []);
});
test('cooldown: back-and-forth within 0.7 s fires once', () => {
  const { events } = run([...hold(makeHand({ x: 0.3 }), 6), ...swipeFrames(0.3, 0.6, 200), ...swipeFrames(0.6, 0.3, 200)]);
  assert.deepStrictEqual(events, ['swipe+']);
});
test('a moving fist is not a swipe', () => {
  const { events } = run([...hold(makeHand({ ...FIST, x: 0.3 }), 6), ...swipeFrames(0.3, 0.65, 250, FIST)]);
  assert.ok(!events.some((e) => e.startsWith('swipe')), events.join());
});

/* ---------- 2. pinch ---------- */
console.log('2. pinch');
test('pinch fires once while held', () => {
  const { events } = run([...hold(makeHand(POINT), 6), ...hold(makeHand(PINCH), 20)]);
  assert.deepStrictEqual(events, ['pinch']);
});
test('release then pinch again fires twice', () => {
  const { events } = run([
    ...hold(makeHand(POINT), 6), ...hold(makeHand(PINCH), 6),
    ...hold(makeHand(POINT), 25), ...hold(makeHand(PINCH), 6),
  ]);
  assert.deepStrictEqual(events, ['pinch', 'pinch']);
});
test('single-frame flicker is ignored', () => {
  const { events } = run([...hold(makeHand(POINT), 6), [makeHand(PINCH)], ...hold(makeHand(POINT), 6)]);
  assert.deepStrictEqual(events, []);
});
test('a fist never reads as a pinch', () => {
  const { events } = run([...hold(makeHand(OPEN), 6), ...hold(makeHand(FIST), 30)]);
  assert.ok(!events.includes('pinch'), events.join());
});

/* ---------- 4. fist ---------- */
console.log('4. fist');
test('fist held 0.5 s fires once', () => {
  const { events } = run([...hold(makeHand(OPEN), 6), ...hold(makeHand(FIST), 30)]);
  assert.deepStrictEqual(events, ['fist']);
});
test('brief fist (0.15 s) is ignored', () => {
  const { events } = run([...hold(makeHand(OPEN), 6), ...hold(makeHand(FIST), 5), ...hold(makeHand(OPEN), 10)]);
  assert.deepStrictEqual(events, []);
});

/* ---------- 3. circle ---------- */
console.log('3. circle');
function circleFrames(r, ms, turns = 1, cx = 0.5, cy = 0.5) {
  const n = Math.round(ms / DT);
  return Array.from({ length: n + 1 }, (_, i) => {
    const a = (i / n) * turns * Math.PI * 2;
    // tip should trace the circle: offset the hand so landmark 8 lands on it
    const tipX = cx + Math.cos(a) * r;
    const tipY = cy + Math.sin(a) * r;
    const s = 0.12;
    return [makeHand({ ...POINT, s, x: tipX + 0.35 * s, y: tipY + 1.95 * s })];
  });
}
test('pointing circle (r=0.12, 1.2 s) fires', () => {
  const { events } = run([...hold(circleFrames(0.12, 1200)[0][0], 6), ...circleFrames(0.12, 1200)]);
  assert.deepStrictEqual(events, ['circle']);
});
test('counter-clockwise circle also fires', () => {
  const frames = circleFrames(0.12, 1200).reverse();
  const { events } = run([...hold(frames[0][0], 6), ...frames]);
  assert.deepStrictEqual(events, ['circle']);
});
test('two loops fire only once (cooldown)', () => {
  const { events } = run(circleFrames(0.12, 2000, 2));
  assert.deepStrictEqual(events, ['circle']);
});
test('half circle does not fire', () => {
  const { events } = run(circleFrames(0.12, 1200, 0.5));
  assert.deepStrictEqual(events, []);
});
test('tiny jitter circle does not fire', () => {
  const { events } = run(circleFrames(0.015, 900, 1.5));
  assert.deepStrictEqual(events, []);
});
test('back-and-forth line does not fire', () => {
  const frames = [];
  for (let k = 0; k < 4; k++) {
    for (let i = 0; i <= 10; i++) {
      const u = k % 2 ? 1 - i / 10 : i / 10;
      frames.push([makeHand({ ...POINT, x: 0.3 + u * 0.4 })]);
    }
  }
  const { events } = run(frames);
  assert.deepStrictEqual(events, []);
});
test('open-hand circle does not trigger the magic', () => {
  const frames = circleFrames(0.12, 1500).map(([h]) => [makeHand({ ...OPEN, x: h[0].x, y: h[0].y })]);
  const { events } = run(frames);
  assert.ok(!events.includes('circle'), events.join());
});

/* ---------- 5. two-hand heart ---------- */
console.log('5. two-hand heart');
function heartHands(dx = 0) {
  // two upright open-ish hands side by side; index tips meet above, thumb tips meet below
  const left = makeHand({ x: 0.4 - dx, y: 0.7, s: 0.1 });
  const right = makeHand({ x: 0.6 + dx, y: 0.7, s: 0.1 });
  left[8] = { x: 0.495 - dx, y: 0.45, z: 0 };
  right[8] = { x: 0.505 + dx, y: 0.45, z: 0 };
  left[4] = { x: 0.495 - dx, y: 0.6, z: 0 };
  right[4] = { x: 0.505 + dx, y: 0.6, z: 0 };
  return [left, right];
}
test('heart held 0.3 s fires once', () => {
  const { events } = run(Array.from({ length: 30 }, () => heartHands()));
  assert.deepStrictEqual(events, ['heart']);
});
test('a heart is not also a pinch, swipe or fist', () => {
  const { events } = run(Array.from({ length: 30 }, () => heartHands()));
  assert.ok(events.every((e) => e === 'heart'), events.join());
});
test('flash of a heart (2 frames) is ignored', () => {
  const { events } = run([...Array.from({ length: 2 }, () => heartHands()), ...hold(makeHand(OPEN), 10)]);
  assert.deepStrictEqual(events, []);
});
test('two hands apart are not a heart', () => {
  const { events } = run(Array.from({ length: 30 }, () => heartHands(0.15)));
  assert.ok(!events.includes('heart'), events.join());
});

/* ---------- smoothing & tracking ---------- */
console.log('smoothing');
test('the pointer is steadier than the raw fingertip', () => {
  let seed = 7;
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.02;
  const frames = Array.from({ length: 90 }, () => [makeHand({ ...POINT, x: 0.5 + noise(), y: 0.6 + noise() })]);
  const raw = frames.map(([h]) => h[8].x);
  const { pointer } = run(frames);
  const std = (a) => { const m = a.reduce((s, v) => s + v, 0) / a.length; return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / a.length); };
  const smooth = pointer.slice(10).map((p) => p.x);
  assert.ok(std(smooth) < std(raw.slice(10)) * 0.6, `smoothed ${std(smooth).toFixed(4)} vs raw ${std(raw).toFixed(4)}`);
});
test('losing the hand resets cleanly and reports pointer = null', () => {
  const seen = [];
  const engine = new G.GestureEngine({ onPointer: (p) => seen.push(p) });
  engine.update([makeHand(POINT)], 0);
  engine.update([], 33);
  assert.strictEqual(seen[seen.length - 1], null);
});

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);

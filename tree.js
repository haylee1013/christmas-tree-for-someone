/*
 * tree.js — the scene, drawn on one 2D canvas with a small hand-rolled 3D projection.
 *
 *   - a tree of glowing gold particles that swirl into shape on start
 *   - twinkling lights, red ornaments, a garland and a star
 *   - snow that can turn into floating hearts
 *   - the "magic" sequence: fast spin + shine, light spirals, star burst → the letter
 *   - the "reveal" after the letter: fireworks, and photos that fly out of the star
 *     onto the branches
 *
 * Exposes window.TreeScene. Nothing here knows about gestures or the DOM UI;
 * app.js drives it and listens to scene.onEvent(name).
 */
(function () {
  'use strict';

  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
  const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const easeOutBack = (t) => 1 + 2.70158 * Math.pow(t - 1, 3) + 1.70158 * Math.pow(t - 1, 2);
  const rand = (a, b) => a + Math.random() * (b - a);
  const pick = (arr) => arr[(Math.random() * arr.length) | 0];

  const COLORS = {
    gold: [255, 196, 87],
    amber: [255, 150, 60],
    cream: [255, 236, 190],
    warm: [255, 222, 160],
    white: [255, 255, 255],
    red: [255, 84, 98],
    rose: [255, 140, 152],
    emerald: [90, 210, 145],
    ice: [180, 215, 255],
  };
  // circle gesture: spin + shine + light spirals + star burst, then the letter
  const MAGIC_LETTER_AT = 3.5;
  const MAGIC_END = 4.2;
  // after the letter closes: fireworks while the background, ornaments and photos arrive
  const FIREWORK_TIMES = [0.35, 0.7, 1.05, 1.45, 1.85, 2.3, 2.75, 3.2];
  const PHOTO_START = 1.2;
  const PHOTO_STAGGER = 0.28;
  const REVEAL_DONE = 4.6;

  /* ---------- sprites ---------- */

  function glowSprite(rgb, size) {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d');
    const r = size / 2;
    const [R, G, B] = rgb;
    const grd = g.createRadialGradient(r, r, 0, r, r, r);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(0.12, `rgba(${R},${G},${B},0.95)`);
    grd.addColorStop(0.34, `rgba(${R},${G},${B},0.32)`);
    grd.addColorStop(1, `rgba(${R},${G},${B},0)`);
    g.fillStyle = grd;
    g.fillRect(0, 0, size, size);
    return c;
  }

  // a small, crisp dot with only a hairline soft edge — the tree is built from these
  function dotSprite(rgb, size) {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d');
    const r = size / 2;
    const [R, G, B] = rgb;
    const grd = g.createRadialGradient(r, r, 0, r, r, r);
    grd.addColorStop(0, `rgba(${Math.min(255, R + 40)},${Math.min(255, G + 40)},${Math.min(255, B + 40)},1)`);
    grd.addColorStop(0.55, `rgba(${R},${G},${B},1)`);
    grd.addColorStop(0.8, `rgba(${R},${G},${B},0.35)`);
    grd.addColorStop(1, `rgba(${R},${G},${B},0)`);
    g.fillStyle = grd;
    g.fillRect(0, 0, size, size);
    return c;
  }

  function heartSprite(size) {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d');
    const k = size / 50;
    g.translate(size / 2, size / 2 + k);
    g.beginPath();
    for (let i = 0; i <= 72; i++) {
      const t = (i / 72) * TAU;
      const x = 16 * Math.pow(Math.sin(t), 3);
      const y = -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t));
      if (i) g.lineTo(x * k, y * k); else g.moveTo(x * k, y * k);
    }
    g.closePath();
    const grd = g.createRadialGradient(-5 * k, -6 * k, 1, 0, 0, 18 * k);
    grd.addColorStop(0, '#ffe0e5');
    grd.addColorStop(0.45, '#ff8394');
    grd.addColorStop(1, '#d63a56');
    g.shadowColor = 'rgba(255,110,135,0.9)';
    g.shadowBlur = 6 * k;
    g.fillStyle = grd;
    g.fill();
    return c;
  }

  // a plain, quiet stand-in until the real photo is added
  const PLACEHOLDER_TONES = ['#2b2622', '#262a2d', '#2d2824', '#24282a'];

  function placeholderImage(i, src) {
    const c = document.createElement('canvas');
    c.width = c.height = 400;
    const g = c.getContext('2d');
    g.fillStyle = PLACEHOLDER_TONES[i % PLACEHOLDER_TONES.length];
    g.fillRect(0, 0, 400, 400);
    // a little film grain so it reads as paper, not a flat box
    for (let k = 0; k < 1800; k++) {
      g.fillStyle = Math.random() < 0.5 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.08)';
      g.fillRect(Math.random() * 400, Math.random() * 400, 2, 2);
    }
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = 'rgba(240, 228, 205, 0.55)';
    g.font = 'italic 34px Georgia, serif';
    g.fillText(`photo ${i + 1}`, 200, 188);
    g.font = '18px Georgia, serif';
    g.fillStyle = 'rgba(240, 228, 205, 0.32)';
    g.fillText(String(src || '').split('/').pop() || `photo${i + 1}.jpg`, 200, 226);
    return c;
  }

  /* ---------- the scene ---------- */

  class TreeScene {
    constructor(canvas, config) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.config = config || {};

      this.R = 0.36;          // tree base radius (tree height is 1)
      this.camDist = 3;
      this.focal = 3;

      this.time = 0;
      this.introT = -1;        // -1 = waiting on the start screen
      this.introDone = false;
      this.rot = 0;
      this.autoVel = 0.16;
      this.vel = this.autoVel;
      this.dragging = false;

      this.hover = -1;
      this.focus = null;       // { i, t, closing }
      this.heartMode = false;

      this.magicT = -1;
      this.revealT = -1;       // -1 = plain tree; counts up once the photos & new background arrive
      this.shine = 0;
      this.burst = 0;
      this.spirals = [];
      this.fx = [];
      this.rockets = [];
      this.onEvent = () => {};

      this.sprites = {};
      for (const k in COLORS) this.sprites[k] = glowSprite(COLORS[k], 64);
      this.dots = {};
      for (const k in COLORS) this.dots[k] = dotSprite(COLORS[k], 32);
      this.heartImg = heartSprite(64);

      this.resize();
      this.buildTree();
      this.buildPhotos();
      window.addEventListener('resize', () => this.resize());
    }

    /* ----- setup ----- */

    resize() {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const small = Math.min(w, h) < 600;
      this.dpr = Math.min(window.devicePixelRatio || 1, small ? 1.75 : 2);
      this.w = w;
      this.h = h;
      this.small = small;
      this.canvas.width = Math.round(w * this.dpr);
      this.canvas.height = Math.round(h * this.dpr);
      this.S = Math.min(h * 0.7, w * 1.2);
      this.cx = w / 2;
      this.cy = h * 0.56;
      this.buildBackground();
      this.buildSnow();
    }

    buildBackground() {
      const c = document.createElement('canvas');
      c.width = this.canvas.width;
      c.height = this.canvas.height;
      const g = c.getContext('2d');
      g.scale(this.dpr, this.dpr);
      const { w, h } = this;
      g.fillStyle = '#000';
      g.fillRect(0, 0, w, h);
      // faint warm light on the floor under the tree
      const baseY = this.project(0, 0, 0)[1];
      g.save();
      g.translate(this.cx, baseY + this.S * 0.03);
      g.scale(1, 0.16);
      const ground = g.createRadialGradient(0, 0, 0, 0, 0, this.S * 0.7);
      ground.addColorStop(0, 'rgba(255, 200, 130, 0.18)');
      ground.addColorStop(1, 'rgba(255, 200, 130, 0)');
      g.fillStyle = ground;
      g.beginPath();
      g.arc(0, 0, this.S * 0.75, 0, TAU);
      g.fill();
      g.restore();
      this.bg = c;
    }

    buildSnow() {
      const n = Math.round(clamp((this.w * this.h) / 7000, 60, 240));
      const old = this.flakes || [];
      this.flakes = Array.from({ length: n }, (_, i) => ({
        x: Math.random() * this.w,
        y: Math.random() * this.h,
        r: rand(0.8, 3.2),
        sp: rand(0.6, 1.4),
        ph: rand(0, TAU),
        rate: rand(0.5, 1.4),
        m: old[i] ? old[i].m : this.heartMode ? 1 : 0,
      }));
    }

    buildTree() {
      const R = this.R;
      const parts = [];
      const add = (h, a, r, kind, sprite, size, extra) => {
        parts.push(Object.assign({
          ty: h, ta: a, tr: r, kind, sprite: this.dots[sprite], glow: this.sprites[sprite], size,
          base: 1, tw: 0, twSpeed: 0,
          r0: rand(0.7, 2.1), y0: rand(-0.35, 1.35), swirl: rand(2.5, 4.5) * Math.PI,
          drift: rand(0.6, 1.4),
          delay: h * 1.1 + rand(0, 0.7),
          // how much soft light this one gives off: the lights a little, a few branch sparkles less
          halo: kind === 'light' || kind === 'bulb' || kind === 'ornament' ? 1
            : kind === 'garland' ? (Math.random() < 0.4 ? 0.6 : 0)
            : Math.random() < 0.1 ? 0.7 : 0,
        }, extra || {}));
      };
      const surfaceR = (h) => R * (1 - h) + 0.008;

      // body: tiered cone, denser near the surface
      const body = this.small ? 750 : 1150;
      for (let i = 0; i < body; i++) {
        const h = 1 - Math.sqrt(Math.random());
        const tier = (h * 7.5) % 1;
        const r = surfaceR(h) * (0.62 + 0.38 * tier) * (0.72 + 0.28 * Math.sqrt(Math.random()));
        const roll = Math.random();
        const sprite = roll < 0.6 ? 'gold' : roll < 0.78 ? 'amber' : roll < 0.92 ? 'emerald' : 'cream';
        add(h * 0.96, rand(0, TAU), r, 'body', sprite, rand(0.55, 1.0), { base: rand(0.5, 0.9) });
      }
      // garland: two spirals of cream light
      const gn = this.small ? 150 : 220;
      for (let k = 0; k < 2; k++) {
        for (let i = 0; i < gn; i++) {
          const s = i / gn;
          const h = s * 0.92;
          add(h, s * TAU * 5 + k * Math.PI, surfaceR(h) * 1.03, 'garland', 'cream', 0.85, { base: 0.9 });
        }
      }
      // twinkling lights
      for (let i = 0; i < 70; i++) {
        const h = 1 - Math.sqrt(Math.random());
        add(h * 0.94, rand(0, TAU), surfaceR(h) * 1.02, 'light', pick(['gold', 'gold', 'red', 'cream', 'rose']),
          rand(1.4, 1.9), { tw: rand(0, TAU), twSpeed: rand(1.5, 4) });
      }
      // ornaments
      for (let i = 0; i < 30; i++) {
        const h = rand(0.05, 0.85);
        add(h, rand(0, TAU), surfaceR(h) * 1.04, 'ornament', pick(['red', 'red', 'rose', 'gold']), rand(1.9, 2.5),
          { tw: rand(0, TAU), twSpeed: 0.8 });
      }
      this.maxDelay = parts.reduce((m, p) => Math.max(m, p.delay), 0);

      // --- added by the reveal, after the letter ---
      // fuller branches that grow out from the trunk, low to high
      const fill = this.small ? 380 : 650;
      for (let i = 0; i < fill; i++) {
        const h = 1 - Math.sqrt(Math.random());
        const r = surfaceR(h) * rand(0.55, 1.0);
        const roll = Math.random();
        const sprite = roll < 0.55 ? 'gold' : roll < 0.75 ? 'emerald' : roll < 0.9 ? 'amber' : 'cream';
        add(h * 0.96, rand(0, TAU), r, 'bloom', sprite, rand(0.5, 0.9),
          { base: rand(0.45, 0.85), at: 0.4 + h * 1.6 + rand(0, 0.4) });
      }
      // a string of warm fairy lights wound round the tree, switched on from the bottom up
      const bulbs = this.small ? 80 : 120;
      const turns = 4.5;
      this.bulbPath = [];
      for (let i = 0; i < bulbs; i++) {
        const s = i / (bulbs - 1);
        const h = 0.03 + s * 0.88;
        const a = s * TAU * turns + 0.6;
        const r = surfaceR(h) * 1.06;
        const color = i % 4 === 2 ? 'red' : 'warm';
        add(h, a, r, 'bulb', color, i % 4 === 2 ? 1.9 : 1.7, { base: 1, s, at: 0.5 + s * 2.2 });
        this.bulbPath.push({ h, a, r, at: 0.5 + s * 2.2 });
      }
      this.parts = parts;
    }

    buildPhotos() {
      const list = (this.config.photos || []).slice(0, 8);
      const n = list.length;
      this.photos = list.map((p, i) => {
        // spiral down the tree: each photo a step lower and 144° further round, so the ones
        // facing you at any moment are spread apart; they turn with the tree
        const h = n > 1 ? lerp(0.72, 0.22, i / (n - 1)) : 0.45;
        const photo = {
          src: p.src,
          caption: p.caption || '',
          img: placeholderImage(i, p.src),
          a: -Math.PI / 2 + i * (TAU * 2 / Math.max(n, 1)),
          h,
          r: this.R * (1 - h) * 0.9, // just inside the branches
          scr: null,
        };
        if (p.src) {
          const img = new Image();
          img.decoding = 'async';
          img.onload = () => { photo.img = img; };
          img.src = p.src;
        }
        return photo;
      });
    }

    /* ----- public API ----- */

    start() {
      if (this.introT < 0) this.introT = 0;
    }

    get ready() {
      return this.introT > 3.4;
    }

    flick(dir) {
      this.vel = clamp(this.vel + dir * 4.2, -9, 9);
    }

    setHearts(on) {
      this.heartMode = !!on;
    }

    openPhoto(i) {
      if (i < 0 || i >= this.photos.length) return;
      this.focus = { i, t: 0, closing: false };
      this.hover = -1;
    }

    closePhoto() {
      if (this.focus) this.focus.closing = true;
    }

    get photoOpen() {
      return !!this.focus && !this.focus.closing;
    }

    magic() {
      if (this.magicT >= 0) return false;
      this.magicT = 0;
      this.closePhoto();
      return true;
    }

    get magicActive() {
      return this.magicT >= 0;
    }

    /** the after-letter transformation: new background, ornaments, fireworks, photos */
    reveal() {
      if (this.revealT >= 0) return false;
      this.revealT = 0;
      return true;
    }

    get revealed() {
      return this.revealT >= 0;
    }

    /** index of the front-facing photo under screen point (x, y), or -1 */
    hitPhoto(x, y) {
      if (this.focus || !this.ready || this.revealT < 0) return -1;
      let best = -1;
      let bestZ = Infinity;
      this.photos.forEach((p, i) => {
        const s = p.scr;
        if (!s || s.appear < 1 || s.z > -0.02) return; // only photos on the front can be picked
        const dx = x - s.x;
        const dy = y - s.y;
        const c = Math.cos(-s.rot);
        const sn = Math.sin(-s.rot);
        const lx = dx * c - dy * sn;
        const ly = dx * sn + dy * c;
        const pad = 6;
        if (Math.abs(lx) <= s.w / 2 + pad && ly >= s.str - pad && ly <= s.str + s.h + pad && s.z < bestZ) {
          best = i;
          bestZ = s.z;
        }
      });
      return best;
    }

    /* ----- simulation ----- */

    project(x, y, z) {
      const s = this.focal / (this.camDist + z);
      return [this.cx + x * s * this.S, this.cy - (y - 0.45) * s * this.S, s];
    }

    update(dt) {
      this.time += dt;
      if (this.introT >= 0) {
        this.introT += dt;
        if (!this.introDone && this.introT > this.maxDelay + 2.4) this.introDone = true;
      }

      // rotation: magic spin > drag > coast back to a gentle auto-turn
      if (this.magicT >= 0 && this.magicT < 2.8 && !this.dragging) {
        const m = this.magicT;
        const boost = m < 0.7 ? easeInOutCubic(m / 0.7) : m < 2.1 ? 1 : 1 - easeInOutCubic((m - 2.1) / 0.7);
        this.vel = lerp(this.vel, lerp(this.autoVel, 12, boost), Math.min(1, dt * 6));
        this.rot += this.vel * dt;
      } else if (!this.dragging) {
        this.vel = lerp(this.vel, this.autoVel, Math.min(1, dt * 0.9));
        this.rot += this.vel * dt;
      }

      this.updateMagic(dt);
      this.updateReveal(dt);
      this.updateFocus(dt);
      this.updateSnow(dt);
      this.updateFx(dt);
    }

    updateMagic(dt) {
      if (this.magicT < 0) {
        this.shine = Math.max(0, this.shine - dt);
        return;
      }
      const prev = this.magicT;
      const m = (this.magicT += dt);
      const crossed = (x) => prev < x && m >= x;
      this.shine = m < 0.5 ? m / 0.5 : m < 3.1 ? 1 : Math.max(0, 1 - (m - 3.1) / 1.6);
      if (m > 0.5 && m < 2.8) {
        const n = this.small ? 2 : 3;
        for (let k = 0; k < n; k++) {
          this.spirals.push({ s: 0, a0: rand(0, TAU), sp: rand(0.65, 1.05), color: pick(['cream', 'gold', 'white', 'rose']) });
        }
      }
      if (crossed(2.95)) this.starBurst();
      if (crossed(MAGIC_LETTER_AT)) this.onEvent('letter');
      if (m > MAGIC_END) this.magicT = -1;
    }

    updateReveal(dt) {
      if (this.revealT < 0) return;
      const prev = this.revealT;
      const r = (this.revealT += dt);
      const crossed = (x) => prev < x && r >= x;
      if (crossed(0.05)) this.starBurst();
      for (const ft of FIREWORK_TIMES) if (crossed(ft)) this.launchRocket();
      if (crossed(REVEAL_DONE)) this.onEvent('revealDone');
      // the tree gives a happy little spin while it changes
      if (r < 2.2 && !this.dragging) this.vel = lerp(this.vel, 2.2, Math.min(1, dt * 3));
    }

    starBurst() {
      this.burst = 1;
      const [sx, sy] = this.project(0, 1.04, 0);
      const n = this.small ? 90 : 150;
      for (let i = 0; i < n; i++) {
        const a = rand(0, TAU);
        const sp = rand(80, 460) * (this.S / 600);
        this.fx.push({
          x: sx, y: sy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
          life: rand(1, 2), max: 2, size: rand(8, 16), sprite: this.sprites[pick(['gold', 'cream', 'white', 'rose'])],
          grav: 50, drag: 1.4,
        });
      }
      this.onEvent('burst');
    }

    launchRocket() {
      const g = 330;
      const x = rand(0.12, 0.88) * this.w;
      const y = this.h + 10;
      const top = rand(0.1, 0.4) * this.h;
      this.rockets.push({ x, y, vx: rand(-25, 25), vy: -Math.sqrt(2 * g * (y - top)), g, color: pick(['gold', 'red', 'rose', 'cream', 'emerald', 'ice']) });
    }

    explode(r) {
      const n = this.small ? 60 : 95;
      const power = rand(150, 280) * (this.S / 600);
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU + rand(-0.05, 0.05);
        const sp = power * (0.55 + 0.45 * Math.random());
        this.fx.push({
          x: r.x, y: r.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
          life: rand(1.1, 1.9), max: 1.9, size: rand(7, 13),
          sprite: this.sprites[Math.random() < 0.8 ? r.color : 'white'], grav: 90, drag: 1.6,
        });
      }
      this.onEvent('firework');
    }

    updateFx(dt) {
      this.burst = Math.max(0, this.burst - dt * 0.9);
      for (const r of this.rockets) {
        r.x += r.vx * dt;
        r.y += r.vy * dt;
        r.vy += r.g * dt;
        this.fx.push({ x: r.x, y: r.y, vx: rand(-12, 12), vy: rand(10, 40), life: 0.45, max: 0.45, size: 6, sprite: this.sprites.cream, grav: 0, drag: 2 });
        if (r.vy >= 0) {
          r.done = true;
          this.explode(r);
        }
      }
      this.rockets = this.rockets.filter((r) => !r.done);
      for (const p of this.fx) {
        const k = Math.exp(-p.drag * dt);
        p.vx *= k;
        p.vy = p.vy * k + p.grav * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.life -= dt;
      }
      this.fx = this.fx.filter((p) => p.life > 0);
      for (const s of this.spirals) s.s += dt * s.sp * 0.75;
      this.spirals = this.spirals.filter((s) => s.s < 1);
    }

    updateFocus(dt) {
      const f = this.focus;
      if (!f) return;
      f.t = clamp(f.t + (f.closing ? -dt : dt) / 0.65, 0, 1);
      if (f.closing && f.t <= 0) {
        this.focus = null;
        this.onEvent('photoClosed');
      }
    }

    updateSnow(dt) {
      const target = this.heartMode ? 1 : 0;
      const { w, h } = this;
      for (const f of this.flakes) {
        const step = dt * f.rate;
        f.m += clamp(target - f.m, -step, step);
        const vy = lerp(18 + f.r * 12, -(16 + f.r * 9), f.m) * f.sp;
        const vx = Math.sin(this.time * 0.8 + f.ph) * (8 + 16 * f.m);
        f.x += vx * dt;
        f.y += vy * dt;
        if (f.y > h + 14) { f.y = -14; f.x = Math.random() * w; }
        if (f.y < -30) { f.y = h + 30; f.x = Math.random() * w; }
        if (f.x < -20) f.x = w + 20;
        if (f.x > w + 20) f.x = -20;
      }
    }

    /* ----- drawing ----- */

    draw() {
      const ctx = this.ctx;
      if (!this.bg.width || !this.bg.height) return; // window has no size yet (hidden tab)
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.drawImage(this.bg, 0, 0);
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

      this.projectPhotos();
      const order = this.photos.map((p, i) => i).sort((a, b) => this.photos[b].scr.z - this.photos[a].scr.z);
      const nestled = this.revealT >= 0;
      // photos round the back go behind the tree, the ones in front hang among the branches
      for (const i of order) if (this.photos[i].scr.z >= 0) this.drawHangingPhoto(ctx, i);
      this.drawParticles(ctx, nestled ? 'back' : 'all');
      for (const i of order) if (this.photos[i].scr.z < 0) this.drawHangingPhoto(ctx, i);
      if (nestled) this.drawParticles(ctx, 'front');
      this.drawSpirals(ctx);
      this.drawStar(ctx);
      this.drawSnow(ctx);
      this.drawFx(ctx);
      this.drawFocus(ctx);
    }

    drawParticles(ctx, pass = 'all') {
      ctx.globalCompositeOperation = 'source-over';
      const cosR = Math.cos(this.rot);
      const sinR = Math.sin(this.rot);
      const { cx, cy, S, R, camDist, focal, introT, introDone } = this;
      const shine = this.shine;
      const sizeK = (S / 100) * (1 + shine * 0.35);
      const t = this.time;
      const rv = this.revealT;
      if (rv >= 0 && pass !== 'all') this.drawWire(ctx, pass === 'front', cosR, sinR);
      const halos = [];
      for (const p of this.parts) {
        let a = p.ta;
        let r = p.tr;
        let y = p.ty;
        let fade = 1;
        let pop = 1;
        if (p.at !== undefined) {
          // reveal-only: hidden on the plain tree
          if (rv < 0) continue;
          const g = clamp((rv - p.at) / (p.kind === 'bulb' ? 0.35 : 0.9), 0, 1);
          if (g <= 0) continue;
          if (p.kind === 'bloom') {
            r = p.tr * easeOutCubic(g);
            fade = g;
          } else {
            pop = easeOutBack(g);
            fade = Math.min(1, g * 2);
          }
        }
        if (!introDone) {
          const e = introT < 0 ? 0 : easeOutCubic(clamp((introT - p.delay) / 2.4, 0, 1));
          a = p.ta + (1 - e) * (p.swirl + t * 0.25 * p.drift);
          r = lerp(p.r0, p.tr, e);
          y = lerp(p.y0, p.ty, e);
          fade = 0.3 + 0.7 * e;
        }
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        const x = r * (ca * cosR - sa * sinR);
        const z = r * (sa * cosR + ca * sinR);
        if (pass !== 'all') {
          const front = p.kind !== 'body' && p.kind !== 'bloom' && z < -0.06;
          if ((pass === 'front') !== front) continue;
        }
        const s = focal / (camDist + z);
        const sx = cx + x * s * S;
        const sy = cy - (y - 0.45) * s * S;
        const depth = clamp(z / R, -1, 1);
        let al = (0.4 + 0.6 * (1 - (depth + 1) / 2)) * fade * p.base;
        let size = p.size * s * sizeK;
        if (p.tw) {
          const k = 0.5 + 0.5 * Math.sin(t * p.twSpeed + p.tw);
          al *= 0.35 + 0.65 * k;
          size *= 0.8 + 0.45 * k;
        }
        if (p.kind === 'bulb') {
          // a slow wave of brightness travelling up the string
          const wave = 0.5 + 0.5 * Math.sin(t * 1.6 - p.s * TAU * 3);
          al *= 0.6 + 0.4 * wave;
          size *= pop * (0.9 + 0.15 * wave);
        }
        al *= 1 + shine * 0.6;
        size *= 1 + shine * 0.25;
        ctx.globalAlpha = al > 1 ? 1 : al;
        ctx.drawImage(p.sprite, sx - size / 2, sy - size / 2, size, size);
        if (p.halo) halos.push(p.glow, sx, sy, size * 3.8, al * p.halo * 0.38);
      }
      // a soft light round the brighter points, added on top so they shine without a haze
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < halos.length; i += 5) {
        const hs = halos[i + 3];
        const ha = halos[i + 4];
        ctx.globalAlpha = ha > 1 ? 1 : ha;
        ctx.drawImage(halos[i], halos[i + 1] - hs / 2, halos[i + 2] - hs / 2, hs, hs);
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    }

    /* the thin dark wire the fairy lights hang on, drawn only as far as the lights are on */
    drawWire(ctx, front, cosR, sinR) {
      const path = this.bulbPath;
      const rv = this.revealT;
      ctx.lineWidth = Math.max(0.6, this.S / 900);
      ctx.strokeStyle = front ? 'rgba(120, 95, 55, 0.55)' : 'rgba(90, 72, 45, 0.3)';
      ctx.beginPath();
      let prev = null;
      const steps = 4;
      for (let i = 0; i < path.length - 1; i++) {
        const A = path[i];
        const B = path[i + 1];
        if (rv < B.at) break;
        for (let k = 0; k <= steps; k++) {
          const u = k / steps;
          const a = lerp(A.a, B.a, u);
          const r = lerp(A.r, B.r, u);
          const h = lerp(A.h, B.h, u);
          const ca = Math.cos(a);
          const sa = Math.sin(a);
          const x = r * (ca * cosR - sa * sinR);
          const z = r * (sa * cosR + ca * sinR);
          const [sx, sy] = this.project(x, h, z);
          const isFront = z < -0.02;
          if (prev && isFront === front && prev.front === front) {
            ctx.moveTo(prev.x, prev.y);
            ctx.lineTo(sx, sy);
          }
          prev = { x: sx, y: sy, front: isFront };
        }
      }
      ctx.stroke();
    }

    spiralPos(sp, s) {
      const h = s * 1.04;
      const a = sp.a0 + s * TAU * 2.2;
      const r = this.R * (1 - Math.min(h, 1)) + 0.07 * (1 - s * 0.6);
      return this.project(r * Math.cos(a), h, r * Math.sin(a));
    }

    drawSpirals(ctx) {
      if (!this.spirals.length) return;
      ctx.globalCompositeOperation = 'lighter';
      for (const sp of this.spirals) {
        const img = this.sprites[sp.color];
        for (let k = 0; k < 6; k++) {
          const s = sp.s - k * 0.018;
          if (s < 0) break;
          const [x, y, sc] = this.spiralPos(sp, s);
          const size = (14 - k * 1.8) * sc * (this.S / 600);
          ctx.globalAlpha = (1 - k / 6) * Math.min(1, (1 - sp.s) * 4);
          ctx.drawImage(img, x - size / 2, y - size / 2, size, size);
        }
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    }

    drawStar(ctx) {
      const st = clamp((this.introT - 2.9) / 0.8, 0, 1);
      if (st <= 0) return;
      const [sx, sy, s] = this.project(0, 1.04, 0);
      const scale = easeOutBack(st) * (1 + this.burst * 0.9);
      const size = 0.07 * this.S * s * scale;
      const pulse = 0.5 + 0.5 * Math.sin(this.time * 2.2);

      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = clamp(0.3 + 0.15 * pulse + this.shine * 0.3 + this.burst * 0.5, 0, 1);
      const halo = size * (2.4 + this.burst * 5);
      ctx.drawImage(this.sprites.gold, sx - halo / 2, sy - halo / 2, halo, halo);
      if (this.burst > 0) {
        ctx.strokeStyle = 'rgba(255, 232, 170, 1)';
        ctx.lineCap = 'round';
        const n = 18;
        for (let i = 0; i < n; i++) {
          const a = (i / n) * TAU + this.time * 0.4;
          const len = this.S * (0.12 + 0.5 * (1 - this.burst));
          ctx.globalAlpha = this.burst * 0.55;
          ctx.lineWidth = 2 + this.burst * 3;
          ctx.beginPath();
          ctx.moveTo(sx + Math.cos(a) * size, sy + Math.sin(a) * size);
          ctx.lineTo(sx + Math.cos(a) * len, sy + Math.sin(a) * len);
          ctx.stroke();
        }
      }
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;

      // the star itself is made of light, like the tree: a fine outline of small dots that
      // turns with the tree, a bright point in the middle and thin rays
      const turn = Math.cos(this.rot);
      const flat = 0.3 + 0.7 * Math.abs(turn);
      const pts = this.starPoints || (this.starPoints = this.buildStarPoints());
      const dot = this.dots.cream;
      const gold = this.dots.gold;
      for (let i = 0; i < pts.length; i++) {
        const q = pts[i];
        const x = sx + q.x * size * flat;
        const y = sy + q.y * size;
        const tw = 0.6 + 0.4 * Math.sin(this.time * 3 + i * 1.3);
        const d = size * q.s * (0.9 + 0.2 * tw);
        ctx.globalAlpha = clamp(q.a * tw * st, 0, 1);
        ctx.drawImage(q.edge ? dot : gold, x - d / 2, y - d / 2, d, d);
      }

      ctx.globalCompositeOperation = 'lighter';
      // bright core
      const core = size * (0.9 + 0.15 * pulse);
      ctx.globalAlpha = 0.8 * st;
      ctx.drawImage(this.sprites.white, sx - core / 2, sy - core / 2, core, core);

      // thin tapered rays: a long vertical, a shorter horizontal and faint diagonals
      const ray = (ang, len, wid, al) => {
        ctx.save();
        ctx.translate(sx, sy);
        ctx.rotate(ang);
        const g = ctx.createLinearGradient(0, 0, len, 0);
        g.addColorStop(0, `rgba(255, 244, 214, ${al})`);
        g.addColorStop(1, 'rgba(255, 244, 214, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(0, -wid);
        ctx.lineTo(len, 0);
        ctx.lineTo(0, wid);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      };
      ctx.globalAlpha = st;
      const w = Math.max(0.7, size * 0.05);
      const k = 0.85 + 0.15 * pulse + this.shine * 0.4;
      ray(-Math.PI / 2, size * 2.4 * k, w, 0.75);
      ray(Math.PI / 2, size * 1.9 * k, w, 0.6);
      ray(0, size * 1.6 * k, w, 0.55);
      ray(Math.PI, size * 1.6 * k, w, 0.55);
      for (let i = 0; i < 4; i++) ray(Math.PI / 4 + i * Math.PI / 2, size * 0.9 * k, w * 0.7, 0.3);

      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
    }

    /* points for the dotted star: along its five-pointed outline, plus a few inside */
    buildStarPoints() {
      const corners = [];
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + (i / 10) * TAU;
        const rr = i % 2 ? 0.42 : 1;
        corners.push([Math.cos(a) * rr, Math.sin(a) * rr]);
      }
      const pts = [];
      for (let i = 0; i < 10; i++) {
        const [ax, ay] = corners[i];
        const [bx, by] = corners[(i + 1) % 10];
        const n = 6;
        for (let k = 0; k < n; k++) {
          const u = k / n;
          pts.push({ x: lerp(ax, bx, u), y: lerp(ay, by, u), s: i % 2 === 0 && k === 0 ? 0.2 : 0.13, a: 0.95, edge: true });
        }
      }
      for (let i = 0; i < 26; i++) {
        const a = rand(0, TAU);
        const r = Math.sqrt(Math.random()) * 0.38;
        pts.push({ x: Math.cos(a) * r, y: Math.sin(a) * r, s: rand(0.08, 0.13), a: rand(0.4, 0.8), edge: false });
      }
      return pts;
    }

    /* Photos live on the tree but only show after the reveal; each one flies out of the
     * star to its branch, one after another. */
    projectPhotos() {
      const [starX, starY] = this.project(0, 1.04, 0);
      const swing = clamp(this.vel - this.autoVel, -7, 7);
      this.photos.forEach((p, i) => {
        const appear = this.revealT < 0 ? 0 : clamp((this.revealT - PHOTO_START - i * PHOTO_STAGGER) / 0.9, 0, 1);
        const e = easeOutCubic(appear);
        const a = p.a + this.rot;
        const z = p.r * Math.sin(a);
        const [sx, sy, s] = this.project(p.r * Math.cos(a), p.h, z);
        // the photo keeps its own shape; its longer side is the same size for every photo
        const base = 0.115 * s * this.S * (0.25 + 0.75 * e);
        const ar = this.aspect(p);
        const w = base * Math.min(1, 1 / ar);
        p.scr = {
          x: lerp(starX, sx, e),
          y: lerp(starY, sy, e),
          z,
          w,
          h: w * ar,
          str: base * 0.16,
          rot: Math.sin(this.time * 1.1 + i * 1.7) * 0.035 - swing * 0.012 + (1 - e) * 2.5,
          alpha: Math.min(1, appear * 3) * (z > 0 ? 0.55 - 0.3 * (z / p.r) : 1), // dimmer round the back
          appear,
        };
      });
    }

    drawHangingPhoto(ctx, i) {
      const p = this.photos[i];
      const s = p.scr;
      if (!s || s.alpha <= 0) return;
      if (this.focus && this.focus.i === i) return;
      ctx.save();
      ctx.globalAlpha = s.alpha;
      ctx.translate(s.x, s.y);
      ctx.rotate(s.rot);
      ctx.strokeStyle = 'rgba(255, 220, 150, 0.85)';
      ctx.lineWidth = Math.max(1, s.w * 0.015);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, s.str + 2);
      ctx.stroke();
      this.drawPicture(ctx, p, -s.w / 2, s.str, s.w, s.h, this.hover === i);
      this.drawBow(ctx, Math.max(5, Math.max(s.w, s.h) * 0.11));
      ctx.restore();
    }

    /* a small red ribbon bow tied to the branch, where the photo's thread starts */
    drawBow(ctx, r) {
      ctx.fillStyle = '#c8323f';
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.quadraticCurveTo(side * r * 1.3, -r * 0.9, side * r * 1.1, r * 0.1);
        ctx.quadraticCurveTo(side * r * 0.6, r * 0.25, 0, 0);
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(side * r * 0.55, r * 1.1);
        ctx.lineTo(side * r * 0.2, r * 0.95);
        ctx.closePath();
        ctx.fill();
      }
      ctx.fillStyle = '#e04a58';
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.28, 0, TAU);
      ctx.fill();
    }

    /** height / width of the photo (1 for the square placeholder) */
    aspect(p) {
      const iw = p.img.naturalWidth || p.img.width;
      const ih = p.img.naturalHeight || p.img.height;
      return iw && ih ? ih / iw : 1;
    }

    /* just the picture, whole and uncropped, with a soft shadow (and a warm glow on hover) */
    drawPicture(ctx, p, left, top, w, h, glow) {
      ctx.save();
      if (glow) {
        ctx.shadowColor = 'rgba(255, 210, 150, 0.85)';
        ctx.shadowBlur = w * 0.3;
      } else {
        ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
        ctx.shadowBlur = w * 0.12;
        ctx.shadowOffsetY = w * 0.03;
      }
      ctx.fillStyle = '#222';
      ctx.fillRect(left, top, w, h);
      ctx.restore();
      const img = p.img;
      if ((img.naturalWidth || img.width) && (img.naturalHeight || img.height)) ctx.drawImage(img, left, top, w, h);
      if (glow) {
        ctx.strokeStyle = 'rgba(255, 215, 150, 0.9)';
        ctx.lineWidth = Math.max(1.5, w * 0.02);
        ctx.strokeRect(left, top, w, h);
      }
    }

    drawFocus(ctx) {
      const f = this.focus;
      if (!f) return;
      const p = this.photos[f.i];
      const s = p.scr;
      const e = easeInOutCubic(f.t);
      ctx.fillStyle = `rgba(4, 7, 22, ${0.66 * e})`;
      ctx.fillRect(0, 0, this.w, this.h);

      const ar = this.aspect(p);
      const tw = Math.min(this.w * 0.86, 620, (this.h * 0.66) / ar);
      const th = tw * ar;
      const fromX = s.x;
      const fromY = s.y + s.str + s.h / 2;
      const x = lerp(fromX, this.w / 2, e);
      const y = lerp(fromY, this.h / 2 - this.h * 0.05, e);
      const w = lerp(s.w, tw, e);
      const h = lerp(s.h, th, e);
      const rot = lerp(s.rot, -0.025, e) + Math.sin(this.time * 0.9) * 0.008 * e;


      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      this.drawPicture(ctx, p, -w / 2, -h / 2, w, h, false);
      ctx.restore();

      // the caption only appears here, under the opened picture
      if (p.caption && e > 0.6) {
        ctx.globalAlpha = (e - 0.6) / 0.4;
        ctx.fillStyle = '#fff4dc';
        ctx.font = `700 ${Math.round(clamp(tw * 0.075, 20, 34))}px Caveat, "Segoe Print", "Bradley Hand", cursive`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText(p.caption, this.w / 2, y + th / 2 + 14, this.w * 0.9);
        ctx.textBaseline = 'alphabetic';
        ctx.globalAlpha = 1;
      }

      if (e > 0.9) {
        ctx.globalAlpha = (e - 0.9) * 10 * 0.75;
        ctx.fillStyle = '#fff4dc';
        ctx.font = '500 15px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('pinch, make a fist, or tap to put it back', this.w / 2, Math.min(this.h - 18, y + th / 2 + 70));
        ctx.globalAlpha = 1;
      }
    }

    drawSnow(ctx) {
      const snow = this.sprites.white;
      for (const f of this.flakes) {
        if (f.m < 1) {
          const size = f.r * 4.5;
          ctx.globalAlpha = (1 - f.m) * 0.75;
          ctx.drawImage(snow, f.x - size / 2, f.y - size / 2, size, size);
        }
        if (f.m > 0) {
          const size = (f.r * 5 + 8) * (0.4 + 0.6 * f.m);
          ctx.globalAlpha = f.m * 0.9;
          const a = Math.sin(this.time * 1.3 + f.ph) * 0.35;
          ctx.setTransform(this.dpr * Math.cos(a), this.dpr * Math.sin(a), -this.dpr * Math.sin(a), this.dpr * Math.cos(a), f.x * this.dpr, f.y * this.dpr);
          ctx.drawImage(this.heartImg, -size / 2, -size / 2, size, size);
          ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        }
      }
      ctx.globalAlpha = 1;
    }

    drawFx(ctx) {
      if (!this.fx.length && !this.rockets.length) return;
      ctx.globalCompositeOperation = 'lighter';
      for (const p of this.fx) {
        const k = p.life / p.max;
        ctx.globalAlpha = k > 1 ? 1 : k;
        const size = p.size * (0.5 + 0.5 * k);
        ctx.drawImage(p.sprite, p.x - size / 2, p.y - size / 2, size, size);
      }
      ctx.globalAlpha = 1;
      for (const r of this.rockets) {
        ctx.drawImage(this.sprites[r.color], r.x - 7, r.y - 7, 14, 14);
      }
      ctx.globalCompositeOperation = 'source-over';
    }
  }

  window.TreeScene = TreeScene;
})();

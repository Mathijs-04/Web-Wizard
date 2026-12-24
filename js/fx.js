// Fire, smoke, sparks, dust and magic. Everything here ends up in the pixelated
// buffer, except the crumbs, which are flakes of the website itself.
import { pack } from './render.js';
const rnd = (a = 1, b) => b === undefined ? Math.random() * a : a + Math.random() * (b - a);

export class Fx {
  constructor() { this.p = []; this.c = []; this.glows = []; this.calm = false; }
  clear() { this.p.length = 0; this.c.length = 0; this.glows.length = 0; }

  // k: 0 fire blob, 1 smoke, 2 magic, 3 dust, 4 spark, 5 magic spark
  add(k, x, y, vx, vy, s, life, grow = 0, drag = 2, g = 0, amp = 1) {
    if (this.p.length > 1700) this.p.splice(0, 100);
    this.p.push({ k, x, y, vx, vy, s, l: 0, life, grow, drag, g, amp });
  }

  explosion(x, y, R) {
    const n = 12 + R / 9;
    // a lumpy flash rather than a perfect disc
    this.add(0, x, y, 0, 0, R * .5, .15, 60, 0, 0, 1.3);
    for (let i = 0, o = rnd(6); i < 8; i++) {
      const a = o + i * .785 + rnd(-.25, .25), d = R * rnd(.26, .5);
      this.add(0, x + Math.cos(a) * d, y + Math.sin(a) * d, Math.cos(a) * R * 1.4, Math.sin(a) * R * 1.4, R * rnd(.24, .42), rnd(.12, .24), 20, 3, -60, 1.1);
    }
    for (let i = 0; i < n; i++) {
      const a = rnd(6.283), v = rnd(.3, 1) * R * 7.5;
      this.add(0, x + Math.cos(a) * R * .12, y + Math.sin(a) * R * .12, Math.cos(a) * v, Math.sin(a) * v, R * rnd(.2, .42), rnd(.28, .62), -R * .28, 6.5, -190, rnd(.75, 1));
    }
    for (let i = 0; i < n * .8; i++) {
      const a = rnd(6.283), v = rnd(.4, 1) * R * 4.4;
      this.add(1, x, y, Math.cos(a) * v, Math.sin(a) * v - 40, R * rnd(.16, .34), rnd(.7, 1.7), R * .24, 3.4, -130, rnd(.5, .9));
    }
    for (let i = 0; i < 16 + R / 4; i++) {
      const a = rnd(6.283), v = rnd(200, 900) * Math.sqrt(R / 90);
      this.add(4, x, y, Math.cos(a) * v, Math.sin(a) * v - 160, rnd(1.5, 3.4), rnd(.35, 1.1), 0, 1.3, 900);
    }
    this.glows.push({ x, y, r: R * 3.6, l: 0, life: .5, a: .62 });
  }
  trail(x, y, vx, vy, s) {
    this.add(0, x + rnd(-2, 2), y + rnd(-2, 2), -vx * .06 + rnd(-24, 24), -vy * .06 + rnd(-24, 24), s, rnd(.16, .34), -s * 2.2, 2, -60, .9);
    if (Math.random() < .4) this.add(1, x, y, rnd(-20, 20), rnd(-30, 0), s * .8, rnd(.3, .7), 14, 2, -60, .45);
    if (Math.random() < .35) this.add(4, x, y, rnd(-90, 90) - vx * .1, rnd(-90, 90) - vy * .1, 2, rnd(.2, .5), 0, 1, 500);
  }
  flame(x, y, s = 1) { this.add(0, x + rnd(-4, 4), y, rnd(-10, 10), rnd(-70, -30), rnd(5, 10) * s, rnd(.25, .55), -10, 1, -60, rnd(.6, .9)); }
  sparkle(x, y, n = 6, v = 90) {
    for (let i = 0; i < n; i++) { const a = rnd(6.283), q = rnd(v); this.add(5, x + rnd(-6, 6), y + rnd(-6, 6), Math.cos(a) * q, Math.sin(a) * q, rnd(1.5, 3.2), rnd(.3, .9), 0, 2, 60); }
  }
  poof(x, y) {
    for (let i = 0; i < 14; i++) { const a = rnd(6.283), v = rnd(40, 200); this.add(2, x, y, Math.cos(a) * v, Math.sin(a) * v, rnd(7, 16), rnd(.25, .55), -14, 4, -40, .9); }
    this.sparkle(x, y, 16, 260);
  }
  dust(x, y, n, spread) {
    for (let i = 0; i < n; i++) this.add(3, x + rnd(-spread, spread) * .6, y + rnd(-4, 4), rnd(-130, 130), rnd(-60, -5), rnd(10, 26), rnd(.4, 1.1), 26, 3.2, -14, rnd(.35, .6));
  }
  crumbs(x, y, color, n, v, ix, iy) {
    const base = Math.atan2(y - iy, x - ix) || 0;
    for (let i = 0; i < n; i++) {
      if (this.c.length > 900) this.c.shift();
      const a = base + rnd(-1.1, 1.1), q = rnd(.25, 1) * v, k = rnd(.82, 1.06);
      this.c.push({ x: x + rnd(-6, 6), y: y + rnd(-6, 6), vx: Math.cos(a) * q, vy: Math.sin(a) * q - rnd(120), a: rnd(6), w: rnd(-16, 16), s: rnd(1.2, 3.8), l: 0, life: rnd(.7, 1.9), col: pack(Math.min(1, color[0] * k), Math.min(1, color[1] * k), Math.min(1, color[2] * k), 1) });
    }
  }

  update(dt) {
    let o = 0;
    const p = this.p;
    for (let i = 0; i < p.length; i++) {
      const q = p[i];
      if ((q.l += dt) >= q.life) continue;
      const d = Math.exp(-q.drag * dt);
      q.vx *= d; q.vy = q.vy * d + q.g * dt;
      q.x += q.vx * dt; q.y += q.vy * dt; q.s += q.grow * dt;
      if (q.s > .5) p[o++] = q;
    }
    p.length = o;
    o = 0;
    const c = this.c;
    for (let i = 0; i < c.length; i++) {
      const q = c[i];
      if ((q.l += dt) >= q.life) continue;
      q.vy += 1500 * dt; q.vx *= 1 - .8 * dt;
      q.x += q.vx * dt; q.y += q.vy * dt; q.a += q.w * dt;
      c[o++] = q;
    }
    c.length = o;
    for (const g of this.glows) g.l += dt;
    this.glows = this.glows.filter(g => g.l < g.life);
  }

  drawCrumbs(r, top, bottom) {
    for (const q of this.c) if (q.y > top && q.y < bottom) r.chip(q.x, q.y, q.s * Math.min(1, (q.life - q.l) * 4), q.a, q.col);
    for (const g of this.glows) {
      const f = 1 - g.l / g.life, a = g.a * f * f * (this.calm ? .4 : 1);
      r.glow(g.x, g.y, g.r, pack(1, .52, .12, a));
    }
  }
  drawMagic(r, top, bottom) {
    for (const q of this.p) {
      if (q.y < top - 100 || q.y > bottom + 100) continue;
      const t = q.l / q.life, f = 1 - t;
      if (q.k === 0) r.splat(q.x, q.y, q.s, q.amp * Math.pow(f, .7), 0, 0, 0);
      else if (q.k === 1) r.splat(q.x, q.y, q.s, 0, q.amp * f * Math.min(1, t * 8), 0, 0);
      else if (q.k === 2) r.splat(q.x, q.y, q.s, 0, 0, q.amp * f, 0);
      else if (q.k === 3) r.splat(q.x, q.y, q.s, 0, 0, 0, q.amp * f * Math.min(1, t * 8));
      else if (q.k === 4) { const h = .35 + f * .65; r.splat(q.x, q.y, q.s, h, 0, 0, 0, true); r.splat(q.x - q.vx * .014, q.y - q.vy * .014, q.s * .7, h * .6, 0, 0, 0, true); }
      else r.splat(q.x, q.y, q.s * (.5 + f), 0, 0, .25 + f * .75, 0, true);
    }
  }
}

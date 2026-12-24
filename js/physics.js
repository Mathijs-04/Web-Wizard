// A small rigid body engine: convex polygons, SAT + clipping, sequential
// impulses with warm starting, a uniform grid, sleeping and pin joints.
// Units are CSS pixels and seconds; y points down, as on any web page.

let ID = 1;
const CELL = 72, SLOP = 0.5, BETA = 0.22, MAXV = 2600;

export class Shape {
  constructor(body, pts, ref) {
    const n = pts.length / 2;
    this.id = ID++;
    this.body = body;
    this.ref = ref || null;           // the cell or glyph this shape stands for
    this.n = n;
    this.lx = new Float64Array(n); this.ly = new Float64Array(n);
    this.wx = new Float64Array(n); this.wy = new Float64Array(n);
    this.nx = new Float64Array(n); this.ny = new Float64Array(n);
    for (let i = 0; i < n; i++) { this.lx[i] = pts[i * 2] - body.rx; this.ly[i] = pts[i * 2 + 1] - body.ry; }
    this.x0 = this.y0 = this.x1 = this.y1 = 0;
    this.stamp = 0;
    this.gx0 = -1; this.gy0 = 0; this.gx1 = 0; this.gy1 = 0;
  }
  sync() {
    const { x, y, c, s } = this.body, n = this.n, { lx, ly, wx, wy, nx, ny } = this;
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (let i = 0; i < n; i++) {
      const px = x + lx[i] * c - ly[i] * s, py = y + lx[i] * s + ly[i] * c;
      wx[i] = px; wy[i] = py;
      if (px < x0) x0 = px; if (px > x1) x1 = px;
      if (py < y0) y0 = py; if (py > y1) y1 = py;
    }
    for (let i = 0; i < n; i++) {
      const j = i + 1 === n ? 0 : i + 1;
      const ex = wx[j] - wx[i], ey = wy[j] - wy[i], l = Math.sqrt(ex * ex + ey * ey) || 1;
      nx[i] = ey / l; ny[i] = -ex / l;
    }
    this.x0 = x0; this.y0 = y0; this.x1 = x1; this.y1 = y1;
  }
}

export class Body {
  // (rx, ry) is the centre of mass in REST space, i.e. where the pixels were on
  // the intact page. world = pos + R(angle) * (rest - (rx, ry)).
  constructor(rx, ry) {
    this.id = ID++;
    this.rx = rx; this.ry = ry;
    this.x = this.px = rx; this.y = this.py = ry;
    this.a = this.pa = 0; this.c = 1; this.s = 0;
    this.vx = this.vy = this.w = 0;
    this.qx = this.qy = this.qw = 0; // nudges that undo overlap, forgotten every step
    this.im = this.ii = 0; this.m = 0;
    this.shapes = [];
    this.fixed = true; this.asleep = false; this.alive = true;
    this.hx = rx; this.hy = ry; this.ha = 0; // where it was when it last really moved
    this.still = 0; this.lazy = 0; this.touching = 0; this.age = 0;
    this.friction = .55; this.bounce = .12; this.spin = .6;
    this.rad = 10;
    this.skip = null;       // panels this body may fall in front of
    this.ghost = 0;         // seconds during which it ignores other debris
    this.joint = null;
    this.tag = null;        // owner object
    this.x0 = this.y0 = this.x1 = this.y1 = 0;
  }
  rot(a) { this.a = a; this.c = Math.cos(a); this.s = Math.sin(a); }
  toRest(x, y) {
    const dx = x - this.x, dy = y - this.y;
    return [this.rx + dx * this.c + dy * this.s, this.ry - dx * this.s + dy * this.c];
  }
  toWorld(x, y) {
    const dx = x - this.rx, dy = y - this.ry;
    return [this.x + dx * this.c - dy * this.s, this.y + dx * this.s + dy * this.c];
  }
  bounds() {
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const s of this.shapes) {
      if (s.x0 < x0) x0 = s.x0; if (s.x1 > x1) x1 = s.x1;
      if (s.y0 < y0) y0 = s.y0; if (s.y1 > y1) y1 = s.y1;
    }
    this.x0 = x0; this.y0 = y0; this.x1 = x1; this.y1 = y1;
  }
  // Mass from the shapes. Heavier things are compressed towards lighter ones so
  // that a slab landing on a letter does not make the solver cry.
  weigh(density) {
    let A = 0, I = 0, rad = 0;
    for (const sh of this.shapes) {
      const { lx, ly, n } = sh;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n, k = lx[i] * ly[j] - lx[j] * ly[i];
        A += k / 2;
        I += k * (lx[i] * lx[i] + lx[i] * lx[j] + lx[j] * lx[j] + ly[i] * ly[i] + ly[i] * ly[j] + ly[j] * ly[j]) / 12;
        rad = Math.max(rad, Math.hypot(lx[i], ly[i]));
      }
    }
    A = Math.max(A, 20);
    this.area = A;
    this.m = Math.pow(A, .72) * density;
    this.im = 1 / this.m;
    this.ii = 1 / Math.max(this.m * (Math.abs(I) / A), this.m * 6);
    this.rad = Math.max(rad, 3);
    this.fixed = false;
  }
}

class Contact {
  constructor() { this.x = this.y = this.sep = 0; this.id = -1; this.pn = this.pt = this.pq = 0; this.mn = this.mt = 0; this.bias = 0; this.rest = 0; this.ax = this.ay = this.bx = this.by = 0; }
}
class Arbiter {
  constructor(a, b, key) {
    this.a = a; this.b = b; this.key = key;
    this.A = a.body; this.B = b.body;
    this.n = 0; this.c0 = new Contact(); this.c1 = new Contact();
    this.nx = 0; this.ny = 0; this.mu = 0; this.stamp = 0; this.ignored = false; this.fresh = true;
  }
}

// ---- narrow phase -----------------------------------------------------------
let mEdge = 0;
function maxSep(A, B) {
  let best = -1e9;
  const { wx, wy, nx, ny, n } = A, bx = B.wx, by = B.wy, m = B.n;
  for (let i = 0; i < n; i++) {
    const ux = nx[i], uy = ny[i], d = ux * wx[i] + uy * wy[i];
    let lo = 1e9;
    for (let j = 0; j < m; j++) { const v = ux * bx[j] + uy * by[j]; if (v < lo) lo = v; }
    const s = lo - d;
    if (s > best) { best = s; mEdge = i; if (s > 0) return s; }
  }
  return best;
}
const H = { n: 0, nx: 0, ny: 0, depth: 0, x: [0, 0], y: [0, 0], s: [0, 0], id: [0, 0] };
function collide(A, B) {
  H.n = 0;
  const sa = maxSep(A, B); if (sa > 0) return 0;
  const ea = mEdge;
  const sb = maxSep(B, A); if (sb > 0) return 0;
  const eb = mEdge;
  const flip = sb > sa + 0.25;
  const R = flip ? B : A, I = flip ? A : B, e = flip ? eb : ea;
  const nx = R.nx[e], ny = R.ny[e];
  let k = 0, lo = 1e9;
  for (let i = 0; i < I.n; i++) { const d = I.nx[i] * nx + I.ny[i] * ny; if (d < lo) { lo = d; k = i; } }
  const k2 = k + 1 === I.n ? 0 : k + 1, e2 = e + 1 === R.n ? 0 : e + 1;
  let ax = I.wx[k], ay = I.wy[k], bx = I.wx[k2], by = I.wy[k2];
  const tx = -ny, ty = nx; // along the reference edge, v[e] -> v[e2]
  const lo1 = tx * R.wx[e] + ty * R.wy[e], hi1 = tx * R.wx[e2] + ty * R.wy[e2];
  let da = tx * ax + ty * ay, db = tx * bx + ty * by;
  const mn = Math.min(lo1, hi1), mx = Math.max(lo1, hi1);
  const cut = (lim, sign) => {
    const ua = (da - lim) * sign, ub = (db - lim) * sign;
    if (ua > 0 && ub > 0) return false;
    if (ua > 0) { const t = ua / (ua - ub); ax += (bx - ax) * t; ay += (by - ay) * t; da = lim; }
    else if (ub > 0) { const t = ub / (ub - ua); bx += (ax - bx) * t; by += (ay - by) * t; db = lim; }
    return true;
  };
  if (!cut(mx, 1) || !cut(mn, -1)) return 0;
  const off = nx * R.wx[e] + ny * R.wy[e];
  const s0 = nx * ax + ny * ay - off, s1 = nx * bx + ny * by - off;
  const base = (flip ? 4096 : 0) + e * 256 + k * 8;
  if (s0 <= 0) { H.x[0] = ax; H.y[0] = ay; H.s[0] = s0; H.id[0] = base; H.n = 1; }
  if (s1 <= 0) { const q = H.n; H.x[q] = bx; H.y[q] = by; H.s[q] = s1; H.id[q] = base + 1; H.n = q + 1; }
  H.nx = flip ? -nx : nx; H.ny = flip ? -ny : ny;
  H.depth = -Math.max(sa, sb);
  return H.n;
}

// ---- world ------------------------------------------------------------------
export class Physics {
  constructor() {
    this.g = 1750;
    this.onHit = null;
    this.reset(100, 100);
  }
  reset(W, Hh) {
    this.W = W; this.H = Hh;
    this.cols = Math.ceil(W / CELL) + 1; this.rows = Math.ceil(Hh / CELL) + 1;
    const n = this.cols * this.rows;
    this.rest = Array.from({ length: n }, () => []);  // static + sleeping
    this.move = Array.from({ length: n }, () => []);  // awake, refilled every step
    this.used = [];
    this.awake = []; this.bodies = new Set();
    this.arbs = new Map(); this.active = []; this.ignore = new Map();
    this.stamp = 1; this.q = 1; this.time = 0;
    this.joints = [];
  }

  // grid
  span(s) {
    const c = this.cols - 1, r = this.rows - 1;
    s.gx0 = Math.max(0, Math.min(c, s.x0 / CELL | 0)); s.gx1 = Math.max(0, Math.min(c, s.x1 / CELL | 0));
    s.gy0 = Math.max(0, Math.min(r, s.y0 / CELL | 0)); s.gy1 = Math.max(0, Math.min(r, s.y1 / CELL | 0));
  }
  park(s) {
    this.span(s);
    for (let y = s.gy0; y <= s.gy1; y++) for (let x = s.gx0; x <= s.gx1; x++) this.rest[y * this.cols + x].push(s);
    s.parked = true;
  }
  unpark(s) {
    if (!s.parked) return;
    for (let y = s.gy0; y <= s.gy1; y++) for (let x = s.gx0; x <= s.gx1; x++) {
      const b = this.rest[y * this.cols + x], i = b.indexOf(s);
      if (i >= 0) { b[i] = b[b.length - 1]; b.pop(); }
    }
    s.parked = false;
  }

  add(b, asleep = false) {
    this.bodies.add(b);
    for (const s of b.shapes) s.sync();
    b.bounds();
    b.px = b.x; b.py = b.y; b.pa = b.a;
    b.asleep = asleep;
    if (b.fixed || asleep) for (const s of b.shapes) this.park(s);
    else this.awake.push(b);
  }
  addShape(b, s) { b.shapes.push(s); s.sync(); this.park(s); }
  removeShape(s) {
    this.unpark(s);
    const a = s.body.shapes, i = a.indexOf(s);
    if (i >= 0) a.splice(i, 1);
    this.rouse(s.x0 - 3, s.y0 - 4, s.x1 + 3, s.y1 + 3);
  }
  remove(b) {
    if (!b.alive) return;
    b.alive = false;
    this.bodies.delete(b);
    if (b.joint) this.unpin(b);
    for (const s of b.shapes) this.unpark(s);
    if (b.fixed || b.asleep) this.rouse(b.x0 - 3, b.y0 - 4, b.x1 + 3, b.y1 + 3);
    else { const i = this.awake.indexOf(b); if (i >= 0) this.awake.splice(i, 1); }
  }
  wake(b) {
    if (b.fixed) return;
    b.still = b.lazy = 0;
    if (!b.asleep) return;
    b.asleep = false;
    for (const s of b.shapes) this.unpark(s);
    this.awake.push(b);
    if (this.onWake) this.onWake(b);
  }
  rouse(x0, y0, x1, y1) {
    const list = [];
    this.query(x0, y0, x1, y1, s => { if (s.body.asleep && !list.includes(s.body)) list.push(s.body); });
    for (const b of list) this.wake(b);
  }
  // visits every shape whose box overlaps the given box, once
  query(x0, y0, x1, y1, fn) {
    const q = ++this.q, c = this.cols - 1, r = this.rows - 1;
    const a = Math.max(0, Math.min(c, x0 / CELL | 0)), b = Math.max(0, Math.min(c, x1 / CELL | 0));
    const d = Math.max(0, Math.min(r, y0 / CELL | 0)), e = Math.max(0, Math.min(r, y1 / CELL | 0));
    for (let y = d; y <= e; y++) for (let x = a; x <= b; x++) {
      const list = this.rest[y * this.cols + x];
      for (let i = 0; i < list.length; i++) {
        const s = list[i];
        if (s.stamp === q) continue; s.stamp = q;
        if (s.x1 >= x0 && s.x0 <= x1 && s.y1 >= y0 && s.y0 <= y1) fn(s);
      }
    }
    for (const bd of this.awake) {
      if (bd.x1 < x0 || bd.x0 > x1 || bd.y1 < y0 || bd.y0 > y1) continue;
      for (const s of bd.shapes) if (s.x1 >= x0 && s.x0 <= x1 && s.y1 >= y0 && s.y0 <= y1) fn(s);
    }
  }

  // Pin a body to a fixed point on the page: the last nail of a shelf.
  pin(b, x, y, life) {
    const dx = x - b.x, dy = y - b.y;
    b.joint = { b, x, y, lx: dx * b.c + dy * b.s, ly: -dx * b.s + dy * b.c, life, jx: 0, jy: 0 };
    this.joints.push(b.joint);
  }
  unpin(b) {
    const i = this.joints.indexOf(b.joint);
    if (i >= 0) this.joints.splice(i, 1);
    b.joint = null; b.unpinned = true;
    this.wake(b);
  }

  pair(a, b, dt) {
    const A = a.body, B = b.body;
    if (A === B) return;
    if (!B.fixed && (A.ghost > 0 || B.ghost > 0)) return;
    if (B.fixed && A.skip && B.tag && A.skip.includes(B.tag)) return;
    if (A.fixed && B.skip && A.tag && B.skip.includes(A.tag)) return;
    if (!collide(a, b)) return;
    const key = a.id < b.id ? a.id * 16777216 + b.id : b.id * 16777216 + a.id;
    let arb = this.arbs.get(key);
    if (!arb) {
      arb = new Arbiter(a, b, key);
      const pk = A.id < B.id ? A.id * 16777216 + B.id : B.id * 16777216 + A.id;
      // Debris that is born overlapping something falls in front of it.
      const rel = Math.abs((B.vx - A.vx) * H.nx + (B.vy - A.vy) * H.ny) + Math.abs(A.w) * A.rad * .5;
      if ((this.ignore.get(pk) || -9) >= this.stamp - 2 || H.depth > 3.5 + rel * dt * 1.7) arb.ignored = true;
      arb.pk = pk;
      this.arbs.set(key, arb);
    } else if (arb.a !== a) { H.nx = -H.nx; H.ny = -H.ny; }
    arb.stamp = this.stamp;
    if (arb.ignored) { this.ignore.set(arb.pk, this.stamp); this.active.push(arb); return; }
    // keep impulses of contacts that persist
    const { c0, c1 } = arb, on = arb.n;
    const i0 = on > 0 ? c0.id : -1, n0 = c0.pn, t0 = c0.pt, i1 = on > 1 ? c1.id : -1, n1 = c1.pn, t1 = c1.pt;
    for (let q = 0; q < H.n; q++) {
      const c = q ? c1 : c0, id = H.id[q];
      c.x = H.x[q]; c.y = H.y[q]; c.sep = H.s[q]; c.id = id;
      if (id === i0) { c.pn = n0; c.pt = t0; } else if (id === i1) { c.pn = n1; c.pt = t1; } else { c.pn = 0; c.pt = 0; }
      c.rest = 0;
    }
    arb.n = H.n; arb.nx = H.nx; arb.ny = H.ny;
    arb.mu = Math.sqrt(A.friction * B.friction);
    this.active.push(arb);
  }

  step(dt) {
    this.stamp++; this.time += dt;
    const { awake, move, used, cols, g } = this, stamp = this.stamp;
    for (let i = 0; i < used.length; i++) used[i].length = 0;
    used.length = 0;

    for (let i = 0; i < awake.length; i++) {
      const b = awake[i];
      b.px = b.x; b.py = b.y; b.pa = b.a;
      b.vy += g * dt;
      b.w *= 1 - b.spin * dt;
      b.age += dt; b.touching = 0;
      b.qx = b.qy = b.qw = 0;
      if (b.ghost > 0) b.ghost -= dt;
      for (let k = 0; k < b.shapes.length; k++) {
        const s = b.shapes[k];
        s.sync(); this.span(s);
        for (let y = s.gy0; y <= s.gy1; y++) for (let x = s.gx0; x <= s.gx1; x++) {
          const l = move[y * cols + x];
          if (!l.length) used.push(l);
          l.push(s);
        }
      }
      b.bounds();
      if (b.skip) {
        const keep = b.skip.filter(p => b.x1 > p.x + 1 && b.x0 < p.x + p.w - 1 && b.y1 > p.y + 1 && b.y0 < p.y + p.h - 1);
        b.skip = keep.length ? keep : null;
      }
    }

    // pairs
    const prev = this.active; this.active = [];
    const n = awake.length;
    for (let i = 0; i < n; i++) {
      const b = awake[i];
      for (let k = 0; k < b.shapes.length; k++) {
        const s = b.shapes[k], q = ++this.q;
        s.stamp = q;
        for (let y = s.gy0; y <= s.gy1; y++) for (let x = s.gx0; x <= s.gx1; x++) {
          const at = y * cols + x;
          let l = this.rest[at];
          for (let j = 0; j < l.length; j++) {
            const o = l[j];
            if (o.stamp === q) continue; o.stamp = q;
            if (o.x1 < s.x0 || o.x0 > s.x1 || o.y1 < s.y0 || o.y0 > s.y1) continue;
            this.pair(s, o, dt);
          }
          l = move[at];
          for (let j = 0; j < l.length; j++) {
            const o = l[j];
            if (o.stamp === q) continue; o.stamp = q;
            if (o.id <= s.id || o.x1 < s.x0 || o.x0 > s.x1 || o.y1 < s.y0 || o.y0 > s.y1) continue;
            this.pair(s, o, dt);
          }
        }
      }
    }
    // contacts that ended: whatever slept there has lost its support
    for (let i = 0; i < prev.length; i++) {
      const a = prev[i];
      if (a.stamp === stamp) continue;
      const A = a.A, B = a.B;
      if (A.alive && B.alive && (A.asleep || A.fixed) && (B.asleep || B.fixed)) continue;
      this.arbs.delete(a.key);
      if (a.ignored) continue;
      // the normal points from A to B, so a negative y means B rested on A
      if (A.alive && A.asleep && (a.ny > .3 || !B.alive)) this.wake(A);
      if (B.alive && B.asleep && (a.ny < -.3 || !A.alive)) this.wake(B);
    }
    if (this.ignore.size > 4000) this.ignore.clear();

    // prepare
    const act = this.active, inv = 1 / dt;
    for (let i = 0; i < act.length; i++) {
      const a = act[i];
      if (a.ignored) continue;
      const { A, B, nx, ny } = a;
      const ima = A.asleep ? 0 : A.im, imb = B.asleep ? 0 : B.im, iia = A.asleep ? 0 : A.ii, iib = B.asleep ? 0 : B.ii;
      A.touching++; B.touching++;
      const tx = -ny, ty = nx;
      let hit = 0;
      a.jolt = 0;
      for (let q = 0; q < a.n; q++) {
        const c = q ? a.c1 : a.c0;
        const ax = c.ax = c.x - A.x, ay = c.ay = c.y - A.y, bx = c.bx = c.x - B.x, by = c.by = c.y - B.y;
        const an = ax * ny - ay * nx, bn = bx * ny - by * nx, at = ax * ty - ay * tx, bt = bx * ty - by * tx;
        c.mn = 1 / (ima + imb + iia * an * an + iib * bn * bn || 1);
        c.mt = 1 / (ima + imb + iia * at * at + iib * bt * bt || 1);
        c.bias = Math.min(260, BETA * inv * Math.max(0, -c.sep - SLOP)); c.pq = 0;
        const dvx = B.vx - B.w * by - A.vx + A.w * ay, dvy = B.vy + B.w * bx - A.vy - A.w * ax;
        const vn = dvx * nx + dvy * ny;
        if (-vn > a.jolt) a.jolt = -vn;
        if (vn < -90) { c.rest = -vn * Math.max(A.bounce, B.bounce); if (a.fresh && -vn > hit) hit = -vn; }
      }
      if (hit > 0 && this.onHit) this.onHit(a, hit);
      if (a.n) a.fresh = false;
    }
    // Warm start only once every impact speed is known: stored impulses would
    // otherwise pass for collisions, and wake and bounce the whole pile.
    for (let i = 0; i < act.length; i++) {
      const a = act[i];
      if (a.ignored) continue;
      const { A, B, nx, ny } = a, tx = -ny, ty = nx;
      const ima = A.asleep ? 0 : A.im, imb = B.asleep ? 0 : B.im, iia = A.asleep ? 0 : A.ii, iib = B.asleep ? 0 : B.ii;
      for (let q = 0; q < a.n; q++) {
        const c = q ? a.c1 : a.c0, { ax, ay, bx, by } = c;
        const px = nx * c.pn + tx * c.pt, py = ny * c.pn + ty * c.pt;
        A.vx -= px * ima; A.vy -= py * ima; A.w -= iia * (ax * py - ay * px);
        B.vx += px * imb; B.vy += py * imb; B.w += iib * (bx * py - by * px);
      }
    }
    for (const j of this.joints) {
      const b = j.b;
      if (b.asleep) continue;
      b.vx += j.jx * b.im; b.vy += j.jy * b.im;
      const rx = j.lx * b.c - j.ly * b.s, ry = j.lx * b.s + j.ly * b.c;
      b.w += b.ii * (rx * j.jy - ry * j.jx);
      b.w *= 1 - .9 * dt;
    }

    // solve
    const its = act.length > 1400 ? 5 : 8;
    for (let it = 0; it < its; it++) {
      for (let i = 0; i < act.length; i++) {
        const a = act[i];
        if (a.ignored) continue;
        const { A, B, nx, ny, mu } = a;
        const ima = A.asleep ? 0 : A.im, imb = B.asleep ? 0 : B.im, iia = A.asleep ? 0 : A.ii, iib = B.asleep ? 0 : B.ii;
        const tx = -ny, ty = nx;
        for (let q = 0; q < a.n; q++) {
          const c = q ? a.c1 : a.c0, { ax, ay, bx, by } = c;
          let dvx = B.vx - B.w * by - A.vx + A.w * ay, dvy = B.vy + B.w * bx - A.vy - A.w * ax;
          let j = c.mn * (-(dvx * nx + dvy * ny) + c.rest);
          const p0 = c.pn; c.pn = Math.max(0, p0 + j); j = c.pn - p0;
          let px = nx * j, py = ny * j;
          A.vx -= px * ima; A.vy -= py * ima; A.w -= iia * (ax * py - ay * px);
          B.vx += px * imb; B.vy += py * imb; B.w += iib * (bx * py - by * px);
          dvx = B.vx - B.w * by - A.vx + A.w * ay; dvy = B.vy + B.w * bx - A.vy - A.w * ax;
          j = -c.mt * (dvx * tx + dvy * ty);
          const lim = mu * c.pn, t0 = c.pt;
          c.pt = Math.max(-lim, Math.min(lim, t0 + j)); j = c.pt - t0;
          px = tx * j; py = ty * j;
          A.vx -= px * ima; A.vy -= py * ima; A.w -= iia * (ax * py - ay * px);
          B.vx += px * imb; B.vy += py * imb; B.w += iib * (bx * py - by * px);
        }
      }
      for (const j of this.joints) {
        const b = j.b;
        if (b.asleep) continue;
        const rx = j.lx * b.c - j.ly * b.s, ry = j.lx * b.s + j.ly * b.c;
        const ex = b.x + rx - j.x, ey = b.y + ry - j.y;
        const vx = b.vx - b.w * ry + ex * .2 * inv, vy = b.vy + b.w * rx + ey * .2 * inv;
        const k11 = b.im + b.ii * ry * ry, k12 = -b.ii * rx * ry, k22 = b.im + b.ii * rx * rx;
        const det = 1 / (k11 * k22 - k12 * k12);
        const jx = -det * (k22 * vx - k12 * vy), jy = -det * (k11 * vy - k12 * vx);
        j.jx += jx; j.jy += jy;
        b.vx += jx * b.im; b.vy += jy * b.im; b.w += b.ii * (rx * jy - ry * jx);
      }
    }

    // Push overlapping things apart. This works on separate pseudo velocities
    // that move bodies but never add speed, or jammed rubble would boil.
    for (let it = 0; it < 4; it++) {
      for (let i = 0; i < act.length; i++) {
        const a = act[i];
        if (a.ignored) continue;
        const { A, B, nx, ny } = a;
        const ima = A.asleep ? 0 : A.im, imb = B.asleep ? 0 : B.im, iia = A.asleep ? 0 : A.ii, iib = B.asleep ? 0 : B.ii;
        for (let q = 0; q < a.n; q++) {
          const c = q ? a.c1 : a.c0;
          if (!c.bias) continue;
          const { ax, ay, bx, by } = c;
          const dx = B.qx - B.qw * by - A.qx + A.qw * ay, dy = B.qy + B.qw * bx - A.qy - A.qw * ax;
          let j = c.mn * (c.bias - dx * nx - dy * ny);
          const p0 = c.pq; c.pq = Math.max(0, p0 + j); j = c.pq - p0;
          const px = nx * j, py = ny * j;
          A.qx -= px * ima; A.qy -= py * ima; A.qw -= iia * (ax * py - ay * px);
          B.qx += px * imb; B.qy += py * imb; B.qw += iib * (bx * py - by * px);
        }
      }
    }

    // wake sleepers that were really hit
    for (let i = 0; i < act.length; i++) {
      const a = act[i];
      if (a.ignored) continue;
      const S = a.A.asleep ? a.A : a.B.asleep ? a.B : null;
      if (!S) continue;
      const O = S === a.A ? a.B : a.A;
      if (a.jolt > 65 && a.jolt * O.m > S.m * 45) this.wake(S);
    }

    // integrate, sleep
    let out = 0;
    for (let i = 0; i < awake.length; i++) {
      const b = awake[i];
      const v2 = b.vx * b.vx + b.vy * b.vy;
      if (v2 > MAXV * MAXV) { const k = MAXV / Math.sqrt(v2); b.vx *= k; b.vy *= k; }
      if (b.w > 28) b.w = 28; else if (b.w < -28) b.w = -28;
      b.x += (b.vx + b.qx) * dt; b.y += (b.vy + b.qy) * dt;
      b.rot(b.a + (b.w + b.qw) * dt);
      // Piles always jitter a little, so judge by distance travelled, not speed.
      if (!b.touching || b.joint || Math.abs(b.x - b.hx) + Math.abs(b.y - b.hy) > 1.6 || Math.abs(b.a - b.ha) * b.rad > 2.2) {
        b.hx = b.x; b.hy = b.y; b.ha = b.a; b.still = 0;
      } else b.still += dt;
      // rubble is viscous: slow things wedged between others lose their speed
      if (b.touching > 2 && !b.joint) {
        const slowly = v2 < 1600 && Math.abs(b.w) * b.rad < 50, k = slowly ? 1 - Math.min(.5, 9 * dt) : 1 - .8 * dt;
        b.vx *= k; b.vy *= k; b.w *= k;
      }
      // Slow for a second is good enough too: whatever locks in becomes solid
      // ground for the pieces above it, which keeps tall piles from boiling.
      const spd = v2 + (b.w * b.rad) ** 2;
      if (b.touching && !b.joint && spd < 500) b.lazy += dt; else if (spd > 1400 || !b.touching) b.lazy = 0;
      if (b.still > .45 || b.lazy > .85) {
        b.asleep = true; b.vx = b.vy = b.w = 0; b.slept = this.time;
        b.px = b.x; b.py = b.y; b.pa = b.a;
        for (const s of b.shapes) { s.sync(); this.park(s); }
        b.bounds();
      } else awake[out++] = b;
    }
    awake.length = out;
  }

  // Highest surface under the feet between two heights: used by the wizard.
  ledge(x0, x1, top, bottom, filter) {
    let best = null, by = bottom + 0.001;
    this.query(x0, top - 2, x1, bottom + 2, s => {
      if (!filter(s)) return;
      const { wx, wy, ny, n } = s;
      for (let i = 0; i < n; i++) {
        if (ny[i] > -.4) continue;
        const j = i + 1 === n ? 0 : i + 1;
        const a = Math.max(x0, Math.min(wx[i], wx[j])), b = Math.min(x1, Math.max(wx[i], wx[j]));
        if (a > b) continue;
        const k = (wy[j] - wy[i]) / (wx[j] - wx[i] || 1);
        const y = Math.min(wy[i] + (a - wx[i]) * k, wy[i] + (b - wx[i]) * k);
        if (y >= top && y < by) { by = y; best = s; }
      }
    });
    return best ? { y: by, s: best } : null;
  }
}

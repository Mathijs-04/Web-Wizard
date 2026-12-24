// The destruction system.
//
// Every element is a panel made of convex cells. At first a panel is a single
// cell; a blast splits only the cells it touches, using one Voronoi pattern for
// everything in range, so cracks run through a card and the wall behind it.
// Panels hang from anchors (nails, uprights, the section they sit on). After any
// damage we look at which connected pieces still have an anchor:
//   enough anchors  stays up
//   one anchor      swings from it until it lets go
//   none            falls, carrying the text and buttons that are attached to it
import { Physics, Body, Shape } from './physics.js';
import { rectPoly, measure, clip, contains, distTo, shared, voronoi, hull, NEW } from './geometry.js';
import { pack } from './render.js';

const rnd = (a = 1, b) => b === undefined ? Math.random() * a : a + Math.random() * (b - a);
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;

// density, friction, bounce, breaks: impact speed that shatters it
const MATS = {
  wall:    { d: .55, fr: .7, bo: .04, breaks: 430, sound: 'thud' },
  card:    { d: .8, fr: .6, bo: .08, breaks: 620, sound: 'thud' },
  wood:    { d: 1, fr: .55, bo: .12, breaks: 980, sound: 'wood' },
  steel:   { d: 1.9, fr: .5, bo: .1, breaks: 1e9, sound: 'steel' },
  paper:   { d: .8, fr: .65, bo: .08, breaks: 1e9, sound: 'thud' },
  ceramic: { d: .8, fr: .5, bo: .12, breaks: 330, sound: 'ceramic' },
  glass:   { d: .7, fr: .45, bo: .1, breaks: 360, sound: 'ceramic' },
  letter:  { d: 1.1, fr: .6, bo: .14, breaks: 1650, sound: 'wood' },
};
const MAX_DEBRIS = 720;
// A cell cut off at a horizontal line, so that the shadow of a wall does not
// spill over the section below.
const hem = (c, y) => {
  let low = -1e9;
  for (let i = 1; i < c.poly.length; i += 3) if (c.poly[i] > low) low = c.poly[i];
  if (low <= y) return c;
  const poly = clip(c.poly, 0, 1, y, 0), n = poly.length / 3;
  if (n < 3) return null;
  let cx = 0, cy = 0;
  for (let i = 0; i < poly.length; i += 3) { cx += poly[i] / n; cy += poly[i + 1] / n; }
  return { poly, cx, cy, panel: c.panel, burn: null };
};
const WHITE = pack(1, 1, 1, 1);

let CID = 1;
class Cell {
  constructor(p, poly, m) {
    this.id = CID++;
    this.panel = p; this.poly = poly;
    this.a = m.a; this.cx = m.cx; this.cy = m.cy;
    this.x0 = m.x0; this.y0 = m.y0; this.x1 = m.x1; this.y1 = m.y1;
    this.nb = new Set();
    this.body = null; this.decal = false; this.shape = null;
    this.glyphs = null;
    this.burns = null; this.burn = null;
    this.hull = null;
  }
}

export class World {
  constructor(fx, audio) {
    this.fx = fx; this.audio = audio;
    this.phys = new Physics();
    this.phys.onHit = (a, v) => this.hits.push({ A: a.A, B: a.B, a: a.a, b: a.b, v, x: a.c0.x, y: a.c0.y });
    this.phys.onWake = b => this.stirred(b);
    this.sections = [];
    this.shake = 0; this.stop = 0;
  }

  // ---- building ------------------------------------------------------------
  build(scene) {
    this.scene = scene || this.scene;
    const { W, H, sections } = this.scene;
    this.W = W; this.H = H; this.sections = sections;
    this.phys.reset(W, H);
    this.time = 0; this.queue = []; this.hits = []; this.fading = []; this.debris = new Set();
    this.total = 0; this.lost = 0; this.rewind = null; this.ended = false; this.panels = []; this.glyphs = [];
    this.touched = false;
    const wall = (x, y, w, h) => { const b = new Body(0, 0); b.shapes.push(new Shape(b, [x, y, x + w, y, x + w, y + h, x, y + h])); b.friction = .7; this.phys.add(b); return b; };
    this.ground = wall(-400, H - 2, W + 800, 300);
    wall(-300, -4000, 300, H + 5000); wall(W, -4000, 300, H + 5000);

    for (const sec of sections) {
      sec.live = false; sec.dirty = true; sec.chunk = null; sec.falling = false; sec.lostWall = 0;
      sec.el.style.visibility = '';
      sec.text = new Body(0, 0); sec.text.isText = true; this.phys.add(sec.text);
      for (const p of sec.panels) this.dress(p);
      for (const g of sec.glyphs) {
        g.body = null; g.dead = false; g.shape = null; g.pending = false;
        const c = g.cell = g.panel.cells[0];
        (c.glyphs || (c.glyphs = [])).push(g);
        if (g.solid) { g.shape = new Shape(sec.text, [g.x, g.y, g.x + g.w, g.y, g.x + g.w, g.y + g.h, g.x, g.y + g.h], g); this.phys.addShape(sec.text, g.shape); }
        this.glyphs.push(g); this.total += g.w * g.h * 1.5;
      }
      const wallP = sec.panels[0];
      sec.wallArea = wallP.w * wallP.h;
    }
    // boards hang from the uprights they touch
    for (const p of this.panels) if (p.kind === 'board') for (const a of p.anchors) {
      a.on = this.panels.find(q => q.kind === 'bar' && q.sec === p.sec && a.x > q.x - 18 && a.x < q.x + q.w + 18 && a.y > q.y && a.y < q.y + q.h) || p.parent;
    }
  }

  dress(p) {
    const M = MATS[p.mat] || MATS.card;
    p.M = M; p.cells = []; p.dead = []; p.anchors = []; p.body = null; p.cool = 0; p.moved = false;
    p.solid = p.kind !== 'wall' && p.kind !== 'ghost' && p.kind !== 'prop';
    if (!p.colors) p.colors = [p.color];
    this.panels.push(p);
    const poly = rectPoly(p.x, p.y, p.w, p.h);
    const c = this.cell(p, poly, measure(poly));
    if (!c) return;
    p.cells.push(c);
    p.weight = p.kind === 'wall' ? .22 : p.kind === 'ghost' ? 0 : 1;
    p.area = p.w * p.h * (p.mask ? p.fill : 1);
    this.total += p.area * p.weight;
    if (p.kind === 'prop') {
      const b = this.spawn([c], null, { still: true });
      b.prop = p; p.body = null;
      return;
    }
    p.body = new Body(0, 0); p.body.tag = p; p.body.friction = M.fr;
    this.phys.add(p.body);
    c.body = p.body;
    if (p.solid) { c.shape = new Shape(p.body, c.hull, c); this.phys.addShape(p.body, c.shape); }
    // anchors
    const { x, y, w, h } = p, add = (ax, ay) => p.anchors.push({ x: ax, y: ay, on: p.parent, alive: true });
    p.need = 2;
    if (p.kind === 'wall') return;
    if (p.kind === 'bar') { const v = h > w; for (const t of [.06, .5, .94]) add(v ? x + w / 2 : x + w * t, v ? y + h * t : y + h / 2); p.need = 1; }
    else if (p.kind === 'board') { const ay = y + Math.min(h / 2, 16); add(x + 9, ay); add(x + w - 9, ay); }
    else if (p.nail) { add(p.nail[0], p.nail[1]); p.need = 1; }
    else if (Math.max(w, h) < 190) { add(x + w * .22, y + h / 2); add(x + w * .78, y + h / 2); p.need = w > 70 ? 2 : 1; }
    else { const m = Math.min(26, w * .1, h * .2); add(x + m, y + m); add(x + w - m, y + m); add(x + m, y + h - m); add(x + w - m, y + h - m); }
  }

  cell(p, poly, m) {
    const c = new Cell(p, poly, m);
    if (p.mask) {
      // hull of the opaque samples inside; fully transparent pieces do not exist
      const pts = [], s = m.a > 9000 ? 4 : 2;
      const ix0 = Math.max(0, Math.floor((m.x0 - p.x) / 2)), ix1 = Math.min(p.mw - 1, Math.ceil((m.x1 - p.x) / 2));
      const iy0 = Math.max(0, Math.floor((m.y0 - p.y) / 2)), iy1 = Math.min(p.mh - 1, Math.ceil((m.y1 - p.y) / 2));
      let n = 0;
      for (let y = iy0; y <= iy1; y += s / 2) for (let x = ix0; x <= ix1; x += s / 2) {
        if (!p.mask[y * p.mw + x]) continue;
        const wx = p.x + x * 2 + 1, wy = p.y + y * 2 + 1;
        if (!contains(poly, wx, wy)) continue;
        n++; pts.push(wx - 1, wy - 1, wx + 1, wy - 1, wx + 1, wy + 1, wx - 1, wy + 1);
      }
      if (n < 2) return null;
      c.solidA = n * s * s;
      c.hull = hull(pts, 8);
      if (!c.hull) return null;
    } else {
      const pts = [];
      const k = m.a > 400 ? .985 : .95;
      for (let i = 0; i < poly.length; i += 3) pts.push(m.cx + (poly[i] - m.cx) * k, m.cy + (poly[i + 1] - m.cy) * k);
      if (m.y1 - m.y0 < 5) { const y = m.cy; c.hull = [m.x0, y - 2.5, m.x1, y - 2.5, m.x1, y + 2.5, m.x0, y + 2.5]; }
      else c.hull = poly.length === 12 && m.a > 4000 ? pts.map((v, i) => i % 2 ? poly[(i >> 1) * 3 + 1] : poly[(i >> 1) * 3]) : pts;
      c.solidA = m.a;
    }
    return c;
  }

  // The DOM steps aside for one section; WebGL has been ready all along.
  takeover(sec) {
    if (sec.live) return;
    sec.live = true; sec.dirty = true; this.touched = true;
    sec.el.style.visibility = 'hidden';
  }
  stirred(b) {
    if (!b.prop) return;
    const p = b.prop;
    this.takeover(p.sec);
    this.debris.add(b);
    if (!p.moved) { p.moved = true; p.sec.dirty = true; this.lost += p.area * p.weight; }
  }

  later(d, fn) { this.queue.push({ t: this.time + d, fn }); }

  // ---- fracture ------------------------------------------------------------
  seeds(x, y, R) {
    const s = [x + rnd(-3, 3), y + rnd(-3, 3)];
    const q = Math.pow(R / 90, .5);
    for (const [r, n] of [[.3, 5], [.62, 9], [.98, 11], [1.42, 9], [2.1, 8], [3.4, 8], [5.6, 7]]) {
      const m = Math.max(4, Math.round(n * (r < 1.5 ? q : 1))), o = rnd(6.28);
      for (let i = 0; i < m; i++) {
        const a = o + (i + rnd(-.32, .32)) / m * 6.283, d = r * R * rnd(.84, 1.16);
        s.push(x + Math.cos(a) * d, y + Math.sin(a) * d);
      }
    }
    const e = R * 9 + 3000;
    return voronoi(s, [x - e, y - e, x + e, y + e]);
  }

  // Replaces a cell with its pieces. Returns the pieces.
  split(c, regions, ix, iy, R) {
    const p = c.panel, out = [];
    for (const r of regions) {
      const m = r.m;
      if (m.x1 < c.x0 || m.x0 > c.x1 || m.y1 < c.y0 || m.y0 > c.y1) continue;
      let q = c.poly;
      const rp = r.p;
      for (let i = 0; i < rp.length && q.length; i += 3) {
        const j = i + 3 === rp.length ? 0 : i + 3;
        const ex = rp[j] - rp[i], ey = rp[j + 1] - rp[i + 1];
        const nx = ey, ny = -ex;
        q = clip(q, nx, ny, nx * rp[i] + ny * rp[i + 1], NEW);
      }
      if (q.length < 9) continue;
      const k = measure(q);
      if (k.a < 4) continue;
      for (let i = 0; i < q.length; i += 3) if (q[i + 2] === NEW) {
        const j = i + 3 === q.length ? 0 : i + 3;
        const d = Math.hypot((q[i] + q[j]) / 2 - ix, (q[i + 1] + q[j + 1]) / 2 - iy);
        q[i + 2] = Math.max(.002, Math.min(1, 1.25 - d / (R * 1.35)));
      }
      const n = this.cell(p, q, k);
      if (n) out.push(n);
    }
    if (!out.length) return [c];
    if (out.length === 1 && Math.abs(out[0].a - c.a) < 2) return [c];
    // hand over neighbours, text, scorch marks
    const old = [...c.nb];
    for (const o of old) o.nb.delete(c);
    for (let i = 0; i < out.length; i++) {
      const a = out[i];
      a.burns = c.burns; if (a.burns) this.char(a);
      for (let j = i + 1; j < out.length; j++) this.join(a, out[j]);
      for (const o of old) this.join(a, o);
    }
    if (c.glyphs) for (const g of c.glyphs) {
      let best = null, bd = 1e9;
      for (const a of out) { const d = contains(a.poly, g.cx, g.cy) ? -1 : (a.cx - g.cx) ** 2 + (a.cy - g.cy) ** 2; if (d < bd) { bd = d; best = a; } }
      g.cell = best; (best.glyphs || (best.glyphs = [])).push(g);
    }
    const i = p.cells.indexOf(c);
    if (i >= 0) p.cells.splice(i, 1);
    p.cells.push(...out);
    // static bodies swap shapes in place
    if (c.body && c.body === p.body) {
      if (c.shape) this.phys.removeShape(c.shape);
      for (const a of out) { a.body = p.body; if (p.solid) { a.shape = new Shape(p.body, a.hull, a); this.phys.addShape(p.body, a.shape); } }
      p.sec.dirty = true;
    }
    return out;
  }
  join(a, b) {
    if (a.x1 < b.x0 - 1 || b.x1 < a.x0 - 1 || a.y1 < b.y0 - 1 || b.y1 < a.y0 - 1) return;
    if (shared(a.poly, b.poly) > 2) { a.nb.add(b); b.nb.add(a); }
  }
  cut(c) { for (const o of c.nb) o.nb.delete(c); c.nb.clear(); }

  groups(cells) {
    const left = new Set(cells), out = [];
    for (const c of cells) {
      if (!left.delete(c)) continue;
      const g = [c];
      for (let i = 0; i < g.length; i++) for (const o of g[i].nb) if (left.delete(o)) g.push(o);
      out.push(g);
    }
    return out;
  }

  scorch(c, x, y, R) {
    const b = { x, y, R, t: this.time };
    c.burns = c.burns ? c.burns.slice(-5).concat(b) : [b];
    this.char(c);
  }
  char(c) {
    const p = c.poly, n = p.length / 3, a = c.burn = new Float32Array(2 + n * 2);
    for (let i = -1; i < n; i++) {
      const x = i < 0 ? c.cx : p[i * 3], y = i < 0 ? c.cy : p[i * 3 + 1];
      let v = 0, t = -99;
      for (const b of c.burns) { const k = clamp(1.12 - Math.hypot(x - b.x, y - b.y) / b.R * .74, 0, 1); if (k > v) v = k; if (k > .12) t = b.t; }
      a[2 + i * 2] = v; a[3 + i * 2] = t;
    }
  }

  // ---- letting go ----------------------------------------------------------
  // Cells leave their static panel.
  unhook(cells) {
    for (const c of cells) {
      const p = c.panel;
      if (c.shape) { this.phys.removeShape(c.shape); c.shape = null; }
      this.lost += c.solidA * p.weight;
      if (p.kind === 'wall') p.sec.lostWall += c.a;
      p.sec.dirty = true;
    }
  }
  chain(p) { const a = []; for (let q = p; q; q = q.parent) if (q.solid) a.push(q); return a.length ? a : null; }

  spawn(cells, src, o = {}) {
    let A = 0, rx = 0, ry = 0;
    for (const c of cells) { const m = c.panel.mask ? hullMid(c.hull) : c, w = c.solidA; A += w; rx += m.cx * w; ry += m.cy * w; }
    rx /= A; ry /= A;
    const p = cells[0].panel, b = new Body(rx, ry);
    b.cells = cells; b.panel = p; b.M = p.M;
    b.friction = p.M.fr; b.bounce = p.M.bo;
    for (const c of cells) { c.body = b; c.decal = false; c.shape = null; b.shapes.push(new Shape(b, c.hull, c)); }
    b.weigh(p.M.d);
    this.inherit(b, src, p);
    if (o.vx) b.vx += o.vx; if (o.vy) b.vy += o.vy; if (o.w) b.w += o.w;
    b.ghost = o.ghost === undefined ? .1 : o.ghost;
    b.born = this.time;
    if (o.still) b.ghost = 0;
    this.phys.add(b, !!o.still);
    if (!o.still) this.debris.add(b);
    return b;
  }
  inherit(b, src, p) {
    if (src && !src.fixed) {
      const [x, y] = src.toWorld(b.rx, b.ry);
      b.x = x; b.y = y; b.rot(src.a);
      b.vx = src.vx - src.w * (y - src.y); b.vy = src.vy + src.w * (x - src.x); b.w = src.w;
      b.skip = src.skip; b.prop = src.prop;
    } else b.skip = this.chain(p);
  }

  cellAt(p, x, y) {
    for (const c of p.cells) if (x >= c.x0 && x <= c.x1 && y >= c.y0 && y <= c.y1 && contains(c.poly, x, y)) return c;
    return null;
  }

  // Decides what still hangs, what swings and what falls.
  settle(p) {
    if (!p.body || p.kind === 'prop') return;
    const st = p.cells.filter(c => c.body === p.body);
    if (!st.length) return;
    if (p.kind === 'ghost') { this.unhook(st); for (const c of st) this.bury(c); return; } // a shadow without its shelf
    const list = this.groups(st);
    let moved = false;
    if (p.kind === 'wall') {
      const s = p.sec, e = 1.5;
      for (const g of list) {
        if (g.some(c => c.x0 < s.x + e || c.x1 > s.x + s.w - e || c.y0 < s.y + e || c.y1 > s.y + s.h - e)) continue;
        this.unhook(g); this.spawn(g, null); moved = true;
      }
    } else {
      for (const a of p.anchors) if (a.alive) {
        a.c = this.cellAt(p, a.x, a.y);
        if (!a.c || a.c.body !== p.body) { a.alive = false; continue; }
        if (a.on) {
          const s = this.cellAt(a.on, clamp(a.x, a.on.x + 1, a.on.x + a.on.w - 1), a.y);
          a.held = s ? s.body : null;
          if (!s) a.alive = false;
        } else a.held = p.sec.text;
      }
      for (const g of list) {
        const set = new Set(g), mine = p.anchors.filter(a => a.alive && set.has(a.c));
        const fast = mine.filter(a => a.held.fixed);
        if (fast.length >= p.need) continue;
        const riders = new Set(mine.filter(a => !a.held.fixed).map(a => a.held));
        moved = true;
        this.unhook(g);
        if (fast.length === 1) {
          const a = fast[0], b = this.spawn(g, null, { w: rnd(-.15, .15) });
          this.phys.pin(b, a.x, a.y, p.kind === 'board' ? rnd(3, 9) : rnd(1.2, 4.5));
          this.audio.creak(a.x, a.y);
        } else if (!fast.length && riders.size === 1 && [...riders][0].alive) this.ride(g, [...riders][0]);
        else this.spawn(g, null, { w: rnd(-.4, .4) });
        for (const a of mine) a.alive = false;
      }
    }
    if (moved) for (const k of p.kids) if (k.body) this.settle(k);
  }

  // Attach cells of a child element to the chunk it was sitting on.
  ride(cells, b) {
    for (const c of cells) { c.body = b; c.decal = true; c.shape = null; }
    b.cells = b.cells.concat(cells).sort((x, y) => x.panel.order - y.panel.order);
  }

  dropGlyph(g, o = {}) {
    if (g.body || g.dead) return null;
    const c = g.cell, src = c && c.body;
    if (c) { const i = c.glyphs.indexOf(g); if (i >= 0) c.glyphs.splice(i, 1); }
    g.cell = null; g.pending = false;
    g.sec.dirty = true;
    if (g.shape) { this.phys.removeShape(g.shape); g.shape = null; }
    this.takeover(g.sec);
    this.lost += g.w * g.h * 1.5;
    const b = new Body(g.cx, g.cy), hw = Math.max(1.6, g.w / 2 - .3), hh = Math.max(1.6, g.h / 2 - .3);
    b.shapes.push(new Shape(b, [g.cx - hw, g.cy - hh, g.cx + hw, g.cy - hh, g.cx + hw, g.cy + hh, g.cx - hw, g.cy + hh]));
    b.friction = .6; b.bounce = .16; b.M = MATS.letter; b.glyph = g;
    b.weigh(1);
    this.inherit(b, src, g.panel);
    b.vx += o.vx || 0; b.vy += o.vy || 0; b.w += o.w || 0;
    b.ghost = .06; b.born = this.time;
    g.body = b;
    this.phys.add(b); this.debris.add(b);
    return b;
  }

  // ---- blasts --------------------------------------------------------------
  kick(b, x, y, R, pow) {
    const dx = b.x - x, dy = b.y - y - 8, d = Math.hypot(dx, dy) || 1;
    const f = Math.max(0, 1 - Math.max(0, d - b.rad * .4) / (R * 2.3));
    if (!f) return;
    const v = pow * f * rnd(.6, 1.1) * Math.min(1, Math.pow(260 / (b.m + 60), .42));
    b.vx += dx / d * v; b.vy += dy / d * v - v * .28;
    b.w += rnd(-1, 1) * f * Math.min(16, 900 / b.rad);
  }

  // Break the static part of one panel. rd is the radius of the hole.
  crack(p, x, y, rd, regions, fire, pow) {
    const near = p.cells.filter(c => c.body === p.body && x > c.x0 - rd * 1.3 && x < c.x1 + rd * 1.3 && y > c.y0 - rd * 1.3 && y < c.y1 + rd * 1.3 && distTo(c.poly, x, y) < rd * 1.25);
    if (!near.length) return false;
    const minA = clamp(rd * rd * .035, 60, 420);
    let cells = [];
    for (const c of near) {
      if (c.solidA > minA) cells.push(...this.split(c, regions(), x, y, rd)); else cells.push(c);
    }
    const loose = [];
    for (const c of cells) {
      const d = Math.hypot(c.cx - x, c.cy - y);
      if (fire && d < rd * 2.4) this.scorch(c, x, y, rd * .76);
      if (d < rd * rnd(.84, 1.04)) loose.push([c, d]);
      else if (d < rd * 1.5 && Math.random() < .34) this.later(rnd(.05, .8), () => {
        if (c.body !== p.body || !p.body.fixed || !p.cells.includes(c)) return;
        this.cut(c); this.unhook([c]); this.spawn([c], null, { w: rnd(-2, 2) }); this.shed(c, null); this.settle(p);
      });
    }
    this.unhook(loose.map(l => l[0]));
    for (const [c, d] of loose) {
      this.cut(c);
      if (c.solidA < 34 || (d < rd * .36 && Math.random() < .55) || (fire && p.kind === 'wall' && Math.random() < .3)) { this.dust(c, null, pow * .7, x, y); continue; }
      const b = this.spawn([c], null, { ghost: .14 });
      this.shed(c, null);
      this.kick(b, x, y, rd, pow);
    }
    for (const a of p.anchors) if (a.alive && Math.hypot(a.x - x, a.y - y) < rd * 1.02) a.alive = false;
    p.sec.dirty = true;
    return true;
  }
  // Text on a loose piece usually comes off it.
  shed(c, v) {
    if (!c.glyphs) return;
    const roomy = c.a > 2600;
    for (const g of c.glyphs.slice()) if (!roomy || Math.random() < .5) this.dropGlyph(g, { vx: rnd(-50, 50), vy: rnd(-60, 10), w: rnd(-5, 5) });
  }
  // Too small to simulate: becomes a few coloured crumbs.
  dust(c, src, v, ix, iy) {
    const p = c.panel;
    const [x, y] = src && !src.fixed ? src.toWorld(c.cx, c.cy) : [c.cx, c.cy];
    if (c.glyphs) for (const g of c.glyphs.slice()) this.dropGlyph(g, { vx: rnd(-200, 200), vy: rnd(-300, 0), w: rnd(-9, 9) });
    this.fx.crumbs(x, y, p.colors[Math.random() * p.colors.length | 0], 2 + Math.min(9, c.solidA / 60 | 0), v || 200, ix, iy);
    this.bury(c);
  }
  bury(c) {
    const p = c.panel, i = p.cells.indexOf(c);
    if (i >= 0) p.cells.splice(i, 1);
    p.dead.push(c); c.body = null; c.shape = null;
  }

  blast(x, y, R, { fire = true, pow = 900 } = {}) {
    const reach = R * 2.2;
    const secs = this.sections.filter(s => y + reach * .7 > s.y && y - reach * .7 < s.y + s.h);
    for (const s of secs) this.takeover(s);
    let full = null, small = null;
    const rFull = () => full || (full = this.seeds(x, y, R));
    const dirty = [];
    // a card in front takes most of the hit for the wall behind it
    let cover = false;
    for (const s of secs) for (const p of s.panels) if (p.solid && p.w * p.h > R * R * 2 && x > p.x && x < p.x + p.w && y > p.y && y < p.y + p.h && this.cellAt(p, x, y)?.body === p.body) cover = true;
    const rw = R * (cover ? .52 : .74), rWall = () => small || (small = this.seeds(x, y, rw));
    for (const s of secs) for (const p of s.panels) {
      if (!p.body || p.kind === 'ghost') continue;
      const dx = Math.max(p.x - x, 0, x - p.x - p.w), dy = Math.max(p.y - y, 0, y - p.y - p.h), d = Math.hypot(dx, dy);
      if (d > R * 1.3) continue;
      if (p.kind === 'wall') { if (this.crack(p, x, y, rw, rWall, fire, pow * .75)) dirty.push(p); continue; }
      const mid = Math.hypot(p.x + p.w / 2 - x, p.y + p.h / 2 - y);
      if (Math.max(p.w, p.h) < R * 1.5 && mid > R * .62) {
        // small enough to be knocked off whole
        if (mid < R * 1.3) { for (const a of p.anchors) a.alive = false; dirty.push(p); p.knock = [x, y, R, pow]; }
        continue;
      }
      if (this.crack(p, x, y, R * (p.kind === 'letter' ? .8 : .95), rFull, fire, pow)) dirty.push(p);
    }
    // running text
    const words = new Set();
    for (const s of secs) for (const g of s.glyphs) {
      if (g.body || g.dead || !g.cell || !g.cell.body.fixed) continue;
      const dx = g.cx - x, dy = g.cy - y, d = Math.hypot(dx, dy);
      if (d < R * 1.02) {
        const f = 1 - d / (R * 1.5), v = pow * f * rnd(.5, 1);
        this.dropGlyph(g, { vx: dx / (d + 1) * v + rnd(-60, 60), vy: dy / (d + 1) * v - v * .35, w: rnd(-14, 14) });
        words.add(g.word);
      } else if (d < R * 2.1 && Math.random() < .5 - (d / R - 1) * .4) this.loosen(g, (d / R - 1) * .25 + rnd(.6), words);
    }
    for (const w of words) for (const g of w) if (Math.random() < .8) this.loosen(g, rnd(.12, 1.1));
    // everything already in the air or standing on a shelf
    const set = new Set();
    this.phys.query(x - reach, y - reach, x + reach, y + reach, s => { if (!s.body.fixed) set.add(s.body); });
    const fresh = this.time;
    for (const b of set) {
      if (!b.alive || (b.born === fresh && !b.prop)) continue;
      const d = Math.max(0, Math.hypot(b.x - x, b.y - y) - b.rad * .5);
      if (d > R * 2) continue;
      this.phys.wake(b);
      if (b.joint && d < R * 1.2) this.phys.unpin(b);
      if (b.cells && d < R * .8) { for (const n of this.shatter(b, x, y, R * .9, { fire })) this.kick(n, x, y, R, pow); }
      else this.kick(b, x, y, R, pow);
    }
    dirty.sort((a, b) => a.order - b.order);
    for (const p of dirty) this.settle(p);
    for (const p of dirty) if (p.knock) {
      const k = p.knock; p.knock = null;
      for (const c of p.cells) if (c.body && !c.body.fixed && !c.decal && c.body.born === fresh) { this.kick(c.body, ...k); break; }
    }
    for (const s of secs) if (!s.falling && s.lostWall / s.wallArea > .3) this.collapse(s);
    if (!this.ended && this.standing() < .16) { this.ended = true; for (const s of this.sections) if (!s.falling) this.later(rnd(.2, 2.5), () => this.collapse(s)); }
  }
  loosen(g, d, words) {
    if (g.pending || g.body || g.dead) return;
    g.pending = true; if (words) words.add(g.word);
    this.later(d, () => { if (g.pending && g.cell) { this.dropGlyph(g, { vx: rnd(-26, 26), vy: rnd(-40, 0), w: rnd(-3, 3) }); this.audio.tick(g.cx, g.cy, g.size); } });
  }

  // Break a moving body apart. (x, y) is in world space.
  shatter(b, x, y, R, { fire = false, bonds = .3 } = {}) {
    if (!b.alive || !b.cells) return [b];
    const [ix, iy] = b.toRest(x, y);
    const own = b.cells.filter(c => !c.decal), kids = b.cells.filter(c => c.decal);
    const crowd = this.phys.awake.length > 550 ? 3 : 1, minA = clamp(R * R * .04, 60, 700) * crowd;
    let regions = null, cells = [];
    for (const c of own) {
      if (c.solidA > minA && distTo(c.poly, ix, iy) < R * 1.3) {
        const out = this.split(c, regions || (regions = this.seeds(ix, iy, R)), ix, iy, R);
        for (const n of out) n.body = b;
        cells.push(...out);
      } else cells.push(c);
    }
    if (cells.length === 1 && !kids.length) return [b];
    this.phys.remove(b); this.debris.delete(b);
    // Knock out the bonds near the hit, and a few others. When it gets crowded,
    // much of the plaster goes up in dust, so that piles sink instead of tower.
    for (const c of cells) {
      const d = Math.hypot(c.cx - ix, c.cy - iy);
      if (fire && d < R * 2) this.scorch(c, ix, iy, R * .7);
      for (const o of c.nb) if (d < R * .9 || Math.random() < bonds) { c.nb.delete(o); o.nb.delete(c); }
    }
    const out = [], keep = [];
    for (const c of cells) {
      if (c.solidA < 40 * crowd || (crowd > 1 && c.solidA < 3400 && Math.random() < .5) || (fire && Math.hypot(c.cx - ix, c.cy - iy) < R * .4 && Math.random() < .4)) { this.cut(c); this.dust(c, b, 260, x, y); } else keep.push(c);
    }
    for (const g of this.groups(keep)) {
      const n = this.spawn(g, b, { w: rnd(-1.5, 1.5), ghost: .08 });
      out.push(n);
      if (g.length < 3) for (const c of g) this.shed(c, b);
    }
    if (kids.length) this.rehome(kids, b);
    return out;
  }
  // Children of a chunk that just broke: follow the piece they sit on, or fall.
  rehome(cells, src) {
    const by = new Map();
    for (const c of cells) { let l = by.get(c.panel); if (!l) by.set(c.panel, l = []); l.push(c); }
    for (const [p, list] of [...by].sort((a, b) => a[0].order - b[0].order)) {
      const homes = new Set();
      for (const c of list) { const h = p.parent && this.cellAt(p.parent, c.cx, c.cy); homes.add(h ? h.body : null); }
      const [h] = homes;
      if (homes.size === 1 && h && h.alive && !h.fixed && h.area > list.reduce((s, c) => s + c.a, 0) * 1.2) { this.ride(list, h); continue; }
      for (const c of list) c.body = src;
      for (const g of this.groups(list)) {
        const b = this.spawn(g, src, { w: rnd(-1.5, 1.5) });
        for (const c of g) if (c.a < 2600) this.shed(c, src);
      }
    }
  }

  // The whole wall lets go: big slabs, bottom first, taking everything along.
  collapse(sec) {
    if (sec.falling) return;
    sec.falling = true;
    this.takeover(sec);
    const wall = sec.panels[0];
    const seeds = [], step = clamp(Math.sqrt(sec.w * sec.h / 16), 190, 330);
    for (let y = sec.y + step * .4; y < sec.y + sec.h; y += step) for (let x = sec.x + step * .4; x < sec.x + sec.w; x += step) seeds.push(x + rnd(-.36, .36) * step, y + rnd(-.36, .36) * step);
    const regions = voronoi(seeds, [sec.x - 99, sec.y - 99, sec.x + sec.w + 99, sec.y + sec.h + 99]);
    for (const c of wall.cells.filter(c => c.body === wall.body && c.a > 9000)) this.split(c, regions, sec.x + sec.w / 2, sec.y + sec.h / 2, step * 3);
    const of = c => { let b = 0, bd = 1e9; for (let i = 0; i < seeds.length; i += 2) { const d = (seeds[i] - c.cx) ** 2 + (seeds[i + 1] - c.cy) ** 2; if (d < bd) { bd = d; b = i; } } return b; };
    const groups = new Map();
    for (const c of wall.cells) if (c.body === wall.body) { const k = of(c); let l = groups.get(k); if (!l) groups.set(k, l = []); l.push(c); }
    this.audio.rumble(sec.y + sec.h / 2);
    this.shake = Math.max(this.shake, 9);
    for (const [k, list] of groups) {
      const low = 1 - (seeds[k + 1] - sec.y) / sec.h;
      this.later(.25 + low * 1.1 + rnd(.35), () => {
        const st = list.filter(c => c.body === wall.body);
        if (!st.length) return;
        for (const c of st) for (const o of c.nb) if (!st.includes(o)) { c.nb.delete(o); o.nb.delete(c); }
        this.unhook(st);
        for (const g of this.groups(st)) {
          const b = this.spawn(g, null, { vx: rnd(-30, 30), w: rnd(-.5, .5) });
          this.fx.dust(b.x, b.y, 5, b.rad);
        }
        for (const p of wall.kids) if (p.body) this.settle(p);
        this.shake = Math.max(this.shake, 6);
      });
    }
    this.grindT = this.time + 7;
    // shelves lose their uprights along with the wall
    this.later(1.7, () => { for (const p of sec.panels) if (p.body && p.kind !== 'wall') this.settle(p); });
  }

  // Aftershocks: big slabs that came down keep breaking under the weight of the
  // pile, so a collapsed section slumps into a heap instead of a second wall.
  grind() {
    const big = [];
    for (const b of this.debris) if (b.alive && b.cells && b.area > 9000 && b.panel.kind === 'wall' && !b.joint && (b.asleep || b.touching) && Math.hypot(b.vx, b.vy) < 260) big.push(b);
    big.sort((a, b) => b.area - a.area);
    for (const b of big.slice(0, 2)) {
      const c = b.cells[Math.random() * b.cells.length | 0], [x, y] = b.toWorld(c.cx + rnd(-30, 30), c.cy + rnd(-10, 40));
      const out = this.shatter(b, x, y, clamp(b.rad * .6, 50, 130), { bonds: .55 });
      if (out.length > 1) { this.audio.crash(b.M.sound, x, y, b.area * .4); this.fx.dust(x, y, 4, b.rad * .6); }
    }
  }

  // Shockwave without fire: the wizard's landing slam.
  thump(x, y, R) {
    const set = new Set();
    this.phys.query(x - R, y - R * .7, x + R, y + R * .5, s => { if (!s.body.fixed) set.add(s.body); });
    for (const b of set) { this.phys.wake(b); const d = Math.abs(b.x - x); const f = Math.max(0, 1 - d / R); b.vy -= 420 * f * rnd(.5, 1) * Math.min(1, 200 / b.m + .35); b.vx += Math.sign(b.x - x) * 120 * f; b.w += rnd(-5, 5) * f; }
    const words = new Set();
    for (const s of this.sections) if (y + R > s.y && y - R < s.y + s.h) for (const g of s.glyphs) {
      if (g.body || !g.cell || !g.cell.body.fixed) continue;
      const d = Math.hypot(g.cx - x, (g.cy - y) * 1.5);
      if (d < R && Math.random() < .75 * (1 - d / R)) this.loosen(g, d / R * .3 + rnd(.12), words);
    }
    for (const p of this.panels) if (p.kind === 'letter' && p.body && Math.hypot(p.x + p.w / 2 - x, p.y - y) < R * .45) {
      for (const a of p.anchors) a.alive = false;
      this.takeover(p.sec); this.settle(p);
    }
  }

  // ---- per step ------------------------------------------------------------
  impacts() {
    if (!this.hits.length) return;
    const hits = this.hits; this.hits = [];
    // In the thick of a collapse nobody can follow another hundred cracks.
    const busy = this.phys.awake.length, most = busy > 850 ? 1 : busy > 550 ? 2 : 5;
    let broke = 0;
    for (const h of hits) {
      const { A, B, v } = h;
      if (!A.alive || !B.alive) continue;
      const m = A.fixed ? B.m : B.fixed ? A.m : Math.min(A.m, B.m);
      const M = (A.fixed ? B : A).M || MATS.card;
      if (v > 110) this.audio.hit(M.sound, h.x, h.y, v, m);
      if (m > 900 && v > 260) { this.fx.dust(h.x, h.y, Math.min(9, m / 500), 40); this.shake = Math.max(this.shake, Math.min(7, m * v / 420000)); }
      for (const [b, o, sh] of [[A, B, h.a], [B, A, h.b]]) {
        if (!b.alive || broke >= most) continue;
        const e = o.fixed ? m * v : Math.min(o.m, 5000) * v;
        if (b.fixed) {
          if (b.isText) { if (e > 52000 && sh.ref) this.dropGlyph(sh.ref, { vx: rnd(-60, 60), vy: rnd(-90, 0), w: rnd(-6, 6) }); }
          else if (b.tag && b.tag.kind && e > 300000 && this.time > b.tag.cool) {
            // something heavy landed on something that was still standing
            const p = b.tag, r = clamp(Math.sqrt(e) / 17, 28, 92);
            p.cool = this.time + .3; broke++;
            this.takeover(p.sec);
            if (p.kind === 'letter' || Math.max(p.w, p.h) < r * 2.5) { if (e > 380000) for (const a of p.anchors) a.alive = false; }
            else { let s; this.crack(p, h.x, h.y, r * .7, () => s || (s = this.seeds(h.x, h.y, r)), false, 260); }
            this.settle(p);
          }
          continue;
        }
        if (!b.cells) continue;
        const kin = o.fixed ? v : v * Math.min(1, o.m / b.m * 2);
        const lim = b.M.breaks * (b.cells.length > 2 || b.area > 26000 ? .62 : 1) * (b.area < 420 ? 9 : b.area < 1600 ? 2 : 1);
        if (kin > lim) {
          broke++;
          const R = clamp(b.rad * (b.M.breaks < 500 && b.M !== MATS.wall ? .8 : .55), 16, 130);
          const out = this.shatter(b, h.x, h.y, R, { bonds: b.cells.length > 2 ? .3 : .15 });
          if (out.length > 1) {
            this.audio.crash(b.M.sound, h.x, h.y, b.area);
            for (const n of out) { n.vx += rnd(-70, 70); n.vy -= rnd(0, 90); }
            this.fx.crumbs(h.x, h.y, b.panel.colors[Math.random() * b.panel.colors.length | 0], 6, 190, h.x, h.y + 10);
          }
        }
      }
    }
  }

  step(dt) {
    this.time += dt;
    if (this.queue.length) {
      const due = this.queue.filter(q => q.t <= this.time);
      if (due.length) { this.queue = this.queue.filter(q => q.t > this.time); for (const q of due) q.fn(); }
    }
    this.phys.step(dt);
    this.impacts();
    const js = this.phys.joints;
    for (let i = js.length - 1; i >= 0; i--) if ((js[i].life -= dt) < 0) { this.audio.snap(js[i].x, js[i].y); this.phys.unpin(js[i].b); }
  }

  // Keeps the simulation light: old crumbs crumble away.
  tidy(dt) {
    for (const f of this.fading) f.k -= dt * 3;
    if (this.fading.length) this.fading = this.fading.filter(f => {
      if (f.k > 0) return true;
      if (f.b.glyph) f.b.glyph.dead = true; else for (const c of f.b.cells) { if (c.glyphs) for (const g of c.glyphs) { g.dead = true; g.cell = null; } this.bury(c); }
      return false;
    });
    this.sweep = (this.sweep || 0) - dt;
    if (this.sweep > 0) return;
    this.sweep = .4;
    if (this.time < this.grindT) this.grind();
    const now = this.phys.time;
    let over = this.debris.size - MAX_DEBRIS;
    for (const b of this.debris) {
      if (!b.alive) { this.debris.delete(b); continue; }
      const old = b.asleep && now - b.slept > 7 && b.panel && b.area < 620 && !b.prop;
      if (old && Math.random() < .3 || (over > 0 && (b.asleep || over > 200) && b.area < 9000)) {
        over--;
        this.phys.remove(b); this.debris.delete(b);
        this.fading.push({ b, k: 1 });
      }
    }
  }
  standing() { return clamp(1 - this.lost / this.total, 0, 1); }

  // ---- putting it back -----------------------------------------------------
  restore() {
    if (this.rewind || !this.touched) return false;
    const list = [];
    const from = (o, rx, ry, b, dead) => {
      let x, y, a;
      if (b) { [x, y] = b.toWorld(rx, ry); a = Math.atan2(b.s, b.c); }
      else { x = rx + rnd(-70, 70); y = ry + rnd(30, 170); a = rnd(-3, 3); }
      list.push({ o, x, y, a, rx, ry, dead, d: 0 });
    };
    for (const p of this.panels) {
      for (const c of p.cells) if (c.body && !c.body.fixed && !(p.kind === 'prop' && !p.moved)) from(c, c.cx, c.cy, c.body, false);
      for (const c of p.dead) from(c, c.cx, c.cy, null, true);
    }
    for (const g of this.glyphs) {
      if (g.body && !g.dead) from(g, g.cx, g.cy, g.body, false);
      else if (g.dead) from(g, g.cx, g.cy, null, true);
      else if (g.cell && !g.cell.body.fixed) from(g, g.cx, g.cy, g.cell.body, false);
    }
    list.sort((a, b) => (a.o.panel && a.o.poly ? a.o.panel.order : 1e6) - (b.o.panel && b.o.poly ? b.o.panel.order : 1e6));
    this.queue.length = 0;
    this.rewind = { t: 0, list, dur: 2.1 };
    return true;
  }
  aimRewind(x, y) { // pieces nearest to the wizard go first
    for (const q of this.rewind.list) q.d = Math.min(.85, Math.hypot(q.rx - x, q.ry - y) / 1900) + rnd(.12);
  }

  // ---- drawing -------------------------------------------------------------
  draw(r, top, bottom, alpha) {
    const inView = s => s.y < bottom && s.y + s.h > top;
    for (const s of this.sections) if (s.live && inView(s)) {
      if (s.dirty) { s.chunk = this.bake(r, s); s.dirty = false; }
      r.append(s.chunk);
    }
    if (this.rewind) return this.drawRewind(r, top, bottom);
    // moving things: slabs at the back, letters in front
    const vis = [];
    const see = b => { if (b.y1 > top - 60 && b.y0 < bottom + 60) vis.push(b); };
    for (const b of this.debris) if (b.alive) see(b);
    for (const p of this.panels) if (p.kind === 'prop' && !p.moved && p.sec.live && p.cells[0]) see(p.cells[0].body);
    for (const f of this.fading) { f.b.fade = f.k; see(f.b); }
    for (const b of vis) b.z = b.glyph ? 3e6 + b.id * 1e-3 : (b.panel.kind === 'wall' ? 0 : b.panel.kind === 'prop' ? 2e6 : 1e6) + b.panel.order + b.id * 1e-6;
    vis.sort((a, b) => a.z - b.z);
    for (const b of vis) this.drawBody(r, b, alpha);
  }

  tint(p, k = 1) { return p.flat ? pack(p.color[0] * k, p.color[1] * k, p.color[2] * k, p.color[3]) : pack(k, k, k, 1); }

  // Static geometry of a section, rebuilt only when something in it changed.
  bake(r, sec) {
    const from = r.n;
    for (const p of sec.panels) {
      if (!p.body) continue;
      if (p.kind === 'ghost') { const o = p.parent; if (!o || !o.body || o.cells.length !== 1 || o.cells[0].body !== o.body) continue; }
      const st = p.cells.filter(c => c.body === p.body);
      if (!st.length) continue;
      const col = this.tint(p);
      if (p.cells.length > 1 || p.dead.length) {
        // give broken edges some thickness and a shadow into the hole
        const cutc = st.filter(c => { for (let i = 2; i < c.poly.length; i += 3) if (c.poly[i] > 0) return true; return false; });
        if (p.kind === 'wall') {
          const shade = (dx, dy, col, bare) => { for (const c of cutc) { const h = hem(c, p.y + p.h - dy); if (h) r.cell(h, dx, dy, 1, 0, 0, 0, 1, col, bare); } };
          shade(9, 26, pack(.03, .01, .08, .22), true);
          shade(5, 15, pack(.03, .01, .08, .4), true);
          shade(1, 6, this.tint(p, .7));
        } else if (!p.mask) {
          for (const c of cutc) r.cell(c, 3, 8, 1, 0, 0, 0, 1, pack(.03, .02, .06, .16), true);
          const side = this.tint(p, .62);
          for (const c of cutc) r.cell(c, 1, 3, 1, 0, 0, 0, 1, side);
        }
      }
      for (const c of st) r.cell(c, 0, 0, 1, 0, 0, 0, 1, col);
    }
    for (const g of sec.glyphs) if (g.cell && g.cell.body.fixed) r.glyph(g, 0, 0, 1, 0, 0, 0, 1, WHITE);
    const chunk = r.capture(from);
    r.n = from;
    return chunk;
  }

  drawBody(r, b, alpha) {
    const k = b.fade === undefined ? 1 : b.fade;
    const t = b.asleep ? 1 : alpha;
    const x = b.px + (b.x - b.px) * t, y = b.py + (b.y - b.py) * t, a = b.pa + (b.a - b.pa) * t;
    const c = Math.cos(a), s = Math.sin(a);
    if (b.glyph) {
      const g = b.glyph;
      if (g.size > 26) r.glyph(g, x + 2, y + 4, c, s, b.rx, b.ry, k, pack(0, 0, 0, .13));
      r.glyph(g, x, y, c, s, b.rx, b.ry, k, WHITE);
      return;
    }
    const still = b.prop && !b.prop.moved;
    if (!still && b.area > 90) {
      const up = b.up = (b.up || 0) + ((b.touching || b.asleep ? .22 : 1) - (b.up || 0)) * .12;
      const sh = pack(.03, .02, .06, .14);
      for (const q of b.cells) if (!q.decal) r.cell(q, x + 1 + 5 * up, y + 1 + 11 * up, c, s, b.rx, b.ry, k, sh, true);
      if (!b.panel.mask) for (const q of b.cells) if (!q.decal) r.cell(q, x + .8, y + 2.6, c, s, b.rx, b.ry, k, this.tint(q.panel, .62));
    }
    const m = b.cells.length < 3 ? .8 : 0;
    for (const q of b.cells) r.cell(q, x, y, c, s, b.rx, b.ry, k, this.tint(q.panel), false, m);
    for (const q of b.cells) if (q.glyphs) for (const g of q.glyphs) r.glyph(g, x, y, c, s, b.rx, b.ry, k, WHITE);
  }

  drawRewind(r, top, bottom) {
    const w = this.rewind;
    for (const q of w.list) {
      let t = clamp((w.t - q.d) / (w.dur - 1), 0, 1);
      t = t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      const arc = Math.sin(t * Math.PI) * 60;
      const x = q.x + (q.rx - q.x) * t + Math.sin(q.rx + t * 5) * arc * .4, y = q.y + (q.ry - q.y) * t - arc;
      if (y < top - 300 || y > bottom + 300) continue;
      const a = q.a * (1 - t), k = q.dead ? t : 1, c = Math.cos(a), s = Math.sin(a);
      if (q.o.poly) r.cell(q.o, x, y, c, s, q.rx, q.ry, k, this.tint(q.o.panel), t > .6);
      else r.glyph(q.o, x, y, c, s, q.rx, q.ry, k, WHITE);
      if (t > 0 && t < 1 && Math.random() < .012) this.fx.sparkle(x, y, 1);
    }
  }
}

function hullMid(h) {
  let a = 0, x = 0, y = 0;
  for (let i = 0; i < h.length; i += 2) {
    const j = (i + 2) % h.length, k = h[i] * h[j + 1] - h[j] * h[i + 1];
    a += k; x += (h[i] + h[j]) * k; y += (h[i + 1] + h[j + 1]) * k;
  }
  return { cx: x / (3 * a), cy: y / (3 * a) };
}

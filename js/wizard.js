// A small old man with a big hat. The body is drawn pixel by pixel into a 52x52
// buffer every frame, posed by a handful of springs, so the hat flops, the
// beard swings and the robe billows without a single sprite sheet.
import { pack } from './render.js';

const S = 52, CX = 25, FEET = 47, SCALE = 2;
const PAL = [
  [0, 0, 0, 0], [27, 20, 48], [60, 32, 138], [90, 50, 196], [126, 87, 230], [244, 196, 48], [201, 146, 26], // 6
  [245, 190, 147], [216, 142, 98], [255, 255, 255], [208, 198, 232], [160, 104, 54], [108, 66, 34], [78, 46, 30], // 13
  [255, 250, 215], [255, 178, 40], [240, 90, 26], [255, 220, 96], [201, 182, 255], // 18
];
const [_, INK, RD, RM, RL, GO, GD, SK, SS, WH, BD, WO, WD, BT, O1, O2, O3, O4, LV] = PAL.map((_, i) => i);
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;

export class Wizard {
  constructor(world, fx, audio) {
    this.world = world; this.fx = fx; this.audio = audio;
    this.ix = new Uint8Array(S * S); this.px = new Uint8Array(S * S * 4);
    this.x = this.lx = 200; this.y = this.ly = 200; this.vx = this.vy = 0;
    this.w = 9; this.face = 1; this.aim = 0; this.ground = false; this.t = 0;
    this.walk = 0; this.lean = 0; this.squash = 0; this.castT = 1; this.charge = 0; this.hover = 0;
    this.hat = { x: 0, v: 0, y: 0, vy: 0 }; this.beard = { x: 0, v: 0 }; this.hem = { x: 0, v: 0 };
    this.blink = 2; this.clipY = null; this.mend = 0; this.float = false; this.drop = 0; this.fallFrom = 0; this.gone = 0; this.dive = false;
  }
  get cy() { return this.y - 24; }
  tip() { // staff tip in page space
    const a = this.aim, k = 1 - Math.max(0, 1 - this.castT * 5) * .5;
    return [this.x + this.face * 4 + Math.cos(a) * 34 * k, this.y - 33 + Math.sin(a) * 34 * k];
  }

  step(dt, k) {
    const W = this.world, was = this.ground;
    this.lx = this.x; this.ly = this.y; this.t += dt;
    const dir = (k.d ? 1 : 0) - (k.a ? 1 : 0);
    if (dir || k.w || k.s) this.float = false;
    const acc = this.ground ? 2600 : 1700, max = 270;
    if (dir) this.vx += clamp(dir * max - this.vx, -acc * dt, acc * dt);
    else this.vx -= clamp(this.vx, -(this.ground ? 2400 : 620) * dt, (this.ground ? 2400 : 620) * dt);

    const up = k.w || this.float || this.mend > 0;
    this.hover = lerp(this.hover, up ? 1 : 0, 1 - Math.exp(-dt * 12));
    if (this.float || this.mend > 0) this.vy += (Math.sin(this.t * 2.6) * 26 - this.vy) * Math.min(1, dt * 6);
    else if (k.w) { this.vy += (-350 - this.vy) * Math.min(1, dt * 5.5); this.dive = false; }
    else {
      this.vy += 1500 * dt;
      if (k.s && !this.ground) { this.vy += 2300 * dt; if (this.vy > 560) this.dive = true; }
      const lim = k.s ? 1150 : 620;
      if (this.vy > lim) this.vy = lerp(this.vy, lim, Math.min(1, dt * 8));
    }
    if (up && Math.random() < dt * 34) this.fx.sparkle(this.x + (Math.random() - .5) * 18, this.y + 2, 1, 40);

    this.x = clamp(this.x + this.vx * dt, 24, W.W - 24);
    const y0 = this.y;
    this.y += this.vy * dt;
    if (this.y < 40) { this.y = 40; this.vy = Math.max(0, this.vy); }

    if (this.clipY !== null && (this.y <= this.clipY || this.vy > 0 || this.y > this.clipY + 90)) this.clipY = null; // out from behind the letter

    // one-way platforms: anything solid, and every line of text
    this.ground = false;
    if (this.drop > 0) this.drop -= dt;
    if (k.s && was) { this.drop = .16; this.dive = false; }
    if (this.vy >= 0 && this.drop <= 0) {
      const reach = was ? 13 : 0;
      const top = y0 - (was ? 13 : 3), bot = Math.max(this.y, y0) + reach * .7;
      const l = this.surface(this.x - 8, this.x + 8, top, bot);
      if (l !== null) {
        const v = this.vy;
        this.y = l; this.ground = true;
        if (!was) this.land(v, l);
        this.vy = 0;
      }
    }
    if (!this.ground) this.fallFrom = Math.min(this.fallFrom, this.y); else this.fallFrom = this.y;
    this.shove(dt);

    // animation springs
    const spring = (o, key, vel, target, st, da) => { o[vel] += (target - o[key]) * st * dt; o[vel] *= Math.exp(-da * dt); o[key] += o[vel] * dt; };
    const f = this.face;
    spring(this.hat, 'x', 'v', clamp(-this.vx * f / 62, -6, 6) - 2.5, 190, 7);
    spring(this.hat, 'y', 'vy', clamp(-this.vy / 110, -5, 5), 210, 9);
    spring(this.beard, 'x', 'v', clamp(-this.vx * f / 90, -4, 4), 160, 8);
    spring(this.hem, 'x', 'v', clamp(-this.vx * f / 70, -4, 4), 230, 9);
    this.lean = lerp(this.lean, clamp(this.vx * f / 170, -1.6, 1.6), 1 - Math.exp(-dt * 10));
    this.squash = lerp(this.squash, 0, 1 - Math.exp(-dt * 13));
    this.castT += dt;
    if ((this.blink -= dt) < -.12) this.blink = 1.5 + Math.random() * 3.5;
    if (this.ground && Math.abs(this.vx) > 20) {
      const p = this.walk; this.walk += Math.abs(this.vx) * dt * .062;
      if (Math.floor(p / Math.PI) !== Math.floor(this.walk / Math.PI)) this.audio.step(this.x, this.y);
    }
  }
  land(v, y) {
    this.squash = clamp(v / 900, 0, .42);
    this.hat.vy += v * .05;
    if (this.dive && v > 700) { // S in the air: slam
      this.audio.slam(this.x, y); this.world.thump(this.x, y, 190); this.world.shake = Math.max(this.world.shake, 7);
      this.fx.dust(this.x, y, 10, 46); this.fx.poof(this.x, y - 6); this.onSlam && this.onSlam(this.x, y);
    } else if (v > 260) { this.audio.land(this.x, y, v); this.fx.dust(this.x, y, 3, 12); }
    this.dive = false;
  }
  surface(x0, x1, top, bot) {
    let y = null;
    const l = this.world.phys.ledge(x0, x1, top, bot, s => s.body.fixed || s.body.prop || s.x1 - s.x0 > 34);
    if (l) y = l.y;
    for (const sec of this.world.sections) {
      if (sec.y > bot || sec.y + sec.h < top) continue;
      for (const L of sec.lines) {
        if (L.y < top || L.y > (y === null ? bot : y) || L.x1 < x0 || L.x0 > x1) continue;
        let left = false, right = false; // spaces between intact letters carry him too
        for (const g of L.glyphs) if (g.cell && g.cell.body && g.cell.body.fixed) {
          if (g.x < x1 && g.x + g.w > x0) { left = right = true; break; }
          if (g.x + g.w <= x0 && x0 - g.x - g.w < L.size * .5) left = true;
          if (g.x >= x1 && g.x - x1 < L.size * .5) right = true;
        }
        if (left && right) y = L.y;
      }
    }
    return y;
  }
  shove() { // shuffles through debris, bumps things off shelves
    const sp = Math.abs(this.vx);
    if (sp < 40 && Math.abs(this.vy) < 200) return;
    const W = this.world, seen = new Set();
    W.phys.query(this.x - 11, this.y - 40, this.x + 11, this.y - 1, s => {
      const b = s.body;
      if (b.fixed || seen.has(b) || b.m > 700) return;
      seen.add(b);
      if (b.asleep && b.prop && sp < 120) return;
      if (b.asleep) W.phys.wake(b);
      const k = Math.min(1, 90 / b.m);
      b.vx += (this.vx * 1.15 - b.vx) * .16 * k; b.vy -= sp * .05 * k; b.w += this.vx * .004 * k;
    });
  }

  // ---- drawing -------------------------------------------------------------
  set(x, y, c) { x |= 0; y |= 0; if (x >= 0 && y >= 0 && x < S && y < S) this.ix[y * S + x] = c; }
  span(x0, x1, y, c) { for (let x = Math.round(x0); x < Math.round(x1); x++) this.set(x, y, c); }

  paint() {
    this.ix.fill(0);
    const t = this.t, air = !this.ground, run = clamp(Math.abs(this.vx) / 240, 0, 1), f = this.face;
    const back = this.vx * f < -20 ? -1 : 1;
    const ph = this.walk * back;
    const breathe = air || run > .1 ? 0 : (Math.sin(t * 2.4) > .2 ? 1 : 0);
    const bob = !air && run > .1 ? (Math.abs(Math.sin(ph)) > .6 ? 1 : 0) : 0;
    const base = FEET - bob, L = this.lean, lift = this.mend > 0 ? 1 : 0;

    // boots
    const boot = (x, y) => { this.span(x - 2, x + 2, y - 1, BT); this.span(x - 2, x + 3, y, BT); this.set(x - 1, y - 1, WD); };
    if (air) { const s = Math.round(Math.sin(t * 6)); boot(CX - 3 - L, FEET + (this.vy < -40 ? 1 : 0) + (s > 0 ? 1 : 0)); boot(CX + 2 - L, FEET + (this.vy < -40 ? 1 : 0) + (s < 0 ? 1 : 0)); }
    else { const a = Math.sin(ph) * 4 * run, b = Math.max(0, Math.cos(ph)) * 2.4 * run, c = Math.max(0, -Math.cos(ph)) * 2.4 * run; boot(CX - 3 - a, FEET - Math.round(c)); boot(CX + 2 + a, FEET - Math.round(b)); }

    // robe: 16 rows, bell shaped
    const ty = base - 17 + breathe;
    for (let r = 0; r < 16; r++) {
      const q = r / 15, y = base - 17 + r + (r < 5 ? breathe : 0);
      const sway = this.hem.x * q * q + L * (1 - q) * 1.3 + (air ? Math.sin(t * 15 - r * .7) * q * (.7 + this.hover * .5) : 0);
      const puff = air ? clamp(this.vy / 330, -.6, 1.6) * q * 1.6 : 0;
      const l = CX - 4 - q * 3.6 - puff + sway, e = CX + 4 + q * 3 + puff + sway;
      const w = e - l;
      for (let x = Math.round(l); x < Math.round(e); x++) { const u = (x - l) / w; this.set(x, y, u < .3 ? RD : u > .74 ? RL : RM); }
      if (r > 8 && r % 1 === 0) this.set(l + w * .52 + (r > 12 ? 1 : 0), y, RD); // fold
      if (r === 15) this.span(l, e, y, GD);
      if (r === 14) this.span(l, e, y, GO);
      if (r === 7) { this.span(l, e, y, GD); this.set(l + w * .66, y, GO); this.set(l + w * .66 + 1, y, GO); }
    }

    const hx = CX + L * 1.5, hy = ty - 7; // head
    // face
    for (let y = 0; y < 6; y++) this.span(hx - 3, hx + 5, hy + y, y > 3 ? SS : SK);
    if (this.blink < 0) this.span(hx + 2, hx + 4, hy + 2, SS);
    else { this.set(hx + 3, hy + 1, INK); this.set(hx + 3, hy + 2, INK); this.set(hx, hy + 1, INK); this.set(hx, hy + 2, INK); }
    this.span(hx + 1, hx + 5, hy, WH); this.span(hx - 2, hx + 1, hy, WH); // brows
    // beard
    const bw = [8, 9, 9, 9, 8, 7, 6, 5, 4, 3, 1];
    for (let r = 0; r < bw.length; r++) {
      const q = r / 10, o = this.beard.x * q * q + (air ? Math.sin(t * 9 - r * .6) * q * .8 : 0), l = hx - 3 + r * .34 + o;
      const y = hy + 4 + r + (air ? -Math.round(clamp(this.vy / 300, -.4, 1.4) * q * 2) : 0);
      for (let i = 0; i < bw[r]; i++) this.set(l + i, y, i < 2 || (r > 2 && (i + r) % 4 === 0) ? BD : WH);
    }
    this.span(hx + 1, hx + 6, hy + 5, WH); this.span(hx + 3, hx + 7, hy + 6, WH); // moustache
    this.span(hx + 4, hx + 7, hy + 2, SK); this.span(hx + 4, hx + 8, hy + 3, SK); this.span(hx + 5, hx + 8, hy + 4, SS); // nose

    // hat
    const by = hy - 2, H = 13, pushY = clamp(this.hat.y, -4, 4);
    let ly = by;
    for (let r = 0; r < H; r++) {
      const q = r / (H - 1), bend = this.hat.x * q * q * 1.25 - q * q * 1.5 + L * .5, w = lerp(9.4, 1.6, Math.pow(q, .86));
      const fold = q > .7 ? (q - .7) * 9 : 0;
      const y = by - 1 - r + Math.round(fold * .55 + pushY * q * q * .8), c = hx + 1 + bend;
      const l = c - w / 2, e = c + w / 2;
      for (let yy = Math.min(y, ly); yy <= Math.max(y, ly - 1); yy++) for (let x = Math.round(l); x < Math.max(Math.round(e), Math.round(l) + 1); x++) { const u = (x - l) / w; this.set(x, yy, u < .32 ? RD : u > .72 ? RL : RM); }
      ly = y;
      if (r < 2) this.span(l, e, y, r ? GO : GD);
      if (r === 5) this.set(c + 1, y, GO);
      if (r === 8) this.set(c - 1, y, GO);
      if (r === H - 1) { this.set(l - 1, y + 1, RM); this.set(l - 1, y + 2, RD); }
    }
    const dr = clamp(this.hat.y * .3, -1, 1);
    for (let x = -9; x <= 10; x++) { const e = Math.abs(x - .5) / 9.5, y = by + Math.round(e * e * (1.6 + dr) - .3); this.set(hx + x, y, x < -3 ? RM : RL); this.set(hx + x, y + 1, RD); }

    // sleeve, staff, hand
    const aim = this.mend > 0 ? -Math.PI / 2 : Math.atan2(Math.sin(this.aim), Math.cos(this.aim) * f), ca = Math.cos(aim), sa = Math.sin(aim);
    const rec = Math.max(0, 1 - this.castT * 5.5), ext = 6 - rec * 4 + (this.charge > 0 ? -2 : 0);
    const ax = CX + 2 + L + lift * 5, ay = ty + 4 - lift * 2;
    const px = ax + ca * ext, py = ay + sa * ext;
    const line = (x0, y0, x1, y1, fn) => { const n = Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))) || 1; for (let i = 0; i <= n; i++) fn(Math.round(lerp(x0, x1, i / n)), Math.round(lerp(y0, y1, i / n)), i / n); };
    line(px - ca * 9, py - sa * 9, px + ca * 10, py + sa * 10, (x, y, u) => { this.set(x, y, WO); if (Math.abs(ca) > .7) this.set(x, y + 1, WD); else this.set(x - 1, y, WD); });
    line(ax - 1, ay, px - ca, py - sa, (x, y, u) => { for (let j = -1; j <= 2; j++) for (let i = -1; i <= 1; i++) this.set(x + i, y + j, j < 1 ? RL : RM); });
    this.span(px - 1, px + 1, py - 1, SK); this.span(px - 1, px + 1, py, SK); this.set(px, py + 1, SS);
    // claw and ember
    const ox = px + ca * 12, oy = py + sa * 12, pulse = Math.sin(t * 7) > 0, big = this.charge;
    this.set(ox - ca * 2 - sa * 2, oy - sa * 2 + ca * 2, WO); this.set(ox - ca * 2 + sa * 2, oy - sa * 2 - ca * 2, WO);
    const rad = 1.6 + big * 2.6 + rec * 1.6 + (pulse ? .25 : 0);
    const hot = this.mend > 0 ? [WH, LV, RL] : [O1, O4, O2];
    this.orb = [ox, oy, rad, hot];

    // outline, then the ember on top without one
    const src = this.ix.slice();
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      if (src[y * S + x]) continue;
      if ((x && src[y * S + x - 1]) || (x < S - 1 && src[y * S + x + 1]) || (y && src[(y - 1) * S + x]) || (y < S - 1 && src[(y + 1) * S + x])) this.ix[y * S + x] = INK;
    }
    for (let y = -6; y <= 6; y++) for (let x = -6; x <= 6; x++) {
      const d = Math.hypot(Math.round(ox) + x - ox, Math.round(oy) + y - oy);
      if (d < rad + 1) this.set(Math.round(ox) + x, Math.round(oy) + y, d < rad * .45 ? hot[0] : d < rad * .85 ? hot[1] : d < rad ? hot[2] : INK);
    }
    // to rgba, mirrored when facing left
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const c = PAL[this.ix[y * S + (f > 0 ? x : S - 1 - x)]], i = (y * S + x) * 4;
      this.px[i] = c[0]; this.px[i + 1] = c[1]; this.px[i + 2] = c[2]; this.px[i + 3] = c[3] === 0 ? 0 : 255;
    }
  }

  draw(r, alpha, dpr) {
    if (this.gone > 0) return;
    this.paint();
    r.setWizard(this.px, S, S);
    const sn = v => Math.round(v * dpr) / dpr;
    const x = sn(lerp(this.lx, this.x, alpha)), y = sn(lerp(this.ly, this.y, alpha));
    const sq = this.squash, w = S * SCALE * (1 + sq * .5), h = S * SCALE * (1 - sq);
    const ox = this.face > 0 ? CX / S : (S - 1 - CX) / S;
    const x0 = x - w * ox - SCALE / 2, y1 = y + (S - FEET - 1) * SCALE * (1 - sq), y0 = y1 - h;
    let v1 = 1, yb = y1;
    if (this.clipY !== null) { yb = Math.min(y1, this.clipY); if (yb <= y0) return; v1 = (yb - y0) / h; }
    if (this.charge > 0) { const [tx, ty] = this.tip(); r.glow(tx, ty, 26 + this.charge * 90, pack(1, .5, .12, .15 + this.charge * .4)); }
    r.quad(x0, y0, x0 + w, yb, 6, 0, 0, 1, v1, 0xffffffff);
  }
}

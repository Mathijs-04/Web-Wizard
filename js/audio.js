// All sound is synthesised on the spot, so there is nothing to download.
const rnd = (a, b) => a + Math.random() * (b - a);

export class Sound {
  constructor() { this.on = true; this.ctx = null; this.view = { y: 0, w: 1, h: 1 }; this.budget = 0; this.last = 0; }
  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const C = window.AudioContext || window.webkitAudioContext;
    if (!C) return;
    const c = this.ctx = new C();
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -16; comp.ratio.value = 5;
    this.out = c.createGain(); this.out.gain.value = this.on ? .55 : 0;
    this.out.connect(comp).connect(c.destination);
    const n = c.sampleRate * 2, b = this.noise = c.createBuffer(1, n, c.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    // hover shimmer, always running, normally silent
    this.hov = c.createGain(); this.hov.gain.value = 0;
    const o = c.createOscillator(), o2 = c.createOscillator(), f = c.createBiquadFilter();
    o.type = 'triangle'; o.frequency.value = 196; o2.type = 'sine'; o2.frequency.value = 294.7; f.type = 'lowpass'; f.frequency.value = 900;
    o.connect(f); o2.connect(f); f.connect(this.hov).connect(this.out); o.start(); o2.start();
    this.hovO = o;
    this.chg = c.createGain(); this.chg.gain.value = 0;
    const p = this.chgO = c.createOscillator(); p.type = 'sawtooth'; p.frequency.value = 80;
    const pf = this.chgF = c.createBiquadFilter(); pf.type = 'lowpass'; pf.frequency.value = 300;
    p.connect(pf).connect(this.chg).connect(this.out); p.start();
  }
  toggle() { this.on = !this.on; if (this.ctx) this.out.gain.setTargetAtTime(this.on ? .55 : 0, this.ctx.currentTime, .02); return this.on; }

  // volume and pan for something at a page position
  at(x, y, vol) {
    const v = this.view, dy = Math.max(0, v.y - y, y - v.y - v.h) / v.h;
    const g = vol * Math.max(0, 1 - dy * .9);
    if (g < .004) return null;
    const c = this.ctx, a = c.createGain(), p = c.createStereoPanner();
    p.pan.value = Math.max(-.8, Math.min(.8, (x / v.w - .5) * 1.5));
    a.connect(p).connect(this.out);
    return { a, g };
  }
  burst(x, y, vol, type, f0, f1, dur, q = 1, att = .002) {
    if (!this.ctx) return;
    const n = this.at(x, y, vol); if (!n) return;
    const c = this.ctx, t = c.currentTime, s = c.createBufferSource(), f = c.createBiquadFilter();
    s.buffer = this.noise; f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    n.a.gain.setValueAtTime(.0001, t); n.a.gain.exponentialRampToValueAtTime(n.g, t + att); n.a.gain.exponentialRampToValueAtTime(.0001, t + dur);
    s.connect(f).connect(n.a); s.start(t, Math.random()); s.stop(t + dur + .02);
  }
  tone(x, y, vol, type, f0, f1, dur, delay = 0) {
    if (!this.ctx) return;
    const n = this.at(x, y, vol); if (!n) return;
    const c = this.ctx, t = c.currentTime + delay, o = c.createOscillator();
    o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    n.a.gain.setValueAtTime(.0001, t); n.a.gain.exponentialRampToValueAtTime(n.g, t + .004); n.a.gain.exponentialRampToValueAtTime(.0001, t + dur);
    o.connect(n.a); o.start(t); o.stop(t + dur + .02);
  }
  spend(cost) { // at most a handful of impact sounds at once
    const now = performance.now();
    this.budget = Math.max(0, this.budget - (now - this.last) / 28); this.last = now;
    if (this.budget + cost > 7) return false;
    this.budget += cost; return true;
  }

  hit(kind, x, y, v, m) {
    if (!this.ctx || !this.spend(m > 400 ? .7 : 1)) return;
    const vol = Math.min(.5, v / 1500) * Math.min(1, .18 + m / 1500), low = Math.min(1, m / 2500);
    if (kind === 'ceramic') this.tone(x, y, vol * .6, 'triangle', rnd(1500, 2600), 900, .07);
    else if (kind === 'steel') { this.tone(x, y, vol * .5, 'triangle', rnd(420, 560), 400, .35); this.tone(x, y, vol * .3, 'sine', rnd(1130, 1300), 1100, .25); }
    else if (kind === 'wood') this.tone(x, y, vol * .9, 'triangle', rnd(300, 420) * (1 - low * .55), 110, .09);
    else this.tone(x, y, vol, 'sine', 190 - low * 110, 48, .1 + low * .12);
    if (m > 160) this.burst(x, y, vol * .5, 'lowpass', 1300 - low * 700, 180, .06 + low * .1);
  }
  tick(x, y, size) { if (this.ctx && this.spend(.8)) this.tone(x, y, .05, 'triangle', 1900 - Math.min(1300, size * 18), 700, .035); }
  crash(kind, x, y, area) {
    if (!this.ctx || !this.spend(.6)) return;
    const big = Math.min(1, area / 60000);
    if (kind === 'ceramic') {
      this.burst(x, y, .32, 'highpass', 3200, 5200, .22);
      for (let i = 0; i < 6; i++) this.tone(x, y, rnd(.04, .1), 'triangle', rnd(1800, 4600), rnd(1500, 3000), rnd(.05, .16), rnd(0, .16));
    } else {
      this.burst(x, y, .24 + big * .3, 'lowpass', 1900, 160, .2 + big * .35);
      this.tone(x, y, .3, 'sine', 120, 38, .22 + big * .2);
      for (let i = 0; i < 4; i++) this.burst(x, y, rnd(.05, .13), 'bandpass', rnd(500, 1800), 300, rnd(.03, .07), 3, .001 + rnd(0, .12));
    }
  }
  creak(x, y) { if (!this.ctx) return; for (let i = 0; i < 4; i++) this.tone(x, y, .05, 'sawtooth', rnd(130, 210), rnd(150, 260), .06, i * .07 + rnd(0, .03)); }
  snap(x, y) { this.burst(x, y, .25, 'bandpass', 2400, 700, .05, 2); }
  rumble(y) {
    if (!this.ctx) return;
    const x = this.view.w / 2;
    this.burst(x, y, .7, 'lowpass', 190, 50, 2.6, .8, .25);
    for (let i = 0; i < 9; i++) this.tone(x, y, .16, 'sine', rnd(60, 100), 32, .3, i * .17 + rnd(0, .1));
  }
  boom(x, y, R) {
    if (!this.ctx) return;
    const k = Math.min(1, (R - 60) / 200);
    this.burst(x, y, .62 + k * .3, 'lowpass', 3400, 90, .42 + k * .7);
    this.tone(x, y, .75 + k * .3, 'sine', 170 - k * 50, 30, .38 + k * .6);
    this.burst(x, y, .3, 'highpass', 2600, 1200, .07);
    this.burst(x, y, .16, 'bandpass', 900, 260, .9 + k * .5, .7, .1);
  }
  cast(x, y, k) { this.burst(x, y, .26 + k * .2, 'bandpass', 500, 2600, .16 + k * .1, 1.2, .02); this.tone(x, y, .16, 'triangle', 330 + k * -120, 900, .13); }
  charge(k) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.chg.gain.setTargetAtTime(k > 0 ? .03 + k * .07 : 0, t, .03);
    this.chgO.frequency.setTargetAtTime(70 + k * 190, t, .04); this.chgF.frequency.setTargetAtTime(240 + k * 1900, t, .04);
  }
  hover(on) { if (this.ctx) { const t = this.ctx.currentTime; this.hov.gain.setTargetAtTime(on ? .055 : 0, t, .06); this.hovO.frequency.setTargetAtTime(on ? 220 : 180, t, .12); } }
  step(x, y) { this.tone(x, y, .06, 'triangle', rnd(210, 260), 110, .04); }
  land(x, y, v) { this.tone(x, y, Math.min(.35, v / 2600), 'sine', 170, 55, .1); }
  slam(x, y) { this.tone(x, y, .7, 'sine', 130, 32, .35); this.burst(x, y, .35, 'lowpass', 1100, 120, .25); }
  poof(x, y) { this.burst(x, y, .22, 'bandpass', 700, 3000, .2, 1.5); [523, 784, 1047].forEach((f, i) => this.tone(x, y, .08, 'triangle', f, f, .14, i * .04)); }
  mend() {
    if (!this.ctx) return;
    const { w, y, h } = this.view;
    [262, 330, 392, 494, 523, 659, 784, 988, 1047, 1319, 1568].forEach((f, i) => { this.tone(w * (.2 + i * .06), y + h / 2, .11, 'triangle', f, f, .5, i * .13); this.tone(w / 2, y + h / 2, .04, 'sine', f * 2, f * 2, .6, i * .13 + .03); });
    this.burst(w / 2, y + h / 2, .2, 'bandpass', 300, 5200, 1.9, .9, 1.2);
  }
}

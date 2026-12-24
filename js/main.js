import { scan } from './scan.js';
import { Renderer, pack } from './render.js';
import { World } from './world.js';
import { Fx } from './fx.js';
import { Sound } from './audio.js';
import { Wizard } from './wizard.js';

const $ = id => document.getElementById(id);
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const site = $('site'), calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const DEBUG = new URLSearchParams(location.search).has('debug');

const STEP = 1 / 120;
const key = { w: false, a: false, s: false, d: false };
const mouse = { x: innerWidth * .6, y: innerHeight * .5, down: false, held: 0 };
// He always starts at the headline, also after a reload halfway down the page.
history.scrollRestoration = 'manual'; scrollTo(0, 0);
const cam = { y: 0, now: 0, set: 0, vx: 0, vy: 0, manual: false, moved: false };
const balls = [];
let R, W, fx, snd, wiz, dpr = 1, vw = 0, vh = 0, mode = 'wait', modeT = 0, acc = 0, last = 0, cool = 0, slow = 1, stopT = 0;

// ---- the source code behind the page ---------------------------------------
function backdrop() {
  const src = site.innerHTML.replace(/<svg([^>]*?)>[\s\S]*?<\/svg>/g, (m, a) => `<svg${a.replace(/ (data-\w+|viewBox|aria-hidden|preserveAspectRatio)="[^"]*"/g, '')}/>`)
    .replace(/ data-[\w-]+(="[^"]*")?/g, '').replace(/ style="[^"]{70,}"/g, ' style="…"').replace(/\n\s*\n/g, '\n');
  const esc = src.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/(&lt;\/?)([\w-]+)/g, '$1<i>$2</i>').replace(/="([^"]*)"/g, '="<u>$1</u>"');
  const pre = document.createElement('pre');
  pre.innerHTML = esc + '\n' + esc;
  $('void').replaceChildren(pre);
  return pre;
}
const pre = backdrop();

// ---- setup -----------------------------------------------------------------
async function setup(first) {
  dpr = Math.min(devicePixelRatio || 1, 2);
  vw = document.documentElement.clientWidth; vh = innerHeight;
  R.resize(vw, vh, dpr);
  site.style.transform = '';
  for (const s of site.children) s.style.visibility = '';
  const scene = await scan(site, dpr, R.maxTex);
  R.setAtlas(scene.pages);
  W.build(scene);
  pre.style.height = Math.max(vh * 1.2, scene.H * .25 + vh) + 'px';
  if (!first) { fx.clear(); balls.length = 0; wiz.x = clamp(wiz.x, 20, W.W - 20); wiz.y = Math.min(wiz.y, W.H - 40); }
}

async function boot() {
  fx = new Fx(); fx.calm = calm;
  snd = new Sound();
  try { R = new Renderer($('stage')); } catch (e) { console.warn('No WebGL2, so the website survives:', e.message); return; }
  W = new World(fx, snd);
  wiz = new Wizard(W, fx, snd);
  wiz.onSlam = (x, y) => { if (!calm) R.shock(x, y, 11, 620); used('drop'); };
  try { await Promise.race([Promise.all([400, 500, 600, 700, 750, 800].map(w => document.fonts.load(`${w} 20px "Schibsted Grotesk"`))), new Promise(r => setTimeout(r, 4000))]); await document.fonts.ready; } catch {}
  await setup(true);
  document.documentElement.classList.add('playing');
  listen();
  // He is hiding behind the first letter of the headline.
  const first = W.panels.find(p => p.kind === 'letter') || { x: 200, y: 200, w: 60 };
  wiz.x = wiz.lx = first.x + first.w * .5; wiz.home = first.y; wiz.y = wiz.ly = first.y + 60; wiz.clipY = first.y; wiz.aim = -.4;
  mode = 'hide'; modeT = 0;
  last = performance.now();
  requestAnimationFrame(frame);
}

let resizeT = 0;
function onResize() {
  const w = document.documentElement.clientWidth;
  if (w === vw && Math.min(devicePixelRatio || 1, 2) === dpr) { vh = innerHeight; R.resize(vw, vh, dpr); return; }
  clearTimeout(resizeT);
  resizeT = setTimeout(() => setup(false), 180);
}

// ---- input -----------------------------------------------------------------
const MAP = { w: 'w', a: 'a', s: 's', d: 'd', arrowup: 'w', arrowleft: 'a', arrowdown: 's', arrowright: 'd', ' ': 'w' };
const hints = new Set();
function used(k) {
  if (hints.has(k)) return;
  hints.add(k);
  const el = document.querySelector(`#keys [data-k="${k}"]`);
  if (el) el.classList.add('used');
  if (hints.size >= 4) setTimeout(() => $('keys').classList.add('done'), 900);
}
function press(k, on) {
  key[k] = on;
  if (on) { cam.manual = false; enter(); }
}
function listen() {
  addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = MAP[e.key.toLowerCase()];
    snd.unlock();
    if (k) { e.preventDefault(); if (!e.repeat) press(k, true); }
    else if (e.repeat) return;
    else if (e.key.toLowerCase() === 'r') restore();
    else if (e.key.toLowerCase() === 'm') sound();
  });
  addEventListener('keyup', e => { const k = MAP[e.key.toLowerCase()]; if (k) press(k, false); });
  addEventListener('blur', () => { for (const k in key) key[k] = false; mouse.down = false; });
  addEventListener('pointermove', e => { mouse.x = e.clientX; mouse.y = e.clientY; });
  addEventListener('pointerdown', e => {
    if (e.target.closest('#hud button, #pad') || e.button !== 0 || e.clientX >= vw) return;
    snd.unlock();
    mouse.x = e.clientX; mouse.y = e.clientY;
    if (mode !== 'play') enter();
    mouse.down = true; mouse.held = 0;
    if (cool <= 0) { cast(0); used('cast'); }
  });
  addEventListener('pointerup', () => release());
  addEventListener('pointercancel', () => { mouse.down = false; wiz.charge = 0; snd.charge(0); });
  site.addEventListener('click', e => { if (e.target.closest('a')) e.preventDefault(); });
  addEventListener('dragstart', e => e.preventDefault());
  addEventListener('contextmenu', e => { if (!e.target.closest('#hud')) e.preventDefault(); });
  addEventListener('wheel', e => {
    if (e.ctrlKey) return;
    e.preventDefault();
    cam.manual = true;
    cam.y = clamp(cam.y + e.deltaY * (e.deltaMode ? 30 : 1), 0, Math.max(0, W.H - vh));
  }, { passive: false });
  addEventListener('scroll', () => { if (Math.abs(scrollY - cam.set) > 3) { cam.manual = true; cam.y = scrollY; cam.now = scrollY; cam.set = scrollY; } });
  addEventListener('resize', onResize);
  $('btn-restore').onclick = () => { snd.unlock(); restore(); };
  $('btn-sound').onclick = () => { snd.unlock(); sound(); };
  if (matchMedia('(pointer: coarse)').matches) {
    $('pad').hidden = false;
    for (const b of $('pad').children) {
      const k = b.dataset.key;
      b.addEventListener('pointerdown', e => { e.preventDefault(); snd.unlock(); press(k, true); });
      for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(ev, () => press(k, false));
    }
  }
}
function sound() { const on = snd.toggle(); $('btn-sound').setAttribute('aria-pressed', on); $('btn-sound').querySelector('span').textContent = on ? 'Sound on' : 'Sound off'; }

// ---- the entrance ----------------------------------------------------------
function enter() {
  if (mode !== 'hide') return;
  mode = 'play'; modeT = 0;
  wiz.vy = -470; wiz.y = Math.min(wiz.y, wiz.home + 30); wiz.ly = wiz.y;
  fx.sparkle(wiz.x, wiz.home, 14, 200);
  $('hud').hidden = false;
}
function peek(dt) {
  // hat first, then eyes, a look around, down again, and out
  modeT += dt;
  const t = modeT, k = [[0, 64], [.7, 64], [1.15, 30], [1.6, 30], [1.9, 17], [2.9, 17], [3.1, 40], [3.35, 40]];
  let y = 40;
  for (let i = 1; i < k.length; i++) if (t < k[i][0]) { const [a, p] = k[i - 1], [b, q] = k[i]; let u = clamp((t - a) / (b - a), 0, 1); u = u * u * (3 - 2 * u); y = p + (q - p) * u; break; }
  wiz.lx = wiz.x; wiz.y = wiz.ly = wiz.home + y; wiz.vx = wiz.vy = 0; wiz.t += dt;
  wiz.face = t > 2.05 && t < 2.5 ? -1 : 1;
  wiz.aim = -Math.PI / 2 + (wiz.face > 0 ? .5 : -.5);
  wiz.blink = t > 2.6 && t < 2.72 ? -.05 : 1;
  wiz.hat.x += (-2.5 + Math.sin(t * 9) * .8 - wiz.hat.x) * .1;
  if (t > 3.35) enter();
}

// ---- spells ----------------------------------------------------------------
function target() { return [mouse.x + cam.vx, mouse.y + cam.vy]; }
function cast(charge) {
  const [mx, my] = target();
  wiz.aim = Math.atan2(my - (wiz.y - 33), mx - wiz.x); wiz.face = Math.cos(wiz.aim) >= 0 ? 1 : -1;
  wiz.castT = 1;
  let [x, y] = wiz.tip();
  // when aiming closer than the end of the staff, start at the hand
  if (Math.hypot(mx - wiz.x, my - wiz.y + 33) < 44) { x = wiz.x; y = wiz.y - 33; }
  const d = Math.hypot(mx - x, my - y), a = Math.atan2(my - y, mx - x);
  const v = 1150 - charge * 250;
  const b = { x, y, px: x, py: y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, left: Math.max(d, 4), r: 8 + charge * 16, R: 88 + charge * 150, charge, t: 0 };
  balls.push(b);
  wiz.castT = 0; cool = .15;
  wiz.vx -= Math.cos(a) * (60 + charge * 300); if (!wiz.ground) wiz.vy -= Math.sin(a) * (50 + charge * 320);
  snd.cast(x, y, charge);
  for (let i = 0; i < 6 + charge * 14; i++) fx.trail(x, y, -b.vx * .4, -b.vy * .4, 6 + charge * 8);
}
function release() {
  if (mouse.down && wiz.charge > .12 && mode === 'play') { cast(wiz.charge); used('charge'); }
  mouse.down = false; wiz.charge = 0; snd.charge(0);
}
// The page is flat and the wizard stands in front of it, so a fireball lands
// exactly where you aim. Only debris that is tumbling through the air is in
// front as well, and that you can shoot down.
function flying(x, y) {
  let hit = false;
  W.phys.query(x - 5, y - 5, x + 5, y + 5, s => {
    const b = s.body;
    if (b.fixed || b.asleep || b.touching || b.area < 700 || b.age < .12) return;
    for (let i = 0; i < s.n; i++) if ((x - s.wx[i]) * s.nx[i] + (y - s.wy[i]) * s.ny[i] > 5) return;
    hit = true;
  });
  return hit;
}
function flyBalls(dt) {
  for (let i = balls.length - 1; i >= 0; i--) {
    const b = balls[i];
    b.px = b.x; b.py = b.y; b.t += dt;
    const v = Math.hypot(b.vx, b.vy), dist = Math.min(v * dt, b.left), n = Math.ceil(dist / 6) || 1;
    let hit = false;
    for (let k = 0; k < n && !hit; k++) {
      b.x += b.vx / v * dist / n; b.y += b.vy / v * dist / n;
      if (b.t > .02) hit = flying(b.x, b.y);
    }
    b.left -= dist;
    fx.trail(b.x, b.y, b.vx, b.vy, b.r * .8);
    if (hit || b.left <= .5 || b.x < -40 || b.x > W.W + 40 || b.y < -40 || b.y > W.H) { balls.splice(i, 1); boom(b.x, clamp(b.y, 2, W.H - 4), b.R, b.charge); }
  }
}
function boom(x, y, r, charge) {
  W.blast(x, y, r, { pow: 820 + charge * 520 });
  fx.explosion(x, y, r);
  snd.boom(x, y, r);
  if (!calm) {
    R.shock(x, y, 7 + charge * 15, 760 + charge * 240);
    W.shake = Math.max(W.shake, 4.5 + charge * 13);
    stopT = Math.max(stopT, .035 + charge * .07);
    if (charge > .6) slow = .3;
  }
  // lingering flames on the edge of the hole
  for (let i = 0; i < 5 + charge * 10; i++) {
    const a = Math.random() * 6.28, q = r * (.55 + Math.random() * .3), X = x + Math.cos(a) * q, Y = y + Math.sin(a) * q;
    for (let k = 0; k < 9; k++) W.later(.1 + k * .13 + Math.random() * .1, () => fx.flame(X, Y, 1.1 - k * .08));
  }
}

function restore() {
  if (mode !== 'play' || !W.restore()) return;
  W.aimRewind(wiz.x, wiz.y);
  balls.length = 0; release();
  wiz.mend = W.rewind.dur;
  snd.mend();
}

// ---- camera ----------------------------------------------------------------
function camera(dt) {
  const max = Math.max(0, W.H - vh);
  if (!cam.manual && mode === 'play') {
    const y = wiz.y - 30 - cam.y, lo = vh * .34, hi = vh * .6;
    if (y < lo) cam.y += (y - lo) * (1 - Math.exp(-dt * 7)); else if (y > hi) cam.y += (y - hi) * (1 - Math.exp(-dt * 8));
  }
  cam.y = clamp(cam.y, 0, max);
  cam.now += (cam.y - cam.now) * (1 - Math.exp(-dt * (cam.manual ? 16 : 14)));
  if (Math.abs(cam.now - cam.y) < .3) cam.now = cam.y;
  const y = Math.round(cam.now * dpr) / dpr;
  if (Math.abs(scrollY - y) > .01) scrollTo(0, y);
  cam.set = y;
  // scrolled away like a normal visitor? He blinks along.
  if (cam.manual && mode === 'play' && !wiz.mend) {
    const sy = wiz.y - cam.now;
    if (sy < 20 || sy > vh + 50) {
      fx.poof(wiz.x, wiz.cy); snd.poof(wiz.x, cam.now + vh / 2);
      wiz.clipY = null;
      wiz.y = wiz.ly = cam.now + vh * (sy < 20 ? .3 : .42); wiz.lx = wiz.x; wiz.vy = 0; wiz.vx = 0; wiz.float = true; wiz.ground = false;
      fx.poof(wiz.x, wiz.cy);
    }
  }
}

// ---- loop ------------------------------------------------------------------
function advance(dt) {
  if (stopT > 0) { stopT -= dt; dt *= .05; }
  slow += (1 - slow) * Math.min(1, dt * 3.2);
  const g = dt * slow;
  cool -= dt;

  if (mode === 'hide') peek(dt);
  const [mx, my] = target();
  if (mode === 'play') {
    if (wiz.mend > 0) wiz.mend = Math.max(0, wiz.mend - dt);
    wiz.aim = Math.atan2(my - (wiz.y - 33), mx - wiz.x); if (Math.abs(mx - wiz.x) > 6) wiz.face = mx > wiz.x ? 1 : -1;
    if (mouse.down && !wiz.mend) {
      mouse.held += dt;
      if (mouse.held > .2) {
        wiz.charge = clamp((mouse.held - .2) / 1.05, .01, 1); snd.charge(wiz.charge);
        const [tx, ty] = wiz.tip(), a = Math.random() * 6.28, d = 30 + 40 * wiz.charge;
        fx.add(0, tx, ty, 0, 0, 4 + wiz.charge * 13 + Math.random() * 3, .07, 0, 0, 0, .9);
        if (Math.random() < .5) fx.add(4, tx + Math.cos(a) * d, ty + Math.sin(a) * d, -Math.cos(a) * d * 4, -Math.sin(a) * d * 4, 2, .22, 0, 0, 0);
        if (wiz.charge >= 1 && !calm) W.shake = Math.max(W.shake, 1.2);
      }
    }
  }

  if (W.rewind) {
    W.rewind.t += dt;
    if (W.rewind.t > W.rewind.dur) { const s = R.shocks; W.build(); fx.clear(); fx.poof(wiz.x, wiz.cy - 20); wiz.fallFrom = wiz.y; R.shocks = s; snd.poof(wiz.x, wiz.y); wiz.float = true; }
  }
  acc += Math.min(g, .05);
  const heavy = W.phys.awake.length > 520, h = heavy ? STEP * 2 : STEP;
  let n = 0;
  // too slow for real time? Then it falls in slow motion, which suits it.
  const most = heavy ? 2 : 6;
  while (acc >= h && n++ < most) {
    acc -= h;
    if (!W.rewind) { W.step(h); flyBalls(h); }
    if (mode === 'play') wiz.step(h, W.rewind ? {} : key);
  }
  if (n > most) acc = 0;
  if (mode === 'play') {
    if (key.a || key.d) used('walk'); if (key.w) used('hover'); if (key.s) used('drop');
  }
  snd.hover(mode === 'play' && (key.w || wiz.mend > 0));
  fx.update(g); R.tick(g); W.tidy(g);
  W.shake *= Math.exp(-dt * 6.5); if (W.shake < .15) W.shake = 0;
  return acc / h;
}

function render(alpha) {
  const sh = calm ? 0 : W.shake, dx = sh ? Math.round((Math.random() - .5) * 2 * sh * dpr) / dpr : 0, dy = sh ? Math.round((Math.random() - .5) * 2 * sh * dpr) / dpr : 0;
  cam.vx = 0; cam.vy = cam.set;
  if (dx || dy || cam.moved) { site.style.transform = dx || dy ? `translate(${-dx}px,${-dy}px)` : ''; cam.moved = dx || dy; }
  pre.style.transform = `translate(${-dx * .4}px,${-Math.round(cam.set * .22) - dy * .4}px)`;
  const top = cam.set, bot = top + vh;
  R.begin(dx, top + dy, W.time);
  W.draw(R, top, bot, alpha);
  fx.drawCrumbs(R, top, bot);
  for (const b of balls) R.glow(b.x, b.y, 70 + b.charge * 130, pack(1, .5, .1, .5));
  wiz.draw(R, alpha, dpr);
  fx.drawMagic(R, top, bot);
  for (const b of balls) {
    const x = b.px + (b.x - b.px) * alpha, y = b.py + (b.y - b.py) * alpha;
    R.splat(x, y, b.r * 1.9, .8, 0, 0, 0); R.splat(x, y, b.r * 1.1, .9, 0, 0, 0);
  }
  R.end();
}

let hudT = 0, shown = -1;
function hud(dt) {
  if ((hudT -= dt) > 0) return;
  hudT = .1;
  const p = Math.round(W.standing() * 100);
  if (p === shown) return;
  shown = p;
  $('meter-num').textContent = p + '%';
  $('meter-bar').style.width = p + '%';
  $('meter-label').textContent = p > 0 && p < 16 ? 'Barely standing' : p === 0 ? 'Nothing standing' : 'Still standing';
  document.querySelector('.meter').classList.toggle('done', p < 16);
}

let fps = 60;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = clamp((now - last) / 1000, 0, .1); last = now;
  if (!dt) return;
  fps += (1 / dt - fps) * .05;
  tick(dt);
}
function tick(dt) {
  camera(dt);
  snd.view.y = cam.set; snd.view.w = vw; snd.view.h = vh;
  cam.vx = 0; cam.vy = cam.set;
  render(advance(Math.min(dt, .05)));
  hud(dt);
}

if (DEBUG) window.game = { get R() { return R; }, get W() { return W; }, get wiz() { return wiz; }, fx: () => fx, key, mouse, cam, balls, tick, boom, cast, enter, get mode() { return mode; }, get fps() { return fps; }, restore };
boot();

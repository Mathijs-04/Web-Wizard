// Reads the live DOM and turns it into things that can break:
//   panels  every element with a background, every svg, every display letter
//   glyphs  every character of running text
//   lines   text baselines the wizard can stand on
// Each one is painted into a texture atlas at the exact device pixels the
// browser used, so swapping the DOM for WebGL is invisible.

const rgba = s => {
  const m = s && s.match(/[\d.]+/g);
  return m ? [m[0] / 255, m[1] / 255, m[2] / 255, m[3] === undefined ? 1 : +m[3]] : [0, 0, 0, 0];
};

function gradient(ctx, css, x, y, w, h) {
  const inner = css.slice(css.indexOf('(') + 1, css.lastIndexOf(')'));
  const parts = inner.split(/,(?![^(]*\))/).map(s => s.trim());
  const deg = /deg$/.test(parts[0]) ? parseFloat(parts.shift()) : 180;
  const g = deg === 90 ? ctx.createLinearGradient(x, 0, x + w, 0) : ctx.createLinearGradient(0, y, 0, y + h);
  parts.forEach((p, i) => {
    const m = p.match(/^(rgba?\([^)]*\))\s*([\d.]+)?/);
    if (m) g.addColorStop(Math.min(1, m[2] === undefined ? i / (parts.length - 1) : m[2] / 100), m[1]);
  });
  return g;
}

const probes = new Map();
const pen = document.createElement('canvas').getContext('2d');
function fontOf(el) {
  const cs = getComputedStyle(el);
  const font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  let f = probes.get(font);
  if (!f) {
    const d = document.createElement('div');
    d.style.cssText = 'position:absolute;left:0;top:0;visibility:hidden;white-space:nowrap;letter-spacing:0;line-height:normal';
    d.style.fontWeight = cs.fontWeight; d.style.fontSize = cs.fontSize; d.style.fontFamily = cs.fontFamily;
    const t = document.createTextNode('x'), b = document.createElement('span');
    b.style.cssText = 'display:inline-block;width:0;height:0';
    d.append(t, b); document.body.append(d);
    const r = document.createRange(); r.selectNodeContents(t);
    const asc = b.getBoundingClientRect().bottom - r.getBoundingClientRect().top;
    d.remove();
    pen.font = font;
    f = { font, asc, size: parseFloat(cs.fontSize), xh: pen.measureText('x').actualBoundingBoxAscent };
    probes.set(font, f);
  }
  return { f, color: cs.color };
}

export async function scan(site, dpr, maxTex) {
  const W = site.offsetWidth, H = site.offsetHeight;
  const base = site.getBoundingClientRect();
  const snap = v => Math.round(v * dpr) / dpr;
  const jobs = [], sections = [];
  const S = Math.min(maxTex, dpr > 1.2 || W > 1700 ? 4096 : 2048);
  let order = 0;
  probes.clear();

  const box = el => {
    const r = el.getBoundingClientRect();
    const x = snap(r.left - base.left), y = snap(r.top - base.top);
    return { x, y, w: snap(r.right - base.left) - x, h: snap(r.bottom - base.top) - y };
  };
  const job = (o, x, y, w, h, draw) => {
    let k = dpr;
    const lim = S - 4;
    if (w * k > lim || h * k > lim) k = Math.min(lim / w, lim / h);
    const X0 = Math.floor(x * k) - 1, Y0 = Math.floor(y * k) - 1;
    jobs.push({ o, k, X0, Y0, w: Math.ceil((x + w) * k) + 1 - X0, h: Math.ceil((y + h) * k) + 1 - Y0, draw });
  };

  for (const el of site.children) {
    const sec = { el, panels: [], glyphs: [], lines: [], words: [], ...box(el) };
    sections.push(sec);

    const panel = (el, parent, b, extra) => {
      const p = {
        id: order, order: order++, el, sec, parent, kids: [], ...b,
        kind: 'card', mat: 'card', radius: 0, color: [1, 1, 1, 1], flat: false, soft: false,
        tex: -1, us: 1 / 2048, uo: 0, vo: 0, ...extra,
      };
      if (parent) parent.kids.push(p);
      sec.panels.push(p);
      return p;
    };

    const text = (node, parent) => {
      const host = node.parentElement;
      const { f, color } = fontOf(host);
      const big = !!host.closest('[data-letters]');
      const range = document.createRange();
      const s = node.data;
      let line = null, word = null;
      for (let i = 0; i < s.length; i++) {
        const ch = s[i];
        if (/\s/.test(ch)) { word = null; continue; }
        range.setStart(node, i); range.setEnd(node, i + 1);
        const r = range.getClientRects()[0];
        if (!r || !r.width) continue;
        const left = r.left - base.left, by = snap(r.top - base.top + f.asc);
        pen.font = f.font;
        const m = pen.measureText(ch);
        const x = left - m.actualBoundingBoxLeft, y = by - m.actualBoundingBoxAscent;
        const w = m.actualBoundingBoxLeft + m.actualBoundingBoxRight, h = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
        const draw = ctx => {
          ctx.font = f.font; ctx.fillStyle = color; ctx.textBaseline = 'alphabetic';
          ctx.fillText(ch, left, by);
        };
        if (big) {
          const p = panel(null, parent, { x, y, w, h }, { kind: 'letter', mat: 'letter', soft: true, color: rgba(color) });
          job(p, x, y, w, h, draw);
          continue;
        }
        const g = { ch, x, y, w, h, cx: x + w / 2, cy: y + h / 2, panel: parent, sec, size: f.size, color: rgba(color), solid: f.size >= 30 };
        job(g, x, y, w, h, draw);
        if (!word) { word = []; sec.words.push(word); }
        word.push(g); g.word = word;
        if (!line || Math.abs(line.by - by) > 2) {
          line = { by, y: by - f.xh, x0: x, x1: x, glyphs: [], sec, size: f.size };
          sec.lines.push(line);
        }
        line.glyphs.push(g); g.line = line;
        line.x0 = Math.min(line.x0, x); line.x1 = Math.max(line.x1, x + w);
        sec.glyphs.push(g);
      }
    };

    const visit = (el, parent) => {
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') return;
      const d = el.dataset;
      if (el instanceof SVGSVGElement) {
        const b = box(el);
        if (!b.w || !b.h) return;
        const p = panel(el, parent, b, { kind: d.kind || 'pic', mat: d.mat || 'paper', soft: true });
        const c = el.cloneNode(true);
        c.setAttribute('width', b.w); c.setAttribute('height', b.h);
        c.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
        const img = new Image();
        img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(c));
        p.ready = img.decode().catch(() => {});
        job(p, b.x, b.y, b.w, b.h, ctx => ctx.drawImage(img, b.x, b.y, b.w, b.h));
        return;
      }
      const bg = rgba(cs.backgroundColor), hasGrad = cs.backgroundImage.startsWith('linear-gradient');
      let me = parent;
      if (bg[3] > 0 || hasGrad || d.kind === 'wall') {
        const b = box(el), radius = Math.min(parseFloat(cs.borderTopLeftRadius) || 0, b.w / 2, b.h / 2);
        const kind = d.kind || 'card';
        me = panel(el, parent, b, { kind, mat: d.mat || (kind === 'wall' ? 'wall' : 'card'), radius, color: bg });
        if (!hasGrad && !radius) me.flat = true;
        else {
          const grad = cs.backgroundImage;
          job(me, b.x, b.y, b.w, b.h, ctx => {
            ctx.beginPath(); ctx.roundRect(b.x, b.y, b.w, b.h, radius);
            if (bg[3] > 0) { ctx.fillStyle = cs.backgroundColor; ctx.fill(); }
            if (hasGrad) { ctx.fillStyle = gradient(ctx, grad, b.x, b.y, b.w, b.h); ctx.fill(); }
          });
        }
      }
      for (const n of el.childNodes) {
        if (n.nodeType === 3) { if (n.data.trim()) text(n, me); }
        else if (n.nodeType === 1) visit(n, me);
      }
    };
    visit(el, null);
  }

  await Promise.all(sections.flatMap(s => s.panels.map(p => p.ready)));

  // Shelf-pack everything, tallest first, and paint.
  jobs.sort((a, b) => b.h - a.h);
  const pages = [];
  let cur = null, x = 0, y = 0, rowH = 0;
  const fresh = () => {
    const c = document.createElement('canvas'); c.width = c.height = S;
    cur = c.getContext('2d', { willReadFrequently: true });
    pages.push(c); x = y = rowH = 0;
  };
  fresh();
  let n = 0;
  for (const j of jobs) {
    if (x + j.w > S) { x = 0; y += rowH; rowH = 0; }
    if (y + j.h > S) fresh();
    cur.save();
    cur.beginPath(); cur.rect(x, y, j.w, j.h); cur.clip();
    cur.setTransform(j.k, 0, 0, j.k, x - j.X0, y - j.Y0);
    j.draw(cur);
    cur.restore();
    const o = j.o;
    o.tex = pages.length - 1;
    o.us = j.k / S; o.uo = (x - j.X0) / S; o.vo = (y - j.Y0) / S;
    // the full painted cell, in page coordinates
    o.qx0 = j.X0 / j.k; o.qy0 = j.Y0 / j.k; o.qx1 = (j.X0 + j.w) / j.k; o.qy1 = (j.Y0 + j.h) / j.k;
    if (o.kids) sample(o, cur, x, y, j);
    x += j.w; rowH = Math.max(rowH, j.h);
    if (++n % 300 === 0) await new Promise(r => setTimeout(r));
  }
  return { W, H, sections, pages };
}

// Coarse opacity mask (one sample per 2px) plus a few colours for the crumbs.
function sample(p, ctx, ax, ay, j) {
  const d = ctx.getImageData(ax, ay, j.w, j.h).data;
  const step = 2, mw = Math.max(1, Math.ceil(p.w / step)), mh = Math.max(1, Math.ceil(p.h / step));
  const mask = new Uint8Array(mw * mh);
  p.colors = [];
  let count = 0, sx = 0, sy = 0;
  for (let y = 0; y < mh; y++) for (let x = 0; x < mw; x++) {
    const px = Math.min(j.w - 1, Math.floor((p.x + (x + .5) * step) * j.k - j.X0)), py = Math.min(j.h - 1, Math.floor((p.y + (y + .5) * step) * j.k - j.Y0));
    const i = (py * j.w + px) * 4;
    if (d[i + 3] > 110) {
      mask[y * mw + x] = 1; count++; sx += x; sy += y;
      if ((x * 7 + y * 13) % 97 === 0 && p.colors.length < 24) p.colors.push([d[i] / 255, d[i + 1] / 255, d[i + 2] / 255, 1]);
    }
  }
  if (!p.colors.length) p.colors.push(p.color);
  if (p.soft) {
    p.mask = mask; p.mw = mw; p.mh = mh; p.fill = count / (mw * mh);
    // an opaque point near the middle, for the nail
    const cx = sx / count, cy = sy / count;
    let best = 1e9;
    for (let y = 0; y < mh; y++) for (let x = 0; x < mw; x++) if (mask[y * mw + x]) {
      const e = (x - cx) ** 2 + (y - cy) ** 2;
      if (e < best) { best = e; p.nail = [p.x + (x + .5) * step, p.y + (y + .5) * step]; }
    }
  }
}

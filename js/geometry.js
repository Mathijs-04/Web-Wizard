// Convex polygon helpers.
// A polygon is a flat array with stride 3: [x, y, tag, x, y, tag, ...], wound
// clockwise on screen. `tag` belongs to the edge that STARTS at that vertex:
//   0        original outline of the element
//   0..1     fracture edge, value = how visible the crack is
export const NEW = 9;

export const rectPoly = (x, y, w, h) => [x, y, 0, x + w, y, 0, x + w, y + h, 0, x, y + h, 0];

export function measure(p) {
  let a = 0, cx = 0, cy = 0;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const ox = p[0], oy = p[1];
  for (let i = 0, n = p.length; i < n; i += 3) {
    const j = i + 3 === n ? 0 : i + 3;
    const ax = p[i] - ox, ay = p[i + 1] - oy, bx = p[j] - ox, by = p[j + 1] - oy;
    const k = ax * by - bx * ay;
    a += k; cx += (ax + bx) * k; cy += (ay + by) * k;
    if (p[i] < x0) x0 = p[i]; if (p[i] > x1) x1 = p[i];
    if (p[i + 1] < y0) y0 = p[i + 1]; if (p[i + 1] > y1) y1 = p[i + 1];
  }
  a /= 2;
  if (Math.abs(a) < 1e-6) return { a: 0, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, x0, y0, x1, y1 };
  return { a, cx: ox + cx / (6 * a), cy: oy + cy / (6 * a), x0, y0, x1, y1 };
}

// Keep the side where n·p <= d.
export function clip(p, nx, ny, d, tag) {
  const out = [];
  const n = p.length;
  let pd = nx * p[0] + ny * p[1] - d;
  for (let i = 0; i < n; i += 3) {
    const j = i + 3 === n ? 0 : i + 3;
    const qd = nx * p[j] + ny * p[j + 1] - d;
    if (pd <= 0) {
      out.push(p[i], p[i + 1], p[i + 2]);
      if (qd > 0) {
        const t = pd / (pd - qd);
        out.push(p[i] + (p[j] - p[i]) * t, p[i + 1] + (p[j + 1] - p[i + 1]) * t, tag);
      }
    } else if (qd <= 0) {
      const t = pd / (pd - qd);
      out.push(p[i] + (p[j] - p[i]) * t, p[i + 1] + (p[j + 1] - p[i + 1]) * t, p[i + 2]);
    }
    pd = qd;
  }
  return dedupe(out);
}

function dedupe(p) {
  for (let i = 0; i < p.length;) {
    const j = i + 3 >= p.length ? 0 : i + 3;
    if (p.length > 3 && Math.abs(p[i] - p[j]) + Math.abs(p[i + 1] - p[j + 1]) < 0.02) p.splice(i, 3);
    else i += 3;
  }
  return p;
}

export function contains(p, x, y) {
  for (let i = 0, n = p.length; i < n; i += 3) {
    const j = i + 3 === n ? 0 : i + 3;
    if ((p[j] - p[i]) * (y - p[i + 1]) - (p[j + 1] - p[i + 1]) * (x - p[i]) < -1e-3) return false;
  }
  return true;
}

export function distTo(p, x, y) {
  if (contains(p, x, y)) return 0;
  let best = Infinity;
  for (let i = 0, n = p.length; i < n; i += 3) {
    const j = i + 3 === n ? 0 : i + 3;
    const ex = p[j] - p[i], ey = p[j + 1] - p[i + 1];
    let t = ((x - p[i]) * ex + (y - p[i + 1]) * ey) / (ex * ex + ey * ey || 1);
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const dx = x - p[i] - ex * t, dy = y - p[i + 1] - ey * t;
    const d = dx * dx + dy * dy;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}

// Length of the border two polygons share. Handles T-junctions.
export function shared(a, b) {
  let sum = 0;
  for (let i = 0, n = a.length; i < n; i += 3) {
    const j = i + 3 === n ? 0 : i + 3;
    const ax = a[i], ay = a[i + 1];
    let dx = a[j] - ax, dy = a[j + 1] - ay;
    const L = Math.hypot(dx, dy);
    if (L < 1) continue;
    dx /= L; dy /= L;
    for (let k = 0, m = b.length; k < m; k += 3) {
      const l = k + 3 === m ? 0 : k + 3;
      const px = b[k] - ax, py = b[k + 1] - ay, qx = b[l] - ax, qy = b[l + 1] - ay;
      if (Math.abs(px * dy - py * dx) > 0.7 || Math.abs(qx * dy - qy * dx) > 0.7) continue;
      const s = px * dx + py * dy, t = qx * dx + qy * dy;
      if (t > s) continue;
      const o = Math.min(L, s) - Math.max(0, t);
      if (o > 1) sum += o;
    }
  }
  return sum;
}

// Voronoi regions of the seeds, clipped to a big box.
export function voronoi(seeds, box) {
  const n = seeds.length / 2, out = [];
  const order = [];
  for (let i = 0; i < n; i++) order.push(i);
  for (let i = 0; i < n; i++) {
    const x = seeds[i * 2], y = seeds[i * 2 + 1];
    let p = rectPoly(box[0], box[1], box[2] - box[0], box[3] - box[1]);
    const near = order.map(j => [(seeds[j * 2] - x) ** 2 + (seeds[j * 2 + 1] - y) ** 2, j]).sort((a, b) => a[0] - b[0]);
    for (let k = 1; k < n; k++) {
      const [d2, j] = near[k];
      if (d2 < 0.01) continue;
      let r = 0;
      for (let v = 0; v < p.length; v += 3) r = Math.max(r, (p[v] - x) ** 2 + (p[v + 1] - y) ** 2);
      if (d2 > r * 4) break;
      const nx = seeds[j * 2] - x, ny = seeds[j * 2 + 1] - y;
      p = clip(p, nx, ny, nx * (x + nx / 2) + ny * (y + ny / 2), NEW);
      if (p.length < 9) break;
    }
    if (p.length >= 9) out.push({ p, m: measure(p) });
  }
  return out;
}

// Convex hull of scattered points [x, y, ...] -> flat [x, y, ...] clockwise on screen, at most `max` corners.
export function hull(pts, max = 8) {
  const n = pts.length / 2;
  if (n < 3) return null;
  const idx = Array.from({ length: n }, (_, i) => i).sort((a, b) => pts[a * 2] - pts[b * 2] || pts[a * 2 + 1] - pts[b * 2 + 1]);
  const cross = (o, a, b) => (pts[a * 2] - pts[o * 2]) * (pts[b * 2 + 1] - pts[o * 2 + 1]) - (pts[a * 2 + 1] - pts[o * 2 + 1]) * (pts[b * 2] - pts[o * 2]);
  const half = list => {
    const h = [];
    for (const i of list) {
      while (h.length > 1 && cross(h[h.length - 2], h[h.length - 1], i) <= 0) h.pop();
      h.push(i);
    }
    h.pop();
    return h;
  };
  const h = half(idx).concat(half(idx.reverse()));
  if (h.length < 3) return null;
  let out = h.map(i => [pts[i * 2], pts[i * 2 + 1]]);
  while (out.length > max) { // drop the corner that matters least
    let bi = 0, ba = Infinity;
    for (let i = 0; i < out.length; i++) {
      const a = out[(i + out.length - 1) % out.length], b = out[i], c = out[(i + 1) % out.length];
      const ar = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
      if (ar < ba) { ba = ar; bi = i; }
    }
    out.splice(bi, 1);
  }
  return out.flat();
}

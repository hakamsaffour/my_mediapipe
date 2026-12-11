// Air-drawing whiteboard engine.
// - Strokes are vector paths in "world" units (1 unit = frame height), so the board can be
//   zoomed, rotated and panned without loss.
// - Input is smoothed with a One Euro filter; brushes: pen, marker, neon, eraser.
// - Smart shapes turn a rough line, circle, rectangle or triangle into a clean one.
// - Strokes can be grabbed and moved; every change is undoable.
// Finished strokes are baked into an offscreen canvas; only live strokes redraw each frame.

export const COLORS = ['#14b8a6', '#f43f5e', '#f59e0b', '#3b82f6', '#a855f7', '#ffffff'];
export const BRUSHES = ['pen', 'marker', 'neon', 'eraser'];

/** One Euro filter: smooths jitter when the hand is still, keeps up when it moves fast. */
export class OneEuro {
  constructor(minCutoff = 1.2, beta = 0.02) { this.minCutoff = minCutoff; this.beta = beta; this.reset(); }
  reset() { this.x = null; this.dx = 0; this.t = 0; }
  static alpha(cutoff, dt) { const r = 2 * Math.PI * cutoff * dt; return r / (r + 1); }
  filter(x, t) {
    if (this.x === null) { this.x = x; this.t = t; return x; }
    const dt = Math.max((t - this.t) / 1000, 1e-3); this.t = t;
    const dx = (x - this.x) / dt;
    this.dx += OneEuro.alpha(1, dt) * (dx - this.dx);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx) * 1000;
    this.x += OneEuro.alpha(cutoff, dt) * (x - this.x);
    return this.x;
  }
}

// ---- Shape recognition (world coordinates) ----
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
function pathLength(p) { let l = 0; for (let i = 1; i < p.length; i++) l += dist(p[i - 1], p[i]); return l; }
function simplify(p, eps) { // Ramer–Douglas–Peucker
  if (p.length < 3) return p;
  const a = p[0], b = p[p.length - 1];
  let idx = 0, md = 0;
  for (let i = 1; i < p.length - 1; i++) {
    const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1e-9;
    const d = Math.abs(dy * p[i].x - dx * p[i].y + b.x * a.y - b.y * a.x) / l;
    if (d > md) { md = d; idx = i; }
  }
  if (md <= eps) return [a, b];
  return [...simplify(p.slice(0, idx + 1), eps).slice(0, -1), ...simplify(p.slice(idx), eps)];
}
export function recognize(p) {
  if (p.length < 6) return null;
  const len = pathLength(p), chord = dist(p[0], p[p.length - 1]);
  if (len < 0.05) return null;
  if (chord / len > 0.92) return { kind: 'line', points: [p[0], p[p.length - 1]] };
  if (chord > len * 0.22) return null; // an open curve stays as drawn
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const q of p) { minX = Math.min(minX, q.x); maxX = Math.max(maxX, q.x); minY = Math.min(minY, q.y); maxY = Math.max(maxY, q.y); }
  const rx = (maxX - minX) / 2, ry = (maxY - minY) / 2, diag = Math.hypot(rx * 2, ry * 2);
  const ex = (minX + maxX) / 2, ey = (minY + maxY) / 2;
  // Ellipse fit: the normalised radius should stay near 1.
  const radial = p.map((q) => Math.hypot((q.x - ex) / (rx || 1e-9), (q.y - ey) / (ry || 1e-9)));
  const mean = radial.reduce((s, v) => s + v, 0) / radial.length;
  const sd = Math.sqrt(radial.reduce((s, v) => s + (v - mean) ** 2, 0) / radial.length);
  // Rectangle fit: every point near an edge of the bounding box.
  const edge = p.reduce((s, q) => s + Math.min(q.x - minX, maxX - q.x, q.y - minY, maxY - q.y), 0) / p.length;
  const corners = simplify([...p, p[0]], diag * 0.09);
  if (edge / diag < 0.045 && corners.length >= 5 && corners.length <= 6) {
    return { kind: 'rectangle', points: [{ x: minX, y: minY }, { x: maxX, y: minY }, { x: maxX, y: maxY }, { x: minX, y: maxY }, { x: minX, y: minY }] };
  }
  if (corners.length === 4) return { kind: 'triangle', points: [corners[0], corners[1], corners[2], corners[0]] };
  if (sd < 0.12) {
    const pts = [];
    for (let i = 0; i <= 64; i++) { const a = (i / 64) * Math.PI * 2; pts.push({ x: ex + Math.cos(a) * rx, y: ey + Math.sin(a) * ry }); }
    return { kind: Math.abs(rx - ry) / Math.max(rx, ry) < 0.2 ? 'circle' : 'ellipse', points: pts, curved: true };
  }
  return null;
}

export function createPainter(canvas) {
  const ctx = canvas.getContext('2d');
  const baked = document.createElement('canvas');
  const bctx = baked.getContext('2d');
  const strokes = [], active = new Map(), filters = new Map();
  const history = [], future = []; // undo/redo entries
  const opts = { color: COLORS[0], size: 10, brush: 'pen', smoothing: 0.6, smart: false };
  let view = { s: 1, r: 0, tx: 0, ty: 0 }, viewStart = null, selected = null, grab = null;
  let bakedKey = '';

  const H = () => canvas.height || 1;
  const aspect = () => (canvas.width || 1) / H();
  // Screen-normalised point (0..1) → world point.
  function toWorld(n) {
    const qx = n.x * aspect() - view.tx, qy = n.y - view.ty;
    const c = Math.cos(-view.r), s = Math.sin(-view.r);
    return { x: (qx * c - qy * s) / view.s, y: (qx * s + qy * c) / view.s };
  }
  function applyView(c) {
    const h = H(), k = h * view.s, co = Math.cos(view.r), si = Math.sin(view.r);
    c.setTransform(k * co, k * si, -k * si, k * co, h * view.tx, h * view.ty);
  }

  function style(c, s) {
    c.lineCap = c.lineJoin = 'round';
    c.strokeStyle = c.fillStyle = s.color;
    c.lineWidth = (s.size / 1000) * aspect() * (s.brush === 'marker' ? 2.2 : 1); // relative to frame width
    c.globalAlpha = s.brush === 'marker' ? 0.45 : 1;
    c.shadowBlur = s.brush === 'neon' ? s.size * (canvas.width / 1000) * 2.5 * view.s : 0;
    c.shadowColor = s.color;
    c.globalCompositeOperation = s.brush === 'eraser' ? 'destination-out' : 'source-over';
  }

  function trace(c, s) {
    const p = s.points;
    if (!p.length) return;
    c.save(); applyView(c); style(c, s);
    if (p.length === 1) {
      c.beginPath(); c.arc(p[0].x, p[0].y, c.lineWidth / 2, 0, Math.PI * 2); c.fill();
    } else {
      c.beginPath(); c.moveTo(p[0].x, p[0].y);
      if (s.shape && !s.curved) for (let i = 1; i < p.length; i++) c.lineTo(p[i].x, p[i].y);
      else {
        for (let i = 1; i < p.length - 1; i++) {
          const mx = (p[i].x + p[i + 1].x) / 2, my = (p[i].y + p[i + 1].y) / 2;
          c.quadraticCurveTo(p[i].x, p[i].y, mx, my);
        }
        const l = p[p.length - 1]; c.lineTo(l.x, l.y);
      }
      c.stroke();
      if (s.brush === 'neon') { c.shadowBlur = 0; c.globalAlpha = 0.85; c.strokeStyle = '#fff'; c.lineWidth *= 0.35; c.stroke(); }
    }
    c.restore();
  }

  function bbox(s) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const q of s.points) { minX = Math.min(minX, q.x); maxX = Math.max(maxX, q.x); minY = Math.min(minY, q.y); maxY = Math.max(maxY, q.y); }
    return { minX, minY, maxX, maxY };
  }

  const key = () => `${canvas.width}x${canvas.height}:${view.s},${view.r},${view.tx},${view.ty}:${grab ? 'g' : ''}`;
  function rebake() {
    baked.width = canvas.width; baked.height = canvas.height;
    for (const s of strokes) if (!(grab && s === selected)) trace(bctx, s);
    bakedKey = key();
  }

  function render() {
    if (bakedKey !== key()) rebake();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(baked, 0, 0);
    for (const s of active.values()) trace(ctx, s);
    if (selected) {
      if (grab) trace(ctx, selected);
      const b = bbox(selected), pad = 0.015;
      ctx.save(); applyView(ctx);
      ctx.setLineDash([0.012 / view.s, 0.008 / view.s]); ctx.lineWidth = 0.003 / view.s; ctx.strokeStyle = '#fff';
      ctx.strokeRect(b.minX - pad, b.minY - pad, b.maxX - b.minX + pad * 2, b.maxY - b.minY + pad * 2);
      ctx.restore();
    }
  }

  function commit(s) {
    if (opts.smart && s.brush !== 'eraser') {
      const shape = recognize(s.points);
      if (shape) { s.points = shape.points; s.shape = shape.kind; s.curved = !!shape.curved; }
    }
    strokes.push(s); history.push({ stroke: s });
    if (bakedKey === key()) trace(bctx, s); else rebake();
    return s.shape || null;
  }

  return {
    opts,
    /** Smooths a screen-normalised point for one hand. */
    smooth(id, p, t) {
      let f = filters.get(id);
      if (!f) { f = { x: new OneEuro(), y: new OneEuro() }; filters.set(id, f); }
      f.x.minCutoff = f.y.minCutoff = 0.3 + (1 - opts.smoothing) * 4; // 0..1 → 4.3..0.3 Hz
      return { x: f.x.filter(p.x, t), y: f.y.filter(p.y, t) };
    },
    resetFilter(id) { filters.delete(id); },

    /** Adds a screen point to this hand's stroke, starting one if needed. */
    draw(id, n) {
      const p = toWorld(n);
      let s = active.get(id);
      if (!s) { s = { color: opts.color, size: opts.size / view.s, brush: opts.brush, points: [] }; active.set(id, s); future.length = 0; }
      const last = s.points[s.points.length - 1];
      if (!last || dist(p, last) > 0.0012 / view.s) s.points.push(p);
    },
    /** Ends this hand's stroke; returns the recognised shape name, if any. */
    lift(id) {
      const s = active.get(id);
      if (!s) return null;
      active.delete(id);
      return s.points.length ? commit(s) : null;
    },
    liftAll() { for (const id of [...active.keys()]) this.lift(id); },

    // ---- Grab and move ----
    grab(n) {
      const p = toWorld(n);
      let best = null, bd = 0.05 / view.s;
      for (const s of strokes) {
        if (s.brush === 'eraser') continue;
        for (const q of s.points) { const d = dist(p, q); if (d < bd) { bd = d; best = s; } }
      }
      selected = best;
      if (best) grab = { from: p, before: best.points.map((q) => ({ ...q })) };
      return !!best;
    },
    drag(n) {
      if (!grab) return;
      const p = toWorld(n), dx = p.x - grab.from.x, dy = p.y - grab.from.y;
      selected.points = grab.before.map((q) => ({ x: q.x + dx, y: q.y + dy }));
    },
    release() {
      if (!grab) return;
      history.push({ edit: selected, before: grab.before, after: selected.points.map((q) => ({ ...q })) });
      future.length = 0; grab = null;
    },
    grabbing: () => !!grab,
    deselect() { if (grab) this.release(); selected = null; },

    // ---- Two-hand zoom, rotate and pan ----
    beginView(a, b) { viewStart = { view: { ...view }, a: { x: a.x * aspect(), y: a.y }, b: { x: b.x * aspect(), y: b.y } }; },
    updateView(a, b) {
      if (!viewStart) return;
      const A = { x: a.x * aspect(), y: a.y }, B = { x: b.x * aspect(), y: b.y };
      const v0 = viewStart.view, a0 = viewStart.a, b0 = viewStart.b;
      const s = Math.max(0.25, Math.min(6, v0.s * (dist(A, B) / Math.max(dist(a0, b0), 1e-3))));
      const r = v0.r + Math.atan2(B.y - A.y, B.x - A.x) - Math.atan2(b0.y - a0.y, b0.x - a0.x);
      // Keep the world point that was under the starting midpoint under the current midpoint.
      const m0 = { x: (a0.x + b0.x) / 2 - v0.tx, y: (a0.y + b0.y) / 2 - v0.ty };
      const c0 = Math.cos(-v0.r), s0 = Math.sin(-v0.r);
      const w = { x: (m0.x * c0 - m0.y * s0) / v0.s, y: (m0.x * s0 + m0.y * c0) / v0.s };
      const m = { x: (A.x + B.x) / 2, y: (A.y + B.y) / 2 };
      view = { s, r, tx: m.x - s * (w.x * Math.cos(r) - w.y * Math.sin(r)), ty: m.y - s * (w.x * Math.sin(r) + w.y * Math.cos(r)) };
    },
    endView() {
      if (!viewStart) return;
      history.push({ view: viewStart.view, after: { ...view } }); future.length = 0; viewStart = null;
    },
    viewing: () => !!viewStart,
    resetView() {
      if (!this.viewChanged()) return;
      history.push({ view: { ...view }, after: { s: 1, r: 0, tx: 0, ty: 0 } }); future.length = 0;
      view = { s: 1, r: 0, tx: 0, ty: 0 };
    },
    viewChanged: () => Math.abs(view.s - 1) > 0.01 || Math.abs(view.r) > 0.01 || Math.abs(view.tx) > 0.005 || Math.abs(view.ty) > 0.005,
    zoom: () => view.s,

    // ---- History ----
    undo() {
      this.liftAll(); this.deselect();
      const h = history.pop(); if (!h) return;
      if (h.stroke) strokes.splice(strokes.indexOf(h.stroke), 1);
      else if (h.cleared) strokes.push(...h.cleared);
      else if (h.edit) h.edit.points = h.before.map((q) => ({ ...q }));
      else if (h.view) view = { ...h.view };
      future.push(h); rebake();
    },
    redo() {
      const h = future.pop(); if (!h) return;
      if (h.stroke) strokes.push(h.stroke);
      else if (h.cleared) strokes.length = 0;
      else if (h.edit) h.edit.points = h.after.map((q) => ({ ...q }));
      else if (h.view) view = { ...h.after };
      history.push(h); rebake();
    },
    clear() {
      active.clear(); selected = null; grab = null;
      if (!strokes.length) return;
      history.push({ cleared: strokes.splice(0) }); future.length = 0; rebake();
    },
    count: () => strokes.length + active.size,
    canUndo: () => history.length > 0,
    canRedo: () => future.length > 0,
    render,
    rebake,
  };
}

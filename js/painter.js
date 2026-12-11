// Air-drawing engine: vector strokes in normalised coordinates, smoothed input,
// several brushes, undo/redo, and export. Finished strokes are baked into an
// offscreen canvas so each frame only redraws the strokes still in progress.

export const COLORS = ['#14b8a6', '#f43f5e', '#f59e0b', '#3b82f6', '#a855f7', '#ffffff'];
export const BRUSHES = ['pen', 'marker', 'neon', 'eraser'];

/** One Euro filter: smooths jitter when the hand is still, keeps up when it moves fast. */
class OneEuro {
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

export function createPainter(canvas) {
  const ctx = canvas.getContext('2d');
  const baked = document.createElement('canvas');
  const bctx = baked.getContext('2d');
  const strokes = [], active = new Map(), filters = new Map();
  const history = [], future = []; // undo/redo entries: { stroke } or { cleared: [...] }
  const opts = { color: COLORS[0], size: 10, brush: 'pen', smoothing: 0.6 };

  const unit = () => canvas.width / 1000; // brush sizes are relative to frame width

  function style(c, s) {
    c.lineCap = c.lineJoin = 'round';
    c.strokeStyle = c.fillStyle = s.color;
    c.lineWidth = s.size * unit() * (s.brush === 'marker' ? 2.2 : 1);
    c.globalAlpha = s.brush === 'marker' ? 0.45 : 1;
    c.shadowBlur = s.brush === 'neon' ? s.size * unit() * 2.5 : 0;
    c.shadowColor = s.color;
    c.globalCompositeOperation = s.brush === 'eraser' ? 'destination-out' : 'source-over';
  }

  function trace(c, s) {
    const W = canvas.width, H = canvas.height, p = s.points;
    if (!p.length) return;
    c.save(); style(c, s);
    if (p.length === 1) {
      c.beginPath(); c.arc(p[0].x * W, p[0].y * H, c.lineWidth / 2, 0, Math.PI * 2); c.fill();
    } else {
      c.beginPath(); c.moveTo(p[0].x * W, p[0].y * H);
      for (let i = 1; i < p.length - 1; i++) {
        const mx = (p[i].x + p[i + 1].x) / 2, my = (p[i].y + p[i + 1].y) / 2;
        c.quadraticCurveTo(p[i].x * W, p[i].y * H, mx * W, my * H);
      }
      const l = p[p.length - 1]; c.lineTo(l.x * W, l.y * H); c.stroke();
      if (s.brush === 'neon') { // white-hot core
        c.shadowBlur = 0; c.globalAlpha = 0.85; c.strokeStyle = '#fff'; c.lineWidth *= 0.35; c.stroke();
      }
    }
    c.restore();
  }

  function rebake() {
    baked.width = canvas.width; baked.height = canvas.height;
    for (const s of strokes) trace(bctx, s);
  }

  function render() {
    if (baked.width !== canvas.width || baked.height !== canvas.height) rebake();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(baked, 0, 0);
    // An eraser stroke in progress must cut through baked ink, so draw it on a copy.
    for (const s of active.values()) trace(ctx, s);
  }

  return {
    opts,
    /** Smooths a normalised point for one hand. */
    smooth(id, p, t) {
      let f = filters.get(id);
      if (!f) { f = { x: new OneEuro(), y: new OneEuro() }; filters.set(id, f); }
      const m = 0.3 + (1 - opts.smoothing) * 4; // smoothing 0..1 → cutoff 4.3..0.3 Hz
      f.x.minCutoff = f.y.minCutoff = m;
      return { x: f.x.filter(p.x, t), y: f.y.filter(p.y, t) };
    },
    resetFilter(id) { filters.delete(id); },
    /** Adds a point to this hand's stroke, starting one if needed. */
    draw(id, p) {
      let s = active.get(id);
      if (!s) { s = { ...opts, points: [] }; active.set(id, s); future.length = 0; }
      const last = s.points[s.points.length - 1];
      if (!last || Math.hypot(p.x - last.x, p.y - last.y) > 0.0015) s.points.push(p);
    },
    /** Ends this hand's stroke, if any. */
    lift(id) {
      const s = active.get(id);
      if (!s) return;
      active.delete(id);
      if (s.points.length) { strokes.push(s); history.push({ stroke: s }); trace(bctx, s); }
    },
    liftAll() { for (const id of [...active.keys()]) this.lift(id); },
    isDrawing: (id) => active.has(id),
    undo() {
      this.liftAll();
      const h = history.pop(); if (!h) return;
      if (h.stroke) strokes.pop(); else strokes.push(...h.cleared);
      future.push(h); rebake();
    },
    redo() {
      const h = future.pop(); if (!h) return;
      if (h.stroke) strokes.push(h.stroke); else strokes.length = 0;
      history.push(h); rebake();
    },
    clear() {
      active.clear();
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

// Hands: gesture recognition (7 built-in gestures) + 21 landmarks per hand, driving the air-drawing painter.
//
// Robustness notes (why drawing holds together):
// - Hands are tracked by wrist position from frame to frame, not by the left/right label,
//   which can flip between frames and used to break strokes.
// - The pen only lifts after it has been "up" for a short grace period, so a single missed
//   frame doesn't cut a line in two.
// - Pinch is measured in real pixel proportions (x scaled by the frame's aspect ratio)
//   relative to palm size, with hysteresis.
// - Pointing is detected from finger geometry as well as the gesture classifier, which is
//   unreliable while the hand moves.
// - Gesture shortcuts are off by default and use deliberate gestures, so opening your hand
//   to lift the pen can never clear the drawing.
import { COLORS } from './painter.js';

const NAMES = {
  None: 'No gesture', Closed_Fist: 'Closed fist', Open_Palm: 'Open palm', Pointing_Up: 'Pointing up',
  Thumb_Down: 'Thumb down', Thumb_Up: 'Thumb up', Victory: 'Victory', ILoveYou: 'I love you',
};
const HAND_COLORS = ['#14b8a6', '#f43f5e'];
const PINCH_ON = 0.36, PINCH_OFF = 0.52; // thumb–index gap ÷ palm length, with hysteresis
const UP_GRACE_MS = 110;   // pen stays down through brief detection dropouts
const TRACK_TTL_MS = 350;  // a hand unseen for this long is forgotten
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function createHands(painter, ui) {
  let tracks = [], nextId = 1, cooldown = 0;
  const log = [], lastGesture = {};

  function assign(hands, now, aspect) {
    const d = (a, b) => Math.hypot((a.x - b.x) * aspect, a.y - b.y);
    const used = new Set();
    const out = hands.map((lm) => {
      let best = null, bd = 0.35;
      for (const t of tracks) {
        if (used.has(t)) continue;
        const dd = d(t.wrist, lm[0]);
        if (dd < bd) { bd = dd; best = t; }
      }
      if (!best) { best = { id: `h${nextId++}`, down: false, upAt: 0, pinched: false, held: {} }; tracks.push(best); }
      used.add(best); best.wrist = lm[0]; best.seen = now;
      return best;
    });
    tracks = tracks.filter((t) => {
      if (now - t.seen < TRACK_TTL_MS) return true;
      painter.lift(t.id); painter.resetFilter(t.id); return false;
    });
    return out;
  }

  // A gesture must be held for `ms` before its shortcut fires; returns 0..1 progress.
  function hold(t, key, on, now, ms) {
    if (!on) { delete t.held[key]; return 0; }
    t.held[key] ??= now;
    return Math.min(1, (now - t.held[key]) / ms);
  }

  return {
    id: 'hands',
    create: (V, fileset, model, delegate, glCanvas) => V.GestureRecognizer.createFromOptions(fileset, {
      canvas: glCanvas?.(),
      baseOptions: { ...model, delegate },
      runningMode: 'VIDEO', numHands: 2,
      minHandDetectionConfidence: 0.5, minHandPresenceConfidence: 0.5, minTrackingConfidence: 0.5,
    }),
    process: (task, src, ts) => task.recognizeForVideo(src, ts),

    render(res, { ctx, du, V, w, now }) {
      const s = w / 640, H = ctx.canvas.height, aspect = w / H;
      const D = (a, b) => Math.hypot((a.x - b.x) * aspect, a.y - b.y);
      const trackList = assign(res.landmarks, now, aspect);

      // Pass 1: where each hand's pen is, whether it pinches, whether it wants to draw.
      const hands = res.landmarks.map((lm, i) => {
        const t = trackList[i];
        const g = res.gestures[i]?.[0]?.categoryName ?? 'None';
        const color = HAND_COLORS[i % 2];
        du.drawConnectors(lm, V.GestureRecognizer.HAND_CONNECTIONS, { color: 'rgba(255,255,255,.7)', lineWidth: 2.5 * s });
        du.drawLandmarks(lm, { color, fillColor: color, lineWidth: 0, radius: 3 * s });
        const palm = Math.max(D(lm[0], lm[9]), 1e-3);
        const ratio = D(lm[4], lm[8]) / palm;
        t.pinched = t.pinched ? ratio < PINCH_OFF : ratio < PINCH_ON;
        let tip, want;
        if (ui.drawWith() === 'pinch' || ui.tool() === 'move') {
          tip = { x: (lm[4].x + lm[8].x) / 2, y: (lm[4].y + lm[8].y) / 2 };
          want = t.pinched;
        } else {
          const ext = (tipI, pipI) => D(lm[tipI], lm[0]) > D(lm[pipI], lm[0]) * 1.12;
          tip = lm[8];
          want = (ext(8, 6) && !ext(12, 10) && !ext(16, 14)) || g === 'Pointing_Up';
        }
        t.gesture = g;
        return { t, g, p: painter.smooth(t.id, tip, now), want };
      });
      const on = ui.drawing();

      // Two hands pinching: zoom, rotate and pan the board instead of drawing.
      const pinchers = hands.filter((h) => h.t.pinched);
      if (on && pinchers.length >= 2) {
        for (const h of hands) { if (h.t.down) { painter.lift(h.t.id); h.t.down = false; } }
        painter.deselect();
        if (!painter.viewing()) painter.beginView(pinchers[0].p, pinchers[1].p);
        else painter.updateView(pinchers[0].p, pinchers[1].p);
      } else if (painter.viewing()) painter.endView();

      for (const h of hands) {
        const { t, g, p, want } = h;
        if (painter.viewing()) { h.mode = 'view'; continue; }
        if (on && ui.tool() === 'move') {
          // Move tool: pinch near a stroke to pick it up, open the hand to drop it.
          if (t.down) { t.down = false; painter.lift(t.id); }
          if (want && !t.grabbing && !t.grabTried) { t.grabTried = true; t.grabbing = painter.grab(p); }
          else if (want && t.grabbing) painter.drag(p);
          else if (!want) { if (t.grabbing) painter.release(); t.grabbing = false; t.grabTried = false; }
          h.mode = t.grabbing ? 'grab' : 'hover';
          continue;
        }
        if (on && want) { t.down = true; t.upAt = 0; painter.draw(t.id, p); }
        else if (t.down) {
          t.upAt ||= now;
          if (!on || now - t.upAt > UP_GRACE_MS) {
            t.down = false;
            const shape = painter.lift(t.id);
            if (shape) ui.toast(`Smart shape: ${shape}`);
          }
        }

        // Optional gesture shortcuts: hold Victory to change colour, hold Thumb down to clear.
        h.progress = 0;
        if (ui.shortcuts() && on && !t.down) {
          const v = hold(t, 'v', g === 'Victory', now, 800);
          const c = hold(t, 'c', g === 'Thumb_Down', now, 1500);
          h.progress = Math.max(v, c);
          if (now > cooldown && v >= 1) { ui.nextColor(); cooldown = now + 1200; delete t.held.v; }
          if (now > cooldown && c >= 1) { painter.clear(); cooldown = now + 1500; delete t.held.c; }
        }
        h.mode = t.down ? 'down' : 'up';
      }
      const cursors = hands.map((h) => ({ ...h.p, down: h.mode === 'down', mode: h.mode, progress: h.progress || 0 }));

      // Cursor: brush-coloured ring, filled while the pen is down, with a hold-progress arc.
      if (ui.drawing()) {
        for (const c of cursors) {
          const x = c.x * w, y = c.y * H;
          const r = Math.max(painter.opts.size * (w / 1000) * 0.9, 7 * s);
          ctx.save();
          ctx.lineWidth = 2.5 * s; ctx.strokeStyle = '#fff';
          ctx.fillStyle = painter.opts.brush === 'eraser' ? 'rgba(255,255,255,.4)' : painter.opts.color;
          if (c.mode === 'view' || c.mode === 'grab' || c.mode === 'hover') {
            ctx.strokeStyle = c.mode === 'hover' ? 'rgba(255,255,255,.8)' : '#fde047';
            ctx.setLineDash(c.mode === 'hover' ? [4 * s, 4 * s] : []);
            ctx.beginPath(); ctx.arc(x, y, 12 * s, 0, Math.PI * 2); ctx.stroke(); ctx.restore(); continue;
          }
          ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
          if (c.down) { ctx.shadowColor = painter.opts.color; ctx.shadowBlur = 18 * s; ctx.fill(); ctx.shadowBlur = 0; }
          ctx.stroke();
          if (!c.down) { ctx.beginPath(); ctx.arc(x, y, 2 * s, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill(); }
          if (c.progress > 0) {
            ctx.strokeStyle = painter.opts.color; ctx.lineWidth = 4 * s;
            ctx.beginPath(); ctx.arc(x, y, r + 8 * s, -Math.PI / 2, -Math.PI / 2 + c.progress * Math.PI * 2); ctx.stroke();
          }
          ctx.restore();
        }
      }
      this.trackList = trackList;
      painter.render();
      ui.changed();
    },

    update(res) {
      const cards = res.landmarks.map((_, i) => {
        // Frames go in un-mirrored (the camera view is flipped with CSS only), so this is the person's own hand.
        const side = res.handedness[i]?.[0]?.categoryName ?? '';
        const g = res.gestures[i]?.[0] ?? { categoryName: 'None', score: 0 };
        if (g.categoryName !== 'None' && g.categoryName !== lastGesture[i]) {
          log.unshift({ t: new Date(), text: `${side} hand: ${NAMES[g.categoryName] ?? g.categoryName}` });
          log.length = Math.min(log.length, 6);
        }
        lastGesture[i] = g.categoryName;
        const pct = Math.round(g.score * 100);
        const tr = this.trackList?.[i];
        const pen = tr?.down;
        const penText = painter.viewing() ? 'Zooming' : tr?.grabbing ? 'Holding' : pen ? 'Pen down' : 'Pen up';
        return `<div class="hand" style="--c:${HAND_COLORS[i % 2]}">
          <span class="dot"></span><span class="side">${esc(side)}</span>
          <b>${esc(NAMES[g.categoryName] ?? g.categoryName)}</b>
          <span class="pen${pen || tr?.grabbing || painter.viewing() ? ' down' : ''}">${penText}</span>
          <i class="conf" style="width:${pct}%"></i></div>`;
      });
      for (let i = res.landmarks.length; i < 2; i++) lastGesture[i] = '';
      $('handCards').innerHTML = cards.join('') || '<p class="muted">No hands in view. Hold one or two hands up to the camera.</p>';
      $('gestureLog').innerHTML = log.map((e) =>
        `<li><time>${e.t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</time>${esc(e.text)}</li>`).join('')
        || '<li class="muted">Gestures you make will be listed here.</li>';
      const g0 = res.gestures[0]?.[0]?.categoryName;
      ui.badge(res.landmarks.length ? (NAMES[g0] ?? g0 ?? '') : '');
    },
    reset() { log.length = 0; painter.liftAll(); tracks = []; ui.badge(''); },
  };
}

export { COLORS, NAMES };

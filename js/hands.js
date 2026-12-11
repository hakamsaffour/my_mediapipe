// Hands: gesture recognition (7 built-in gestures) + 21 landmarks per hand, driving the air-drawing painter.
import { COLORS } from './painter.js';

const NAMES = {
  None: 'No gesture', Closed_Fist: 'Closed fist', Open_Palm: 'Open palm', Pointing_Up: 'Pointing up',
  Thumb_Down: 'Thumb down', Thumb_Up: 'Thumb up', Victory: 'Victory', ILoveYou: 'I love you',
};
const HAND_COLORS = ['#14b8a6', '#f43f5e'];
const PINCH_ON = 0.33, PINCH_OFF = 0.5; // thumb–index gap relative to palm size, with hysteresis
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

export function createHands(painter, ui) {
  const pinched = {}, held = {}, lastGesture = {};
  let cursors = [], cooldown = 0;
  const log = [];

  // A gesture must be held for `ms` before its shortcut fires; returns 0..1 progress.
  function hold(key, on, now, ms) {
    if (!on) { delete held[key]; return 0; }
    held[key] ??= now;
    return Math.min(1, (now - held[key]) / ms);
  }

  return {
    id: 'hands',
    create: (V, fileset, model, delegate) => V.GestureRecognizer.createFromOptions(fileset, {
      baseOptions: { ...model, delegate },
      runningMode: 'VIDEO', numHands: 2,
      minHandDetectionConfidence: 0.5, minHandPresenceConfidence: 0.5, minTrackingConfidence: 0.5,
    }),
    process: (task, src, ts) => task.recognizeForVideo(src, ts),

    render(res, { ctx, du, V, w, now }) {
      const s = w / 640;
      const seen = new Set();
      cursors = [];
      res.landmarks.forEach((lm, i) => {
        const side = res.handedness[i]?.[0]?.categoryName ?? `hand${i}`;
        const id = seen.has(side) ? `${side}${i}` : side; seen.add(id);
        const g = res.gestures[i]?.[0]?.categoryName ?? 'None';
        const color = HAND_COLORS[i % 2];
        du.drawConnectors(lm, V.GestureRecognizer.HAND_CONNECTIONS, { color: 'rgba(255,255,255,.75)', lineWidth: 2.5 * s });
        du.drawLandmarks(lm, { color, fillColor: color, lineWidth: 0, radius: 3 * s });

        // Where the pen is and whether it is down.
        let tip, down;
        if (ui.drawWith() === 'pinch') {
          const ratio = dist(lm[4], lm[8]) / Math.max(dist(lm[0], lm[9]), 1e-3);
          pinched[id] = pinched[id] ? ratio < PINCH_OFF : ratio < PINCH_ON;
          tip = { x: (lm[4].x + lm[8].x) / 2, y: (lm[4].y + lm[8].y) / 2 };
          down = pinched[id];
        } else {
          tip = lm[8];
          down = g === 'Pointing_Up';
        }
        const p = painter.smooth(id, tip, now);
        if (ui.drawing() && down) painter.draw(id, p); else painter.lift(id);

        // Gesture shortcuts: hold victory to change colour, hold an open palm to clear.
        let progress = 0;
        if (ui.shortcuts() && ui.drawing()) {
          const v = hold(`${id}v`, g === 'Victory', now, 600);
          const c = hold(`${id}c`, g === 'Open_Palm', now, 1200);
          progress = Math.max(v, c);
          if (now > cooldown && v >= 1) { ui.nextColor(); cooldown = now + 1200; delete held[`${id}v`]; }
          if (now > cooldown && c >= 1) { painter.clear(); ui.changed(); cooldown = now + 1500; delete held[`${id}c`]; }
        }
        cursors.push({ ...p, down: ui.drawing() && down, progress });
      });
      for (const id of Object.keys(pinched)) if (!seen.has(id)) { painter.lift(id); painter.resetFilter(id); delete pinched[id]; }
      if (!res.landmarks.length) painter.liftAll();

      // Cursor: brush-coloured ring, filled while drawing, with a hold-progress arc.
      if (ui.drawing()) {
        for (const c of cursors) {
          const x = c.x * w, y = c.y * ctx.canvas.height;
          const r = Math.max(painter.opts.size * (w / 1000) * 0.9, 6 * s);
          ctx.save();
          ctx.lineWidth = 2.5 * s; ctx.strokeStyle = '#fff'; ctx.fillStyle = painter.opts.brush === 'eraser' ? 'rgba(255,255,255,.35)' : painter.opts.color;
          ctx.globalAlpha = c.down ? 1 : 0.8;
          ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
          if (c.down) ctx.fill();
          ctx.stroke();
          if (c.progress > 0) {
            ctx.strokeStyle = painter.opts.color; ctx.lineWidth = 4 * s;
            ctx.beginPath(); ctx.arc(x, y, r + 7 * s, -Math.PI / 2, -Math.PI / 2 + c.progress * Math.PI * 2); ctx.stroke();
          }
          ctx.restore();
        }
      }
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
        return `<div class="hand" style="--c:${HAND_COLORS[i % 2]}">
          <span class="dot"></span><span class="side">${esc(side)}</span>
          <b>${esc(NAMES[g.categoryName] ?? g.categoryName)}</b>
          <span class="num">${pct}%</span><i class="conf" style="width:${pct}%"></i></div>`;
      });
      for (let i = res.landmarks.length; i < 2; i++) lastGesture[i] = '';
      $('handCards').innerHTML = cards.join('') || '<p class="muted">No hands in view. Hold one or two hands up to the camera.</p>';
      $('gestureLog').innerHTML = log.map((e) =>
        `<li><time>${e.t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</time>${esc(e.text)}</li>`).join('')
        || '<li class="muted">Gestures you make will be listed here.</li>';
      const g0 = res.gestures[0]?.[0]?.categoryName;
      ui.badge(res.landmarks.length ? (NAMES[g0] ?? g0 ?? '') : '');
    },
    reset() { log.length = 0; painter.liftAll(); ui.badge(''); },
  };
}

export { COLORS };

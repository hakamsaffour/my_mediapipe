// Hands: gesture recognition (7 built-in gestures) + 21 landmarks per hand, with air drawing.
const NAMES = {
  None: 'No gesture', Closed_Fist: 'Closed fist', Open_Palm: 'Open palm', Pointing_Up: 'Pointing up',
  Thumb_Down: 'Thumb down', Thumb_Up: 'Thumb up', Victory: 'Victory', ILoveYou: 'I love you',
};
const HAND_COLORS = ['#0d7680', '#990f3d'];
const INK = ['#0d7680', '#990f3d', '#e8a33d', '#ffffff'];
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function createHands() {
  let prevTip = [null, null], lastGesture = ['', ''], palmSince = 0, lastSwap = 0, inkIx = 0;
  const log = [];

  return {
    id: 'hands',
    create: (V, fileset, model, delegate) => V.GestureRecognizer.createFromOptions(fileset, {
      baseOptions: { ...model, delegate },
      runningMode: 'VIDEO', numHands: 2,
      minHandDetectionConfidence: 0.5, minHandPresenceConfidence: 0.5, minTrackingConfidence: 0.5,
    }),
    process: (task, src, ts) => task.recognizeForVideo(src, ts),

    render(res, { ctx, ink, du, V, w, now, mirrored }) {
      const s = w / 640;
      res.landmarks.forEach((lm, i) => {
        const color = HAND_COLORS[i % 2];
        du.drawConnectors(lm, V.GestureRecognizer.HAND_CONNECTIONS, { color, lineWidth: 4 * s });
        du.drawLandmarks(lm, { color: '#fff', fillColor: color, lineWidth: 1.5 * s, radius: 3.5 * s });
      });
      if (!$('airDraw').checked) { prevTip = [null, null]; return; }

      // Air drawing: "Pointing up" draws with the index fingertip, "Victory" swaps colour,
      // holding "Open palm" for one second clears the canvas.
      let anyPalm = false;
      for (let i = 0; i < 2; i++) {
        const lm = res.landmarks[i], g = res.gestures[i]?.[0]?.categoryName;
        if (!lm) { prevTip[i] = null; continue; }
        if (g === 'Open_Palm') anyPalm = true;
        if (g === 'Victory' && now - lastSwap > 1200) { inkIx = (inkIx + 1) % INK.length; lastSwap = now; }
        if (g === 'Pointing_Up') {
          const p = { x: lm[8].x * ink.canvas.width, y: lm[8].y * ink.canvas.height };
          if (prevTip[i]) {
            ink.strokeStyle = INK[inkIx]; ink.lineWidth = 7 * s; ink.lineCap = ink.lineJoin = 'round';
            ink.beginPath(); ink.moveTo(prevTip[i].x, prevTip[i].y); ink.lineTo(p.x, p.y); ink.stroke();
          }
          prevTip[i] = p;
        } else prevTip[i] = null;
      }
      if (anyPalm) { palmSince ||= now; if (now - palmSince > 1000) { this.clearInk(ink); palmSince = 0; } }
      else palmSince = 0;
      $('inkSwatch').style.background = INK[inkIx];
    },

    clearInk(ink) { ink.clearRect(0, 0, ink.canvas.width, ink.canvas.height); },

    update(res) {
      const cards = res.landmarks.map((_, i) => {
        // Frames are passed un-mirrored (the camera view is only flipped with CSS), so the label is the person's own hand.
        const side = res.handedness[i]?.[0]?.categoryName ?? '';
        const g = res.gestures[i]?.[0] ?? { categoryName: 'None', score: 0 };
        if (g.categoryName !== 'None' && g.categoryName !== lastGesture[i]) {
          log.unshift({ t: new Date(), text: `${side} hand: ${NAMES[g.categoryName] ?? g.categoryName}` });
          log.length = Math.min(log.length, 6);
        }
        lastGesture[i] = g.categoryName;
        return `<div class="hand" style="--c:${HAND_COLORS[i % 2]}">
          <span class="dot"></span><span>${esc(side)} hand</span>
          <b>${esc(NAMES[g.categoryName] ?? g.categoryName)}</b>
          <span class="num">${Math.round(g.score * 100)}%</span></div>`;
      });
      for (let i = res.landmarks.length; i < 2; i++) lastGesture[i] = '';
      $('handCards').innerHTML = cards.join('') || '<p class="muted">No hands in view. Hold one or two hands up to the camera.</p>';
      $('gestureLog').innerHTML = log.map((e) =>
        `<li><time>${e.t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</time>${esc(e.text)}</li>`).join('')
        || '<li class="muted">Gestures you make will be listed here.</li>';
    },
    reset() { prevTip = [null, null]; lastGesture = ['', '']; log.length = 0; },
  };
}

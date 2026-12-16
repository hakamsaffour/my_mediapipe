// Face: 478-point face mesh with 52 ARKit-style blendshape scores and simple expression readouts.
const $ = (id) => document.getElementById(id);
const pretty = (n) => n.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());

// Face filters are drawn from a few mesh points, rotated with the head.
// 33/263 outer eye corners, 133/362 inner corners, 1 nose tip, 2 under the nose, 13 upper lip,
// 10 top of the forehead, 152 chin, 234/454 sides of the face.
function filterFrame(lm, w, h) {
  const P = (i) => ({ x: lm[i].x * w, y: lm[i].y * h });
  const le = P(33), re = P(263);
  const roll = Math.atan2(re.y - le.y, re.x - le.x);
  const faceW = Math.hypot(P(454).x - P(234).x, P(454).y - P(234).y);
  const faceH = Math.hypot(P(152).x - P(10).x, P(152).y - P(10).y);
  return { P, roll, faceW, faceH, le, re };
}

const FILTERS = {
  shades(x, f) {
    const { P, roll, faceW } = f;
    const mid = { x: (P(33).x + P(263).x) / 2, y: (P(33).y + P(263).y) / 2 };
    const lw = faceW * 0.27, lh = faceW * 0.17, gap = faceW * 0.25;
    x.save(); x.translate(mid.x, mid.y); x.rotate(roll);
    const lens = (cx) => {
      const g = x.createLinearGradient(cx, -lh, cx, lh);
      g.addColorStop(0, '#1f2937'); g.addColorStop(0.6, '#0b0b0f'); g.addColorStop(1, '#374151');
      x.fillStyle = g; x.beginPath(); x.roundRect(cx - lw / 2, -lh / 2, lw, lh, lh * 0.45); x.fill();
      x.strokeStyle = '#111'; x.lineWidth = faceW * 0.02; x.stroke();
      x.fillStyle = 'rgba(255,255,255,.35)'; x.beginPath(); x.ellipse(cx - lw * 0.2, -lh * 0.15, lw * 0.12, lh * 0.12, -0.5, 0, 7); x.fill();
    };
    lens(-gap); lens(gap);
    x.strokeStyle = '#111'; x.lineWidth = faceW * 0.025;
    x.beginPath(); x.moveTo(-gap + lw / 2, -lh * 0.2); x.quadraticCurveTo(0, -lh * 0.45, gap - lw / 2, -lh * 0.2); x.stroke();
    x.beginPath(); x.moveTo(-gap - lw / 2, -lh * 0.25); x.lineTo(-faceW * 0.52, -lh * 0.35);
    x.moveTo(gap + lw / 2, -lh * 0.25); x.lineTo(faceW * 0.52, -lh * 0.35); x.stroke();
    x.restore();
  },
  crown(x, f) {
    const { P, roll, faceW, faceH } = f;
    const top = P(10), cw = faceW * 0.85, ch = faceH * 0.38;
    x.save(); x.translate(top.x, top.y); x.rotate(roll); x.translate(0, -faceH * 0.08);
    const g = x.createLinearGradient(0, -ch, 0, 0);
    g.addColorStop(0, '#fde68a'); g.addColorStop(1, '#d97706');
    x.fillStyle = g; x.strokeStyle = '#92400e'; x.lineWidth = faceW * 0.012;
    x.beginPath(); x.moveTo(-cw / 2, 0);
    const n = 5;
    for (let i = 0; i <= n; i++) {
      const px = -cw / 2 + (cw * i) / n;
      x.lineTo(px, i % 2 === 0 ? -ch : -ch * 0.45);
      if (i < n) x.lineTo(px + cw / n / 2, -ch * (i % 2 === 0 ? 0.45 : 0.8));
    }
    x.lineTo(cw / 2, 0); x.closePath(); x.fill(); x.stroke();
    x.fillStyle = '#b45309'; x.fillRect(-cw / 2, -ch * 0.18, cw, ch * 0.18);
    for (const [i, c] of [[-0.3, '#ef4444'], [0, '#3b82f6'], [0.3, '#22c55e']]) {
      x.fillStyle = c; x.beginPath(); x.arc(i * cw, -ch * 0.09, ch * 0.08, 0, 7); x.fill();
    }
    x.restore();
  },
  mustache(x, f) {
    const { P, roll, faceW } = f;
    const a = P(2), b = P(13), mid = { x: (a.x + b.x) / 2, y: (a.y * 0.6 + b.y * 0.4) };
    const mw = faceW * 0.3, mh = faceW * 0.09;
    x.save(); x.translate(mid.x, mid.y); x.rotate(roll); x.fillStyle = '#3f2a1d';
    for (const sgn of [-1, 1]) {
      x.beginPath(); x.moveTo(0, -mh * 0.3);
      x.bezierCurveTo(sgn * mw * 0.4, -mh * 0.9, sgn * mw * 0.9, -mh * 0.2, sgn * mw * 1.1, -mh * 0.9);
      x.bezierCurveTo(sgn * mw * 1.15, mh * 0.2, sgn * mw * 0.5, mh * 0.8, 0, mh * 0.2);
      x.fill();
    }
    x.restore();
  },
  cat(x, f) {
    const { P, roll, faceW, faceH } = f;
    const top = P(10), nose = P(1);
    x.save(); x.translate(top.x, top.y); x.rotate(roll);
    for (const sgn of [-1, 1]) {
      const bx = sgn * faceW * 0.3;
      x.fillStyle = '#f5f5f4'; x.strokeStyle = '#44403c'; x.lineWidth = faceW * 0.015;
      x.beginPath(); x.moveTo(bx - faceW * 0.14, -faceH * 0.02); x.lineTo(bx + sgn * faceW * 0.05, -faceH * 0.42); x.lineTo(bx + faceW * 0.14, -faceH * 0.06); x.closePath(); x.fill(); x.stroke();
      x.fillStyle = '#f9a8d4';
      x.beginPath(); x.moveTo(bx - faceW * 0.07, -faceH * 0.06); x.lineTo(bx + sgn * faceW * 0.04, -faceH * 0.3); x.lineTo(bx + faceW * 0.07, -faceH * 0.08); x.closePath(); x.fill();
    }
    x.restore();
    x.save(); x.translate(nose.x, nose.y); x.rotate(roll);
    const s = faceW * 0.06;
    x.fillStyle = '#f472b6'; x.beginPath(); x.moveTo(-s, -s * 0.5); x.lineTo(s, -s * 0.5); x.lineTo(0, s * 0.6); x.closePath(); x.fill();
    x.strokeStyle = 'rgba(40,40,40,.85)'; x.lineWidth = faceW * 0.008;
    for (const sgn of [-1, 1]) for (const dy of [-0.3, 0.2, 0.7]) {
      x.beginPath(); x.moveTo(sgn * s * 1.6, s * dy); x.lineTo(sgn * faceW * 0.45, s * dy * 2.2 - s * 0.2); x.stroke();
    }
    x.restore();
  },
  clown(x, f) {
    const { P, faceW } = f;
    const n = P(1), r = faceW * 0.09;
    const g = x.createRadialGradient(n.x - r * 0.3, n.y - r * 0.3, r * 0.1, n.x, n.y, r);
    g.addColorStop(0, '#fca5a5'); g.addColorStop(1, '#dc2626');
    x.fillStyle = g; x.beginPath(); x.arc(n.x, n.y, r, 0, 7); x.fill();
    x.fillStyle = 'rgba(244,63,94,.35)';
    for (const i of [205, 425]) { const c = P(i); x.beginPath(); x.arc(c.x, c.y, faceW * 0.08, 0, 7); x.fill(); }
  },
};

export function createFace() {
  return {
    id: 'face',
    create: (V, fileset, model, delegate, glCanvas) => V.FaceLandmarker.createFromOptions(fileset, {
      canvas: glCanvas?.(),
      baseOptions: { ...model, delegate },
      runningMode: 'VIDEO', numFaces: 1, outputFaceBlendshapes: true,
    }),
    process: (task, src, ts) => task.detectForVideo(src, ts),

    render(res, { ctx, du, V, w }) {
      const s = w / 640, F = V.FaceLandmarker, filter = $('filter').value;
      for (const lm of res.faceLandmarks) {
        if (filter !== 'none') {
          if ($('mesh').checked) du.drawConnectors(lm, F.FACE_LANDMARKS_TESSELATION, { color: 'rgba(255,255,255,.2)', lineWidth: 0.8 * s });
          const f = filterFrame(lm, w, ctx.canvas.height);
          for (const k of filter.split('+')) FILTERS[k]?.(ctx, f);
          continue;
        }
        if ($('mesh').checked) du.drawConnectors(lm, F.FACE_LANDMARKS_TESSELATION, { color: 'rgba(255,255,255,.28)', lineWidth: 0.8 * s });
        du.drawConnectors(lm, F.FACE_LANDMARKS_CONTOURS, { color: '#14b8a6', lineWidth: 2.5 * s });
        du.drawConnectors(lm, F.FACE_LANDMARKS_LEFT_IRIS, { color: '#f43f5e', lineWidth: 2.5 * s });
        du.drawConnectors(lm, F.FACE_LANDMARKS_RIGHT_IRIS, { color: '#f43f5e', lineWidth: 2.5 * s });
      }
    },

    update(res) {
      const cats = res.faceBlendshapes[0]?.categories;
      if (!cats) {
        $('expressions').innerHTML = '<p class="muted">No face in view.</p>';
        $('shapes').innerHTML = ''; return;
      }
      const v = Object.fromEntries(cats.map((c) => [c.categoryName, c.score]));
      const avg = (a, b) => (v[a] + v[b]) / 2;
      const tags = [
        ['Smiling', avg('mouthSmileLeft', 'mouthSmileRight') > 0.5],
        ['Mouth open', v.jawOpen > 0.35],
        ['Eyes closed', avg('eyeBlinkLeft', 'eyeBlinkRight') > 0.5],
        ['Winking', Math.abs(v.eyeBlinkLeft - v.eyeBlinkRight) > 0.45],
        ['Brows raised', v.browInnerUp > 0.5],
        ['Puckered', v.mouthPucker > 0.6],
      ];
      $('expressions').innerHTML = tags.map(([t, on]) => `<span class="tag${on ? ' on' : ''}">${t}</span>`).join('');
      const top = cats.filter((c) => c.categoryName !== '_neutral').sort((a, b) => b.score - a.score).slice(0, 8);
      $('shapes').innerHTML = top.map((c) => `<div class="bar"><span>${pretty(c.categoryName)}</span>
        <i style="width:${(c.score * 100).toFixed(1)}%"></i><b class="num">${c.score.toFixed(2)}</b></div>`).join('');
    },
    reset() {},
  };
}

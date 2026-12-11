// Face: 478-point face mesh with 52 ARKit-style blendshape scores and simple expression readouts.
const $ = (id) => document.getElementById(id);
const pretty = (n) => n.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());

export function createFace() {
  return {
    id: 'face',
    create: (V, fileset, model, delegate) => V.FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { ...model, delegate },
      runningMode: 'VIDEO', numFaces: 1, outputFaceBlendshapes: true,
    }),
    process: (task, src, ts) => task.detectForVideo(src, ts),

    render(res, { du, V, w }) {
      const s = w / 640, F = V.FaceLandmarker;
      for (const lm of res.faceLandmarks) {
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

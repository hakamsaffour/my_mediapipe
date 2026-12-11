// Body: 33-point pose landmarks with a joint-angle rep counter.
const $ = (id) => document.getElementById(id);

// Each exercise watches one joint angle (a-b-c, b is the vertex) on whichever side is more visible.
// A rep is counted when the angle goes from the rest zone to the work zone and back.
export const EXERCISES = {
  squat: { label: 'Squats', joint: 'Knee', left: [23, 25, 27], right: [24, 26, 28], rest: 160, work: 100, lowIsWork: true,
    tip: 'Stand side-on to the camera so hip, knee and ankle are visible.' },
  curl: { label: 'Bicep curls', joint: 'Elbow', left: [11, 13, 15], right: [12, 14, 16], rest: 150, work: 50, lowIsWork: true,
    tip: 'Keep your upper arm still and the whole arm in frame.' },
  raise: { label: 'Lateral raises', joint: 'Shoulder', left: [23, 11, 13], right: [24, 12, 14], rest: 30, work: 80, lowIsWork: false,
    tip: 'Face the camera and raise your arms out to the side, to shoulder height.' },
};

export function angle(a, b, c) {
  const r = Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(a.y - b.y, a.x - b.x);
  let d = Math.abs((r * 180) / Math.PI);
  return d > 180 ? 360 - d : d;
}

export function createBody() {
  let reps = 0, phase = null;

  return {
    id: 'body',
    create: (V, fileset, model, delegate) => V.PoseLandmarker.createFromOptions(fileset, {
      baseOptions: { ...model, delegate },
      runningMode: 'VIDEO', numPoses: 1,
      minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
    }),
    process: (task, src, ts) => task.detectForVideo(src, ts),

    pick(lm) {
      const ex = EXERCISES[$('exercise').value];
      const vis = (ids) => ids.reduce((s, k) => s + (lm[k].visibility ?? 1), 0) / 3;
      const ids = vis(ex.left) >= vis(ex.right) ? ex.left : ex.right;
      return { ex, ids, vis: vis(ids) };
    },

    render(res, { du, V, w }) {
      const s = w / 640;
      for (const lm of res.landmarks) {
        du.drawConnectors(lm, V.PoseLandmarker.POSE_CONNECTIONS, { color: 'rgba(255,255,255,.85)', lineWidth: 3 * s });
        du.drawLandmarks(lm, { color: '#14b8a6', fillColor: '#14b8a6',
          radius: (d) => V.DrawingUtils.lerp(d.from?.z ?? 0, -0.15, 0.1, 6, 2) * s });
        const { ids } = this.pick(lm);
        du.drawConnectors(lm, [{ start: ids[0], end: ids[1] }, { start: ids[1], end: ids[2] }], { color: '#f43f5e', lineWidth: 7 * s });
        du.drawLandmarks([lm[ids[1]]], { color: '#fff', fillColor: '#f43f5e', radius: 9 * s, lineWidth: 2 * s });
      }
    },

    update(res) {
      const lm = res.landmarks[0];
      if (!lm) { $('poseHint').textContent = 'No one in view. Step back so your whole body fits in the frame.'; return; }
      const { ex, ids, vis } = this.pick(lm);
      const a = angle(lm[ids[0]], lm[ids[1]], lm[ids[2]]);
      const inRest = ex.lowIsWork ? a >= ex.rest : a <= ex.rest;
      const inWork = ex.lowIsWork ? a <= ex.work : a >= ex.work;
      if (vis > 0.5) {
        if (phase === null && inRest) phase = 'rest';
        else if (phase === 'rest' && inWork) phase = 'work';
        else if (phase === 'work' && inRest) { phase = 'rest'; reps++; }
      }
      const pct = Math.max(0, Math.min(1, (a - ex.rest) / (ex.work - ex.rest)));
      $('reps').textContent = reps;
      $('jointAngle').textContent = `${Math.round(a)}°`;
      $('jointName').textContent = `${ex.joint} angle (${ids === ex.left ? 'left' : 'right'} side)`;
      $('depth').style.width = `${pct * 100}%`;
      $('phase').textContent = phase === 'work' ? 'Now return to start' : phase === 'rest' ? 'Ready: go' : 'Get into the start position';
      $('poseHint').textContent = vis > 0.5 ? ex.tip : 'Joint partly hidden: counting paused. ' + ex.tip;
    },
    reset() { reps = 0; phase = null; $('reps').textContent = '0'; },
  };
}

// Body: 33-point pose landmarks with a rep counter, form tips, workout sets and a 7-day history.
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function angle(a, b, c) {
  const r = Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(a.y - b.y, a.x - b.x);
  const d = Math.abs((r * 180) / Math.PI);
  return d > 180 ? 360 - d : d;
}
// Angle of segment a→b from vertical, in degrees (0 = straight up or down).
const fromVertical = (a, b) => Math.abs((Math.atan2(b.x - a.x, b.y - a.y) * 180) / Math.PI) % 180;
const tilt = (a, b) => Math.min(fromVertical(a, b), 180 - fromVertical(a, b));
const L = { sh: 11, el: 13, wr: 15, hip: 23, kn: 25, an: 27, toe: 31 };
const R = { sh: 12, el: 14, wr: 16, hip: 24, kn: 26, an: 28, toe: 32 };

// Each exercise reduces the pose to one number (usually a joint angle) on the more visible side.
// A rep is counted when that number goes from the rest zone to the work zone and back.
export const EXERCISES = {
  squat: {
    label: 'Squats', measure: 'Knee angle', rest: 160, work: 100, lowIsWork: true, unit: '°',
    tip: 'Stand side-on to the camera so hip, knee and ankle are visible.',
    joints: (s) => [s.hip, s.kn, s.an],
    value: (p, s) => angle(p[s.hip], p[s.kn], p[s.an]),
    form: (p, s, v) => [
      tilt(p[s.hip], p[s.sh]) > 48 && v < 140 && 'Keep your chest up: you are leaning forward a lot.',
      Math.abs(p[s.kn].x - p[s.toe].x) > Math.abs(p[s.an].y - p[s.kn].y) * 0.55 && v < 130 && 'Knees are going well past your toes; sit back more.',
    ],
    depthTip: 'Go a bit lower: aim for thighs parallel to the floor.', depth: 110,
  },
  lunge: {
    label: 'Lunges', measure: 'Front knee angle', rest: 160, work: 105, lowIsWork: true, unit: '°',
    tip: 'Stand side-on. Step forward and lower your back knee towards the floor.',
    joints: (s) => [s.hip, s.kn, s.an],
    value: (p, s) => angle(p[s.hip], p[s.kn], p[s.an]),
    form: (p, s, v) => [
      tilt(p[s.hip], p[s.sh]) > 25 && v < 140 && 'Keep your torso upright.',
      Math.abs(p[s.kn].x - p[s.toe].x) > Math.abs(p[s.an].y - p[s.kn].y) * 0.5 && v < 130 && 'Front knee is past your toes; take a longer step.',
    ],
    depthTip: 'Lower a little more: front knee near 90°.', depth: 115,
  },
  pushup: {
    label: 'Push-ups', measure: 'Elbow angle', rest: 150, work: 95, lowIsWork: true, unit: '°',
    tip: 'Put the camera at floor level, side-on, so your whole body is in view.',
    joints: (s) => [s.sh, s.el, s.wr],
    value: (p, s) => angle(p[s.sh], p[s.el], p[s.wr]),
    form: (p, s) => [
      angle(p[s.sh], p[s.hip], p[s.an]) < 155 && 'Keep your body in a straight line: hips are sagging or piked.',
    ],
    depthTip: 'Lower your chest further: elbows to about 90°.', depth: 105,
  },
  curl: {
    label: 'Bicep curls', measure: 'Elbow angle', rest: 150, work: 50, lowIsWork: true, unit: '°',
    tip: 'Keep your upper arm still and the whole arm in frame.',
    joints: (s) => [s.sh, s.el, s.wr],
    value: (p, s) => angle(p[s.sh], p[s.el], p[s.wr]),
    form: (p, s) => [tilt(p[s.sh], p[s.el]) > 30 && 'Keep your elbow by your side; the upper arm is swinging.'],
    depthTip: 'Curl all the way up for a full rep.', depth: 70,
  },
  raise: {
    label: 'Lateral raises', measure: 'Shoulder angle', rest: 30, work: 80, lowIsWork: false, unit: '°',
    tip: 'Face the camera and raise your arms out to the side, to shoulder height.',
    joints: (s) => [s.hip, s.sh, s.el],
    value: (p, s) => angle(p[s.hip], p[s.sh], p[s.el]),
    form: (p, s, v) => [v > 110 && 'Stop at shoulder height; going higher strains the shoulder.'],
    depthTip: 'Raise your arms up to shoulder height.', depth: 70,
  },
  jack: {
    label: 'Jumping jacks', measure: 'Openness', rest: 30, work: 70, lowIsWork: false, unit: '%', both: true,
    tip: 'Face the camera, whole body in view. Jump feet apart with arms overhead, then back.',
    joints: () => [L.wr, R.wr, L.an, R.an],
    // 0 % = arms down, feet together; 100 % = hands overhead, feet wide.
    value: (p) => {
      const hipW = Math.max(Math.abs(p[L.hip].x - p[R.hip].x), 0.02);
      const feet = Math.min(1, Math.max(0, (Math.abs(p[L.an].x - p[R.an].x) / hipW - 1) / 1.2));
      const arms = Math.min(1, Math.max(0, ((p[L.sh].y + p[R.sh].y) / 2 - (p[L.wr].y + p[R.wr].y) / 2 + 0.05) / 0.3));
      return ((feet + arms) / 2) * 100;
    },
    form: () => [],
    depthTip: 'Bring your hands all the way overhead and feet wide.', depth: 55,
  },
};

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
function loadHistory() { try { return JSON.parse(localStorage.getItem('vs-history') || '{}'); } catch { return {}; } }
function saveHistory(h) { try { localStorage.setItem('vs-history', JSON.stringify(h)); } catch {} }

export function createBody() {
  let reps = 0, phase = null, extreme = null, set = 1, restUntil = 0, done = false, beep = null;
  let tips = [], tipAt = 0;
  const history = loadHistory();

  function tone(f, d = 0.15) {
    try {
      beep ??= new (window.AudioContext || window.webkitAudioContext)();
      const t = beep.currentTime, o = beep.createOscillator(), v = beep.createGain();
      o.frequency.value = f; v.gain.setValueAtTime(0.0001, t); v.gain.exponentialRampToValueAtTime(0.15, t + 0.01); v.gain.exponentialRampToValueAtTime(0.0001, t + d);
      o.connect(v).connect(beep.destination); o.start(t); o.stop(t + d);
    } catch {}
  }

  function target() { return { reps: Math.max(1, +$('targetReps').value || 10), sets: Math.max(1, +$('targetSets').value || 3), rest: Math.max(0, +$('restSecs').value || 30) }; }

  function renderHistory() {
    const days = [];
    for (let i = 6; i >= 0; i--) { const d = new Date(); d.setDate(d.getDate() - i); days.push(d); }
    const key = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const totals = days.map((d) => Object.values(history[key(d)] || {}).reduce((a, b) => a + b, 0));
    const max = Math.max(1, ...totals);
    $('histChart').innerHTML = days.map((d, i) => `<div class="hbar" title="${totals[i]} reps"><span class="num">${totals[i] || ''}</span><i style="height:${(totals[i] / max) * 100}%"></i><small>${d.toLocaleDateString([], { weekday: 'short' })}</small></div>`).join('');
    const t = history[today()] || {};
    $('histToday').textContent = Object.keys(t).length
      ? `Today: ${Object.entries(t).map(([k, v]) => `${v} ${(EXERCISES[k]?.label || k).toLowerCase()}`).join(', ')}`
      : 'No reps logged today yet.';
  }

  function logRep(ex) {
    const d = (history[today()] ||= {});
    d[ex] = (d[ex] || 0) + 1; saveHistory(history); renderHistory();
  }

  function renderSets() {
    const tg = target();
    $('setInfo').textContent = done ? `Workout complete: ${tg.sets} × ${tg.reps}` : `Set ${set} of ${tg.sets} · ${reps} / ${tg.reps} reps`;
  }

  return {
    id: 'body',
    create: (V, fileset, model, delegate, glCanvas) => V.PoseLandmarker.createFromOptions(fileset, {
      canvas: glCanvas?.(),
      baseOptions: { ...model, delegate },
      runningMode: 'VIDEO', numPoses: 1,
      minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
    }),
    process: (task, src, ts) => task.detectForVideo(src, ts),

    pick(lm) {
      const ex = EXERCISES[$('exercise').value];
      const vis = (ids) => ids.reduce((s, k) => s + (lm[k].visibility ?? 1), 0) / ids.length;
      if (ex.both) return { ex, side: L, ids: ex.joints(L), vis: vis(ex.joints(L)) };
      const l = ex.joints(L), r = ex.joints(R);
      return vis(l) >= vis(r) ? { ex, side: L, ids: l, vis: vis(l) } : { ex, side: R, ids: r, vis: vis(r) };
    },

    render(res, { du, V, w }) {
      const s = w / 640;
      for (const lm of res.landmarks) {
        du.drawConnectors(lm, V.PoseLandmarker.POSE_CONNECTIONS, { color: 'rgba(255,255,255,.85)', lineWidth: 3 * s });
        du.drawLandmarks(lm, { color: '#14b8a6', fillColor: '#14b8a6',
          radius: (d) => V.DrawingUtils.lerp(d.from?.z ?? 0, -0.15, 0.1, 6, 2) * s });
        const { ex, ids } = this.pick(lm);
        const bad = tips.length && performance.now() - tipAt < 1500;
        const col = bad ? '#f59e0b' : '#f43f5e';
        if (!ex.both) du.drawConnectors(lm, [{ start: ids[0], end: ids[1] }, { start: ids[1], end: ids[2] }], { color: col, lineWidth: 7 * s });
        du.drawLandmarks(ex.both ? ids.map((k) => lm[k]) : [lm[ids[1]]], { color: '#fff', fillColor: col, radius: 9 * s, lineWidth: 2 * s });
      }
    },

    update(res) {
      const lm = res.landmarks[0];
      const now = performance.now();
      if (restUntil) {
        const left = Math.ceil((restUntil - now) / 1000);
        if (left > 0) { $('phase').textContent = `Rest: ${left}s until set ${set}`; return; }
        restUntil = 0; tone(880, 0.25);
      }
      if (!lm) { $('poseHint').textContent = 'No one in view. Step back so your whole body fits in the frame.'; return; }
      const { ex, side, vis } = this.pick(lm);
      const v = ex.value(lm, side);
      const inRest = ex.lowIsWork ? v >= ex.rest : v <= ex.rest;
      const inWork = ex.lowIsWork ? v <= ex.work : v >= ex.work;
      // Track the deepest point of the current rep for the "go lower" tip.
      if (phase === 'rest' || phase === 'work') extreme = extreme === null ? v : ex.lowIsWork ? Math.min(extreme, v) : Math.max(extreme, v);
      if (vis > 0.5 && !done) {
        if (phase === null && inRest) { phase = 'rest'; extreme = null; }
        else if (phase === 'rest' && inWork) phase = 'work';
        else if (phase === 'work' && inRest) {
          phase = 'rest'; reps++; extreme = null; logRep($('exercise').value); tone(660);
          const tg = target();
          if (reps >= tg.reps) {
            if (set >= tg.sets) { done = true; tone(990, 0.4); }
            else { set++; reps = 0; restUntil = now + tg.rest * 1000; tone(520, 0.3); }
          }
        } else if (phase === 'rest' && extreme !== null && inRest === false && !inWork) {
          // still moving: nothing to do
        }
        // A shallow attempt: came back to rest without reaching the work zone.
        if (phase === 'rest' && inRest && extreme !== null && (ex.lowIsWork ? extreme < ex.rest - 15 && extreme > ex.depth : extreme > ex.rest + 15 && extreme < ex.depth)) {
          tips = [ex.depthTip]; tipAt = now; extreme = null;
        }
      }
      // Form checks while moving.
      const found = ex.form(lm, side, v).filter(Boolean);
      if (found.length && vis > 0.5) { tips = found; tipAt = now; }
      const showTips = now - tipAt < 2500 ? tips : [];
      $('formTips').innerHTML = showTips.length
        ? showTips.map((t) => `<li>${esc(t)}</li>`).join('')
        : '<li class="good">Form looks good.</li>';

      const pct = Math.max(0, Math.min(1, (v - ex.rest) / (ex.work - ex.rest)));
      $('reps').textContent = reps;
      $('jointAngle').textContent = `${Math.round(v)}${ex.unit}`;
      $('jointName').textContent = ex.both ? ex.measure : `${ex.measure} (${side === L ? 'left' : 'right'} side)`;
      $('depth').style.width = `${pct * 100}%`;
      $('phase').textContent = done ? 'Workout complete. Great job!' : phase === 'work' ? 'Now return to start' : phase === 'rest' ? 'Ready: go' : 'Get into the start position';
      $('poseHint').textContent = vis > 0.5 ? ex.tip : `Body partly hidden: counting paused. ${ex.tip}`;
      renderSets();
    },
    reset() { reps = 0; phase = null; extreme = null; set = 1; restUntil = 0; done = false; tips = []; $('reps').textContent = '0'; renderSets(); renderHistory(); },
    clearHistory() { for (const k of Object.keys(history)) delete history[k]; saveHistory(history); renderHistory(); },
    init() { renderHistory(); renderSets(); },
  };
}

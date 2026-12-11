// Train: teach the app your own hand signs. Each sample is the 21 hand landmarks, made
// independent of where the hand is and how big it looks; a k-nearest-neighbour vote picks the
// closest sign. Left and right hands both match (each sample is also compared mirrored).
// Signs can trigger app actions, or type text (fingerspelling with letters you record).
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const KEY = 'vs-gestures';
const K = 5, UNKNOWN = 0.32, RECORD_MS = 2000, COUNTDOWN_MS = 2400, MAX_SAMPLES = 120;

export const ACTIONS = {
  none: 'No action', color: 'Next colour', undo: 'Undo', clear: 'Clear drawing', draw: 'Drawing on or off',
  snap: 'Save snapshot', record: 'Start or stop recording', stop: 'Stop the camera',
};

/** 42 numbers: landmarks 1–20 relative to the wrist, in true proportions, scaled by palm length. */
export function features(lm, aspect) {
  const w = lm[0], px = (p) => (p.x - w.x) * aspect, py = (p) => p.y - w.y;
  const scale = Math.hypot(px(lm[9]), py(lm[9])) || 1e-6;
  const f = new Array(40);
  for (let i = 1; i < 21; i++) { f[(i - 1) * 2] = px(lm[i]) / scale; f[(i - 1) * 2 + 1] = py(lm[i]) / scale; }
  return f;
}
// Mean distance between matching points, in palm lengths; mirrored compares a left hand with a right.
function distance(a, b, mirrored) {
  let s = 0;
  for (let i = 0; i < a.length; i += 2) s += Math.hypot((mirrored ? -a[i] : a[i]) - b[i], a[i + 1] - b[i + 1]);
  return s / (a.length / 2);
}

function load() {
  try { const d = JSON.parse(localStorage.getItem(KEY)); if (Array.isArray(d?.classes)) return d.classes; } catch {}
  return [];
}

export function createTrainer(app) {
  let classes = load();
  let rec = null;            // { cls, start, phase: 'count' | 'take' }
  let last = null;           // { name, conf, d } prediction for the first hand
  let held = { name: null, since: 0, fired: 0 };
  let feats = [];            // features per hand in the last frame
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify({ classes })); } catch { app.toast('Could not save: storage is full or blocked'); } };

  function classify(f) {
    const near = [];
    for (const c of classes) for (const s of c.samples) near.push([Math.min(distance(f, s, false), distance(f, s, true)), c.name]);
    if (!near.length) return null;
    near.sort((a, b) => a[0] - b[0]);
    if (near[0][0] > UNKNOWN) return { name: null, conf: 0, d: near[0][0] };
    const votes = {};
    for (const [d, n] of near.slice(0, K)) votes[n] = (votes[n] || 0) + 1 / (d + 0.02);
    const [name, v] = Object.entries(votes).sort((a, b) => b[1] - a[1])[0];
    const total = Object.values(votes).reduce((a, b) => a + b, 0);
    return { name, conf: v / total, d: near[0][0] };
  }

  function renderList() {
    const opts = (sel) => Object.entries(ACTIONS).map(([k, t]) => `<option value="${k}"${k === sel ? ' selected' : ''}>${t}</option>`).join('');
    $('classList').innerHTML = classes.length ? classes.map((c, i) => `
      <div class="gclass${rec?.cls === c ? ' rec' : ''}" data-i="${i}">
        <b class="gname">${esc(c.name)}</b>
        <span class="gcount">${c.samples.length ? `${c.samples.length} samples` : 'not recorded'}</span>
        <select data-act aria-label="Action for ${esc(c.name)}">${opts(c.action || 'none')}</select>
        <button class="btn small" data-rec>${c.samples.length ? 'Add more' : 'Record'}</button>
        <button class="btn small icon" data-del aria-label="Delete ${esc(c.name)}">×</button>
      </div>`).join('')
      : '<p class="muted">No signs yet. Type a name, add it, then press Record and hold the sign in view.</p>';
  }

  function act(name) {
    const c = classes.find((x) => x.name === name);
    if ($('spell').checked && app.active() === 'train') {
      const t = $('spellText'), n = name.toLowerCase();
      if (n === 'space') t.value += ' ';
      else if (n === 'delete' || n === 'del') t.value = t.value.slice(0, -1);
      else t.value += name.length === 1 ? name : `${name} `;
      t.scrollTop = t.scrollHeight;
      return;
    }
    if (c?.action && c.action !== 'none') app.action(c.action, c.name);
  }

  // Wiring for the panel.
  $('addClass').addEventListener('click', () => {
    const name = $('newClass').value.trim().slice(0, 24);
    if (!name) { $('newClass').focus(); return; }
    if (classes.some((c) => c.name.toLowerCase() === name.toLowerCase())) { app.toast(`"${name}" is already in the list`); return; }
    classes.push({ name, action: 'none', samples: [] }); $('newClass').value = ''; save(); renderList();
  });
  $('newClass').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('addClass').click(); } });
  $('classList').addEventListener('click', async (e) => {
    const row = e.target.closest('.gclass'); if (!row) return;
    const c = classes[+row.dataset.i];
    if (e.target.closest('[data-del]')) { classes = classes.filter((x) => x !== c); save(); renderList(); }
    if (e.target.closest('[data-rec]')) {
      if (!(await app.ensureLive())) { app.toast('Start the camera to record a sign'); return; }
      rec = { cls: c, start: performance.now(), phase: 'count' }; renderList();
    }
  });
  $('classList').addEventListener('change', (e) => {
    const row = e.target.closest('.gclass');
    if (row && e.target.matches('[data-act]')) { classes[+row.dataset.i].action = e.target.value; save(); }
  });
  $('spellPreset').addEventListener('click', () => {
    const want = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'space', 'delete'];
    let added = 0;
    for (const n of want) if (!classes.some((c) => c.name.toLowerCase() === n.toLowerCase())) { classes.push({ name: n, action: 'none', samples: [] }); added++; }
    save(); renderList(); $('spell').checked = true;
    app.toast(added ? `Added ${added} letters: record the ones you want to use` : 'The letters are already in the list');
  });
  $('spellClear').addEventListener('click', () => { $('spellText').value = ''; });
  $('spellCopy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('spellText').value); app.toast('Copied'); } catch { $('spellText').select(); app.toast('Press Ctrl+C to copy'); }
  });
  $('exportSigns').addEventListener('click', () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify({ classes }, null, 0)], { type: 'application/json' }));
    a.download = 'vision-studio-signs.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  });
  $('importSigns').addEventListener('click', () => $('signsFile').click());
  $('signsFile').addEventListener('change', async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try {
      const d = JSON.parse(await f.text());
      const ok = (d.classes || []).filter((c) => typeof c.name === 'string' && Array.isArray(c.samples) && c.samples.every((s) => Array.isArray(s) && s.length === 40 && s.every(Number.isFinite)));
      for (const c of ok) {
        const mine = classes.find((x) => x.name === c.name);
        if (mine) mine.samples.push(...c.samples); else classes.push({ name: c.name.slice(0, 24), action: ACTIONS[c.action] ? c.action : 'none', samples: c.samples });
      }
      save(); renderList(); app.toast(`Imported ${ok.length} signs`);
    } catch { app.toast("That file isn't a signs file"); }
  });
  $('clearSigns').addEventListener('click', () => {
    if (!classes.length) return;
    if ($('clearSigns').dataset.armed) { classes = []; save(); renderList(); delete $('clearSigns').dataset.armed; $('clearSigns').textContent = 'Delete all'; return; }
    $('clearSigns').dataset.armed = '1'; $('clearSigns').textContent = 'Press again to delete all';
    setTimeout(() => { delete $('clearSigns').dataset.armed; $('clearSigns').textContent = 'Delete all'; }, 3000);
  });
  renderList();

  return {
    id: 'train',
    // Shares the gesture recognizer with the Hands tab (see MODEL_FOR in app.js).
    process: (task, src, ts) => task.recognizeForVideo(src, ts),

    /** Classifies the first hand in a result; used by this tab and as shortcuts in the Hands tab. */
    observe(res, aspect, now) {
      feats = res.landmarks.map((lm) => features(lm, aspect));
      if (rec) {
        const t = now - rec.start;
        if (rec.phase === 'count' && t > COUNTDOWN_MS) { rec.phase = 'take'; rec.start = now; }
        else if (rec.phase === 'take') {
          if (feats[0] && rec.cls.samples.length < MAX_SAMPLES) rec.cls.samples.push(feats[0].map((v) => Math.round(v * 1000) / 1000));
          if (t > RECORD_MS) { app.toast(`Recorded "${rec.cls.name}" (${rec.cls.samples.length} samples)`); rec = null; save(); renderList(); }
        }
        last = null; return;
      }
      last = feats[0] ? classify(feats[0]) : null;
      const name = last?.name || null;
      if (name !== held.name) held = { name, since: now, fired: 0 };
      else if (name) {
        const spelling = $('spell').checked && app.active() === 'train';
        const wait = held.fired ? (spelling ? 1400 : 1e9) : spelling ? 900 : 650;
        if (now - (held.fired || held.since) > wait) { held.fired = now; act(name); }
      }
    },
    hold() { // 0..1 progress of the current sign towards firing
      if (!held.name) return 0;
      const spelling = $('spell').checked && app.active() === 'train';
      if (held.fired && !spelling) return 0;
      return Math.min(1, (performance.now() - (held.fired || held.since)) / (held.fired ? 1400 : spelling ? 900 : 650));
    },
    hasSigns: () => classes.some((c) => c.samples.length),

    render(res, { ctx, du, V, w, now }) {
      const s = w / 640, H = ctx.canvas.height;
      this.observe(res, w / H, now);
      for (const lm of res.landmarks) {
        du.drawConnectors(lm, V.GestureRecognizer.HAND_CONNECTIONS, { color: rec ? '#f43f5e' : '#14b8a6', lineWidth: 3 * s });
        du.drawLandmarks(lm, { color: '#fff', fillColor: rec ? '#f43f5e' : '#14b8a6', radius: 3.5 * s, lineWidth: 1 * s });
      }
      const label = (str, x, y, size, bg) => {
        ctx.save(); ctx.font = `700 ${size}px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.translate(x, y); if (app.mirrored()) ctx.scale(-1, 1);
        if (bg) { const tw = ctx.measureText(str).width + size; ctx.fillStyle = bg; ctx.beginPath(); ctx.roundRect(-tw / 2, -size * 0.75, tw, size * 1.5, size * 0.5); ctx.fill(); }
        ctx.fillStyle = '#fff'; ctx.fillText(str, 0, 0); ctx.restore();
      };
      if (rec) {
        const t = now - rec.start;
        if (rec.phase === 'count') label(`Get ready: ${Math.ceil((COUNTDOWN_MS - t) / 800)}`, w / 2, H * 0.12, 28 * s, 'rgba(0,0,0,.6)');
        else label(`Recording "${rec.cls.name}" ${Math.round((t / RECORD_MS) * 100)}%`, w / 2, H * 0.12, 28 * s, 'rgba(225,29,72,.85)');
        if (!res.landmarks.length) label('Show your hand', w / 2, H / 2, 26 * s, 'rgba(0,0,0,.6)');
        return;
      }
      const lm = res.landmarks[0];
      if (lm && last) {
        const top = Math.min(...lm.map((p) => p.y)), cx = lm.reduce((a, p) => a + p.x, 0) / 21;
        label(last.name ? `${last.name} ${Math.round(last.conf * 100)}%` : '?', cx * w, Math.max(24 * s, top * H - 26 * s), 22 * s, last.name ? 'rgba(15,138,128,.9)' : 'rgba(0,0,0,.55)');
      }
    },

    update(res) {
      const p = $('predict');
      if (rec) { p.innerHTML = `<b>Recording "${esc(rec.cls.name)}"</b><span>${rec.phase === 'count' ? 'Get your hand ready…' : 'Hold the sign and move it a little'}</span>`; return; }
      if (!classes.some((c) => c.samples.length)) { p.innerHTML = '<b>–</b><span>Record at least two signs to start recognising.</span>'; return; }
      if (!res.landmarks.length) { p.innerHTML = '<b>–</b><span>No hand in view.</span>'; return; }
      const h = this.hold();
      p.innerHTML = last?.name
        ? `<b>${esc(last.name)}</b><span>${Math.round(last.conf * 100)}% sure</span><i style="width:${h * 100}%"></i>`
        : '<b>?</b><span>Not one of your signs.</span>';
    },
    reset() { rec = null; held = { name: null, since: 0, fired: 0 }; last = null; },
  };
}

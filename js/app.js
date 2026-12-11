import { loadVision, modelSource, MODELS } from './config.js';
import { createPainter, COLORS } from './painter.js';
import { createHands } from './hands.js';
import { createBody } from './body.js';
import { createFace } from './face.js';
import { createGame } from './game.js';

const $ = (id) => document.getElementById(id);
const video = $('video'), photo = $('photo'), freeze = $('freeze'), overlay = $('overlay'), inkCanvas = $('ink'), gameCanvas = $('game'), stage = $('stage');
const ctx = overlay.getContext('2d');
const painter = createPainter(inkCanvas);

// ---- Drawing UI state -------------------------------------------------------
const draw = { on: true, with: 'pinch', shortcuts: false };
const ui = {
  drawing: () => draw.on && modeId === 'hands',
  drawWith: () => draw.with,
  shortcuts: () => draw.shortcuts,
  nextColor: () => setColor(COLORS[(COLORS.indexOf(painter.opts.color) + 1) % COLORS.length]),
  changed: () => { $('undo').disabled = !painter.canUndo(); $('redo').disabled = !painter.canRedo(); },
  badge: (text) => { $('badge').hidden = !text || modeId !== 'hands'; $('badge').textContent = text; },
};

const modes = {
  hands: createHands(painter, ui), body: createBody(), face: createFace(),
  game: createGame({
    active: () => modeId === 'game',
    mirrored: () => source === 'camera',
    ensureLive: async () => { if (!running) await start(); return running; },
  }),
};
// The game uses the hand model, so the two modes share one task.
const MODEL_OF = { hands: 'hands', game: 'hands', body: 'body', face: 'face' };
const LABEL = { hands: 'hand and gesture', body: 'pose', face: 'face', game: 'hand and gesture' };
const LIVE = { hands: 'hands and gestures', body: 'body pose', face: 'face and expressions', game: 'your fingertips' };
const TITLE = { hands: 'Hands', body: 'Body', face: 'Face', game: 'Bubble pop' };
const tasks = {};

let V, fileset, du, modeId = 'hands';
let source = null;   // 'camera' | 'video' | 'photo' | null
let running = false; // frames are being processed
let stream = null, lastTs = 0, lastVideoTime = -1, fps = 0, lastFrame = 0, busy = false;

const setStatus = (t, err = false) => { $('status').textContent = t; $('status').classList.toggle('err', err); };

// ---- Runtime and models -----------------------------------------------------
async function ensureRuntime() {
  if (V) return;
  setStatus('Loading the MediaPipe runtime…');
  const r = await loadVision();
  V = r.vision; fileset = r.fileset;
  du = new V.DrawingUtils(ctx);
  $('assets').textContent = r.local ? 'files next to the app' : 'the MediaPipe CDN';
}

async function ensureTask(mode) {
  const id = MODEL_OF[mode];
  if (tasks[id]) return tasks[id];
  await ensureRuntime();
  const label = `Loading the ${LABEL[id]} model (${MODELS[id].size})`;
  setStatus(`${label}…`);
  const model = await modelSource(id, (got, total) =>
    setStatus(`${label}: ${(got / 1048576).toFixed(1)}${total ? ` of ${(total / 1048576).toFixed(1)}` : ''} MB…`));
  // Each attempt gets its own copy, since a buffer handed to the runtime may be consumed.
  const fresh = () => (model.modelAssetBuffer ? { modelAssetBuffer: model.modelAssetBuffer.slice() } : model);
  try {
    tasks[id] = await modes[id].create(V, fileset, fresh(), 'GPU'); $('delegate').textContent = 'GPU';
  } catch (e) {
    console.warn('GPU delegate failed, falling back to CPU', e);
    tasks[id] = await modes[id].create(V, fileset, fresh(), 'CPU'); $('delegate').textContent = 'CPU';
  }
  return tasks[id];
}

async function setMode(id) {
  if (modeId === 'game' && id !== 'game') modes.game.pause();
  modeId = id;
  for (const b of document.querySelectorAll('[data-mode]')) b.setAttribute('aria-selected', b.dataset.mode === id);
  for (const p of document.querySelectorAll('.panel')) p.hidden = p.id !== `panel-${id}`;
  $('toolbar').hidden = id !== 'hands';
  inkCanvas.hidden = id !== 'hands';
  gameCanvas.hidden = id !== 'game';
  stage.classList.toggle('gaming', id === 'game');
  $('gameScreen').hidden = id !== 'game' || modes.game.playing();
  $('gameHud').hidden = id !== 'game' || !modes.game.playing();
  if (id !== 'hands') painter.liftAll();
  $('hudMode').textContent = TITLE[id];
  ctx.clearRect(0, 0, overlay.width, overlay.height);
  modes[id].reset();
  try {
    await ensureTask(id);
    refresh();
    if (source === 'photo' || (source && !running)) runOnce();
  } catch (e) { setStatus(`Couldn't load the model: ${e.message}`, true); }
}

// ---- Sources, start and stop ------------------------------------------------
function sizeTo(w, h) {
  if (overlay.width !== w || overlay.height !== h) {
    overlay.width = inkCanvas.width = freeze.width = gameCanvas.width = w; overlay.height = inkCanvas.height = freeze.height = gameCanvas.height = h;
    painter.rebake();
  }
  stage.style.aspectRatio = `${w} / ${h}`;
}

function stopStream() { stream?.getTracks().forEach((t) => t.stop()); stream = null; }

function show(kind) {
  source = kind;
  stage.classList.toggle('mirror', kind === 'camera');
  stage.classList.add('live');
  video.hidden = kind === 'photo'; photo.hidden = kind !== 'photo'; freeze.hidden = true;
  lastVideoTime = -1; fps = 0; lastFrame = 0;
}

async function startCamera() {
  stopStream();
  setStatus('Asking for the camera…');
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' }, audio: false });
  } catch (e) {
    setStatus("Couldn't start the camera (blocked or not allowed). Check the browser's camera permission, or open a photo or video instead.", true);
    refresh(); return;
  }
  video.srcObject = stream; video.removeAttribute('src');
  await new Promise((r) => { video.onloadedmetadata = r; });
  sizeTo(video.videoWidth, video.videoHeight);
  await video.play().catch(() => {});
  show('camera');
  running = true; refresh();
}

function openFile(file) {
  if (!file) return;
  const url = URL.createObjectURL(file);
  if (file.type.startsWith('image/')) {
    stopStream(); video.pause();
    photo.onload = () => { sizeTo(photo.naturalWidth, photo.naturalHeight); show('photo'); running = false; refresh(); runOnce(); };
    photo.src = url;
  } else if (file.type.startsWith('video/')) {
    stopStream();
    video.srcObject = null; video.src = url; video.loop = true; video.muted = true;
    video.onloadedmetadata = () => { sizeTo(video.videoWidth, video.videoHeight); video.play(); show('video'); running = true; refresh(); };
  } else setStatus('That file is not an image or a video.', true);
}

/** Stops processing. A camera is switched off (its light goes out) and its last frame stays on screen. */
function stop() {
  if (!running) return;
  running = false;
  painter.liftAll();
  modes.game.pause();
  if (source === 'camera') {
    freeze.getContext('2d').drawImage(video, 0, 0, freeze.width, freeze.height);
    freeze.hidden = false; video.hidden = true;
    stopStream();
  } else if (source === 'video') video.pause();
  refresh();
}

async function start() {
  if (running) return;
  if (!source || source === 'camera' || source === 'photo') return startCamera();
  if (source === 'video') { await video.play().catch(() => {}); running = true; refresh(); }
}

/** Keeps the Start/Stop button, status pill and messages in step with the state. */
function refresh() {
  const b = $('startStop');
  const label = running ? 'Stop' : source === 'camera' || source === 'video' ? 'Resume' : source === 'photo' ? 'Camera' : 'Start';
  b.querySelector('span').textContent = label;
  b.querySelector('use').setAttribute('href', running ? '#i-stop' : source === 'photo' ? '#i-camera' : '#i-play');
  b.classList.toggle('stop', running);
  const state = running ? 'live' : source && source !== 'photo' ? 'paused' : 'idle';
  $('pill').dataset.state = state;
  $('pillText').textContent = { live: 'Live', paused: 'Paused', idle: source === 'photo' ? 'Photo' : 'Ready' }[state];
  stage.classList.toggle('running', running);
  $('pausedTag').hidden = state !== 'paused';
  if (!tasks[MODEL_OF[modeId]]) return;
  setStatus(running ? `Tracking ${LIVE[modeId]} live.`
    : state === 'paused' ? 'Stopped. Press Resume or Space to carry on.'
    : source === 'photo' ? 'Showing results for your photo.'
    : 'Ready. Start the camera or open a photo or video.');
}

// ---- Inference loop ---------------------------------------------------------
function infer(src) {
  const task = tasks[MODEL_OF[modeId]];
  if (!task || busy) return;
  busy = true;
  const now = performance.now();
  const ts = Math.max(now, lastTs + 1); lastTs = ts;
  try {
    const t0 = performance.now();
    const res = modes[modeId].process(task, src, ts);
    $('ms').textContent = `${(performance.now() - t0).toFixed(0)} ms`;
    ctx.clearRect(0, 0, overlay.width, overlay.height);
    modes[modeId].render(res, { ctx, du, V, w: overlay.width, now });
    modes[modeId].update(res);
    res.close?.();
  } catch (e) { console.error(e); setStatus(`Processing failed: ${e.message}`, true); }
  busy = false;
}

function runOnce() {
  if (source === 'photo' && photo.complete) infer(photo);
  else if (source === 'camera' && !freeze.hidden) infer(freeze);
  else if (source === 'video' && video.readyState >= 2) infer(video);
}

function loop(t) {
  if (running && (source === 'camera' || source === 'video') && video.readyState >= 2 && video.currentTime !== lastVideoTime) {
    lastVideoTime = video.currentTime;
    infer(video);
    if (lastFrame) fps = fps * 0.9 + (1000 / (t - lastFrame)) * 0.1;
    lastFrame = t;
    $('fps').textContent = fps.toFixed(0);
  }
  requestAnimationFrame(loop);
}

// ---- Drawing tools ----------------------------------------------------------
function setColor(c) {
  painter.opts.color = c;
  if (painter.opts.brush === 'eraser') setBrush('pen');
  for (const s of document.querySelectorAll('.swatch')) s.setAttribute('aria-checked', s.dataset.color === c);
  $('sizeDot').style.setProperty('--c', c);
}
function setBrush(b) {
  painter.opts.brush = b;
  for (const t of document.querySelectorAll('[data-brush]')) t.setAttribute('aria-checked', t.dataset.brush === b);
}
function setSize(v) {
  painter.opts.size = Math.max(2, Math.min(40, v));
  $('size').value = painter.opts.size;
  $('sizeDot').style.setProperty('--d', `${Math.max(4, painter.opts.size * 0.65)}px`);
}
function setDrawing(on) {
  draw.on = on;
  if (!on) painter.liftAll();
  const b = $('drawToggle');
  b.classList.toggle('on', on); b.setAttribute('aria-pressed', on);
  b.querySelector('span').textContent = on ? 'Drawing on' : 'Drawing off';
}
function setWith(w) {
  draw.with = w;
  for (const b of document.querySelectorAll('[data-with]')) b.setAttribute('aria-checked', b.dataset.with === w);
  $('withHint').textContent = w === 'pinch'
    ? 'Touch thumb and index finger together to put the pen down, open them to lift it.'
    : 'Point your index finger up to draw. Any other hand shape lifts the pen.';
}

function saveImage() {
  const c = document.createElement('canvas');
  c.width = inkCanvas.width || 1280; c.height = inkCanvas.height || 720;
  const x = c.getContext('2d');
  x.fillStyle = '#0f0e0d'; x.fillRect(0, 0, c.width, c.height);
  if (source === 'camera') { x.translate(c.width, 0); x.scale(-1, 1); } // save what you see
  const base = source === 'photo' ? photo : source === 'camera' && !freeze.hidden ? freeze : source ? video : null;
  if (base) x.drawImage(base, 0, 0, c.width, c.height);
  x.drawImage(inkCanvas, 0, 0);
  c.toBlob((blob) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `vision-studio-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    setStatus('Saved your drawing as a PNG image.');
  }, 'image/png');
}

$('swatches').innerHTML = COLORS.map((c, i) =>
  `<button class="swatch" role="radio" data-color="${c}" style="--c:${c}" aria-label="Colour ${i + 1}" aria-checked="${i === 0}"></button>`).join('');

// ---- Wiring -----------------------------------------------------------------
for (const b of document.querySelectorAll('[data-mode]')) b.addEventListener('click', () => setMode(b.dataset.mode));
for (const b of document.querySelectorAll('[data-camera]')) b.addEventListener('click', startCamera);
for (const b of document.querySelectorAll('[data-open]')) b.addEventListener('click', () => $('file').click());
for (const b of document.querySelectorAll('[data-brush]')) b.addEventListener('click', () => setBrush(b.dataset.brush));
for (const b of document.querySelectorAll('[data-with]')) b.addEventListener('click', () => setWith(b.dataset.with));
for (const s of document.querySelectorAll('.swatch')) s.addEventListener('click', () => setColor(s.dataset.color));
$('startStop').addEventListener('click', () => (running ? stop() : start()));
$('file').addEventListener('change', (e) => { openFile(e.target.files[0]); e.target.value = ''; });
$('drawToggle').addEventListener('click', () => setDrawing(!draw.on));
$('size').addEventListener('input', (e) => setSize(+e.target.value));
$('smooth').addEventListener('input', (e) => { painter.opts.smoothing = e.target.value / 100; $('smoothVal').textContent = `${e.target.value}%`; });
$('shortcuts').addEventListener('change', (e) => { draw.shortcuts = e.target.checked; });
$('undo').addEventListener('click', () => { painter.undo(); painter.render(); ui.changed(); });
$('redo').addEventListener('click', () => { painter.redo(); painter.render(); ui.changed(); });
$('clearInk').addEventListener('click', () => { painter.clear(); painter.render(); ui.changed(); });
$('saveImg').addEventListener('click', saveImage);
$('resetReps').addEventListener('click', () => modes.body.reset());
$('exercise').addEventListener('change', () => modes.body.reset());
$('mesh').addEventListener('change', () => { if (!running) runOnce(); });
stage.addEventListener('dragover', (e) => { e.preventDefault(); stage.classList.add('drop'); });
stage.addEventListener('dragleave', () => stage.classList.remove('drop'));
stage.addEventListener('drop', (e) => { e.preventDefault(); stage.classList.remove('drop'); openFile(e.dataTransfer.files[0]); });

document.addEventListener('keydown', (e) => {
  if (e.target.matches('input:not([type=range]):not([type=checkbox]), select, textarea') || e.altKey || e.metaKey) return;
  const k = e.key.toLowerCase();
  if (k === 'enter') { // Enter activates the focused control, or starts a game round
    if (modeId === 'game' && !e.target.closest('button, summary, select') && !modes.game.playing()) { e.preventDefault(); modes.game.play(); }
    return;
  }
  const act = {
    ' ': () => (running ? stop() : start()),
    1: () => setMode('hands'), 2: () => setMode('body'), 3: () => setMode('face'), 4: () => setMode('game'),
    d: () => setDrawing(!draw.on),
    z: () => $(e.shiftKey ? 'redo' : 'undo').click(),
    y: () => $('redo').click(),
    c: () => $('clearInk').click(),
    s: () => saveImage(),
    o: () => $('file').click(),
    '[': () => setSize(painter.opts.size - 2),
    ']': () => setSize(painter.opts.size + 2),
  }[k];
  if (!act || (e.ctrlKey && k !== 'z' && k !== 'y')) return;
  e.preventDefault(); act();
});

setSize(10); setColor(COLORS[0]); ui.changed();
requestAnimationFrame(loop);
setMode('hands');

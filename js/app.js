import { loadVision, modelSource, MODELS } from './config.js';
import { createHands } from './hands.js';
import { createBody } from './body.js';
import { createFace } from './face.js';

const $ = (id) => document.getElementById(id);
const modes = { hands: createHands(), body: createBody(), face: createFace() };
const LABEL = { hands: 'hand and gesture', body: 'pose', face: 'face' };
const tasks = {};
const video = $('video'), photo = $('photo'), overlay = $('overlay'), inkCanvas = $('ink'), stage = $('stage');
const ctx = overlay.getContext('2d'), ink = inkCanvas.getContext('2d');

let V, fileset, du, modeId = 'hands', source = null, stream = null;
let lastTs = 0, lastVideoTime = -1, fps = 0, lastFrame = 0, busy = false, delegateUsed = '';

const setStatus = (t, err = false) => { $('status').textContent = t; $('status').classList.toggle('err', err); };

async function ensureRuntime() {
  if (V) return;
  setStatus('Loading the MediaPipe runtime…');
  const r = await loadVision();
  V = r.vision; fileset = r.fileset;
  du = new V.DrawingUtils(ctx);
  $('assets').textContent = r.local ? 'local files' : 'CDN';
}

async function ensureTask(id) {
  if (tasks[id]) return tasks[id];
  await ensureRuntime();
  setStatus(`Loading the ${LABEL[id]} model (${MODELS[id].size})…`);
  const label = `Loading the ${LABEL[id]} model`;
  const model = await modelSource(id, (got, total) =>
    setStatus(`${label}: ${(got / 1048576).toFixed(1)}${total ? ` of ${(total / 1048576).toFixed(1)}` : ''} MB…`));
  // Each attempt gets its own copy, since a buffer handed to the runtime may be consumed.
  const fresh = () => (model.modelAssetBuffer ? { modelAssetBuffer: model.modelAssetBuffer.slice() } : model);
  try {
    tasks[id] = await modes[id].create(V, fileset, fresh(), 'GPU'); delegateUsed = 'GPU';
  } catch (e) {
    console.warn('GPU delegate failed, falling back to CPU', e);
    tasks[id] = await modes[id].create(V, fileset, fresh(), 'CPU'); delegateUsed = 'CPU';
  }
  $('delegate').textContent = delegateUsed;
  return tasks[id];
}

async function setMode(id) {
  modeId = id;
  for (const b of document.querySelectorAll('[data-mode]')) b.setAttribute('aria-selected', b.dataset.mode === id);
  for (const p of document.querySelectorAll('.panel')) p.hidden = p.id !== `panel-${id}`;
  inkCanvas.hidden = id !== 'hands';
  ctx.clearRect(0, 0, overlay.width, overlay.height);
  modes[id].reset();
  try {
    await ensureTask(id);
    setStatus(source ? runningText() : 'Model ready. Choose a source to begin.');
    if (source === 'photo') runOnce();
  } catch (e) { setStatus(`Couldn't load the model: ${e.message}`, true); }
}

function sizeTo(w, h) {
  if (overlay.width !== w || overlay.height !== h) {
    overlay.width = inkCanvas.width = w; overlay.height = inkCanvas.height = h;
  }
  stage.style.aspectRatio = `${w} / ${h}`;
}

const runningText = () => source === 'photo' ? 'Showing results for your photo.' : 'Running live.';

function stopStream() { stream?.getTracks().forEach((t) => t.stop()); stream = null; }

function show(kind) {
  source = kind;
  stage.classList.toggle('mirror', kind === 'camera');
  stage.classList.add('live');
  video.hidden = kind === 'photo'; photo.hidden = kind !== 'photo';
  ink.clearRect(0, 0, inkCanvas.width, inkCanvas.height);
  lastVideoTime = -1; fps = 0; lastFrame = 0;
  $('fps').textContent = kind === 'photo' ? '–' : '0';
}

async function startCamera() {
  stopStream();
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' }, audio: false });
  } catch (e) {
    setStatus("Couldn't start the camera (blocked or not allowed). Check the browser's camera permission, or open a photo or video instead.", true);
    return;
  }
  video.srcObject = stream; video.removeAttribute('src');
  video.onloadedmetadata = () => { sizeTo(video.videoWidth, video.videoHeight); video.play(); };
  show('camera');
  setStatus(runningText());
}

function openFile(file) {
  if (!file) return;
  stopStream();
  const url = URL.createObjectURL(file);
  if (file.type.startsWith('image/')) {
    photo.onload = () => { sizeTo(photo.naturalWidth, photo.naturalHeight); show('photo'); setStatus(runningText()); runOnce(); };
    photo.src = url;
  } else if (file.type.startsWith('video/')) {
    video.srcObject = null; video.src = url; video.loop = true; video.muted = true;
    video.onloadedmetadata = () => { sizeTo(video.videoWidth, video.videoHeight); video.play(); };
    show('video');
    setStatus(runningText());
  } else setStatus('That file is not an image or a video.', true);
}

function infer(src) {
  const task = tasks[modeId];
  if (!task || busy) return;
  busy = true;
  const now = performance.now();
  const ts = Math.max(now, lastTs + 1); lastTs = ts;
  try {
    const t0 = performance.now();
    const res = modes[modeId].process(task, src, ts);
    $('ms').textContent = `${(performance.now() - t0).toFixed(1)} ms`;
    ctx.clearRect(0, 0, overlay.width, overlay.height);
    const env = { ctx, ink, du, V, w: overlay.width, now, mirrored: source === 'camera' };
    modes[modeId].render(res, env);
    modes[modeId].update(res);
    res.close?.();
  } catch (e) { console.error(e); setStatus(`Processing failed: ${e.message}`, true); }
  busy = false;
}

function runOnce() { if (source === 'photo' && photo.complete) infer(photo); }

function loop(t) {
  if ((source === 'camera' || source === 'video') && video.readyState >= 2 && video.currentTime !== lastVideoTime) {
    lastVideoTime = video.currentTime;
    infer(video);
    if (lastFrame) fps = fps * 0.9 + (1000 / (t - lastFrame)) * 0.1;
    lastFrame = t;
    $('fps').textContent = fps.toFixed(0);
  }
  requestAnimationFrame(loop);
}

// Wiring
for (const b of document.querySelectorAll('[data-mode]')) b.addEventListener('click', () => setMode(b.dataset.mode));
for (const b of document.querySelectorAll('[data-camera]')) b.addEventListener('click', startCamera);
for (const b of document.querySelectorAll('[data-open]')) b.addEventListener('click', () => $('file').click());
$('file').addEventListener('change', (e) => { openFile(e.target.files[0]); e.target.value = ''; });
$('clearInk').addEventListener('click', () => modes.hands.clearInk(ink));
$('resetReps').addEventListener('click', () => modes.body.reset());
$('exercise').addEventListener('change', () => modes.body.reset());
$('mesh').addEventListener('change', runOnce);
$('airDraw').addEventListener('change', runOnce);
stage.addEventListener('dragover', (e) => { e.preventDefault(); stage.classList.add('drop'); });
stage.addEventListener('dragleave', () => stage.classList.remove('drop'));
stage.addEventListener('drop', (e) => { e.preventDefault(); stage.classList.remove('drop'); openFile(e.dataTransfer.files[0]); });
document.addEventListener('keydown', (e) => {
  if (e.target.matches('input, select, textarea')) return;
  const id = { 1: 'hands', 2: 'body', 3: 'face' }[e.key];
  if (id) setMode(id);
});

requestAnimationFrame(loop);
setMode('hands');

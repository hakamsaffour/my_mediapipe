import { loadVision, modelSource, MODELS } from './config.js';
import { createPainter, COLORS } from './painter.js';
import { createHands } from './hands.js';
import { createBody } from './body.js';
import { createFace } from './face.js';
import { createGame } from './game.js';
import { createScene } from './scene.js';
import { createTrainer } from './trainer.js';
import { createCursor } from './cursor.js';

const $ = (id) => document.getElementById(id);
const video = $('video'), photo = $('photo'), freeze = $('freeze'), overlay = $('overlay'), inkCanvas = $('ink'), gameCanvas = $('game'), stage = $('stage');
const ctx = overlay.getContext('2d');
const painter = createPainter(inkCanvas);

// ---- Drawing UI state -------------------------------------------------------
const draw = { on: true, with: 'pinch', shortcuts: false, tool: 'draw' };
const ui = {
  drawing: () => draw.on && modeId === 'hands' && !cursor.on(),
  drawWith: () => draw.with,
  tool: () => draw.tool,
  toast,
  shortcuts: () => draw.shortcuts,
  nextColor: () => setColor(COLORS[(COLORS.indexOf(painter.opts.color) + 1) % COLORS.length]),
  changed: () => { $('undo').disabled = !painter.canUndo(); $('redo').disabled = !painter.canRedo(); $('fitBtn').hidden = !painter.viewChanged(); },
  badge: (text) => { $('badge').hidden = !text || modeId !== 'hands'; $('badge').textContent = text; },
};

const cursor = createCursor({ toast: (t) => toast(t), mirrored: () => source === 'camera' });
const modes = {
  hands: createHands(painter, ui), body: createBody(), face: createFace(),
  train: createTrainer({
    active: () => modeId, toast, mirrored: () => source === 'camera',
    ensureLive: async () => { if (!running) await start(); return running; },
    action: (a, name) => runAction(a, name),
  }),
  scene: createScene({ mirrored: () => source === 'camera', still: () => !running, changed: () => { if (!running) runOnce(); } }),
  game: createGame({
    active: () => modeId === 'game',
    mirrored: () => source === 'camera',
    ensureLive: async () => { if (!running) await start(); return running; },
    modelChanged: () => { if (modeId === 'game') setMode('game'); },
  }),
};
// The game uses the hand model, so the two modes share one task.
const MODEL_FOR = { hands: 'hands', body: 'body', face: 'face', scene: 'scene', train: 'hands', game: () => modes.game.model() };
const MODEL_OF = new Proxy({}, { get: (_, k) => (typeof MODEL_FOR[k] === 'function' ? MODEL_FOR[k]() : MODEL_FOR[k]) });
const LABEL = { hands: 'hand and gesture', body: 'pose', face: 'face', scene: 'background and object', train: 'hand and gesture', game: 'hand and gesture' };
const LIVE = { hands: 'hands and gestures', body: 'body pose', face: 'face and expressions', scene: 'background and objects', train: 'your signs', game: 'your game moves' };
const TITLE = { hands: 'Hands', body: 'Body', face: 'Face', scene: 'Scene', train: 'Train', game: 'Games' };
const tasks = {}, delegateOf = {}, gpuNote = {};

// What graphics the browser offers, shown in Settings to explain GPU or CPU.
const GL = (() => {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return { ok: false, name: 'WebGL2 is not available in this browser' };
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return { ok: true, name: String(name) };
  } catch (e) { return { ok: false, name: e.message }; }
})();
function showDelegate(id) {
  const d = delegateOf[id];
  if (!d) return;
  $('delegate').textContent = d;
  $('gpuInfo').textContent = d === 'GPU' ? `Running on the GPU (${GL.name}).`
    : gpuNote[id] ? `GPU could not start (${gpuNote[id].slice(0, 160)}), so the CPU is used. Graphics: ${GL.name}.`
    : `Running on the CPU. Graphics: ${GL.name}.`;
}

let V, fileset, du, modeId = 'hands';
let source = null;   // 'camera' | 'video' | 'photo' | null
let running = false; // frames are being processed
const rec = { canvas: document.createElement('canvas'), recorder: null, chunks: [], start: 0, raf: 0 };
let stream = null, lastTs = 0, lastVideoTime = -1, fps = 0, lastFrame = 0, busy = false;

let toastTimer = 0;
function toast(text) {
  const el = $('toast');
  el.hidden = true; void el.offsetWidth; // restart the animation
  el.textContent = text; el.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, 2000);
}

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
  const copy = (m) => (m.modelAssetBuffer ? { modelAssetBuffer: m.modelAssetBuffer.slice() }
    : m.modelAssetPath ? m : Object.fromEntries(Object.entries(m).map(([k, v]) => [k, copy(v)])));
  const fresh = () => copy(model);
  // GPU first (WebGL2 on an OffscreenCanvas), then GPU on a regular canvas (some Android
  // browsers and WebViews only give WebGL to a page canvas), then CPU as the last resort.
  const pref = $('processor').value;
  const tries = pref === 'cpu' ? [['CPU']] : [['GPU'], ['GPU', () => document.createElement('canvas')], ...(pref === 'gpu' ? [] : [['CPU']])];
  let lastErr = null;
  for (const [delegate, glCanvas] of tries) {
    try {
      tasks[id] = await modes[id].create(V, fileset, fresh(), delegate, glCanvas);
      delegateOf[id] = delegate; break;
    } catch (e) { console.warn(`${delegate} delegate failed`, e); lastErr = e; }
  }
  if (!tasks[id]) throw lastErr || new Error('No processor available');
  if (id === 'hands') applyHands();
  gpuNote[id] = delegateOf[id] === 'CPU' && pref !== 'cpu' && lastErr ? lastErr.message || String(lastErr) : '';
  showDelegate(id);
  if (gpuNote[id]) toast('GPU unavailable here, using CPU (see Settings)');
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
    showDelegate(MODEL_OF[id]);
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
    // Ask for a frame shaped like the screen, so a phone held upright gets a tall picture.
    // Its size follows the Speed setting: a smaller picture is faster to process and to draw on.
    const tall = innerHeight > innerWidth, long = speed().cam, short = Math.round((long * 9) / 16);
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: {
      facingMode: 'user', width: { ideal: tall ? short : long }, height: { ideal: tall ? long : short },
      aspectRatio: { ideal: tall ? 9 / 16 : 16 / 9 }, frameRate: { ideal: 30 } } });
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
  if (!rec.recorder) $('pillText').textContent = { live: 'Live', paused: 'Paused', idle: source === 'photo' ? 'Photo' : 'Ready' }[state];
  stage.classList.toggle('running', running);
  $('pausedTag').hidden = state !== 'paused';
  if (!tasks[MODEL_OF[modeId]]) return;
  setStatus(running ? `Tracking ${LIVE[modeId]} live.`
    : state === 'paused' ? 'Stopped. Press Resume or Space to carry on.'
    : source === 'photo' ? 'Showing results for your photo.'
    : 'Ready. Start the camera or open a photo or video.');
}

// ---- Inference loop ---------------------------------------------------------
// Speed setting: the model sees a downscaled copy of the frame (landmarks are normalised,
// so nothing else changes), and "fast" skips every other frame.
const small = document.createElement('canvas'), sctx = small.getContext('2d');
// cam: long side of the camera picture (also the size of every drawing canvas); max: CPU input size;
// skip: run the model on every nth frame; hands: hands tracked; panel: ms between side-panel refreshes.
const SPEED = {
  quality: { cam: 1280, max: 0, skip: 1, hands: 2, panel: 80 },
  balanced: { cam: 960, max: 640, skip: 1, hands: 2, panel: 120 },
  fast: { cam: 640, max: 480, skip: 1, hands: 1, panel: 180 },
  saver: { cam: 480, max: 320, skip: 2, hands: 1, panel: 250 },
};
const PHONE = matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 820;
const speed = () => SPEED[$('speed').value] || SPEED.balanced;
// The side panel is text and bars: refreshing it a few times a second is plenty, and on phones
// rebuilding it every frame costs more than the tracking. Body counts reps in update, so it runs every frame.
const EVERY_FRAME = new Set(['body']);
let lastPanel = 0, inferCount = 0, inferT0 = 0;
function applyHands() { const t = tasks.hands; if (t?.setOptions) t.setOptions({ numHands: speed().hands }).catch?.(() => {}); }
let frameNo = 0;
function scaled(src) {
  const sp = speed();
  const w = src.videoWidth || src.naturalWidth || src.width, h = src.videoHeight || src.naturalHeight || src.height;
  // On the GPU the frame goes straight to a texture and the model resizes it there, so a
  // CPU-side downscale only costs time. Scene is the exception: its mask size follows the input.
  if (delegateOf[MODEL_OF[modeId]] === 'GPU' && modeId !== 'scene') return src;
  if (!sp.max || w <= sp.max) return src;
  small.width = sp.max; small.height = Math.round((h / w) * sp.max);
  sctx.drawImage(src, 0, 0, small.width, small.height);
  return small;
}

function infer(src) {
  const task = tasks[MODEL_OF[modeId]];
  if (!task || busy) return;
  busy = true;
  const orig = src;
  src = scaled(src);
  const now = performance.now();
  const ts = Math.max(now, lastTs + 1); lastTs = ts;
  try {
    const t0 = performance.now();
    const res = modes[modeId].process(task, src, ts);
    const took = performance.now() - t0;
    ctx.clearRect(0, 0, overlay.width, overlay.height);
    modes[modeId].render(res, { ctx, du, V, w: overlay.width, now, orig });
    // Model frames per second, measured over about one second.
    inferCount++;
    if (now - inferT0 > 1000) { fps = (inferCount * 1000) / (now - inferT0); inferCount = 0; inferT0 = now; $('fps').textContent = fps.toFixed(0); }
    if (EVERY_FRAME.has(modeId) || !running || now - lastPanel > speed().panel) {
      modes[modeId].update(res); lastPanel = now;
      $('ms').textContent = `${took.toFixed(0)} ms`;
    }
    const aspect = overlay.width / overlay.height;
    if (modeId === 'hands' && $('signShortcuts').checked && modes.train.hasSigns()) modes.train.observe(res, aspect, now);
    if (modeId === 'hands' || modeId === 'train') cursor.feed('hand', res, aspect, now);
    else if (modeId === 'face') cursor.feed('face', res, aspect, now);
    else cursor.hide();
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
    // Phones rotate the camera picture when the device turns: follow its new shape.
    if (video.videoWidth && (video.videoWidth !== overlay.width || video.videoHeight !== overlay.height)) sizeTo(video.videoWidth, video.videoHeight);
    if (++frameNo % speed().skip === 0) infer(video);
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
  if (modeId === 'hands') x.drawImage(inkCanvas, 0, 0);
  else x.drawImage(overlay, 0, 0, c.width, c.height);
  c.toBlob((blob) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `vision-studio-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    toast(modeId === 'hands' ? 'Saved your drawing' : 'Saved a snapshot');
  }, 'image/png');
}

// ---- Recording: composite everything on screen into one canvas and record it ----
function compositeFrame() {
  const c = rec.canvas, x = c.getContext('2d');
  c.width = overlay.width || 1280; c.height = overlay.height || 720;
  x.save();
  x.fillStyle = '#0f0e0d'; x.fillRect(0, 0, c.width, c.height);
  if (source === 'camera') { x.translate(c.width, 0); x.scale(-1, 1); } // record what you see
  const base = source === 'photo' ? photo : source === 'camera' && !freeze.hidden ? freeze : source ? video : null;
  if (base) x.drawImage(base, 0, 0, c.width, c.height);
  for (const el of document.querySelectorAll('#stage > canvas:not(#freeze)')) if (!el.hidden && el.width) x.drawImage(el, 0, 0, c.width, c.height);
  x.restore();
  rec.raf = requestAnimationFrame(compositeFrame);
  const secs = Math.floor((performance.now() - rec.start) / 1000);
  $('pillText').textContent = `Rec ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
}
function toggleRecording() {
  if (rec.recorder) { rec.recorder.stop(); return; }
  if (!rec.canvas.captureStream || !window.MediaRecorder) { toast('Recording is not supported in this browser'); return; }
  const type = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'].find((t) => MediaRecorder.isTypeSupported(t));
  compositeFrame();
  rec.start = performance.now(); rec.chunks = [];
  try { rec.recorder = new MediaRecorder(rec.canvas.captureStream(30), type ? { mimeType: type, videoBitsPerSecond: 6e6 } : undefined); }
  catch (e) { cancelAnimationFrame(rec.raf); toast('Recording could not start'); return; }
  rec.recorder.ondataavailable = (e) => e.data.size && rec.chunks.push(e.data);
  rec.recorder.onstop = () => {
    cancelAnimationFrame(rec.raf);
    const blob = new Blob(rec.chunks, { type: rec.recorder.mimeType || 'video/webm' });
    rec.recorder = null;
    $('recBtn').setAttribute('aria-pressed', 'false');
    refresh();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `vision-studio-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')}.${blob.type.includes('mp4') ? 'mp4' : 'webm'}`;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    toast('Saved your video clip');
  };
  rec.recorder.start(500);
  $('recBtn').setAttribute('aria-pressed', 'true');
  toast('Recording… press R or the button again to stop');
}

// ---- Install as an app (PWA) ----
let installEvent = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e; $('installBtn').hidden = false; });
$('installBtn').addEventListener('click', async () => { if (!installEvent) return; installEvent.prompt(); await installEvent.userChoice; installEvent = null; $('installBtn').hidden = true; });
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {}); // refused inside sandboxed frames; the app works without it
}

function setTool(t) {
  draw.tool = t;
  for (const b of document.querySelectorAll('[data-tool]')) b.setAttribute('aria-checked', b.dataset.tool === t);
  if (t === 'draw') painter.deselect();
  painter.liftAll();
}
function setSmart(on) {
  painter.opts.smart = on;
  $('smartBtn').setAttribute('aria-pressed', on);
  toast(on ? 'Smart shapes on' : 'Smart shapes off');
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
for (const b of document.querySelectorAll('[data-tool]')) b.addEventListener('click', () => setTool(b.dataset.tool));
$('smartBtn').addEventListener('click', () => setSmart(!painter.opts.smart));
$('fitBtn').addEventListener('click', () => { painter.resetView(); painter.render(); ui.changed(); });
$('recBtn').addEventListener('click', toggleRecording);
$('processor').addEventListener('change', () => {
  try { localStorage.setItem('vs-processor', $('processor').value); } catch {}
  for (const k of Object.keys(tasks)) {
    const t = tasks[k];
    try { (t.close ? [t] : Object.values(t)).forEach((x) => x.close?.()); } catch {}
    delete tasks[k]; delete delegateOf[k];
  }
  setMode(modeId);
});
try { const pr = localStorage.getItem('vs-processor'); if (['auto', 'gpu', 'cpu'].includes(pr)) $('processor').value = pr; } catch {}
$('speed').addEventListener('change', () => {
  try { localStorage.setItem('vs-speed', $('speed').value); } catch {}
  applyHands();
  if (running && source === 'camera') startCamera(); // new picture size
  toast(`Speed: ${$('speed').selectedOptions[0].text}`);
});
// Phones start on Fast unless you picked something; the heavy face mesh starts off there too.
try { const sp = localStorage.getItem('vs-speed'); $('speed').value = sp && SPEED[sp] ? sp : PHONE ? 'fast' : 'balanced'; } catch {}
if (PHONE) $('mesh').checked = false;
// Actions that custom signs can trigger.
function runAction(a, name) {
  const done = {
    color: () => ui.nextColor(),
    undo: () => $('undo').click(),
    clear: () => $('clearInk').click(),
    draw: () => setDrawing(!draw.on),
    snap: () => saveImage(),
    record: () => toggleRecording(),
    stop: () => stop(),
  }[a];
  if (!done) return;
  done();
  if (a !== 'snap' && a !== 'record') toast(`${name}: ${{ color: 'next colour', undo: 'undo', clear: 'cleared', draw: draw.on ? 'drawing on' : 'drawing off', stop: 'stopped' }[a]}`);
}
$('handsFree').addEventListener('change', () => {
  $('hfOpts').hidden = !$('handsFree').checked;
  if ($('handsFree').checked) { painter.liftAll(); toast(['hands', 'train', 'face'].includes(modeId) ? 'Hands-free on' : 'Hands-free works in the Hands, Face and Train tabs'); }
  else cursor.hide();
});
$('resetReps').addEventListener('click', () => modes.body.reset());
$('exercise').addEventListener('change', () => modes.body.reset());
for (const id of ['targetReps', 'targetSets', 'restSecs']) $(id).addEventListener('change', () => modes.body.reset());
$('clearHistory').addEventListener('click', () => { modes.body.clearHistory(); toast('Workout history cleared'); });
modes.body.init();
$('filter').addEventListener('change', () => { $('mesh').checked = $('filter').value === 'none'; if (!running) runOnce(); });
function sceneUi() {
  $('bgBlurRow').hidden = $('bgMode').value !== 'blur';
  $('bgColorRow').hidden = $('bgMode').value !== 'color';
  if ($('bgMode').value === 'image' && !$('bgFile').files.length) $('bgFile').click();
  if (!running) runOnce();
}
for (const id of ['bgMode', 'bgBlur', 'bgColor', 'objects']) $(id).addEventListener(id === 'bgMode' || id === 'objects' ? 'change' : 'input', sceneUi);
$('bgPick').addEventListener('click', () => $('bgFile').click());
$('bgFile').addEventListener('change', (e) => { if (e.target.files[0]) modes.scene.setImage(e.target.files[0]); sceneUi(); });
for (const b of document.querySelectorAll('[data-snap]')) b.addEventListener('click', saveImage);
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
    1: () => setMode('hands'), 2: () => setMode('body'), 3: () => setMode('face'), 4: () => setMode('scene'), 5: () => setMode('train'), 6: () => setMode('game'),
    d: () => setDrawing(!draw.on),
    z: () => $(e.shiftKey ? 'redo' : 'undo').click(),
    y: () => $('redo').click(),
    c: () => $('clearInk').click(),
    s: () => saveImage(),
    b: () => setTool('draw'),
    m: () => setTool('move'),
    g: () => setSmart(!painter.opts.smart),
    f: () => $('fitBtn').click(),
    r: () => toggleRecording(),
    o: () => $('file').click(),
    v: () => $('fullBtn').click(),
    '[': () => setSize(painter.opts.size - 2),
    ']': () => setSize(painter.opts.size + 2),
  }[k];
  if (!act || (e.ctrlKey && k !== 'z' && k !== 'y')) return;
  e.preventDefault(); act();
});

// Turning a phone: restart the camera with constraints for the new shape (keeps tracking running).
let lastTall = innerHeight > innerWidth;
addEventListener('resize', () => {
  const tall = innerHeight > innerWidth;
  if (tall === lastTall) return;
  lastTall = tall;
  if (running && source === 'camera' && matchMedia('(pointer: coarse)').matches) setTimeout(startCamera, 300);
});

// ---- Full-screen camera view ----
// Uses the Fullscreen API where it works; the CSS class alone also fills the window (iOS, some WebViews).
const device = document.querySelector('.device');
function setFull(on) {
  device.classList.toggle('full', on);
  document.body.classList.toggle('has-full', on);
  $('fullBtn').setAttribute('aria-pressed', on);
  $('fullBtn').querySelector('use').setAttribute('href', on ? '#i-shrink' : '#i-expand');
  $('fullBtn').setAttribute('aria-label', on ? 'Exit full screen' : 'Full screen');
  $('fillBtn').hidden = !on;
  if (on && !document.fullscreenElement && device.requestFullscreen) device.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
  if (!on && document.fullscreenElement) document.exitFullscreen().catch(() => {});
  if (!on) { stage.classList.remove('cover'); $('fillBtn').setAttribute('aria-pressed', 'false'); }
}
$('fullBtn').addEventListener('click', () => setFull(!device.classList.contains('full')));
$('fillBtn').addEventListener('click', () => {
  const on = stage.classList.toggle('cover');
  $('fillBtn').setAttribute('aria-pressed', on);
  toast(on ? 'Filling the screen (edges cropped)' : 'Showing the whole picture');
});
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && device.classList.contains('full')) setFull(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && device.classList.contains('full')) setFull(false); });

// Tap the GPU/CPU chip to see why.
$('delegate').addEventListener('click', () => toast($('gpuInfo').textContent.slice(0, 200)));

setSize(10); setColor(COLORS[0]); ui.changed();
requestAnimationFrame(loop);
setMode('hands');

// Where the MediaPipe runtime and models come from.
// If you ran scripts/fetch-assets.sh, local copies in lib/ and models/ are used
// (works offline). Otherwise the app falls back to the official CDN and model bucket.

export const MP_VERSION = '1.3.0';
const CDN = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}`;
const GCS = 'https://storage.googleapis.com/mediapipe-models';
const here = (p) => new URL(`../${p}`, import.meta.url).href;

export const MODELS = {
  hands: { file: 'gesture_recognizer.task', size: '8 MB',
    remote: `${GCS}/gesture_recognizer/gesture_recognizer/float16/latest/gesture_recognizer.task` },
  body: { file: 'pose_landmarker_lite.task', size: '6 MB',
    remote: `${GCS}/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task` },
  face: { file: 'face_landmarker.task', size: '4 MB',
    remote: `${GCS}/face_landmarker/face_landmarker/float16/latest/face_landmarker.task` },
  segment: { file: 'selfie_segmenter.tflite', size: '0.3 MB',
    remote: `${GCS}/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite` },
  objects: { file: 'efficientdet_lite0.tflite', size: '7 MB',
    remote: `${GCS}/object_detector/efficientdet_lite0/float16/latest/efficientdet_lite0.tflite` },
  // The Scene tab runs two models together.
  scene: { parts: ['segment', 'objects'], size: '7 MB' },
};

async function exists(url) {
  try {
    const r = await fetch(url, { cache: 'no-store' });
    r.body?.cancel();
    return r.ok;
  } catch { return false; }
}

/** Loads the tasks-vision module and its WASM fileset. */
export async function loadVision() {
  const local = await exists(here('lib/vision_bundle.mjs'));
  const vision = await import(local ? here('lib/vision_bundle.mjs') : `${CDN}/vision_bundle.mjs`);
  const fileset = await vision.FilesetResolver.forVisionTasks(local ? here('lib/wasm') : `${CDN}/wasm`);
  return { vision, fileset, local };
}

/**
 * Returns the baseOptions fragment for a model: a local .task file if present, else a
 * base64 text copy (for hosts that only serve web file types, e.g. models/x.task.b64.txt),
 * else the hosted model.
 */
export async function modelSource(modeId, onProgress) {
  const m = MODELS[modeId];
  if (m.parts) {
    const out = {};
    for (const part of m.parts) out[part] = await modelSource(part, onProgress);
    return out;
  }
  const local = here(`models/${m.file}`);
  if (await exists(local)) return { modelAssetPath: local };
  const b64 = here(`models/${m.file}.b64.txt`);
  const r = await fetch(b64).catch(() => null);
  if (r?.ok) {
    const text = await readWithProgress(r, onProgress);
    const bin = atob(text.trim());
    const buf = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
    return { modelAssetBuffer: buf };
  }
  return { modelAssetPath: m.remote };
}

async function readWithProgress(res, onProgress) {
  const total = Number(res.headers.get('content-length')) || 0;
  const reader = res.body.getReader(), parts = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); got += value.length;
    onProgress?.(got, total);
  }
  return new TextDecoder().decode(await new Blob(parts).arrayBuffer());
}

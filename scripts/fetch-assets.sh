#!/usr/bin/env bash
# Downloads the MediaPipe runtime (JS + WASM) and the models next to the app,
# so it runs without reaching a CDN. Optional: without these the app loads them from the web.
set -euo pipefail
cd "$(dirname "$0")/.."
VERSION="${MP_VERSION:-1.3.0}"
GCS=https://storage.googleapis.com/mediapipe-models

echo "Fetching @mediapipe/tasks-vision@$VERSION"
tmp="$(mktemp -d)"
curl -sSfL "https://registry.npmjs.org/@mediapipe/tasks-vision/-/tasks-vision-$VERSION.tgz" | tar xz -C "$tmp"
mkdir -p lib/wasm models
cp "$tmp/package/vision_bundle.mjs" lib/
cp "$tmp/package/wasm/vision_wasm_internal."{js,wasm} lib/wasm/
rm -rf "$tmp"

for m in gesture_recognizer/gesture_recognizer/float16/latest/gesture_recognizer.task \
         pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task \
         face_landmarker/face_landmarker/float16/latest/face_landmarker.task \
         image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite \
         object_detector/efficientdet_lite0/float16/latest/efficientdet_lite0.tflite; do
  echo "Fetching $(basename "$m")"
  curl -sSfL "$GCS/$m" -o "models/$(basename "$m")"
done
echo "Done. Run: npm start  (or: python3 -m http.server 8080)"

# Vision studio

Real-time hand gesture, body pose and face tracking in the browser, built on
[Google MediaPipe Tasks for Web](https://ai.google.dev/edge/mediapipe/solutions/guide)
(`@mediapipe/tasks-vision` 1.3.0). No build step and no backend: every frame is processed
on your device with WebAssembly, on the GPU where available, with a CPU fallback.

## What it does

| Mode | MediaPipe task | Features |
| --- | --- | --- |
| **Hands** | Gesture Recognizer (21 landmarks per hand, up to 2 hands) | Live gesture label and confidence per hand (closed fist, open palm, pointing up, thumb up/down, victory, I love you), left/right hand, gesture history, **air drawing**: point to draw, victory to change colour, hold an open palm for a second to clear |
| **Body** | Pose Landmarker lite (33 landmarks) | Skeleton overlay, **rep counter** for squats, bicep curls and lateral raises using joint angles, picks the more visible side automatically |
| **Face** | Face Landmarker (478 landmarks + 52 blendshapes) | Face mesh, contours and irises, expression tags (smiling, mouth open, eyes closed, winking, brows raised, puckered), top 8 blendshape scores |

Inputs: webcam (mirrored like a selfie view), photos, and video files (open with the button
or drag and drop onto the stage). Keys **1 / 2 / 3** switch modes. The panel shows frames per
second, inference time per frame, GPU or CPU, and where the models were loaded from.

## Run it

You need any static web server (camera access requires `localhost` or HTTPS).

```bash
# Option A: zero setup, the runtime and models load from jsDelivr and Google's model bucket
npx http-server -c-1 -p 8080 .        # or: python3 -m http.server 8080
# open http://localhost:8080

# Option B: offline, download the runtime and models next to the app first (~33 MB)
npm run setup                          # runs scripts/fetch-assets.sh
npm start
```

## Project layout

```
index.html            page markup: stage, mode tabs, panels
styles.css            layout and theme (light and dark)
js/config.js          where the runtime and models load from (local first, then CDN)
js/app.js             sources (camera, photo, video), render loop, model loading, GPU→CPU fallback
js/hands.js           gesture recognizer, hand drawing, air drawing, gesture log
js/body.js            pose landmarker, joint angles, rep-counter state machine
js/face.js            face landmarker, mesh drawing, blendshapes and expressions
scripts/fetch-assets.sh   downloads lib/ (JS + WASM) and models/ for offline use
```

Each mode module exposes the same small interface (`create`, `process`, `render`, `update`,
`reset`), so adding another MediaPipe task (object detection, image segmentation, etc.) means
adding one file and one tab.

## How it works

1. `FilesetResolver.forVisionTasks()` loads the WASM runtime.
2. A task is created on first use of its mode with `runningMode: 'VIDEO'`, trying the
   `GPU` delegate and falling back to `CPU`.
3. Each new video frame (or a photo, once) goes to `recognizeForVideo` / `detectForVideo`
   with a strictly increasing timestamp.
4. `DrawingUtils` draws landmarks and connections on a canvas laid over the media; the side
   panel is updated from the same result.

Rep counting: each exercise watches one angle (for squats, hip–knee–ankle). A rep is counted
when the angle moves from the rest zone (e.g. above 160°) into the work zone (below 100°)
and back. Thresholds live in `EXERCISES` in `js/body.js`. Counting pauses when the joint is
poorly visible.

Model loading order (`js/config.js`): `models/<name>.task`, then
`models/<name>.task.b64.txt` (a base64 copy, for hosts that only serve web file types),
then the hosted model URL.

## Notes

- Webcam frames are passed to MediaPipe un-mirrored; the selfie flip is CSS only, so
  left/right labels refer to the person's real hand.
- Safari needs 16.4+ for the GPU path; older browsers fall back to CPU.
- Nothing is uploaded anywhere: the only network requests are for the runtime and models.

MediaPipe is © Google, Apache License 2.0.

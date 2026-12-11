# Vision studio

Real-time hand, body, face and scene tracking in the browser, built on
[Google MediaPipe Tasks for Web](https://ai.google.dev/edge/mediapipe/solutions/guide)
(`@mediapipe/tasks-vision` 1.3.0). No build step and no backend: every frame is processed
on your device with WebAssembly, on the GPU where available, with a CPU fallback.

Live: https://hakamsaffour.github.io/my_mediapipe/

## What it does

| Tab | MediaPipe task | Features |
| --- | --- | --- |
| **Hands** | Gesture Recognizer (21 landmarks per hand, 2 hands) | Gesture labels, air drawing whiteboard (below) |
| **Body** | Pose Landmarker lite (33 landmarks) | Rep counter for squats, lunges, push-ups, bicep curls, lateral raises and jumping jacks; live form tips; sets with a rest timer and beeps; 7-day rep history chart |
| **Face** | Face Landmarker (478 landmarks + 52 blendshapes) | Face mesh, expression tags, top blendshape scores, **face filters** (sunglasses, crown, mustache, cat, clown nose) that follow head tilt |
| **Scene** | Image Segmenter (selfie) + Object Detector (EfficientDet-Lite0) | Background blur, gradients, solid colour or your own picture; boxes and counts for 80 everyday object kinds |
| **Train** | Gesture Recognizer landmarks + k-nearest-neighbour | Teach your own hand signs, map them to actions, **fingerspelling** (type with letters you record), export/import |
| **Games** | Gesture Recognizer or Face Landmarker | Bubble pop, Fruit slice, Air piano / drums, Face racer; two-player split screen; best scores |

### Air drawing whiteboard (Hands)

- **Pinch to draw** or **point to draw**, both hands at once; pen, marker, neon and eraser brushes; 6 colours; size.
- **Move tool:** pinch a stroke to grab it and drag it. **Two-hand pinch** pans, zooms and rotates the whole board.
- **Smart shapes:** wobbly lines, rectangles, triangles and circles snap into clean shapes.
- Undo / redo, clear, save PNG, One Euro smoothing, optional gesture shortcuts.
- Reliable pen: hands are tracked by wrist position, the pen survives brief dropouts, pinch is measured in true proportions.

### Everywhere

- **Start / Stop** (Space): stopping turns the camera off and keeps the last frame.
- **Record** a video clip of what is on screen (R), **snapshots** (S).
- **Speed** setting: best quality, balanced (640 px input) or fastest (480 px, every other frame).
- **Hands-free control:** move a cursor with your index finger or your nose; pinch, open your mouth or hold still to click; rest at the top or bottom edge to scroll.
- **Install as an app** (PWA, works offline once loaded).
- Inputs: webcam (mirrored), photos and video files (button or drag and drop).

Keyboard: **Space** start/stop · **1–6** hands, body, face, scene, train, games · **Enter** play a game ·
**D** drawing on/off · **B / M** draw or move tool · **G** smart shapes · **F** reset zoom · **Z / Shift+Z** undo, redo ·
**C** clear · **[ ]** brush size · **S** save image · **R** record · **O** open a file.

## Run it

You need any static web server (camera access requires `localhost` or HTTPS).

```bash
# Option A: zero setup, the runtime and models load from jsDelivr and Google's model bucket
npx http-server -c-1 -p 8080 .        # or: python3 -m http.server 8080
# open http://localhost:8080

# Option B: offline, download the runtime and models next to the app first (~45 MB)
npm run setup                          # runs scripts/fetch-assets.sh
npm start
```

## Project layout

```
index.html            page markup: stage, tabs, panels
styles.css            layout and theme (light and dark)
manifest.webmanifest, sw.js, icons/   installable app and offline cache
js/config.js          where the runtime and models load from (local first, then CDN)
js/app.js             sources, render loop, model loading, GPU→CPU fallback, recording, speed, keys
js/painter.js         drawing engine: smoothing, brushes, shapes, grab/move, view transform, undo
js/hands.js           gesture recognizer, pen logic, two-hand zoom, gesture log
js/body.js            pose, exercises, form checks, sets and history
js/face.js            face mesh, blendshapes, expressions, filters
js/scene.js           segmentation backgrounds and object detection
js/trainer.js         custom signs: features, k-NN, recording, actions, fingerspelling
js/cursor.js          hands-free cursor
js/game.js            games host: loop, HUD, scores, two players, sound
js/games/*.js         bubble, slice, piano, racer
scripts/fetch-assets.sh   downloads lib/ (JS + WASM) and models/ for offline use
```

Each tab module exposes the same small interface (`create`, `process`, `render`, `update`, `reset`).

## How it works

1. `FilesetResolver.forVisionTasks()` loads the WASM runtime.
2. A task is created on first use of its tab with `runningMode: 'VIDEO'`, trying `GPU` then `CPU`.
   Tabs that use the same model (Hands, Train, most games) share one task.
3. Each frame goes to the task with a strictly increasing timestamp, at the resolution the speed setting picks.
4. Results are drawn on canvases over the video, and the side panel updates from the same result.

**Reps:** each exercise reduces the pose to one number (a joint angle, or "openness" for jumping jacks).
A rep counts when it moves from the rest zone to the work zone and back. Thresholds and form checks
live in `EXERCISES` in `js/body.js`.

**Custom signs:** each sample is the 20 non-wrist landmarks relative to the wrist, in true proportions,
divided by palm length. A frame is matched to the 5 nearest samples (also compared mirrored, so either
hand works); if the nearest is too far it is "not one of your signs". Samples are kept in `localStorage`.

**Backgrounds:** the selfie segmenter's confidence mask becomes the alpha channel of the person layer,
which is drawn over the chosen background.

Model loading order (`js/config.js`): `models/<file>`, then `models/<file>.b64.txt` (a base64 copy, for hosts
that only serve web file types), then the hosted model URL.

## Notes

- Webcam frames go to MediaPipe un-mirrored; the selfie flip is CSS only, so left/right refer to your real hand.
- MediaPipe has no sign-language model; fingerspelling uses letters you record yourself.
- Safari needs 16.4+ for the GPU path; older browsers fall back to CPU.
- Nothing is uploaded anywhere: the only network requests are for the runtime and models.

MediaPipe is © Google, Apache License 2.0.

// Scene: person segmentation for background blur or replacement, plus object detection
// (80 everyday object classes from the COCO set). Both run on the same frame.
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const PRESETS = {
  studio: (x, w, h) => { const g = x.createRadialGradient(w / 2, h * 0.4, h * 0.1, w / 2, h / 2, w * 0.7); g.addColorStop(0, '#3b4a6b'); g.addColorStop(1, '#0f172a'); return g; },
  sunset: (x, w, h) => { const g = x.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#f97316'); g.addColorStop(0.55, '#db2777'); g.addColorStop(1, '#312e81'); return g; },
  ocean: (x, w, h) => { const g = x.createLinearGradient(0, 0, w, h); g.addColorStop(0, '#0ea5e9'); g.addColorStop(1, '#14b8a6'); return g; },
};
const BOX = ['#14b8a6', '#f59e0b', '#f43f5e', '#8b5cf6', '#22c55e', '#3b82f6', '#ec4899', '#eab308'];

export function createScene(env) {
  const maskC = document.createElement('canvas'), maskX = maskC.getContext('2d');
  const personC = document.createElement('canvas'), personX = personC.getContext('2d');
  let maskData = null, lastDet = null, frame = 0, bgImage = null;
  const colorOf = (name) => BOX[[...name].reduce((a, c) => a + c.charCodeAt(0), 0) % BOX.length];

  function background(x, src, w, h) {
    const kind = $('bgMode').value;
    if (kind === 'blur') {
      x.filter = `blur(${Math.round(($('bgBlur').value / 100) * 24 * (w / 640))}px)`;
      x.drawImage(src, 0, 0, w, h); x.filter = 'none';
    } else if (kind === 'color') { x.fillStyle = $('bgColor').value; x.fillRect(0, 0, w, h); }
    else if (kind === 'image' && bgImage) {
      // Cover the frame, like CSS object-fit: cover. Flipped back so a picture is not mirrored on camera.
      const r = Math.max(w / bgImage.width, h / bgImage.height), iw = bgImage.width * r, ih = bgImage.height * r;
      x.save();
      if (env.mirrored()) { x.translate(w, 0); x.scale(-1, 1); }
      x.drawImage(bgImage, (w - iw) / 2, (h - ih) / 2, iw, ih); x.restore();
    } else { x.fillStyle = (PRESETS[kind] || PRESETS.studio)(x, w, h); x.fillRect(0, 0, w, h); }
  }

  return {
    id: 'scene',
    async create(V, fileset, models, delegate, glCanvas) {
      const [seg, det] = await Promise.all([
        V.ImageSegmenter.createFromOptions(fileset, {
          canvas: glCanvas?.(),
          baseOptions: { ...models.segment, delegate }, runningMode: 'VIDEO',
          outputConfidenceMasks: true, outputCategoryMask: false,
        }),
        V.ObjectDetector.createFromOptions(fileset, {
          canvas: glCanvas?.(),
          baseOptions: { ...models.objects, delegate }, runningMode: 'VIDEO',
          scoreThreshold: 0.4, maxResults: 12,
        }),
      ]);
      return { seg, det };
    },

    process(task, src, ts) {
      const w = src.videoWidth || src.naturalWidth || src.width, h = src.videoHeight || src.naturalHeight || src.height;
      const out = { w, h, det: null, mask: false };
      if ($('bgMode').value !== 'none') {
        const r = task.seg.segmentForVideo(src, ts);
        const m = r.confidenceMasks?.[0];
        if (m) {
          const f = m.getAsFloat32Array();
          if (!maskData || maskData.width !== m.width || maskData.height !== m.height) {
            maskC.width = m.width; maskC.height = m.height; maskData = maskX.createImageData(m.width, m.height);
          }
          // Soften the edge: confidence 0.25..0.75 fades from background to person.
          const d = maskData.data;
          for (let i = 0; i < f.length; i++) d[i * 4 + 3] = Math.max(0, Math.min(255, (f[i] - 0.25) * 510));
          maskX.putImageData(maskData, 0, 0);
          out.mask = true;
        }
        r.close();
      }
      // Detection is heavier, so on live video it runs on every third frame.
      if ($('objects').checked) {
        if (frame++ % 3 === 0 || !lastDet || env.still()) lastDet = { list: task.det.detectForVideo(src, ts).detections, w, h };
        out.det = lastDet;
      } else lastDet = null;
      return out;
    },

    render(res, { ctx, w, orig }) {
      const h = ctx.canvas.height;
      if (res.mask) {
        personC.width = w; personC.height = h;
        personX.drawImage(orig, 0, 0, w, h);
        personX.globalCompositeOperation = 'destination-in';
        personX.drawImage(maskC, 0, 0, w, h);
        personX.globalCompositeOperation = 'source-over';
        background(ctx, orig, w, h);
        ctx.drawImage(personC, 0, 0);
      }
      if (!res.det) return;
      const sx = w / res.det.w, sy = h / res.det.h, s = w / 640, mir = env.mirrored();
      ctx.lineWidth = 3 * s; ctx.font = `600 ${15 * s}px system-ui, sans-serif`; ctx.textBaseline = 'top';
      for (const d of res.det.list) {
        const b = d.boundingBox, c = d.categories[0], col = colorOf(c.categoryName);
        const x = b.originX * sx, y = b.originY * sy, bw = b.width * sx, bh = b.height * sy;
        ctx.strokeStyle = col; ctx.beginPath(); ctx.roundRect(x, y, bw, bh, 6 * s); ctx.stroke();
        const label = `${c.categoryName} ${Math.round(c.score * 100)}%`;
        const tw = ctx.measureText(label).width + 12 * s, th = 22 * s;
        // The stage is mirrored for a camera, so labels are drawn flipped to read normally.
        const lx = mir ? x + bw - tw : x, ly = Math.max(0, y - th);
        ctx.fillStyle = col; ctx.fillRect(lx, ly, tw, th);
        ctx.save(); ctx.fillStyle = '#fff';
        if (mir) { ctx.translate(lx + tw, 0); ctx.scale(-1, 1); ctx.fillText(label, 6 * s, ly + 4 * s); }
        else ctx.fillText(label, lx + 6 * s, ly + 4 * s);
        ctx.restore();
      }
    },

    update(res) {
      const list = res.det?.list;
      if (!list) { $('objectList').innerHTML = `<p class="muted">${$('objects').checked ? 'Looking…' : 'Object detection is off.'}</p>`; return; }
      const counts = {};
      for (const d of list) { const n = d.categories[0].categoryName; counts[n] = (counts[n] || 0) + 1; }
      const rows = Object.entries(counts).sort((a, b) => b[1] - a[1]);
      $('objectList').innerHTML = rows.length
        ? rows.map(([n, k]) => `<div class="obj"><i style="background:${colorOf(n)}"></i><span>${esc(n)}</span><b class="num">${k}</b></div>`).join('')
        : '<p class="muted">No objects found in view.</p>';
    },
    setImage(file) {
      const img = new Image();
      img.onload = () => { bgImage = img; $('bgMode').value = 'image'; env.changed(); };
      img.src = URL.createObjectURL(file);
    },
    reset() { lastDet = null; frame = 0; },
  };
}

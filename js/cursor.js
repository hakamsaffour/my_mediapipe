// Hands-free control: move a cursor over the page with your index finger (Hands and Train tabs)
// or your nose (Face tab). Click by pinching, by opening your mouth, or by holding still.
import { OneEuro } from './painter.js';

const $ = (id) => document.getElementById(id);
const CLICKABLE = 'button, a[href], label, select, input, summary, [role=tab], [role=radio]';
const DWELL_MS = 1400;

export function createCursor(app) {
  const el = $('hfCursor');
  const fx = new OneEuro(1.0, 0.03), fy = new OneEuro(1.0, 0.03);
  let pos = null, seen = 0, hover = null, down = false, dwell = { x: 0, y: 0, since: 0, armed: true }, cooldown = 0;

  const on = () => $('handsFree').checked;

  function setHover(t) {
    if (t === hover) return;
    hover?.classList.remove('hf-hover'); hover = t; hover?.classList.add('hf-hover');
  }

  function click(x, y) {
    const now = performance.now();
    if (now < cooldown) return;
    cooldown = now + 450;
    el.classList.remove('clicked'); void el.offsetWidth; el.classList.add('clicked');
    const t = document.elementFromPoint(x, y)?.closest(CLICKABLE);
    if (!t || t.disabled) return;
    if (t.matches('select')) { // a native list can't be opened from script, so step to the next option
      t.selectedIndex = (t.selectedIndex + 1) % t.options.length;
      t.dispatchEvent(new Event('change', { bubbles: true }));
      app.toast(t.options[t.selectedIndex].text);
    } else if (t.matches('input[type=range]')) {
      const r = t.getBoundingClientRect(), f = Math.min(1, Math.max(0, (x - r.left) / r.width));
      t.value = +t.min + f * (+t.max - +t.min);
      t.dispatchEvent(new Event('input', { bubbles: true }));
    } else if (t.matches('input:not([type=checkbox]):not([type=radio]), textarea')) t.focus();
    else t.click();
  }

  return {
    on,
    /** Feed one result. kind: 'hand' or 'face'. */
    feed(kind, res, aspect, now) {
      if (!on()) { this.hide(); return; }
      let nx, ny, pressing = false, gain;
      if (kind === 'hand' && res.landmarks?.[0]) {
        const lm = res.landmarks[0];
        const D = (a, b) => Math.hypot((a.x - b.x) * aspect, a.y - b.y);
        // Point between thumb and index tip: it stays put while you pinch.
        nx = (lm[4].x + lm[8].x) / 2; ny = (lm[4].y + lm[8].y) / 2; gain = 1.7;
        const r = D(lm[4], lm[8]) / (D(lm[0], lm[9]) || 1e-6);
        pressing = down ? r < 0.5 : r < 0.33;
      } else if (kind === 'face' && res.faceLandmarks?.[0]) {
        const lm = res.faceLandmarks[0];
        nx = lm[1].x; ny = lm[1].y; gain = 3.2;
        const jaw = res.faceBlendshapes?.[0]?.categories.find((c) => c.categoryName === 'jawOpen')?.score ?? 0;
        pressing = down ? jaw > 0.3 : jaw > 0.45;
      } else {
        if (now - seen > 600) this.hide();
        return;
      }
      seen = now;
      if (app.mirrored()) nx = 1 - nx;
      // A small area in the middle of the camera view covers the whole window.
      const sx = Math.min(1, Math.max(0, (fx.filter(nx, now) - 0.5) * gain + 0.5));
      const sy = Math.min(1, Math.max(0, (fy.filter(ny, now) - 0.5) * gain + 0.5));
      const x = sx * innerWidth, y = sy * innerHeight;
      pos = { x, y };
      el.hidden = false; el.style.transform = `translate(${x}px, ${y}px)`;
      setHover(document.elementFromPoint(x, y)?.closest(CLICKABLE) || null);
      // Rest at the top or bottom edge to scroll the page.
      if (sy > 0.96 || sy < 0.04) scrollBy(0, sy > 0.5 ? 14 : -14);
      if (pressing && !down) click(x, y);
      down = pressing;
      el.classList.toggle('down', down);
      // Dwell: hold still over a control to click it.
      let p = 0;
      if ($('hfDwell').checked && hover) {
        if (Math.hypot(x - dwell.x, y - dwell.y) > 28) { dwell = { x, y, since: now, armed: true }; }
        else if (dwell.armed) {
          p = (now - dwell.since) / DWELL_MS;
          if (p >= 1) { click(x, y); dwell.armed = false; p = 0; }
        }
      } else dwell = { x, y, since: now, armed: true };
      el.style.setProperty('--p', p.toFixed(3));
    },
    hide() { el.hidden = true; setHover(null); fx.reset(); fy.reset(); down = false; },
    blocksDrawing: () => on(),
  };
}

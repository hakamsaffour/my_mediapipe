// Air piano: a row of keys along the bottom of the picture. Dip any fingertip into a key
// to play it; all ten fingers work. Instruments: piano, marimba or drum pads (all synthesized).
const NOTES = [
  ['C', 261.63], ['D', 293.66], ['E', 329.63], ['F', 349.23], ['G', 392.0], ['A', 440.0], ['B', 493.88],
  ['C', 523.25], ['D', 587.33], ['E', 659.25],
];
const DRUMS = ['Kick', 'Snare', 'Hi-hat', 'Clap', 'Tom low', 'Tom high', 'Rim', 'Crash'];
const KEY_TOP = 0.7, RELEASE = 0.66;
const COLORS = ['#f43f5e', '#f97316', '#f59e0b', '#84cc16', '#14b8a6', '#3b82f6', '#8b5cf6', '#ec4899', '#f43f5e', '#f97316'];
const $ = (id) => document.getElementById(id);

function noise(ac, dur) {
  const b = ac.createBuffer(1, Math.ceil(ac.sampleRate * dur), ac.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const s = ac.createBufferSource(); s.buffer = b; return s;
}
function env(ac, t, peak, dur) {
  const v = ac.createGain(); v.gain.setValueAtTime(0.0001, t);
  v.gain.exponentialRampToValueAtTime(peak, t + 0.005); v.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  return v;
}
function playNote(ac, freq, kind) {
  const t = ac.currentTime, out = ac.destination;
  if (kind === 'marimba') {
    for (const [m, a] of [[1, 0.35], [4, 0.08]]) {
      const o = ac.createOscillator(); o.type = 'sine'; o.frequency.value = freq * m;
      o.connect(env(ac, t, a, 0.6)).connect(out); o.start(t); o.stop(t + 0.65);
    }
    return;
  }
  for (const [m, a, type, d] of [[1, 0.28, 'triangle', 1.4], [2, 0.09, 'sine', 0.9], [3, 0.04, 'sine', 0.5]]) {
    const o = ac.createOscillator(); o.type = type; o.frequency.value = freq * m;
    o.connect(env(ac, t, a, d)).connect(out); o.start(t); o.stop(t + d + 0.05);
  }
}
function playDrum(ac, i) {
  const t = ac.currentTime, out = ac.destination;
  const tone = (f0, f1, dur, vol, type = 'sine') => {
    const o = ac.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    o.connect(env(ac, t, vol, dur)).connect(out); o.start(t); o.stop(t + dur + 0.02);
  };
  const hiss = (dur, vol, type, freq) => {
    const n = noise(ac, dur), f = ac.createBiquadFilter(); f.type = type; f.frequency.value = freq;
    n.connect(f).connect(env(ac, t, vol, dur)).connect(out); n.start(t);
  };
  [
    () => tone(150, 40, 0.45, 0.9),
    () => { hiss(0.2, 0.5, 'bandpass', 1800); tone(220, 160, 0.12, 0.3, 'triangle'); },
    () => hiss(0.06, 0.35, 'highpass', 7000),
    () => { for (const d of [0, 0.012, 0.024]) setTimeout(() => hiss(0.12, 0.4, 'bandpass', 1200), d * 1000); },
    () => tone(140, 70, 0.4, 0.6),
    () => tone(260, 140, 0.3, 0.5),
    () => tone(900, 700, 0.05, 0.3, 'square'),
    () => hiss(1.1, 0.35, 'highpass', 3500),
  ][i]();
}

export const piano = {
  id: 'piano', title: 'Air piano', model: 'hands', levels: false, combo: false, scoreLabel: false, countdown: false, ownCursor: true,
  fingers: [4, 8, 12, 16, 20],
  blurb: 'Play keys or drums with all ten fingers.',
  intro: 'A row of keys sits along the bottom of the picture. Dip any fingertip down into a key to play it, then lift it to play again. Choose piano, marimba or drums in the panel.',
  rules: [
    'Hold your hands above the keys, then dip a fingertip down into one.',
    'All ten fingertips work, so you can play chords.',
    'Lift the finger out of the key before playing it again.',
    'Switch between piano, marimba and drum pads in the panel.',
  ],
  status: (s) => (s.last && performance.now() - s.last.at < 1500 ? s.last.name : 'Dip a fingertip into a key'),
  start: () => ({ down: {}, glow: [], last: null }),
  keys(api) { return $('instrument').value === 'drums' ? DRUMS.map((n) => [n]) : NOTES; },

  input(s, api) {
    const keys = this.keys(api), n = keys.length;
    const seen = new Set();
    for (const p of api.tips) {
      const id = `${p.hand}:${p.finger}`; seen.add(id);
      if (s.down[id] !== undefined) { if (p.y < RELEASE) delete s.down[id]; continue; }
      if (p.y > KEY_TOP && p.py <= KEY_TOP + 0.02) {
        const k = Math.min(n - 1, Math.max(0, Math.floor(api.seenX(p.x) * n)));
        s.down[id] = k; s.glow[k] = 1;
        s.last = { name: keys[k][0] + (keys[k][1] && k >= 7 ? '′' : ''), at: performance.now() };
        if (api.audio && $('sound').checked) {
          if ($('instrument').value === 'drums') playDrum(api.audio, k);
          else playNote(api.audio, keys[k][1], $('instrument').value);
        }
        api.burst(p.x, KEY_TOP + 0.02, COLORS[k % COLORS.length], 8, 0.3);
        api.players[0].hits++;
      }
    }
    for (const id of Object.keys(s.down)) if (!seen.has(id)) delete s.down[id];
  },
  step(s, api, dt) { s.glow = s.glow.map((v) => Math.max(0, (v || 0) - dt * 2.5)); },

  draw(s, api) {
    const { g, W, H } = api, keys = this.keys(api), n = keys.length;
    const held = new Set(Object.values(s.down));
    for (let k = 0; k < n; k++) {
      // Key k sits at seen position k/n; on a mirrored camera that is the other side of the canvas.
      const sx0 = k / n, sx1 = (k + 1) / n;
      const x0 = Math.min(api.seenX(sx0), api.seenX(sx1)) * W, w = W / n;
      const y0 = KEY_TOP * H, h = H - y0;
      const glow = Math.max(s.glow[k] || 0, held.has(k) ? 0.7 : 0);
      g.save();
      g.fillStyle = `rgba(255,255,255,${0.18 + glow * 0.5})`;
      g.strokeStyle = 'rgba(255,255,255,.55)'; g.lineWidth = 2;
      if (glow) { g.shadowColor = COLORS[k % COLORS.length]; g.shadowBlur = 30 * glow; }
      g.beginPath(); g.roundRect(x0 + 3, y0, w - 6, h - 4, 10); g.fill(); g.stroke();
      g.fillStyle = COLORS[k % COLORS.length]; g.globalAlpha = 0.85;
      g.fillRect(x0 + 3, y0, w - 6, 6);
      g.restore();
      api.text(keys[k][0], x0 + w / 2, y0 + h * 0.62, Math.min(w * 0.28, H * 0.06), '#fff');
    }
    // Fingertip markers: filled when pressing a key.
    for (const p of api.tips) {
      const pressing = s.down[`${p.hand}:${p.finger}`] !== undefined;
      g.fillStyle = pressing ? '#fde047' : 'rgba(255,255,255,.85)';
      g.beginPath(); g.arc(p.x * W, p.y * H, W * (pressing ? 0.011 : 0.007), 0, Math.PI * 2); g.fill();
    }
    g.strokeStyle = 'rgba(255,255,255,.25)'; g.setLineDash([6, 8]);
    g.beginPath(); g.moveTo(0, KEY_TOP * H); g.lineTo(W, KEY_TOP * H); g.stroke(); g.setLineDash([]);
  },
};

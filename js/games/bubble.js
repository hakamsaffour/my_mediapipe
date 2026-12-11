// Bubble pop: pop rising bubbles with your index fingertips. Gold bubbles are worth 5,
// bombs cost 5, quick pops build a combo. 60-second rounds; two players split the screen.
const LEVELS = {
  easy: { spawn: 0.9, speed: 0.12, bomb: 0.06, size: 1.2 },
  normal: { spawn: 1.4, speed: 0.17, bomb: 0.1, size: 1 },
  hard: { spawn: 2.0, speed: 0.23, bomb: 0.15, size: 0.85 },
};
const HUES = ['#14b8a6', '#3b82f6', '#a855f7', '#f43f5e', '#f59e0b'];

export const bubble = {
  id: 'bubble', title: 'Bubble pop', model: 'hands', timed: 60, twoPlayer: true,
  blurb: 'Pop rising bubbles with your fingertips. Dodge the bombs.',
  intro: 'Pop the bubbles with your index fingertips before they float away. Gold bubbles are worth 5, quick pops build a combo, and bombs cost you 5.',
  rules: [
    '<span class="b b1"></span>Bubbles: 1 point each',
    '<span class="b b2"></span>Gold bubbles: 5 points, and they rise faster',
    '<span class="b b3"></span>Bombs: minus 5 and your combo resets',
    'Pop within a second of the last one to build a combo. Every 4 in a row adds ×1, up to ×5.',
    'Two players: each takes one half of the screen.',
  ],
  start: () => ({ bubbles: [], acc: 0.8, t0: performance.now() }),

  step(s, api, dt, t) {
    const L = LEVELS[api.level], progress = Math.min(1, (t - s.t0) / 60000);
    s.acc += dt * L.spawn * (1 + progress * 1.2) * (api.twoP ? 1.6 : 1);
    while (s.acc >= 1) {
      s.acc -= 1;
      const r = Math.random(), type = r < L.bomb ? 'bomb' : r < L.bomb + 0.08 ? 'gold' : 'pop';
      const rad = (type === 'gold' ? 0.032 : type === 'bomb' ? 0.05 : api.rand(0.042, 0.068)) * L.size;
      s.bubbles.push({
        type, r: rad, x: api.rand(rad + 0.02, 1 - rad - 0.02), y: 1.15,
        vy: L.speed * (type === 'gold' ? 1.6 : 1) * (1 + progress * 0.8) * api.rand(0.85, 1.15),
        phase: api.rand(0, Math.PI * 2), hue: HUES[(Math.random() * HUES.length) | 0],
      });
    }
    const { W, H } = api;
    for (const b of s.bubbles) {
      b.y -= b.vy * dt;
      if (b.px === undefined) continue;
      // Each fingertip sweeps the segment since the last detection, so fast moves still pop.
      for (const p of api.tips) {
        if (api.segDist(b.px, b.py, p.px * W, p.py * H, p.x * W, p.y * H) >= b.pr + W * 0.012) continue;
        b.dead = true;
        const player = api.playerAt(b.x);
        if (b.type === 'bomb') {
          api.penalty(player, 5, b.x, b.y); api.burst(b.x, b.y, '#f43f5e', 28); api.shake(1);
          api.tone(160, 40, 0.35, 'sawtooth', 0.22);
        } else {
          const mult = api.score(player, b.type === 'gold' ? 5 : 1, b.x, b.y, b.type === 'gold' ? '#fde047' : '#fff');
          api.burst(b.x, b.y, b.type === 'gold' ? '#fde047' : b.hue, b.type === 'gold' ? 26 : 16);
          if (b.type === 'gold') { api.tone(880, 1760, 0.12, 'triangle'); api.tone(1320, 2640, 0.12, 'triangle', 0.18, 0.07); }
          else api.tone(520 + mult * 90, 1100 + mult * 120, 0.09);
        }
        break;
      }
    }
    s.bubbles = s.bubbles.filter((b) => !b.dead && b.y > -0.2);
  },

  draw(s, api, t) {
    const { g, W, H } = api;
    for (const b of s.bubbles) {
      const x = (b.x + Math.sin(t / 600 + b.phase) * 0.012) * W, y = b.y * H, r = b.r * W;
      b.px = x; b.py = y; b.pr = r;
      g.save();
      if (b.type === 'bomb') {
        const grd = g.createRadialGradient(x - r * 0.35, y - r * 0.35, r * 0.1, x, y, r);
        grd.addColorStop(0, '#4b4440'); grd.addColorStop(1, '#151210');
        g.fillStyle = grd; g.shadowColor = '#f43f5e'; g.shadowBlur = r * 0.6;
        g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); g.shadowBlur = 0;
        g.strokeStyle = '#f43f5e'; g.lineWidth = r * 0.12; g.stroke();
        g.strokeStyle = '#d6cfc9'; g.lineWidth = r * 0.1; g.lineCap = 'round';
        g.beginPath(); g.moveTo(x + r * 0.5, y - r * 0.75); g.quadraticCurveTo(x + r * 0.9, y - r * 1.25, x + r * 0.55, y - r * 1.45); g.stroke();
        const flick = 0.6 + Math.sin(t / 60) * 0.4;
        g.fillStyle = '#fde047'; g.shadowColor = '#f59e0b'; g.shadowBlur = r * 0.8 * flick;
        g.beginPath(); g.arc(x + r * 0.55, y - r * 1.45, r * 0.16 * (0.8 + flick * 0.4), 0, Math.PI * 2); g.fill();
        g.shadowBlur = 0; g.strokeStyle = '#f43f5e'; g.lineWidth = r * 0.16;
        g.beginPath(); g.moveTo(x - r * 0.35, y - r * 0.35); g.lineTo(x + r * 0.35, y + r * 0.35);
        g.moveTo(x + r * 0.35, y - r * 0.35); g.lineTo(x - r * 0.35, y + r * 0.35); g.stroke();
      } else {
        const c = b.type === 'gold' ? '#fbbf24' : b.hue;
        const grd = g.createRadialGradient(x - r * 0.3, y - r * 0.35, r * 0.05, x, y, r);
        grd.addColorStop(0, 'rgba(255,255,255,.85)'); grd.addColorStop(0.25, `${c}cc`); grd.addColorStop(1, `${c}55`);
        g.fillStyle = grd; g.shadowColor = c; g.shadowBlur = b.type === 'gold' ? r * 0.9 : r * 0.35;
        g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); g.shadowBlur = 0;
        g.strokeStyle = 'rgba(255,255,255,.7)'; g.lineWidth = Math.max(1.5, r * 0.06); g.stroke();
        g.fillStyle = 'rgba(255,255,255,.9)';
        g.beginPath(); g.ellipse(x - r * 0.38, y - r * 0.42, r * 0.18, r * 0.1, -0.7, 0, Math.PI * 2); g.fill();
        if (b.type === 'gold') api.text('5', x, y + r * 0.05, r * 0.9, '#78350f');
      }
      g.restore();
    }
  },
  finish(s, api) { for (const b of s.bubbles) api.burst(b.x, b.y, b.type === 'bomb' ? '#f43f5e' : b.hue, 6); s.bubbles = []; },
  summary: (p) => `${p.hits} popped · best combo ${p.bestCombo}${p.misses ? ` · ${p.misses} bomb${p.misses > 1 ? 's' : ''}` : ''}`,
};

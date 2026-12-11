// Fruit slice: fruit is tossed up from below; swipe through it fast with a fingertip to slice it.
// Slicing several in one swipe earns a bonus. Missing fruit or slicing a bomb costs a life.
const LEVELS = {
  easy: { every: 1.25, bomb: 0.1, g: 0.95, swipe: 0.9 },
  normal: { every: 0.95, bomb: 0.16, g: 1.1, swipe: 1.1 },
  hard: { every: 0.7, bomb: 0.22, g: 1.3, swipe: 1.25 },
};
const FRUITS = [
  { skin: '#16a34a', rim: '#14532d', flesh: '#f43f5e', seeds: true, r: 0.064 }, // melon
  { skin: '#f97316', rim: '#9a3412', flesh: '#fdba74', r: 0.05 },               // orange
  { skin: '#dc2626', rim: '#7f1d1d', flesh: '#fef3c7', r: 0.048 },              // apple
  { skin: '#65a30d', rim: '#365314', flesh: '#d9f99d', r: 0.042 },              // lime
  { skin: '#7c3aed', rim: '#3b0764', flesh: '#fde68a', r: 0.044 },              // plum
];

export const slice = {
  id: 'slice', title: 'Fruit slice', model: 'hands', lives: 3, twoPlayer: true, ownCursor: true,
  fingers: [8],
  blurb: 'Swipe fast through flying fruit. Don’t touch the bombs.',
  intro: 'Fruit flies up from below. Swipe quickly through it with your index finger to slice it. Miss three, or slice a bomb, and it’s over.',
  rules: [
    'Swipe fast: a slow touch won’t cut.',
    'Each fruit is 1 point. Slice 3 or more in one swipe for a bonus.',
    'A fruit that falls unsliced costs a life, so does slicing a bomb.',
    'Two players: each defends one half of the screen with 3 lives.',
  ],
  status: (s) => (s.banner && performance.now() - s.banner.at < 1200 ? s.banner.text : ''),
  start: () => ({ items: [], halves: [], acc: 0.6, swipes: {} }),

  step(s, api, dt, t) {
    const L = LEVELS[api.level];
    s.acc += dt;
    const elapsed = (t - (s.t0 ??= t)) / 1000, every = Math.max(0.35, L.every - elapsed * 0.006);
    if (s.acc >= every) {
      s.acc = 0;
      const n = Math.random() < Math.min(0.45, elapsed / 120) ? 2 + ((Math.random() * 2) | 0) : 1;
      for (let i = 0; i < n; i++) {
        const bomb = Math.random() < L.bomb;
        const f = FRUITS[(Math.random() * FRUITS.length) | 0];
        const x = api.rand(0.12, 0.88);
        s.items.push({
          bomb, f, x, y: 1.12, r: bomb ? 0.05 : f.r,
          vx: (0.5 - x) * api.rand(0.25, 0.6), vy: -Math.sqrt(2 * L.g * api.rand(0.55, 0.9)), rot: 0, spin: api.rand(-3, 3),
        });
      }
      api.tone(220, 330, 0.08, 'sine', 0.06);
    }
    const { W, H } = api;
    for (const it of s.items) {
      it.vy += L.g * dt; it.x += it.vx * dt; it.y += it.vy * dt; it.rot += it.spin * dt;
      for (const p of api.tips) {
        if (p.speed < L.swipe) continue;
        if (api.segDist(it.x * W, it.y * H, p.px * W, p.py * H, p.x * W, p.y * H) > it.r * W + W * 0.01) continue;
        it.dead = true;
        const player = api.playerAt(it.x), key = `${player}:${p.hand}`;
        if (it.bomb) {
          api.burst(it.x, it.y, '#f43f5e', 34, 0.8); api.burst(it.x, it.y, '#fde047', 20, 0.6);
          api.tone(120, 30, 0.5, 'sawtooth', 0.25);
          api.loseLife(player);
        } else {
          const ang = Math.atan2(p.y - p.py, (p.x - p.px) * (W / H));
          for (const side of [-1, 1]) s.halves.push({ ...it, side, ang, vx: it.vx + Math.cos(ang + side * Math.PI / 2) * 0.25, vy: it.vy * 0.3 - 0.2, life: 1 });
          api.burst(it.x, it.y, it.f.flesh, 18, 0.45);
          api.score(player, 1, it.x, it.y);
          api.tone(700 + Math.random() * 200, 300, 0.12, 'triangle', 0.16);
          // Several fruits in one swipe earn a bonus.
          const sw = s.swipes[key] && t - s.swipes[key].at < 280 ? s.swipes[key] : (s.swipes[key] = { n: 0 });
          sw.n++; sw.at = t;
          if (sw.n >= 3) { api.score(player, sw.n, it.x, it.y - 0.08, '#fde047'); s.banner = { text: `${sw.n}-fruit swipe! +${sw.n}`, at: performance.now() }; api.tone(990, 1980, 0.18, 'triangle'); }
        }
        break;
      }
      if (!it.dead && it.vy > 0 && it.y > 1.15) {
        it.dead = true;
        if (!it.bomb) { api.loseLife(api.playerAt(it.x)); }
      }
    }
    s.items = s.items.filter((i) => !i.dead);
    for (const h of s.halves) { h.vy += L.g * dt; h.x += h.vx * dt; h.y += h.vy * dt; h.rot += h.spin * 2 * dt; h.life -= dt * 0.8; }
    s.halves = s.halves.filter((h) => h.life > 0 && h.y < 1.3);
  },

  draw(s, api) {
    const { g, W } = api;
    const H = api.H;
    for (const it of s.items) {
      const x = it.x * W, y = it.y * H, r = it.r * W;
      g.save(); g.translate(x, y); g.rotate(it.rot);
      if (it.bomb) {
        g.fillStyle = '#1c1917'; g.shadowColor = '#f43f5e'; g.shadowBlur = r * 0.8;
        g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.fill(); g.shadowBlur = 0;
        g.strokeStyle = '#f43f5e'; g.lineWidth = r * 0.12; g.stroke();
        g.fillStyle = '#fde047'; g.beginPath(); g.arc(r * 0.6, -r * 0.9, r * 0.18, 0, Math.PI * 2); g.fill();
        g.strokeStyle = '#f43f5e'; g.lineWidth = r * 0.16; g.lineCap = 'round';
        g.beginPath(); g.moveTo(-r * 0.35, -r * 0.35); g.lineTo(r * 0.35, r * 0.35); g.moveTo(r * 0.35, -r * 0.35); g.lineTo(-r * 0.35, r * 0.35); g.stroke();
      } else {
        const grd = g.createRadialGradient(-r * 0.35, -r * 0.35, r * 0.1, 0, 0, r);
        grd.addColorStop(0, '#ffffff88'); grd.addColorStop(0.3, it.f.skin); grd.addColorStop(1, it.f.rim);
        g.fillStyle = grd; g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.fill();
        g.fillStyle = '#4d7c0f'; g.beginPath(); g.ellipse(r * 0.25, -r * 1.02, r * 0.32, r * 0.13, -0.5, 0, Math.PI * 2); g.fill();
      }
      g.restore();
    }
    for (const h of s.halves) {
      const x = h.x * W, y = h.y * H, r = h.r * W;
      g.save(); g.globalAlpha = Math.min(1, h.life * 1.5); g.translate(x, y); g.rotate(h.ang + h.rot);
      g.beginPath(); g.arc(0, 0, r, h.side > 0 ? 0 : Math.PI, h.side > 0 ? Math.PI : Math.PI * 2); g.closePath();
      g.fillStyle = h.f.skin; g.fill();
      g.beginPath(); g.arc(0, 0, r * 0.84, h.side > 0 ? 0 : Math.PI, h.side > 0 ? Math.PI : Math.PI * 2); g.closePath();
      g.fillStyle = h.f.flesh; g.fill();
      if (h.f.seeds) { g.fillStyle = '#111'; for (let i = -2; i <= 2; i++) { g.beginPath(); g.arc(i * r * 0.25, h.side * r * 0.35, r * 0.05, 0, Math.PI * 2); g.fill(); } }
      g.restore();
    }
    // Blade trails: bright while swiping fast, faint when slow.
    for (const p of api.tips) {
      const fast = p.speed >= LEVELS[api.level].swipe;
      if (p.trail.length < 2) continue;
      g.save(); g.lineCap = g.lineJoin = 'round';
      g.strokeStyle = fast ? '#fff' : 'rgba(255,255,255,.35)'; g.shadowColor = '#5eead4'; g.shadowBlur = fast ? 18 : 0;
      g.lineWidth = fast ? W * 0.008 : W * 0.004;
      g.beginPath(); p.trail.forEach((q, i) => (i ? g.lineTo(q.x * W, q.y * H) : g.moveTo(q.x * W, q.y * H))); g.stroke();
      g.restore();
      g.fillStyle = '#fff'; g.beginPath(); g.arc(p.x * W, p.y * H, W * 0.008, 0, Math.PI * 2); g.fill();
    }
  },
  summary: (p) => `${p.hits} sliced · best combo ${p.bestCombo}`,
  overTitle: 'Game over',
};

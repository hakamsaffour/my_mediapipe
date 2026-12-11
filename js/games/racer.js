// Face racer: steer a car by moving your head left and right, open your mouth to jump.
// Dodge cones and rocks, collect coins. Speed rises over time; three lives.
const LEVELS = {
  easy: { speed: 0.35, every: 1.1, accel: 0.004 },
  normal: { speed: 0.45, every: 0.85, accel: 0.006 },
  hard: { speed: 0.58, every: 0.65, accel: 0.008 },
};
const ROAD = [0.18, 0.82], LANES = 3, CAR_Y = 0.84;
const laneX = (i) => ROAD[0] + ((i + 0.5) / LANES) * (ROAD[1] - ROAD[0]);

export const racer = {
  id: 'racer', title: 'Face racer', model: 'face', lives: 3, combo: false,
  blurb: 'Steer with your head, open your mouth to jump.',
  intro: 'Move your head left and right to steer. Open your mouth wide to jump over obstacles. Grab coins and dodge cones and rocks.',
  rules: [
    'Move your head left or right to steer the car.',
    'Open your mouth wide to jump. You can jump again after a short pause.',
    'Coins are 10 points; distance adds points too.',
    'Hitting a cone or rock costs a life. Three lives per run.',
  ],
  status: (s) => (s.jumpAt && performance.now() - s.jumpAt < 900 ? 'Jump!' : s.face ? '' : 'Show your face to steer'),
  start: () => ({ items: [], acc: 0, offset: 0, x: 0.5, speed: 0, dist: 0, jumpAt: 0, hitAt: 0, face: true, coins: 0 }),

  step(s, api, dt, t) {
    const L = LEVELS[api.level];
    s.t0 ??= t;
    const f = api.face; s.face = !!f;
    if (!f) { s.t0 += dt * 1000; return; } // no face: the race waits (and so does the clock)
    s.speed = L.speed + ((t - s.t0) / 1000) * L.accel;
    s.offset = (s.offset + s.speed * dt) % 0.2;
    s.dist += s.speed * dt;
    {
      // Head position steers (amplified so small movements cover the road); camera coordinates match the canvas.
      const target = Math.min(ROAD[1] - 0.06, Math.max(ROAD[0] + 0.06, 0.5 + (f.x - 0.5) * 2.4));
      s.x += (target - s.x) * Math.min(1, dt * 10);
      if (f.mouth > 0.45 && performance.now() - s.jumpAt > 1500) { s.jumpAt = performance.now(); api.tone(400, 900, 0.25, 'triangle'); }
    }
    const jumping = performance.now() - s.jumpAt < 900;
    s.acc += dt;
    if (s.acc > L.every / (1 + (t - s.t0) / 60000)) {
      s.acc = 0;
      const lane = (Math.random() * LANES) | 0;
      const r = Math.random();
      s.items.push({ kind: r < 0.35 ? 'coin' : r < 0.7 ? 'cone' : 'rock', x: laneX(lane), y: -0.1 });
    }
    // Points for distance.
    const p = api.players[0];
    const gained = Math.floor(s.dist * 10) - (s.distScore || 0);
    if (gained > 0) { p.score += gained; s.distScore = (s.distScore || 0) + gained; }
    for (const it of s.items) {
      it.y += s.speed * dt * 1.6;
      if (it.hit || Math.abs(it.y - CAR_Y) > 0.07 || Math.abs(it.x - s.x) > 0.075) continue;
      if (it.kind === 'coin') { it.hit = true; s.coins++; p.score += 10; api.float(it.x, it.y, '+10', '#fde047'); api.burst(it.x, it.y, '#fde047', 12); api.tone(1200, 1800, 0.1, 'square', 0.08); }
      else if (!jumping && performance.now() - s.hitAt > 1000) { it.hit = true; s.hitAt = performance.now(); api.burst(it.x, it.y, '#f97316', 24); api.loseLife(0); }
    }
    s.items = s.items.filter((i) => !i.hit && i.y < 1.2);
  },

  draw(s, api) {
    const { g, W, H } = api;
    // Road
    g.fillStyle = 'rgba(20,18,17,.72)'; g.fillRect(ROAD[0] * W, 0, (ROAD[1] - ROAD[0]) * W, H);
    g.fillStyle = '#f5f5f4'; g.fillRect(ROAD[0] * W - 6, 0, 6, H); g.fillRect(ROAD[1] * W, 0, 6, H);
    g.fillStyle = 'rgba(255,255,255,.55)';
    for (let i = 1; i < LANES; i++) {
      const x = (ROAD[0] + (i / LANES) * (ROAD[1] - ROAD[0])) * W;
      for (let y = -0.2 + s.offset; y < 1.1; y += 0.2) g.fillRect(x - 3, y * H, 6, 0.09 * H);
    }
    // Items
    for (const it of s.items) {
      const x = it.x * W, y = it.y * H, r = W * 0.028;
      g.save();
      if (it.kind === 'coin') {
        g.fillStyle = '#fbbf24'; g.shadowColor = '#fde047'; g.shadowBlur = 14;
        g.beginPath(); g.arc(x, y, r * 0.8, 0, Math.PI * 2); g.fill();
        g.shadowBlur = 0; g.strokeStyle = '#b45309'; g.lineWidth = 3; g.beginPath(); g.arc(x, y, r * 0.5, 0, Math.PI * 2); g.stroke();
      } else if (it.kind === 'cone') {
        g.fillStyle = '#f97316'; g.beginPath(); g.moveTo(x, y - r * 1.2); g.lineTo(x + r, y + r); g.lineTo(x - r, y + r); g.closePath(); g.fill();
        g.fillStyle = '#fff'; g.fillRect(x - r * 0.55, y, r * 1.1, r * 0.28);
      } else {
        g.fillStyle = '#78716c'; g.beginPath(); g.ellipse(x, y, r * 1.1, r * 0.85, 0.3, 0, Math.PI * 2); g.fill();
        g.fillStyle = '#a8a29e'; g.beginPath(); g.ellipse(x - r * 0.3, y - r * 0.3, r * 0.4, r * 0.25, 0.3, 0, Math.PI * 2); g.fill();
      }
      g.restore();
    }
    // Car (top-down), bigger with a shadow while jumping, blinking after a hit.
    const jumpT = (performance.now() - s.jumpAt) / 900, jumping = jumpT < 1;
    const lift = jumping ? Math.sin(jumpT * Math.PI) : 0;
    const blink = performance.now() - s.hitAt < 1000 && Math.floor(performance.now() / 100) % 2;
    const cx = s.x * W, cy = CAR_Y * H, w = W * 0.07 * (1 + lift * 0.35), h = w * 1.7;
    g.save();
    g.fillStyle = 'rgba(0,0,0,.35)'; g.beginPath(); g.ellipse(cx + lift * 18, cy + lift * 24, w * 0.6, h * 0.5, 0, 0, Math.PI * 2); g.fill();
    if (!blink) {
      g.translate(cx, cy - lift * 20);
      g.fillStyle = '#111'; for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) g.fillRect(dx * w * 0.5 - w * 0.09, dy * h * 0.3 - h * 0.09, w * 0.18, h * 0.18);
      g.fillStyle = '#14b8a6'; g.beginPath(); g.roundRect(-w / 2, -h / 2, w, h, w * 0.3); g.fill();
      g.fillStyle = '#0f172a'; g.beginPath(); g.roundRect(-w * 0.36, -h * 0.22, w * 0.72, h * 0.22, 6); g.fill();
      g.fillStyle = '#fde047'; g.fillRect(-w * 0.38, -h * 0.5, w * 0.18, h * 0.05); g.fillRect(w * 0.2, -h * 0.5, w * 0.18, h * 0.05);
      g.fillStyle = '#f43f5e'; g.fillRect(-w * 0.06, -h * 0.05, w * 0.12, h * 0.4);
    }
    g.restore();
  },
  summary: (p, s) => `${s.coins} coin${s.coins === 1 ? '' : 's'} · ${Math.round(s.dist * 100)} m`,
  overTitle: 'Crashed out',
};

// Bubble pop: pop rising bubbles with your index fingertips. Gold bubbles are worth more,
// bombs cost points, and quick pops build a combo multiplier. 60-second rounds.
// Uses the same hand model as the Hands mode; the game animates on its own frame loop
// and reads the latest fingertip positions from each detection.

const $ = (id) => document.getElementById(id);
const ROUND_S = 60;
const LEVELS = {
  easy: { spawn: 0.9, speed: 0.12, bomb: 0.06, size: 1.2 },
  normal: { spawn: 1.4, speed: 0.17, bomb: 0.1, size: 1 },
  hard: { spawn: 2.0, speed: 0.23, bomb: 0.15, size: 0.85 },
};
const HUES = ['#14b8a6', '#3b82f6', '#a855f7', '#f43f5e', '#f59e0b'];
const rand = (a, b) => a + Math.random() * (b - a);
function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

export function createGame(ui) {
  const canvas = $('game'), g = canvas.getContext('2d');
  let state = 'ready'; // ready | countdown | playing | over
  let bubbles = [], parts = [], floats = [], tips = [], swept = [];
  let score = 0, combo = 0, lastPopAt = 0, endAt = 0, startAt = 0, spawnAcc = 0, last = 0, shake = 0;
  let popped = 0, bombsHit = 0, bestCombo = 0;
  let audio = null;
  const best = () => { try { return +localStorage.getItem(`bubble-best-${level()}`) || 0; } catch { return 0; } };
  const saveBest = (v) => { try { localStorage.setItem(`bubble-best-${level()}`, v); } catch {} };
  const level = () => $('level').value;

  // ---- Sound: tiny synthesized blips, no files ----
  function tone(freq, to, dur, type = 'sine', vol = 0.18) {
    if (!audio || !$('sound').checked) return;
    const t = audio.currentTime, o = audio.createOscillator(), v = audio.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t); o.frequency.exponentialRampToValueAtTime(to, t + dur);
    v.gain.setValueAtTime(vol, t); v.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(v).connect(audio.destination); o.start(t); o.stop(t + dur);
  }

  function spawn() {
    const L = LEVELS[level()], r = Math.random();
    const type = r < L.bomb ? 'bomb' : r < L.bomb + 0.08 ? 'gold' : 'pop';
    const rad = (type === 'gold' ? 0.032 : type === 'bomb' ? 0.05 : rand(0.042, 0.068)) * L.size;
    const progress = startAt ? Math.min(1, (performance.now() - startAt) / (ROUND_S * 1000)) : 0;
    bubbles.push({
      type, r: rad, x: rand(rad + 0.02, 1 - rad - 0.02), y: 1.15,
      vy: L.speed * (type === 'gold' ? 1.6 : 1) * (1 + progress * 0.8) * rand(0.85, 1.15),
      phase: rand(0, Math.PI * 2), hue: HUES[(Math.random() * HUES.length) | 0], born: performance.now(),
    });
  }

  function burst(x, y, color, n = 16) {
    for (let i = 0; i < n; i++) {
      const a = rand(0, Math.PI * 2), v = rand(0.15, 0.5);
      parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 1, color, size: rand(2, 5) });
    }
  }

  function pop(b, W, H) {
    const now = performance.now();
    b.dead = true;
    if (b.type === 'bomb') {
      score = Math.max(0, score - 5); combo = 0; bombsHit++; shake = 1;
      burst(b.x, b.y, '#f43f5e', 28);
      floats.push({ x: b.x, y: b.y, text: '−5', color: '#fda4af', life: 1 });
      tone(160, 40, 0.35, 'sawtooth', 0.22);
      return;
    }
    combo = now - lastPopAt < 900 ? combo + 1 : 1;
    lastPopAt = now; popped++; bestCombo = Math.max(bestCombo, combo);
    const mult = Math.min(5, 1 + Math.floor(combo / 4));
    const pts = (b.type === 'gold' ? 5 : 1) * mult;
    score += pts;
    burst(b.x, b.y, b.type === 'gold' ? '#fde047' : b.hue, b.type === 'gold' ? 26 : 16);
    floats.push({ x: b.x, y: b.y, text: `+${pts}`, color: b.type === 'gold' ? '#fde047' : '#fff', life: 1 });
    if (b.type === 'gold') { tone(880, 1760, 0.12, 'triangle'); setTimeout(() => tone(1320, 2640, 0.12, 'triangle'), 70); }
    else tone(520 + Math.min(combo, 12) * 45, 1100 + Math.min(combo, 12) * 60, 0.09);
  }

  // Text on a canvas that CSS mirrors would read backwards, so flip it back.
  function text(str, x, y, size, color) {
    g.save(); g.translate(x, y); if (ui.mirrored()) g.scale(-1, 1);
    g.font = `800 ${size}px "Libre Franklin", system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.lineWidth = size / 6; g.strokeStyle = 'rgba(0,0,0,.45)'; g.strokeText(str, 0, 0);
    g.fillStyle = color; g.fillText(str, 0, 0); g.restore();
  }

  function drawBubble(b, W, H, t) {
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
      if (b.type === 'gold') text('5', x, y + r * 0.05, r * 0.9, '#78350f');
    }
    g.restore();
  }

  function frame(t) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, (t - (last || t)) / 1000); last = t;
    const W = canvas.width, H = canvas.height;
    if (!ui.active() || !W) return;
    g.clearRect(0, 0, W, H);

    if (state === 'countdown') {
      const left = Math.ceil((startAt - t) / 1000);
      if (left <= 0) { state = 'playing'; endAt = t + ROUND_S * 1000; spawnAcc = 0.8; tone(660, 1320, 0.15, 'triangle'); }
      else text(String(left), W / 2, H / 2, H * 0.28, '#fff');
    }

    if (state === 'playing') {
      const L = LEVELS[level()];
      const progress = 1 - (endAt - t) / (ROUND_S * 1000);
      spawnAcc += dt * L.spawn * (1 + progress * 1.2);
      while (spawnAcc >= 1) { spawn(); spawnAcc -= 1; }
      for (const b of bubbles) b.y -= b.vy * dt;
      // Collisions: any tracked fingertip touching a bubble pops it.
      for (const b of bubbles) {
        if (b.dead || b.px === undefined) continue;
        // Each fingertip sweeps a segment since the last detection, so fast moves still pop.
        for (const [a, c] of swept) {
          if (segDist(b.px, b.py, a.x * W, a.y * H, c.x * W, c.y * H) < b.pr + W * 0.012) { pop(b, W, H); break; }
        }
      }
      bubbles = bubbles.filter((b) => !b.dead && b.y > -0.2);
      swept = tips.map((q) => [q, q]);
      if (t - lastPopAt > 900 && combo) combo = 0;
      if (t >= endAt) finish();
      updateHud(Math.max(0, (endAt - t) / 1000));
    }

    // Draw: screen shake, bubbles, particles, floating points, fingertips.
    g.save();
    if (shake > 0) { g.translate(rand(-1, 1) * shake * W * 0.012, rand(-1, 1) * shake * H * 0.012); shake = Math.max(0, shake - dt * 3); }
    for (const b of bubbles) drawBubble(b, W, H, t);
    g.restore();
    for (const p of parts) {
      p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 0.6 * dt; p.life -= dt * 1.6;
      g.globalAlpha = Math.max(0, p.life); g.fillStyle = p.color;
      g.beginPath(); g.arc(p.x * W, p.y * H, p.size * (W / 640), 0, Math.PI * 2); g.fill();
    }
    g.globalAlpha = 1;
    parts = parts.filter((p) => p.life > 0);
    for (const f of floats) {
      f.y -= dt * 0.12; f.life -= dt * 1.3;
      g.globalAlpha = Math.max(0, f.life); text(f.text, f.x * W, f.y * H, W * 0.04, f.color);
    }
    g.globalAlpha = 1;
    floats = floats.filter((f) => f.life > 0);
    for (const p of tips) {
      const x = p.x * W, y = p.y * H, r = W * 0.014;
      g.save(); g.shadowColor = '#5eead4'; g.shadowBlur = r * 2;
      g.fillStyle = 'rgba(94,234,212,.35)'; g.strokeStyle = '#fff'; g.lineWidth = Math.max(2, r * 0.25);
      g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); g.stroke(); g.restore();
    }
  }

  function updateHud(secs) {
    $('gScore').textContent = score;
    $('gTime').textContent = `${Math.ceil(secs)}s`;
    $('gTimeBar').style.width = `${(secs / ROUND_S) * 100}%`;
    const mult = Math.min(5, 1 + Math.floor(combo / 4));
    $('gCombo').textContent = combo > 1 ? `Combo ${combo} · ×${mult}` : '';
    $('gCombo').hidden = combo < 2;
  }

  function finish() {
    state = 'over';
    const b = best(), isBest = score > b;
    if (isBest) saveBest(score);
    bubbles.forEach((x) => burst(x.x, x.y, x.type === 'bomb' ? '#f43f5e' : x.hue, 6));
    bubbles = [];
    tone(isBest ? 523 : 392, isBest ? 1046 : 196, 0.5, 'triangle');
    $('gTitle').textContent = isBest ? 'New best score!' : 'Time’s up';
    $('gText').innerHTML = `<span class="big num">${score}</span> points · ${popped} popped · best combo ${bestCombo}` +
      (bombsHit ? ` · ${bombsHit} bomb${bombsHit > 1 ? 's' : ''}` : '');
    $('gPlay').textContent = 'Play again';
    $('gameScreen').hidden = false; $('gameHud').hidden = true;
    showBest();
  }

  function showBest() { $('gBest').textContent = best(); }

  async function play() {
    if (!(await ui.ensureLive())) return;
    audio ??= new (window.AudioContext || window.webkitAudioContext)();
    audio.resume?.();
    bubbles = []; parts = []; floats = [];
    score = 0; combo = 0; popped = 0; bombsHit = 0; bestCombo = 0; lastPopAt = 0;
    state = 'countdown'; startAt = performance.now() + 3000;
    $('gameScreen').hidden = true; $('gameHud').hidden = false;
    updateHud(ROUND_S);
  }

  $('gPlay').addEventListener('click', play);
  $('level').addEventListener('change', showBest);
  showBest();
  requestAnimationFrame(frame);

  return {
    id: 'game',
    // Same model and options as Hands; app.js shares one task between the two modes.
    process: (task, src, ts) => task.recognizeForVideo(src, ts),
    render(res, { du, V, w }) {
      const s = w / 640;
      const next = res.landmarks.map((lm) => ({ x: lm[8].x, y: lm[8].y }));
      // Pair each tip with the nearest previous one to form this frame's sweep.
      swept = next.map((q) => {
        let best = q, bd = 0.2;
        for (const o of tips) { const d = Math.hypot(o.x - q.x, o.y - q.y); if (d < bd) { bd = d; best = o; } }
        return [best, q];
      });
      tips = next;
      for (const lm of res.landmarks) du.drawConnectors(lm, V.GestureRecognizer.HAND_CONNECTIONS, { color: 'rgba(255,255,255,.35)', lineWidth: 2 * s });
    },
    update(res) {
      $('gHands').textContent = res.landmarks.length
        ? `${res.landmarks.length} hand${res.landmarks.length > 1 ? 's' : ''} ready`
        : 'Show your hands to the camera';
    },
    reset() { tips = []; swept = []; },
    playing: () => state === 'playing' || state === 'countdown',
    play,
    pause() { if (state === 'playing' || state === 'countdown') { state = 'ready'; bubbles = []; $('gameScreen').hidden = !ui.active(); $('gameHud').hidden = true; $('gTitle').textContent = 'Paused'; $('gText').textContent = 'The round was stopped. Start a new one when you are ready.'; $('gPlay').textContent = 'New round'; } },
  };
}

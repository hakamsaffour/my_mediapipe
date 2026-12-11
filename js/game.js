// Games hub: hosts several camera games on one canvas with a shared frame loop, HUD,
// start/finish screens, sound, particles, scoring with combos, best scores and two-player mode.
// Each game lives in js/games/ and only describes its own rules, drawing and input.
import { bubble } from './games/bubble.js';
import { slice } from './games/slice.js';
import { piano } from './games/piano.js';
import { racer } from './games/racer.js';

export const GAMES = { bubble, slice, piano, racer };
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const rand = (a, b) => a + Math.random() * (b - a);
function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

export function createGame(ui) {
  const canvas = $('game'), g = canvas.getContext('2d');
  let game = GAMES.bubble;
  let state = 'ready'; // ready | countdown | playing | over
  let parts = [], floats = [], tips = [], face = null, last = 0, startAt = 0, endAt = 0, shakeAmt = 0;
  let players = [], audio = null, gameState = null;
  const level = () => $('level').value;
  const twoP = () => $('twoPlayer').checked && !!game.twoPlayer;
  const bestKey = () => `vs-best-${game.id}-${level()}${twoP() ? '-2p' : ''}`;
  const best = () => { try { return +localStorage.getItem(bestKey()) || 0; } catch { return 0; } };
  const saveBest = (v) => { try { localStorage.setItem(bestKey(), v); } catch {} };

  // ---- Sound: tiny synthesized tones, no audio files ----
  function tone(freq, to, dur, type = 'sine', vol = 0.18, delay = 0) {
    if (!audio || !$('sound').checked) return;
    const t = audio.currentTime + delay, o = audio.createOscillator(), v = audio.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t); if (to !== freq) o.frequency.exponentialRampToValueAtTime(to, t + dur);
    v.gain.setValueAtTime(0.0001, t); v.gain.exponentialRampToValueAtTime(vol, t + 0.008); v.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(v).connect(audio.destination); o.start(t); o.stop(t + dur + 0.02);
  }

  // Text on a canvas that CSS mirrors would read backwards, so flip it back.
  function text(str, x, y, size, color, align = 'center') {
    g.save(); g.translate(x, y); if (ui.mirrored()) g.scale(-1, 1);
    g.font = `800 ${size}px "Libre Franklin", system-ui, sans-serif`; g.textAlign = align; g.textBaseline = 'middle';
    g.lineWidth = size / 6; g.strokeStyle = 'rgba(0,0,0,.45)'; g.strokeText(str, 0, 0);
    g.fillStyle = color; g.fillText(str, 0, 0); g.restore();
  }

  // Position as the player sees it (0 = their left) ↔ canvas position.
  const seenX = (x) => (ui.mirrored() ? 1 - x : x);

  const api = {
    g, text, tone, rand, segDist, seenX, rawX: seenX,
    get W() { return canvas.width; }, get H() { return canvas.height; },
    get tips() { return tips; }, get face() { return face; },
    get level() { return level(); }, get twoP() { return twoP(); },
    get audio() { return audio; },
    burst(x, y, color, n = 16, speed = 0.5) {
      for (let i = 0; i < n; i++) {
        const a = rand(0, Math.PI * 2), v = rand(0.15, speed);
        parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 1, color, size: rand(2, 5) });
      }
    },
    float(x, y, str, color = '#fff') { floats.push({ x, y, text: str, color, life: 1 }); },
    shake(a = 1) { shakeAmt = Math.max(shakeAmt, a); },
    playerAt: (x) => (twoP() && seenX(x) > 0.5 ? 1 : 0),
    /** Adds points with a combo multiplier for quick successive hits; returns the multiplier. */
    score(player, pts, x, y, color = '#fff') {
      const p = players[player], now = performance.now();
      p.combo = now - p.lastHit < 900 ? p.combo + 1 : 1; p.lastHit = now; p.bestCombo = Math.max(p.bestCombo, p.combo);
      const mult = game.combo === false ? 1 : Math.min(5, 1 + Math.floor(p.combo / 4));
      p.score += pts * mult; p.hits++;
      if (x !== undefined) this.float(x, y, `+${pts * mult}`, color);
      return mult;
    },
    penalty(player, pts, x, y) {
      const p = players[player]; p.score = Math.max(0, p.score - pts); p.combo = 0; p.misses++;
      if (x !== undefined) this.float(x, y, `−${pts}`, '#fda4af');
    },
    loseLife(player) {
      const p = players[player]; p.lives--; p.combo = 0; this.shake(0.8);
      tone(200, 70, 0.3, 'sawtooth', 0.16);
      if (players.every((q) => q.lives <= 0)) finish();
    },
    get players() { return players; },
    end: () => finish(),
  };

  function newPlayers() {
    return Array.from({ length: twoP() ? 2 : 1 }, () => ({ score: 0, combo: 0, lastHit: 0, bestCombo: 0, hits: 0, misses: 0, lives: game.lives || Infinity }));
  }

  // ---- HUD ----
  function hud(secsLeft) {
    const [a, b] = players;
    $('gLeft').innerHTML = b
      ? `<span class="p1">P1 <b class="num">${a.score}</b></span><span class="p2">P2 <b class="num">${b.score}</b></span>`
      : game.scoreLabel === false ? '' : `<b class="num">${a.score}</b><small>${game.scoreLabel || 'points'}</small>`;
    const c = Math.max(0, ...players.map((p) => (performance.now() - p.lastHit < 900 ? p.combo : 0)));
    const status = game.status?.(gameState, api) || (c > 1 && game.combo !== false ? `Combo ${c} · ×${Math.min(5, 1 + Math.floor(c / 4))}` : '');
    $('gCombo').textContent = status; $('gCombo').hidden = !status;
    if (game.timed) {
      $('gRight').innerHTML = `<span class="num">${Math.ceil(secsLeft)}s</span><span class="track"><i style="width:${(secsLeft / game.timed) * 100}%"></i></span>`;
    } else if (game.lives) {
      $('gRight').innerHTML = players.map((p, i) => `<span class="lives${players.length > 1 ? ` p${i + 1}` : ''}">${'<i></i>'.repeat(Math.max(0, p.lives))}${'<i class="lost"></i>'.repeat(Math.max(0, game.lives - Math.max(0, p.lives)))}</span>`).join('');
    } else $('gRight').innerHTML = '';
  }

  // ---- Screens ----
  function showIntro(title = game.title, body = game.intro, button = game.timed || game.lives ? 'Play' : 'Start') {
    $('gTitle').textContent = title;
    $('gText').innerHTML = body;
    $('gPlay').querySelector('span').textContent = button;
    $('gameScreen').hidden = !ui.active(); $('gameHud').hidden = true;
  }

  function finish() {
    if (state !== 'playing') return;
    state = 'over';
    const top = Math.max(...players.map((p) => p.score));
    const scored = !!(game.timed || game.lives);
    const isBest = scored && top > best();
    if (isBest) saveBest(top);
    game.finish?.(gameState, api);
    tone(isBest ? 523 : 392, isBest ? 1046 : 196, 0.5, 'triangle');
    let body;
    if (players.length === 2) {
      const [a, b] = players.map((p) => p.score);
      body = `<span class="big num">${a} : ${b}</span>${a === b ? 'A draw!' : `Player ${a > b ? 1 : 2} wins`}`;
    } else {
      const p = players[0];
      body = `<span class="big num">${p.score}</span>${game.summary ? game.summary(p, gameState) : `${p.hits} hits · best combo ${p.bestCombo}`}`;
    }
    showIntro(isBest ? 'New best score!' : game.overTitle || 'Round over', body, 'Play again');
    showBest();
  }

  function showBest() {
    $('gBest').textContent = best();
    $('bestRow').hidden = !(game.timed || game.lives);
  }

  async function play() {
    if (!(await ui.ensureLive())) return;
    audio ??= new (window.AudioContext || window.webkitAudioContext)();
    audio.resume?.();
    parts = []; floats = [];
    players = newPlayers();
    gameState = game.start(api);
    state = 'countdown'; startAt = performance.now() + (game.countdown === false ? 0 : 3000);
    $('gameScreen').hidden = true; $('gameHud').hidden = false;
    hud(game.timed || 0);
  }

  function stopRound(title = 'Paused', body = 'The round was stopped. Start a new one when you are ready.') {
    if (state === 'playing' || state === 'countdown') {
      state = 'ready';
      if (!(game.timed || game.lives)) { title = game.title; body = game.intro; }
      showIntro(title, body, game.timed || game.lives ? 'New round' : 'Start');
    }
  }

  // ---- Frame loop ----
  function frame(t) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, (t - (last || t)) / 1000); last = t;
    const W = canvas.width, H = canvas.height;
    if (!ui.active() || !W) return;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, W, H);
    const live = state === 'playing' || state === 'countdown';

    if (live) game.background?.(gameState, api, dt, t);
    if (twoP() && live) {
      g.strokeStyle = 'rgba(255,255,255,.35)'; g.setLineDash([10, 10]); g.lineWidth = 2;
      g.beginPath(); g.moveTo(W / 2, 0); g.lineTo(W / 2, H); g.stroke(); g.setLineDash([]);
    }
    if (state === 'countdown') {
      const left = Math.ceil((startAt - t) / 1000);
      if (left <= 0) { state = 'playing'; endAt = t + (game.timed || 0) * 1000; tone(660, 1320, 0.15, 'triangle'); }
      else text(String(left), W / 2, H / 2, H * 0.28, '#fff');
    }
    if (state === 'playing') {
      game.step(gameState, api, dt, t);
      if (game.timed && t >= endAt) finish();
      if (state === 'playing') hud(game.timed ? Math.max(0, (endAt - t) / 1000) : 0);
    }

    g.save();
    if (shakeAmt > 0) { g.translate(rand(-1, 1) * shakeAmt * W * 0.012, rand(-1, 1) * shakeAmt * H * 0.012); shakeAmt = Math.max(0, shakeAmt - dt * 3); }
    if (live && gameState) game.draw(gameState, api, t);
    g.restore();

    for (const p of parts) {
      p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 0.6 * dt; p.life -= dt * 1.6;
      g.globalAlpha = Math.max(0, p.life); g.fillStyle = p.color;
      g.beginPath(); g.arc(p.x * W, p.y * H, p.size * (W / 640), 0, Math.PI * 2); g.fill();
    }
    g.globalAlpha = 1; parts = parts.filter((p) => p.life > 0);
    for (const f of floats) {
      f.y -= dt * 0.12; f.life -= dt * 1.3;
      g.globalAlpha = Math.max(0, f.life); text(f.text, f.x * W, f.y * H, W * 0.04, f.color);
    }
    g.globalAlpha = 1; floats = floats.filter((f) => f.life > 0);
    if (game.model === 'hands' && !game.ownCursor) {
      for (const p of tips) {
        const x = p.x * W, y = p.y * H, r = W * 0.014;
        const col = twoP() && api.playerAt(p.x) ? '#f9a8d4' : '#5eead4';
        g.save(); g.shadowColor = col; g.shadowBlur = r * 2;
        g.fillStyle = `${col}59`; g.strokeStyle = '#fff'; g.lineWidth = Math.max(2, r * 0.25);
        g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); g.stroke(); g.restore();
      }
    }
  }

  // ---- Game picker ----
  function renderPicker() {
    $('gameList').innerHTML = Object.values(GAMES).map((x) => `
      <button class="gpick" role="radio" data-game="${x.id}" aria-checked="${x === game}">
        <b>${esc(x.title)}</b><span>${esc(x.blurb)}</span><small>${x.model === 'face' ? 'Uses your face' : 'Uses your fingers'}</small>
      </button>`).join('');
    for (const b of document.querySelectorAll('[data-game]')) b.addEventListener('click', () => select(b.dataset.game));
    $('gameRules').innerHTML = game.rules.map((r) => `<li>${r}</li>`).join('');
    $('twoPlayerRow').hidden = !game.twoPlayer;
    $('levelRow').hidden = game.levels === false;
    $('instrumentRow').hidden = game.id !== 'piano';
    $('gameName').textContent = game.title;
  }

  function select(id) {
    if (!GAMES[id] || GAMES[id] === game) return;
    stopRound();
    game = GAMES[id];
    try { localStorage.setItem('vs-game', id); } catch {}
    tips = []; face = null; gameState = null; state = 'ready';
    renderPicker(); showIntro(); showBest();
    ui.modelChanged();
  }

  $('gPlay').addEventListener('click', play);
  $('level').addEventListener('change', showBest);
  $('twoPlayer').addEventListener('change', () => { stopRound(); showBest(); });
  try { const saved = localStorage.getItem('vs-game'); if (GAMES[saved]) game = GAMES[saved]; } catch {}
  renderPicker(); showBest();
  $('gTitle').textContent = game.title; $('gText').innerHTML = game.intro;
  requestAnimationFrame(frame);

  return {
    id: 'game',
    title: () => game.title,
    model: () => game.model,
    process(task, src, ts) { return game.model === 'face' ? task.detectForVideo(src, ts) : task.recognizeForVideo(src, ts); },
    render(res, { du, V, w }) {
      const s = w / 640;
      if (game.model === 'face') {
        const lm = res.faceLandmarks?.[0];
        if (!lm) { face = null; return; }
        const bs = Object.fromEntries((res.faceBlendshapes?.[0]?.categories || []).map((c) => [c.categoryName, c.score]));
        const aspect = w / (canvas.height || 1);
        face = {
          x: lm[1].x, y: lm[1].y,
          roll: Math.atan2(lm[263].y - lm[33].y, (lm[263].x - lm[33].x) * aspect),
          mouth: bs.jawOpen || 0,
          smile: ((bs.mouthSmileLeft || 0) + (bs.mouthSmileRight || 0)) / 2,
        };
        du.drawConnectors(lm, V.FaceLandmarker.FACE_LANDMARKS_FACE_OVAL, { color: 'rgba(255,255,255,.35)', lineWidth: 2 * s });
        return;
      }
      // Every fingertip a game wants, paired with where it was at the last detection (for swipes).
      const ids = game.fingers || [8];
      const now = performance.now(), next = [];
      res.landmarks.forEach((lm, h) => ids.forEach((k) => next.push({ x: lm[k].x, y: lm[k].y, finger: k, hand: h })));
      for (const q of next) {
        let prev = null, bd = 0.2;
        for (const o of tips) { if (o.finger !== q.finger) continue; const d = Math.hypot(o.x - q.x, o.y - q.y); if (d < bd) { bd = d; prev = o; } }
        q.px = prev ? prev.x : q.x; q.py = prev ? prev.y : q.y;
        q.speed = prev ? bd / Math.max((now - prev.t) / 1000, 1e-3) : 0; q.t = now;
        q.trail = [...(prev?.trail || []), { x: q.x, y: q.y }].slice(-8);
        q.player = api.playerAt(q.x);
        q.fresh = true;
      }
      tips = next;
      if (state === 'playing' && gameState) game.input?.(gameState, api);
      for (const lm of res.landmarks) du.drawConnectors(lm, V.GestureRecognizer.HAND_CONNECTIONS, { color: 'rgba(255,255,255,.3)', lineWidth: 2 * s });
    },
    update(res) {
      const n = game.model === 'face' ? (res.faceLandmarks?.length || 0) : (res.landmarks?.length || 0);
      $('gHands').textContent = game.model === 'face'
        ? (n ? 'Face found, ready' : 'Show your face to the camera')
        : (n ? `${n} hand${n > 1 ? 's' : ''} ready` : 'Show your hands to the camera');
    },
    reset() { tips = []; face = null; },
    playing: () => state === 'playing' || state === 'countdown',
    play,
    pause() { stopRound(); },
  };
}

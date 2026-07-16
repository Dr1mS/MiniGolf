// ===== Mini Golf top-down — multijoueur synchronisé (lobby + chrono) =====
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const W = canvas.width, H = canvas.height;

const el = {
  holeNum: document.getElementById('hole-num'),
  holeTotal: document.getElementById('hole-total'),
  strokes: document.getElementById('strokes'),
  par: document.getElementById('par'),
  total: document.getElementById('total'),
  timer: document.getElementById('timer'),
  overlay: document.getElementById('overlay'),
  overlayCard: document.getElementById('overlay-card'),
};

// --- Parcours : 9 trous ---
const COURSE = [
  { par: 2, start: { x: 120, y: 280 }, hole: { x: 680, y: 280 },
    walls: [{ x: 385, y: 120, w: 30, h: 130 }, { x: 385, y: 310, w: 30, h: 130 }],
    sand: [{ x: 470, y: 210, w: 110, h: 140 }], water: [],
    movers: [{ x: 600, y: 140, w: 26, h: 110, axis: 'y', range: 120, period: 3.4, phase: 0 }] },

  { par: 3, start: { x: 90, y: 470 }, hole: { x: 710, y: 90 },
    walls: [{ x: 280, y: 0, w: 30, h: 320 }, { x: 520, y: 240, w: 30, h: 320 }],
    sand: [{ x: 600, y: 130, w: 110, h: 90 }], water: [{ x: 360, y: 300, w: 120, h: 130 }] },

  { par: 3, start: { x: 100, y: 470 }, hole: { x: 700, y: 100 },
    walls: [{ x: 250, y: 200, w: 30, h: 360 }, { x: 500, y: 0, w: 30, h: 360 }],
    sand: [{ x: 330, y: 380, w: 120, h: 120 }], water: [],
    boosters: [{ x: 540, y: 380, w: 150, h: 120, ax: 0, ay: -0.28 }] },

  { par: 4, start: { x: 130, y: 120 }, hole: { x: 130, y: 450 },
    walls: [{ x: 0, y: 265, w: 540, h: 30 }],
    sand: [{ x: 560, y: 200, w: 120, h: 160 }], water: [] },

  { par: 3, start: { x: 110, y: 470 }, hole: { x: 700, y: 110 },
    walls: [],
    sand: [{ x: 600, y: 380, w: 140, h: 120 }], water: [{ x: 280, y: 180, w: 280, h: 240 }],
    movers: [{ x: 120, y: 60, w: 120, h: 24, axis: 'x', range: 150, period: 3, phase: 0 }] },

  { par: 4, start: { x: 90, y: 90 }, hole: { x: 710, y: 470 },
    walls: [{ x: 220, y: 0, w: 30, h: 400 }, { x: 430, y: 160, w: 30, h: 400 }, { x: 620, y: 0, w: 30, h: 400 }],
    sand: [{ x: 300, y: 430, w: 100, h: 100 }], water: [] },

  { par: 3, start: { x: 120, y: 440 }, hole: { x: 680, y: 120 },
    walls: [{ x: 330, y: 0, w: 30, h: 300 }, { x: 470, y: 260, w: 30, h: 300 }],
    sand: [{ x: 250, y: 380, w: 120, h: 120 }, { x: 540, y: 120, w: 120, h: 120 }], water: [] },

  { par: 4, start: { x: 120, y: 470 }, hole: { x: 680, y: 90 },
    walls: [{ x: 300, y: 150, w: 200, h: 260 }],
    sand: [{ x: 150, y: 120, w: 120, h: 120 }], water: [{ x: 540, y: 380, w: 160, h: 120 }] },

  { par: 5, start: { x: 80, y: 500 }, hole: { x: 720, y: 60 },
    walls: [{ x: 200, y: 0, w: 30, h: 380 }, { x: 380, y: 200, w: 30, h: 360 }, { x: 560, y: 0, w: 30, h: 380 }],
    sand: [{ x: 620, y: 420, w: 140, h: 120 }], water: [{ x: 260, y: 420, w: 100, h: 100 }] },
];

const BALL_R = 9;
const HOLE_R = 16;
const FRICTION = 0.985;
const SAND_FRICTION = 0.90;
const STOP_SPEED = 0.12;
const MAX_POWER = 16;
const GHOST_LERP = 0.25;          // lissage des fantômes (0..1, plus haut = plus rapide)
const BALL_RESTITUTION = 0.7;     // rebond boule-boule
const MAX_BALL_SPEED = MAX_POWER * 1.5; // borne après impulsion reçue

let state = {
  hole: 0,
  strokes: 0,
  total: 0,
  ball: { x: 0, y: 0, vx: 0, vy: 0 },
  aiming: false,
  aimStart: null,
  aimCur: null,
  finished: false,
  justShot: false,   // a tiré et la balle bouge encore (pour le mode tour par tour)
};

// Effets visuels (traînée + particules) — purement local
const fx = { trail: [], parts: [] };
function spawnBurst(x, y, color, n) {
  for (let i = 0; i < n; i++) {
    const a = (Math.PI * 2 * i) / n + (i % 2) * 0.4;
    const sp = 1.2 + (i % 3) * 0.7;
    fx.parts.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 1, color });
  }
}
function updateFx() {
  for (const p of fx.parts) {
    p.x += p.vx; p.y += p.vy; p.vx *= 0.92; p.vy *= 0.92; p.life -= 0.035;
  }
  fx.parts = fx.parts.filter((p) => p.life > 0);
  for (const t of fx.trail) t.life -= 0.06;
  fx.trail = fx.trail.filter((t) => t.life > 0);
}

function loadHole(i) {
  const h = COURSE[i] || COURSE[0];
  state.hole = i;
  state.strokes = 0;
  state.finished = false;
  state.ball = { x: h.start.x, y: h.start.y, vx: 0, vy: 0 };
  state.aiming = false;
  state.justShot = false;
  fx.trail.length = 0;
  fx.parts.length = 0;
  el.holeNum.textContent = i + 1;
  el.holeTotal.textContent = COURSE.length;
  el.par.textContent = h.par;
  updateHud();
}

function updateHud() {
  el.strokes.textContent = state.strokes;
  el.total.textContent = state.total;
}

function moving() {
  const b = state.ball;
  return Math.hypot(b.vx, b.vy) > STOP_SPEED;
}

function canPlay() {
  const g = net.game;
  if (!g || g.phase !== 'playing' || state.finished || moving()) return false;
  if (g.turnMode && g.activeId !== net.id) return false; // pas mon tour
  return true;
}

// --- Entrées ---
function pointerPos(e) {
  const r = canvas.getBoundingClientRect();
  const p = e.touches ? e.touches[0] : e;
  return {
    x: (p.clientX - r.left) * (W / r.width),
    y: (p.clientY - r.top) * (H / r.height),
  };
}

function startAim(e) {
  if (!canPlay()) return;
  const p = pointerPos(e);
  const b = state.ball;
  if (Math.hypot(p.x - b.x, p.y - b.y) > 40) return;
  state.aiming = true;
  state.aimStart = { x: b.x, y: b.y };
  state.aimCur = p;
  e.preventDefault();
}

function moveAim(e) {
  if (!state.aiming) return;
  state.aimCur = pointerPos(e);
  e.preventDefault();
}

function endAim(e) {
  if (!state.aiming) return;
  state.aiming = false;
  const b = state.ball;
  let dx = state.aimStart.x - state.aimCur.x;
  let dy = state.aimStart.y - state.aimCur.y;
  let dist = Math.hypot(dx, dy);
  if (dist < 6) return;
  const power = Math.min(dist / 8, MAX_POWER);
  b.vx = (dx / dist) * power;
  b.vy = (dy / dist) * power;
  state.strokes++;
  state.justShot = true;
  spawnBurst(b.x, b.y, '#ffffff', 8);
  updateHud();
  send({ type: 'stroke', strokes: state.strokes });
  e.preventDefault();
}

canvas.addEventListener('mousedown', startAim);
window.addEventListener('mousemove', moveAim);
window.addEventListener('mouseup', endAim);
canvas.addEventListener('touchstart', startAim, { passive: false });
canvas.addEventListener('touchmove', moveAim, { passive: false });
canvas.addEventListener('touchend', endAim, { passive: false });

// --- Physique ---
function inRect(x, y, r) {
  return x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.h;
}

// position courante d'un mur mobile (synchronisée via l'horloge serveur)
function moverRect(m, t) {
  const off = Math.sin((t / m.period) * Math.PI * 2 + m.phase) * m.range;
  return m.axis === 'x'
    ? { x: m.x + off, y: m.y, w: m.w, h: m.h }
    : { x: m.x, y: m.y + off, w: m.w, h: m.h };
}
function currentMovers(h, t) {
  return (h.movers || []).map((m) => moverRect(m, t));
}

function collideRect(b, w) {
  const cx = Math.max(w.x, Math.min(b.x, w.x + w.w));
  const cy = Math.max(w.y, Math.min(b.y, w.y + w.h));
  const dx = b.x - cx, dy = b.y - cy;
  const d2 = dx * dx + dy * dy;
  if (d2 < BALL_R * BALL_R) {
    const d = Math.sqrt(d2) || 0.01;
    const nx = dx / d, ny = dy / d;
    b.x += nx * (BALL_R - d);
    b.y += ny * (BALL_R - d);
    const dot = b.vx * nx + b.vy * ny;
    b.vx -= 2 * dot * nx;
    b.vy -= 2 * dot * ny;
    b.vx *= 0.7; b.vy *= 0.7;
  }
}

function collideWalls(b, t) {
  const h = COURSE[state.hole];
  for (const w of h.walls) collideRect(b, w);
  for (const w of currentMovers(h, t)) collideRect(b, w);
}

// Collision avec les balles des autres joueurs (fantômes interpolés).
// Je ne déplace/réfléchis QUE ma balle, et j'envoie une impulsion à l'autre.
function collideBalls(b) {
  if (!net.game) return;
  const now = performance.now();
  const roster = new Map(net.game.players.map((p) => [p.id, p]));
  for (const [id, g] of net.positions) {
    if (id === net.id) continue;
    const p = roster.get(id);
    if (!p || p.finished) continue;
    const dx = b.x - g.x, dy = b.y - g.y;
    const d = Math.hypot(dx, dy);
    if (d <= 0 || d >= BALL_R * 2) continue;
    const nx = dx / d, ny = dy / d;
    b.x += nx * (BALL_R * 2 - d); // séparation (sortie du chevauchement)
    b.y += ny * (BALL_R * 2 - d);
    const vn = b.vx * nx + b.vy * ny;
    if (vn < 0) { // je me dirige vers l'autre -> rebond + transfert
      b.vx -= (1 + BALL_RESTITUTION) * vn * nx;
      b.vy -= (1 + BALL_RESTITUTION) * vn * ny;
      if ((net.hitCd.get(id) || 0) < now) {
        net.hitCd.set(id, now + 150); // anti-spam pendant le chevauchement
        const k = -(1 + BALL_RESTITUTION) * vn; // quantité de mouvement livrée (>0)
        send({ type: 'impulse', target: id, ix: nx * k, iy: ny * k });
        spawnBurst((b.x + g.x) / 2, (b.y + g.y) / 2, p.color, 6);
      }
    }
  }
}

function onRest() {
  // mode tour par tour : la balle s'est arrêtée après un coup -> au joueur suivant
  if (net.game && net.game.turnMode && !state.finished) send({ type: 'endTurn' });
}

function update() {
  const b = state.ball;
  const h = COURSE[state.hole];
  const t = serverNow() / 1000;
  if (!moving()) {
    if (state.justShot) { state.justShot = false; onRest(); }
    return;
  }

  b.x += b.vx; b.y += b.vy;

  // traînée
  fx.trail.push({ x: b.x, y: b.y, life: 1 });
  if (fx.trail.length > 22) fx.trail.shift();

  const inSand = h.sand.some((s) => inRect(b.x, b.y, s));
  const f = inSand ? SAND_FRICTION : FRICTION;
  b.vx *= f; b.vy *= f;

  // boosters / tapis roulants
  for (const z of (h.boosters || [])) {
    if (inRect(b.x, b.y, z)) { b.vx += z.ax; b.vy += z.ay; }
  }

  if (b.x < BALL_R) { b.x = BALL_R; b.vx *= -0.7; }
  if (b.x > W - BALL_R) { b.x = W - BALL_R; b.vx *= -0.7; }
  if (b.y < BALL_R) { b.y = BALL_R; b.vy *= -0.7; }
  if (b.y > H - BALL_R) { b.y = H - BALL_R; b.vy *= -0.7; }

  collideWalls(b, t);
  collideBalls(b);

  if (h.water.some((wt) => inRect(b.x, b.y, wt))) {
    b.x = h.start.x; b.y = h.start.y; b.vx = 0; b.vy = 0;
    state.strokes++; updateHud();
    send({ type: 'stroke', strokes: state.strokes });
    flash('Splash ! +1 coup');
  }

  const dh = Math.hypot(b.x - h.hole.x, b.y - h.hole.y);
  if (dh < HOLE_R - 4 && Math.hypot(b.vx, b.vy) < 6) {
    sink();
  } else if (dh < HOLE_R && Math.hypot(b.vx, b.vy) < 9) {
    b.vx += (h.hole.x - b.x) * 0.08;
    b.vy += (h.hole.y - b.y) * 0.08;
  }

  if (!moving()) {
    b.vx = 0; b.vy = 0;
    if (state.justShot) { state.justShot = false; onRest(); }
  }
}

function sink() {
  if (state.finished) return;
  state.finished = true;
  state.justShot = false;
  state.ball.vx = 0; state.ball.vy = 0;
  state.ball.x = COURSE[state.hole].hole.x;
  state.ball.y = COURSE[state.hole].hole.y;
  spawnBurst(state.ball.x, state.ball.y, net.color, 16);
  const par = COURSE[state.hole].par;
  const diff = state.strokes - par;
  let label = `+${diff}`;
  if (state.strokes === 1) label = 'Trou en un ! 🏆';
  else if (diff <= -2) label = 'Eagle ! 🦅';
  else if (diff === -1) label = 'Birdie ! 🐤';
  else if (diff === 0) label = 'Par 👍';
  else if (diff === 1) label = 'Bogey';
  flash(label);
  send({ type: 'sunk', strokes: state.strokes });
}

let flashMsg = null, flashUntil = 0;
function flash(msg) { flashMsg = msg; flashUntil = performance.now() + 1500; }

// ===================== Réseau (WebSocket) =====================
const net = {
  ws: null,
  id: null,
  color: '#fff',
  connected: false,
  game: null,        // dernier gamestate du serveur
  positions: new Map(), // id -> {x,y,tx,ty} (position rendue + cible reçue)
  hitCd: new Map(),  // id -> timestamp (anti-spam d'impulsion par adversaire)
  loadedHole: -1,
  loadedPhase: null,
  clockOffset: 0,
  lastPos: 0,
};

const nameInput = document.getElementById('name-input');
const netStatus = document.getElementById('net-status');
const boardList = document.getElementById('board-list');

let myName = localStorage.getItem('golf-name') || '';
let selectedTime = 60000;
nameInput.value = myName;
nameInput.addEventListener('input', () => {
  myName = nameInput.value.trim();
  localStorage.setItem('golf-name', myName);
  send({ type: 'setName', name: myName });
});

function send(obj) {
  if (net.connected && net.ws.readyState === 1) net.ws.send(JSON.stringify(obj));
}
function serverNow() { return Date.now() + net.clockOffset; }

function connect() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${proto}://${location.host}`);
  net.ws = ws;

  ws.onopen = () => {
    net.connected = true;
    netStatus.textContent = '● En ligne';
    netStatus.className = 'on';
  };

  ws.onmessage = (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    if (msg.type === 'welcome') {
      net.id = msg.id;
      net.color = msg.color;
      if (!myName) { myName = `Joueur ${msg.id}`; nameInput.value = myName; }
      send({ type: 'setName', name: myName });
    } else if (msg.type === 'gamestate') {
      onGameState(msg);
    } else if (msg.type === 'pos') {
      const cur = net.positions.get(msg.id);
      if (cur) { cur.tx = msg.x; cur.ty = msg.y; } // nouvelle cible, on lissera vers elle
      else net.positions.set(msg.id, { x: msg.x, y: msg.y, tx: msg.x, ty: msg.y });
    } else if (msg.type === 'impulse') {
      // une autre balle m'a percuté : on applique le coup à ma balle
      if (net.game && net.game.phase === 'playing' && !state.finished) {
        const b = state.ball;
        b.vx += msg.ix || 0; b.vy += msg.iy || 0;
        const sp = Math.hypot(b.vx, b.vy);
        if (sp > MAX_BALL_SPEED) { b.vx = (b.vx / sp) * MAX_BALL_SPEED; b.vy = (b.vy / sp) * MAX_BALL_SPEED; }
      }
    }
  };

  ws.onclose = () => {
    net.connected = false;
    net.game = null;
    net.positions.clear();
    netStatus.textContent = '● Hors ligne (reconnexion…)';
    netStatus.className = 'off';
    renderBoard();
    renderOverlay();
    setTimeout(connect, 2000);
  };
  ws.onerror = () => ws.close();
}

function onGameState(g) {
  net.game = g;
  net.clockOffset = g.now - Date.now();
  selectedTime = g.holeTimeMs;

  // synchro du trou : on (re)charge quand on entre en jeu ou que le trou change
  if (g.phase === 'playing') {
    if (net.loadedPhase !== 'playing' || net.loadedHole !== g.hole) {
      loadHole(g.hole);
      net.positions.clear();
    }
  } else {
    // hors jeu : on affiche le trou courant en fond
    if (net.loadedHole !== g.hole) loadHole(g.hole);
  }
  net.loadedPhase = g.phase;
  net.loadedHole = g.hole;

  renderBoard();
  renderOverlay();
}

// --- Tableau des scores ---
function me() { return net.game && net.game.players.find((p) => p.id === net.id); }
function isHost() { return net.game && net.game.hostId === net.id; }

function renderBoard() {
  if (!net.game) { boardList.innerHTML = '<li class="muted">Hors ligne</li>'; return; }
  const playing = net.game.phase === 'playing';
  const rows = net.game.players.map((p) => ({ ...p, me: p.id === net.id }));
  rows.sort((a, b) => a.total - b.total || a.strokes - b.strokes);
  boardList.innerHTML = rows.map((r) =>
    `<li class="${r.me ? 'me' : ''}">
       <span class="dot" style="background:${r.color}"></span>
       <span class="pname">${esc(r.name)}${r.me ? ' (toi)' : ''}</span>
       <span class="pscore">${r.total}${playing ? ` <small>(${r.finished ? '✓' : r.strokes})</small>` : ''}</span>
     </li>`).join('');
}

function esc(s) {
  return String(s).replace(/[&<>"]/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

// --- Overlays (salon / entre-trous / résultats) ---
const TIME_OPTIONS = [30000, 60000, 90000, 120000];

function renderOverlay() {
  const g = net.game;
  if (!g || g.phase === 'playing') { el.overlay.classList.add('hidden'); return; }
  el.overlay.classList.remove('hidden');
  if (g.phase === 'lobby') el.overlayCard.innerHTML = lobbyHTML(g);
  else if (g.phase === 'intermission') el.overlayCard.innerHTML = intermissionHTML(g);
  else if (g.phase === 'results') el.overlayCard.innerHTML = resultsHTML(g);
}

function playersListHTML(g, withReady) {
  return '<ul class="lobby-players">' + g.players.map((p) => {
    const tags = [];
    if (p.id === g.hostId) tags.push('👑');
    if (withReady) tags.push(p.ready ? '<span class="rd ok">prêt</span>' : '<span class="rd">…</span>');
    return `<li><span class="dot" style="background:${p.color}"></span>
      <span class="pname">${esc(p.name)}${p.id === net.id ? ' (toi)' : ''}</span>
      <span class="tags">${tags.join(' ')}</span></li>`;
  }).join('') + '</ul>';
}

function lobbyHTML(g) {
  const host = isHost();
  const meP = me();
  const timeBtns = TIME_OPTIONS.map((ms) =>
    `<button class="time-btn ${ms === g.holeTimeMs ? 'sel' : ''}" data-action="time" data-ms="${ms}" ${host ? '' : 'disabled'}>${ms / 1000}s</button>`
  ).join('');
  const modeBtns = `
    <button class="time-btn ${!g.turnMode ? 'sel' : ''}" data-action="mode" data-turn="0" ${host ? '' : 'disabled'}>Simultané</button>
    <button class="time-btn ${g.turnMode ? 'sel' : ''}" data-action="mode" data-turn="1" ${host ? '' : 'disabled'}>Tour par tour</button>`;
  return `
    <h2>⛳ Salon</h2>
    ${playersListHTML(g, true)}
    <div class="lobby-time">Temps / trou : <div class="time-row">${timeBtns}</div></div>
    <div class="lobby-time">Mode de jeu : <div class="time-row">${modeBtns}</div></div>
    <div class="lobby-actions">
      <button data-action="ready" class="${meP && meP.ready ? 'ghost' : ''}">${meP && meP.ready ? '✓ Prêt — annuler' : 'Je suis prêt'}</button>
      ${host ? '<button data-action="start" class="primary">Démarrer la partie</button>'
             : '<p class="muted">En attente de l\'hôte…</p>'}
    </div>
    <p class="muted small">${g.holeCount} trous · partage <b>http://&lt;ton-ip&gt;:${location.port || 3000}</b> pour jouer ensemble.</p>`;
}

function intermissionHTML(g) {
  return `
    <h2>Trou ${g.hole + 1} terminé</h2>
    ${scorecardHTML(g)}
    <p class="muted">Prochain trou dans <b id="next-cd">…</b></p>`;
}

function resultsHTML(g) {
  const sorted = [...g.players].sort((a, b) => a.total - b.total);
  const winner = sorted[0];
  return `
    <h2>🏆 Résultats</h2>
    ${winner ? `<p class="winner">Vainqueur : <b style="color:${winner.color}">${esc(winner.name)}</b> (${winner.total})</p>` : ''}
    ${scorecardHTML(g)}
    ${isHost() ? '<button data-action="restart" class="primary">Rejouer</button>'
               : '<p class="muted">En attente de l\'hôte…</p>'}`;
}

function standingsHTML(g) {
  const sorted = [...g.players].sort((a, b) => a.total - b.total);
  return '<ol class="standings">' + sorted.map((p) =>
    `<li><span class="dot" style="background:${p.color}"></span>
      <span class="pname">${esc(p.name)}${p.id === net.id ? ' (toi)' : ''}</span>
      <span class="pscore">${p.total}</span></li>`).join('') + '</ol>';
}

// Carte de score détaillée trou par trou
function scorecardHTML(g) {
  const n = g.holeCount;
  const pars = g.pars || [];
  const sorted = [...g.players].sort((a, b) => a.total - b.total);
  let head = '<th></th><th class="namecol">Joueur</th>';
  for (let i = 0; i < n; i++) head += `<th>${i + 1}</th>`;
  head += '<th class="tot">Tot</th>';
  let parRow = '<td></td><td class="namecol">Par</td>';
  for (let i = 0; i < n; i++) parRow += `<td>${pars[i] ?? '–'}</td>`;
  parRow += '<td></td>';
  const rows = sorted.map((p) => {
    let cells = `<td class="dotcell"><span class="dot" style="background:${p.color}"></span></td>` +
      `<td class="namecol pname">${esc(p.name)}${p.id === net.id ? ' (toi)' : ''}</td>`;
    for (let i = 0; i < n; i++) {
      const s = p.scores && p.scores[i];
      cells += `<td>${s == null ? '–' : s}</td>`;
    }
    cells += `<td class="tot">${p.total}</td>`;
    return `<tr class="${p.id === net.id ? 'me' : ''}">${cells}</tr>`;
  }).join('');
  return `<table class="scorecard">
    <thead><tr>${head}</tr><tr class="parrow">${parRow}</tr></thead>
    <tbody>${rows}</tbody></table>`;
}

el.overlayCard.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  const a = btn.dataset.action;
  if (a === 'ready') { const meP = me(); send({ type: 'ready', ready: !(meP && meP.ready) }); }
  else if (a === 'start') send({ type: 'start', pars: COURSE.map((c) => c.par), holeTimeMs: selectedTime, turnMode: !!(net.game && net.game.turnMode) });
  else if (a === 'time') { selectedTime = +btn.dataset.ms; send({ type: 'config', holeTimeMs: selectedTime }); }
  else if (a === 'mode') { send({ type: 'config', turnMode: btn.dataset.turn === '1' }); }
  else if (a === 'restart') send({ type: 'restart' });
});

// --- Chrono / horloges ---
function fmt(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
function updateClocks() {
  const g = net.game;
  if (g && g.phase === 'playing') {
    const rem = g.holeEndsAt - serverNow();
    el.timer.textContent = fmt(rem);
    el.timer.classList.toggle('urgent', rem < 10000);
  } else {
    el.timer.textContent = '--';
    el.timer.classList.remove('urgent');
  }
  if (g && g.phase === 'intermission') {
    const cd = document.getElementById('next-cd');
    if (cd) cd.textContent = fmt(g.intermissionEndsAt - serverNow());
  }
}

// --- Rendu ---
function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function updateGhosts() {
  for (const p of net.positions.values()) {
    p.x += (p.tx - p.x) * GHOST_LERP;
    p.y += (p.ty - p.y) * GHOST_LERP;
  }
}

function drawFx() {
  // traînée
  for (const t of fx.trail) {
    ctx.globalAlpha = t.life * 0.35;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.arc(t.x, t.y, BALL_R * (0.4 + t.life * 0.5), 0, Math.PI * 2); ctx.fill();
  }
  // particules
  for (const p of fx.parts) {
    ctx.globalAlpha = Math.max(0, p.life);
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(p.x, p.y, 2 + p.life * 2, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawBoosters(h) {
  for (const z of (h.boosters || [])) {
    ctx.fillStyle = 'rgba(110,225,255,0.18)';
    roundRect(z.x, z.y, z.w, z.h, 10); ctx.fill();
    // flèches de direction
    const ang = Math.atan2(z.ay, z.ax);
    const cx = z.x + z.w / 2, cy = z.y + z.h / 2;
    ctx.strokeStyle = 'rgba(180,240,255,0.7)'; ctx.lineWidth = 3;
    for (let s = -1; s <= 1; s++) {
      const ox = cx + Math.cos(ang + Math.PI / 2) * s * 18;
      const oy = cy + Math.sin(ang + Math.PI / 2) * s * 18;
      ctx.beginPath();
      ctx.moveTo(ox - Math.cos(ang) * 12, oy - Math.sin(ang) * 12);
      ctx.lineTo(ox + Math.cos(ang) * 12, oy + Math.sin(ang) * 12);
      ctx.lineTo(ox + Math.cos(ang) * 12 - Math.cos(ang - 0.5) * 7, oy + Math.sin(ang) * 12 - Math.sin(ang - 0.5) * 7);
      ctx.stroke();
    }
  }
}

function drawMovers(h, t) {
  for (const w of currentMovers(h, t)) {
    ctx.fillStyle = '#7a4a8c'; roundRect(w.x, w.y, w.w, w.h, 5); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.12)'; roundRect(w.x, w.y, w.w, 4, 2); ctx.fill();
  }
}

function drawTurnBanner() {
  const g = net.game;
  if (!g || g.phase !== 'playing' || !g.turnMode) return;
  const active = g.players.find((p) => p.id === g.activeId);
  const mine = g.activeId === net.id;
  const label = mine ? '▶ À toi de jouer' : `⏳ Tour de ${active ? active.name : '…'}`;
  ctx.save();
  ctx.font = 'bold 16px system-ui'; ctx.textAlign = 'center';
  const w = ctx.measureText(label).width + 28;
  ctx.fillStyle = mine ? 'rgba(46,158,91,0.9)' : 'rgba(0,0,0,0.55)';
  roundRect(W / 2 - w / 2, 12, w, 30, 8); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.fillText(label, W / 2, 32);
  ctx.textAlign = 'left';
  ctx.restore();
}

function drawGhosts() {
  if (!net.game) return;
  const roster = new Map(net.game.players.map((p) => [p.id, p]));
  for (const [id, pos] of net.positions) {
    if (id === net.id) continue;
    const p = roster.get(id);
    if (!p || p.finished) continue;
    ctx.save();
    ctx.globalAlpha = 0.9;
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(pos.x, pos.y, BALL_R, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.4)'; ctx.lineWidth = 2; ctx.stroke();
    ctx.globalAlpha = 1; ctx.fillStyle = '#fff';
    ctx.font = 'bold 11px system-ui'; ctx.textAlign = 'center';
    ctx.fillText(p.name || '?', pos.x, pos.y - BALL_R - 5);
    ctx.textAlign = 'left';
    ctx.restore();
  }
}

function draw() {
  const h = COURSE[state.hole];

  ctx.fillStyle = '#2f8f4e';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#2b8347';
  for (let i = 0; i < W; i += 64) ctx.fillRect(i, 0, 32, H);
  ctx.strokeStyle = '#1d5e33'; ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, W - 10, H - 10);

  for (const s of h.sand) { ctx.fillStyle = '#e3d08a'; roundRect(s.x, s.y, s.w, s.h, 14); ctx.fill(); }
  for (const wt of h.water) {
    ctx.fillStyle = '#2f78c4'; roundRect(wt.x, wt.y, wt.w, wt.h, 14); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.12)'; roundRect(wt.x + 8, wt.y + 8, wt.w - 16, 10, 6); ctx.fill();
  }
  drawBoosters(h);

  ctx.fillStyle = '#0c130d';
  ctx.beginPath(); ctx.arc(h.hole.x, h.hole.y, HOLE_R, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#ddd'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(h.hole.x, h.hole.y); ctx.lineTo(h.hole.x, h.hole.y - 42); ctx.stroke();
  ctx.fillStyle = '#e63946';
  ctx.beginPath();
  ctx.moveTo(h.hole.x, h.hole.y - 42);
  ctx.lineTo(h.hole.x + 24, h.hole.y - 34);
  ctx.lineTo(h.hole.x, h.hole.y - 26);
  ctx.fill();

  for (const w of h.walls) {
    ctx.fillStyle = '#5b3a21'; roundRect(w.x, w.y, w.w, w.h, 5); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.08)'; roundRect(w.x, w.y, w.w, 4, 2); ctx.fill();
  }
  drawMovers(h, serverNow() / 1000);

  if (state.aiming) {
    const b = state.ball;
    const dx = state.aimStart.x - state.aimCur.x;
    const dy = state.aimStart.y - state.aimCur.y;
    const dist = Math.hypot(dx, dy);
    const power = Math.min(dist / 8, MAX_POWER);
    const len = (power / MAX_POWER) * 120;
    const a = Math.atan2(dy, dx);
    const t = power / MAX_POWER;
    ctx.strokeStyle = `rgb(${Math.round(120 + t * 135)},${Math.round(220 - t * 180)},80)`;
    ctx.lineWidth = 4; ctx.setLineDash([8, 6]);
    ctx.beginPath(); ctx.moveTo(b.x, b.y);
    ctx.lineTo(b.x + Math.cos(a) * len, b.y + Math.sin(a) * len); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = ctx.strokeStyle;
    ctx.beginPath(); ctx.arc(b.x + Math.cos(a) * len, b.y + Math.sin(a) * len, 5, 0, Math.PI * 2); ctx.fill();
  }

  drawFx();
  drawGhosts();

  const b = state.ball;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.4)'; ctx.shadowBlur = 6; ctx.shadowOffsetY = 3;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.arc(b.x, b.y, BALL_R, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  ctx.fillStyle = 'rgba(0,0,0,0.12)';
  ctx.beginPath(); ctx.arc(b.x - 2, b.y - 2, BALL_R - 3, 0, Math.PI * 2); ctx.fill();

  drawTurnBanner();

  if (flashMsg && performance.now() < flashUntil) {
    ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.font = 'bold 26px system-ui'; ctx.textAlign = 'center';
    ctx.fillText(flashMsg, W / 2 + 2, 82);
    ctx.fillStyle = '#fff'; ctx.fillText(flashMsg, W / 2, 80);
    ctx.textAlign = 'left';
  }
}

function loop() {
  update();
  updateGhosts();
  updateFx();
  draw();
  updateClocks();
  // diffuse ma position pendant le jeu (~12/s)
  if (net.game && net.game.phase === 'playing' && !state.finished) {
    const now = performance.now();
    if (now - net.lastPos > 80) {
      net.lastPos = now;
      send({ type: 'pos', x: Math.round(state.ball.x), y: Math.round(state.ball.y) });
    }
  }
  requestAnimationFrame(loop);
}

loadHole(0);
connect();
loop();

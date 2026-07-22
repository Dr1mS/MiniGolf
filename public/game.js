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

// --- Parcours ---
// Les données des trous vivent dans course.js (chargé avant ce fichier) et
// exposent le tableau global `COURSE`. Ajouter/éditer un trou = éditer course.js.

// HOLE_R, BUMPER_R, PU_R, roundRect, moverRect/currentMovers et les
// fonctions draw* de terrain vivent désormais dans render.js (chargé avant).
const BALL_R = 9;
const FRICTION = 0.985;
const SAND_FRICTION = 0.90;
const ICE_FRICTION = 0.997;       // glace : freine à peine
const BUMPER_BOOST = 1.35;        // gain d'énergie au rebond sur un plot
const PORTAL_COOLDOWN = 350;      // ms d'immunité après téléportation (anti-boucle)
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
  // --- Obstacles / bonus ---
  portalCd: 0,        // horloge serveur jusqu'à laquelle les portails sont inactifs
  preShot: null,      // { x, y, strokes } avant le dernier coup (pour le mulligan)
  magnetUntil: 0,     // aimant actif jusqu'à cette horloge serveur
  shield: false,      // bouclier : absorbe la prochaine pénalité d'eau
  mulligans: 0,       // nombre de coups annulables disponibles
  takenPU: new Map(), // id -> horloge serveur de réapparition (autorité serveur)
  myClaims: new Map(),// id -> timestamp de ma dernière réclamation (anti double-envoi)
  // --- Power-ups offensifs (effets validés/horodatés par le serveur) ---
  frozenUntil: 0,     // gelé : ni tir ni mouvement jusqu'à cette horloge serveur
  invertUntil: 0,     // visée inversée jusqu'à cette horloge serveur
  bowlingShots: 0,    // nombre de prochains coups « boule de bowling »
  bowlingActive: false, // le coup en cours est un coup de bowling
  wallCharges: 0,     // murs 🧱 posables disponibles
  placingWall: false, // mode placement de mur (touche W)
  wallVertical: false,// orientation du mur à poser (touche R)
  tempWalls: [],      // murs temporaires posés ({x,y,w,h,until} — autorité serveur)
  raceFlashed: false, // rang d'arrivée déjà annoncé sur ce trou (mode course)
};

// Effets visuels (traînée + particules + ondes de choc + emotes) — purement local
const fx = { trail: [], parts: [], rings: [], emotes: [] };
function spawnRing(x, y, max, color) {
  fx.rings.push({ x, y, r: 12, max, life: 1, color: color || 'rgba(255,160,80,0.9)' });
}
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
  for (const r of fx.rings) { r.r += (r.max - r.r) * 0.18; r.life -= 0.04; }
  fx.rings = fx.rings.filter((r) => r.life > 0);
  const now = performance.now();
  fx.emotes = fx.emotes.filter((e) => now - e.born < 2200);
}

function loadHole(i) {
  const h = COURSE[i] || COURSE[0];
  validateHole(h, i);
  state.hole = i;
  state.strokes = 0;
  state.finished = false;
  state.ball = { x: h.start.x, y: h.start.y, vx: 0, vy: 0 };
  state.aiming = false;
  state.justShot = false;
  // remise à zéro des obstacles/bonus propres au trou
  state.portalCd = 0;
  state.preShot = null;
  state.magnetUntil = 0;
  state.shield = false;
  state.mulligans = 0;
  state.takenPU = new Map();
  state.myClaims = new Map();
  state.frozenUntil = 0;
  state.invertUntil = 0;
  state.bowlingShots = 0;
  state.bowlingActive = false;
  state.wallCharges = 0;
  state.placingWall = false;
  state.tempWalls = [];
  state.raceFlashed = false;
  fx.trail.length = 0;
  fx.parts.length = 0;
  fx.rings.length = 0;
  el.holeNum.textContent = i + 1;
  el.holeTotal.textContent = COURSE.length;
  el.par.textContent = h.par;
  updateHud();
  updatePowerupHud();
}

// Contrôle de cohérence d'un trou (aide au design de niveaux). N'échoue jamais,
// se contente d'avertir dans la console.
function validateHole(h, i) {
  const warn = (m) => console.warn(`[Trou ${i + 1}] ${m}`);
  if (!h.start || !h.hole) { warn('start/hole manquant'); return; }
  const inBounds = (p) => p.x >= 0 && p.x <= W && p.y >= 0 && p.y <= H;
  if (!inBounds(h.start)) warn('départ hors du terrain');
  if (!inBounds(h.hole)) warn('trou hors du terrain');
  for (const p of (h.portals || [])) {
    if (p.ax == null || p.bx == null) warn('portail incomplet (ax/ay/bx/by requis)');
  }
  const ids = (h.powerups || []).map((p) => p.id);
  if (new Set(ids).size !== ids.length) warn('ids de power-up en double');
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
  if (state.frozenUntil > serverNow()) return false;     // gelé ❄
  return true;
}

// Vecteur de visée courant — inversé si on subit l'effet 💫 (utilisé par le
// tir ET l'aperçu, pour que la flèche montre la vraie direction du coup).
function aimDelta() {
  let dx = state.aimStart.x - state.aimCur.x;
  let dy = state.aimStart.y - state.aimCur.y;
  if (state.invertUntil > serverNow()) { dx = -dx; dy = -dy; }
  return { dx, dy, dist: Math.hypot(dx, dy) };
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

// Rectangle du mur 🧱 centré sur (x, y), selon l'orientation choisie (R).
const TEMP_WALL_LEN = 70, TEMP_WALL_TH = 14;
function tempWallRect(x, y) {
  const w = state.wallVertical ? TEMP_WALL_TH : TEMP_WALL_LEN;
  const h = state.wallVertical ? TEMP_WALL_LEN : TEMP_WALL_TH;
  return {
    x: Math.max(0, Math.min(W - w, x - w / 2)),
    y: Math.max(0, Math.min(H - h, y - h / 2)),
    w, h,
  };
}

function startAim(e) {
  // mode placement de mur : le clic pose le mur au lieu de viser
  if (state.placingWall && state.wallCharges > 0 && net.game && net.game.phase === 'playing') {
    const r = tempWallRect(pointerPos(e).x, pointerPos(e).y);
    send({ type: 'effect', kind: 'wall', x: r.x, y: r.y, w: r.w, h: r.h });
    state.wallCharges--;
    state.placingWall = false;
    updatePowerupHud();
    e.preventDefault();
    return;
  }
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
  const { dx, dy, dist } = aimDelta();
  if (dist < 6) return;
  const power = Math.min(dist / 8, MAX_POWER);
  // instantané d'avant-coup (pour annuler avec un mulligan)
  state.preShot = { x: b.x, y: b.y, strokes: state.strokes };
  b.vx = (dx / dist) * power;
  b.vy = (dy / dist) * power;
  state.strokes++;
  state.justShot = true;
  if (state.bowlingShots > 0) { // 🎳 : ce coup traverse et éjecte les balles
    state.bowlingShots--;
    state.bowlingActive = true;
  }
  spawnBurst(b.x, b.y, '#ffffff', 8);
  sfx('hit', { power });
  updateHud();
  updatePowerupHud();
  send({ type: 'stroke', strokes: state.strokes });
  e.preventDefault();
}

canvas.addEventListener('mousedown', startAim);
window.addEventListener('mousemove', moveAim);
window.addEventListener('mouseup', endAim);
canvas.addEventListener('touchstart', startAim, { passive: false });
canvas.addEventListener('touchmove', moveAim, { passive: false });
canvas.addEventListener('touchend', endAim, { passive: false });

// dernière position de souris connue sur le canvas (aperçu du mur 🧱)
const lastMouse = { x: W / 2, y: H / 2 };
window.addEventListener('mousemove', (e) => {
  const p = pointerPos(e);
  lastMouse.x = p.x; lastMouse.y = p.y;
});

// Les raccourcis ne s'appliquent jamais quand on tape dans un champ.
function typingInField() {
  const a = document.activeElement;
  return !!a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT');
}

// U : mulligan · W : poser un mur 🧱 · R : orientation du mur · 1-6 : emotes
window.addEventListener('keydown', (e) => {
  if (typingInField()) return;
  const k = e.key;
  if (k === 'u' || k === 'U') useMulligan();
  else if (k === 'w' || k === 'W') {
    if (state.wallCharges > 0 && net.game && net.game.phase === 'playing' && !state.finished) {
      state.placingWall = !state.placingWall;
      flash(state.placingWall ? '🧱 Clique pour poser le mur (R : pivoter)' : 'Placement annulé');
    }
  } else if (k === 'r' || k === 'R') {
    if (state.placingWall) state.wallVertical = !state.wallVertical;
  } else if (k >= '1' && k <= '6') {
    if (net.game && net.game.phase === 'playing') sendEmote(+k - 1);
  }
});

// --- Physique ---
function inRect(x, y, r) {
  return x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.h;
}

// moverRect / currentMovers : voir render.js (utilisés ici par la physique).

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
    if (Math.hypot(b.vx, b.vy) > 1) sfx('bounce');
  }
}

// Murs 🧱 encore actifs (posés via power-up, horodatés par le serveur)
function activeTempWalls() {
  const now = serverNow();
  if (state.tempWalls.some((w) => w.until <= now)) {
    state.tempWalls = state.tempWalls.filter((w) => w.until > now);
  }
  return state.tempWalls;
}

function collideWalls(b, t) {
  const h = COURSE[state.hole];
  for (const w of (h.walls || [])) collideRect(b, w);
  for (const w of activeTempWalls()) collideRect(b, w);
  for (const w of currentMovers(h, t)) collideRect(b, w);
  // sas à sens unique : solides sauf si la balle va dans la direction autorisée
  for (const g of (h.gates || [])) if (!gatePassable(b, g)) collideRect(b, g);
  // plots rebondissants (flipper) : réfléchit + gagne de l'énergie
  for (const m of (h.bumpers || [])) collideBumper(b, m);
}

// Plot rebondissant circulaire : réflexion façon flipper avec gain d'énergie.
function collideBumper(b, m) {
  const R = (m.r || BUMPER_R) + BALL_R;
  const dx = b.x - m.x, dy = b.y - m.y;
  const d2 = dx * dx + dy * dy;
  if (d2 >= R * R) return;
  const d = Math.sqrt(d2) || 0.01;
  const nx = dx / d, ny = dy / d;
  b.x = m.x + nx * R;
  b.y = m.y + ny * R;
  const dot = b.vx * nx + b.vy * ny;
  b.vx = (b.vx - 2 * dot * nx) * BUMPER_BOOST;
  b.vy = (b.vy - 2 * dot * ny) * BUMPER_BOOST;
  const sp = Math.hypot(b.vx, b.vy);
  if (sp > MAX_BALL_SPEED) { b.vx = (b.vx / sp) * MAX_BALL_SPEED; b.vy = (b.vy / sp) * MAX_BALL_SPEED; }
  spawnBurst(b.x, b.y, '#ff8ec9', 6);
  sfx('bumper');
}

// Le sas laisse passer la balle uniquement dans le sens `dir`.
function gatePassable(b, g) {
  switch (g.dir) {
    case 'up': return b.vy < 0;
    case 'down': return b.vy > 0;
    case 'left': return b.vx < 0;
    case 'right': return b.vx > 0;
    default: return false;
  }
}

// Portails : téléporte vers l'extrémité jumelle en gardant la direction.
// Garde anti-boucle : cooldown + éjection au-delà de la zone d'arrivée.
function applyPortals(b, h) {
  if (serverNow() < state.portalCd) return;
  for (const p of (h.portals || [])) {
    const r = (p.r || 22);
    const nearA = Math.hypot(b.x - p.ax, b.y - p.ay) < r;
    const nearB = nearA ? false : Math.hypot(b.x - p.bx, b.y - p.by) < r;
    if (!nearA && !nearB) continue;
    const ex = nearA ? p.bx : p.ax;
    const ey = nearA ? p.by : p.ay;
    const sp = Math.hypot(b.vx, b.vy) || 1;
    const ox = b.vx / sp, oy = b.vy / sp;
    b.x = ex + ox * (r + BALL_R + 4); // sort au-delà du rayon, dans le sens du mouvement
    b.y = ey + oy * (r + BALL_R + 4);
    state.portalCd = serverNow() + PORTAL_COOLDOWN;
    spawnBurst(ex, ey, '#c79cff', 14);
    sfx('portal');
    return; // un seul saut par frame
  }
}

// Un bonus est-il momentanément pris (en attente de réapparition) ?
function puTaken(id) { return (state.takenPU.get(id) || 0) > serverNow(); }
// Set des bonus cachés, pour le rendu partagé (drawHoleScene).
function takenPUSet() {
  const s = new Set();
  const now = serverNow();
  for (const [id, until] of state.takenPU) if (until > now) s.add(id);
  return s;
}

// Ramassage de bonus : on ne fait que demander au serveur (arbitrage par id,
// type tiré au hasard côté serveur, réapparition après un délai).
function checkPowerups(b, h) {
  for (const pu of (h.powerups || [])) {
    if (puTaken(pu.id)) continue;
    if (performance.now() - (state.myClaims.get(pu.id) || -1e9) < 1500) continue; // réclamation en cours
    if (Math.hypot(b.x - pu.x, b.y - pu.y) < BALL_R + PU_R) {
      state.myClaims.set(pu.id, performance.now());
      send({ type: 'claimPowerup', hole: state.hole, id: pu.id });
    }
  }
}

// --- Ciblage des power-ups offensifs ---
// ❄ Gel : l'adversaire (non fini) dont la balle est la plus proche de la mienne.
function nearestOpponent() {
  if (!net.game) return null;
  const roster = new Map(net.game.players.map((p) => [p.id, p]));
  let best = null, bestD = Infinity;
  for (const [id, g] of net.positions) {
    if (id === net.id) continue;
    const p = roster.get(id);
    if (!p || p.finished) continue;
    const d = Math.hypot(state.ball.x - g.x, state.ball.y - g.y);
    if (d < bestD) { bestD = d; best = id; }
  }
  return best;
}
// 💫 Inversion : le joueur en tête (hors moi, encore en jeu sur ce trou) —
// le score se lit selon le mode.
function currentLeader() {
  if (!net.game) return null;
  const race = net.game.scoreMode === 'race';
  let best = null;
  for (const p of net.game.players) {
    if (p.id === net.id || p.finished) continue;
    if (!best ||
        (race ? p.total > best.total : p.total < best.total) ||
        (p.total === best.total && p.id < best.id)) best = p;
  }
  return best ? best.id : null;
}

// Applique l'effet d'un bonus une fois confirmé serveur. Les effets offensifs
// ne touchent pas ma balle : ils partent en message 'effect' (validé + horodaté
// par le serveur, puis relayé à tous).
function applyPowerup(kind) {
  const b = state.ball;
  if (kind === 'magnet') { state.magnetUntil = serverNow() + 4000; flash('Aimant ! 🧲'); }
  else if (kind === 'shield') { state.shield = true; flash('Bouclier prêt 🛡️'); }
  else if (kind === 'speed') {
    const sp = Math.hypot(b.vx, b.vy);
    if (sp > 0.5) {
      b.vx *= 1.6; b.vy *= 1.6;
      const ns = Math.hypot(b.vx, b.vy);
      if (ns > MAX_BALL_SPEED) { b.vx = (b.vx / ns) * MAX_BALL_SPEED; b.vy = (b.vy / ns) * MAX_BALL_SPEED; }
    }
    flash('Turbo ! ⚡');
  } else if (kind === 'mulligan') { state.mulligans++; flash('Mulligan gagné ↺ (touche U)'); }
  else if (kind === 'bowling') { state.bowlingShots++; flash('🎳 Prochain coup : boule de bowling !'); }
  else if (kind === 'freeze') {
    const t = nearestOpponent();
    if (t != null) send({ type: 'effect', kind: 'freeze', target: t });
    else flash('❄ Personne à geler…');
  } else if (kind === 'bomb') {
    send({ type: 'effect', kind: 'bomb', x: b.x, y: b.y });
  } else if (kind === 'invert') {
    const t = currentLeader();
    if (t != null) send({ type: 'effect', kind: 'invert', target: t });
    else flash('💫 Personne à embrouiller…');
  } else if (kind === 'wall') { state.wallCharges++; flash('🧱 Mur gagné ! Touche W pour le poser'); }
  spawnBurst(b.x, b.y, '#ffffff', 12);
  sfx('powerup');
  updatePowerupHud();
}

// Annule le dernier coup (consomme un mulligan).
function useMulligan() {
  if (!(state.mulligans > 0) || !state.preShot || !canPlay()) return;
  const b = state.ball;
  b.x = state.preShot.x; b.y = state.preShot.y; b.vx = 0; b.vy = 0;
  state.strokes = state.preShot.strokes;
  state.mulligans--;
  state.preShot = null;
  updateHud();
  updatePowerupHud();
  send({ type: 'stroke', strokes: state.strokes });
  flash('Coup annulé ↺');
}

// Collision avec les balles des autres joueurs (fantômes en dead-reckoning).
// Résolveur UNIQUE par paire pour éviter la double résolution :
//   - je résous si l'autre balle est ~immobile (je suis le seul en mouvement) ;
//   - si les deux bougent, seul le plus petit id résout.
// Le résolveur réfléchit SA balle et envoie l'impulsion autoritative à l'autre ;
// l'autre applique l'impulsion reçue sans re-résoudre (cf. handler 'impulse').
// NB : ce code ne tourne que quand MA balle bouge (update() sort tôt sinon), donc
// une balle à l'arrêt percutée ne peut être remise en mouvement QUE par l'impulsion
// reçue — le relais reste indispensable.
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
    // 🎳 : la boule de bowling TRAVERSE (ni séparation ni rebond pour moi) ;
    // elle ne fait qu'éjecter l'autre balle, plus fort que d'habitude.
    const bowling = state.bowlingActive;
    if (!bowling) {
      b.x += nx * (BALL_R * 2 - d); // séparation (toujours, évite le chevauchement)
      b.y += ny * (BALL_R * 2 - d);
    }
    const otherMoving = Math.hypot(g.vx || 0, g.vy || 0) > STOP_SPEED;
    const iResolve = !otherMoving || net.id < id;
    if (!iResolve) continue; // le résolveur (autre client) m'enverra l'impulsion
    const vn = b.vx * nx + b.vy * ny;
    if (vn < 0) { // je me dirige vers l'autre -> rebond + transfert
      if (!bowling) {
        b.vx -= (1 + BALL_RESTITUTION) * vn * nx;
        b.vy -= (1 + BALL_RESTITUTION) * vn * ny;
      }
      if ((net.hitCd.get(id) || 0) < now) {
        net.hitCd.set(id, now + 150); // anti-spam pendant le chevauchement
        let k = -(1 + BALL_RESTITUTION) * vn; // quantité de mouvement livrée (>0)
        if (bowling) k = Math.min(MAX_BALL_SPEED, Math.max(k, Math.hypot(b.vx, b.vy)) * 1.6);
        // n pointe de l'autre balle VERS moi ; la balle percutée doit être
        // projetée dans le sens OPPOSÉ (loin de moi), donc le long de -n.
        send({ type: 'impulse', target: id, ix: -nx * k, iy: -ny * k });
        spawnBurst((b.x + g.x) / 2, (b.y + g.y) / 2, p.ballColor || p.color, bowling ? 12 : 6);
        sfx('collide');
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
  // ❄ gelé : la balle est figée sur place (le tir est déjà bloqué par canPlay)
  if (state.frozenUntil > serverNow()) { b.vx = 0; b.vy = 0; }
  if (!moving()) {
    state.bowlingActive = false; // le coup de bowling s'arrête avec la balle
    if (state.justShot) { state.justShot = false; onRest(); }
    return;
  }

  b.x += b.vx; b.y += b.vy;

  // traînée
  fx.trail.push({ x: b.x, y: b.y, life: 1 });
  if (fx.trail.length > 22) fx.trail.shift();

  // friction du sol : sable ralentit fort, glace freine à peine
  let f = FRICTION;
  if ((h.sand || []).some((s) => inRect(b.x, b.y, s))) f = SAND_FRICTION;
  if ((h.ice || []).some((s) => inRect(b.x, b.y, s))) f = ICE_FRICTION;
  b.vx *= f; b.vy *= f;

  // forces de zone : boosters (tapis) + vent
  for (const z of (h.boosters || [])) if (inRect(b.x, b.y, z)) { b.vx += z.ax; b.vy += z.ay; }
  for (const z of (h.wind || [])) if (inRect(b.x, b.y, z)) { b.vx += z.ax; b.vy += z.ay; }

  // aimant (power-up) : attire la balle vers le trou tant qu'il est actif
  if (state.magnetUntil > serverNow()) {
    const dxh = h.hole.x - b.x, dyh = h.hole.y - b.y;
    const dm = Math.hypot(dxh, dyh) || 1;
    b.vx += (dxh / dm) * 0.35; b.vy += (dyh / dm) * 0.35;
  }

  let edge = false;
  if (b.x < BALL_R) { b.x = BALL_R; b.vx *= -0.7; edge = true; }
  if (b.x > W - BALL_R) { b.x = W - BALL_R; b.vx *= -0.7; edge = true; }
  if (b.y < BALL_R) { b.y = BALL_R; b.vy *= -0.7; edge = true; }
  if (b.y > H - BALL_R) { b.y = H - BALL_R; b.vy *= -0.7; edge = true; }
  if (edge && Math.hypot(b.vx, b.vy) > 1) sfx('bounce');

  collideWalls(b, t);
  collideBalls(b);
  applyPortals(b, h);
  checkPowerups(b, h);

  if ((h.water || []).some((wt) => inRect(b.x, b.y, wt))) {
    b.x = h.start.x; b.y = h.start.y; b.vx = 0; b.vy = 0;
    state.bowlingActive = false;
    sfx('splash');
    send({ type: 'event', kind: 'water' }); // stat « Poisson » 🌊
    if (state.shield) {           // bouclier : absorbe la pénalité
      state.shield = false;
      updatePowerupHud();
      flash('Bouclier ! eau ignorée 🛡️');
    } else {
      state.strokes++; updateHud();
      send({ type: 'stroke', strokes: state.strokes });
      flash('Splash ! +1 coup');
    }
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
    state.bowlingActive = false;
    if (state.justShot) { state.justShot = false; onRest(); }
  }
}

function sink() {
  if (state.finished) return;
  state.finished = true;
  state.justShot = false;
  state.bowlingActive = false;
  sfx('sink');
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
  effects: new Map(),// id -> {frozenUntil, invertUntil} (affichage sur les fantômes)
  loadedHole: -1,
  loadedPhase: null,
  clockOffset: 0,
  lastPos: 0,
  // --- Parcours sélectionné (géométrie distribuée par le serveur) ---
  loadedCourseId: null,   // parcours dont la géométrie est chargée localement
  courseLoading: null,    // parcours en cours de fetch (anti double-fetch)
  courseReady: false,     // géométrie prête ? (sinon on n'exécute AUCUNE frame de jeu)
  selectedCourseId: 'builtin', // choix courant reflété du serveur
  levelList: [],          // métadonnées des niveaux (pour le sélecteur)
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

// --- Cosmétiques : couleur de balle + de traînée (persistées, publiées au serveur) ---
const ballColorInput = document.getElementById('ball-color');
const trailColorInput = document.getElementById('trail-color');
net.ballColor = localStorage.getItem('golf-ball') || '#ffffff';
net.trailColor = localStorage.getItem('golf-trail') || '#ffffff';
ballColorInput.value = net.ballColor;
trailColorInput.value = net.trailColor;
function sendSkin() { send({ type: 'setSkin', ballColor: net.ballColor, trailColor: net.trailColor }); }
ballColorInput.addEventListener('input', () => {
  net.ballColor = ballColorInput.value;
  localStorage.setItem('golf-ball', net.ballColor);
  sendSkin();
});
trailColorInput.addEventListener('input', () => {
  net.trailColor = trailColorInput.value;
  localStorage.setItem('golf-trail', net.trailColor);
  sendSkin();
});

// --- HUD des power-ups (effets actifs) ---
const powerupHud = document.getElementById('powerup-hud');
const powerupName = document.getElementById('powerup-name');
function updatePowerupHud() {
  if (!powerupHud) return;
  const bits = [];
  if (state.magnetUntil > serverNow()) bits.push('🧲');
  if (state.shield) bits.push('🛡️');
  if (state.mulligans > 0) bits.push(`↺×${state.mulligans}`);
  if (state.bowlingShots > 0) bits.push('🎳');
  if (state.wallCharges > 0) bits.push(`🧱×${state.wallCharges} (W)`);
  if (state.frozenUntil > serverNow()) bits.push('🧊');
  if (state.invertUntil > serverNow()) bits.push('💫');
  if (bits.length) { powerupName.textContent = bits.join(' '); powerupHud.classList.remove('hidden'); }
  else powerupHud.classList.add('hidden');
}

// --- Emotes (réactions au-dessus des balles, relayées à tous) ---
const EMOTES = ['😂', '😡', '👏', '💀', '🎉', '😱'];
const emoteBar = document.getElementById('emote-bar');
if (emoteBar) {
  emoteBar.innerHTML = EMOTES.map((em, i) =>
    `<button class="emote-btn" data-emote="${i}" title="Touche ${i + 1}">${em}</button>`).join('');
  emoteBar.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-emote]');
    if (b) sendEmote(+b.dataset.emote);
  });
}
let lastEmoteSent = 0;
function sendEmote(i) {
  const now = performance.now();
  if (now - lastEmoteSent < 600) return; // throttle local (le serveur limite aussi)
  lastEmoteSent = now;
  send({ type: 'emote', e: i });
}

// --- Bouton son 🔊/🔇 (l'état vit dans audio.js, persisté en localStorage) ---
const soundToggleBtn = document.getElementById('sound-toggle');
if (soundToggleBtn) {
  soundToggleBtn.textContent = sound.on ? '🔊' : '🔇';
  soundToggleBtn.addEventListener('click', () => {
    soundToggleBtn.textContent = toggleSound() ? '🔊' : '🔇';
  });
}

function send(obj) {
  if (net.connected && net.ws.readyState === 1) net.ws.send(JSON.stringify(obj));
}
function serverNow() { return Date.now() + net.clockOffset; }

// --- Effets offensifs relayés par le serveur (validés + horodatés par lui) ---
const BOMB_RADIUS = 130;
const BOMB_POWER = 12;

function markEffect(id, field, until) {
  const e = net.effects.get(id) || {};
  e[field] = until;
  net.effects.set(id, e);
}

function onEffect(m) {
  if (m.kind === 'bomb') {
    spawnRing(m.x, m.y, BOMB_RADIUS);
    spawnBurst(m.x, m.y, '#ffb347', 18);
    sfx('bomb');
    // chaque client pousse SA propre balle (physique client-autoritative)
    if (m.from !== net.id && net.game && net.game.phase === 'playing' && !state.finished &&
        state.frozenUntil <= serverNow()) {
      const b = state.ball;
      const d = Math.hypot(b.x - m.x, b.y - m.y);
      if (d < BOMB_RADIUS) {
        const f = (1 - d / BOMB_RADIUS) * BOMB_POWER;
        const nx = (b.x - m.x) / (d || 1), ny = (b.y - m.y) / (d || 1);
        b.vx += nx * f; b.vy += ny * f;
        const sp = Math.hypot(b.vx, b.vy);
        if (sp > MAX_BALL_SPEED) { b.vx = (b.vx / sp) * MAX_BALL_SPEED; b.vy = (b.vy / sp) * MAX_BALL_SPEED; }
        flash('💥 Soufflé par une bombe !');
      }
    }
  } else if (m.kind === 'freeze') {
    markEffect(m.target, 'frozenUntil', m.until);
    sfx('freeze');
    if (m.target === net.id) {
      state.frozenUntil = m.until;
      state.ball.vx = 0; state.ball.vy = 0;
      flash('🧊 Gelé quelques secondes !');
      updatePowerupHud();
    }
  } else if (m.kind === 'invert') {
    markEffect(m.target, 'invertUntil', m.until);
    sfx('invert');
    if (m.target === net.id) {
      state.invertUntil = m.until;
      flash('💫 Visée inversée !');
      updatePowerupHud();
    }
  } else if (m.kind === 'wall') {
    state.tempWalls.push({ x: m.x, y: m.y, w: m.w, h: m.h, until: m.until });
    spawnBurst(m.x + m.w / 2, m.y + m.h / 2, '#c98d4f', 10);
    sfx('wall');
  }
}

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
      sendSkin(); // publie mes couleurs de balle/traînée
    } else if (msg.type === 'gamestate') {
      onGameState(msg);
    } else if (msg.type === 'pos') {
      // on stocke aussi la vitesse pour extrapoler le fantôme (dead reckoning)
      const cur = net.positions.get(msg.id);
      if (cur) { cur.tx = msg.x; cur.ty = msg.y; cur.vx = msg.vx || 0; cur.vy = msg.vy || 0; }
      else net.positions.set(msg.id, { x: msg.x, y: msg.y, tx: msg.x, ty: msg.y, vx: msg.vx || 0, vy: msg.vy || 0 });
    } else if (msg.type === 'impulse') {
      // une autre balle m'a percuté : l'impulsion REMPLACE ma composante normale
      // (évite l'accumulation lors d'un léger chevauchement) — cf. collideBalls.
      // Gelé ❄ ou en plein coup de bowling 🎳 : on encaisse sans bouger.
      if (net.game && net.game.phase === 'playing' && !state.finished &&
          state.frozenUntil <= serverNow() && !state.bowlingActive) {
        sfx('collide');
        const b = state.ball;
        const ix = msg.ix || 0, iy = msg.iy || 0;
        const im = Math.hypot(ix, iy);
        if (im > 0) {
          const nx = ix / im, ny = iy / im;
          const vn = b.vx * nx + b.vy * ny;
          b.vx += (im - vn) * nx;
          b.vy += (im - vn) * ny;
        }
        const sp = Math.hypot(b.vx, b.vy);
        if (sp > MAX_BALL_SPEED) { b.vx = (b.vx / sp) * MAX_BALL_SPEED; b.vy = (b.vy / sp) * MAX_BALL_SPEED; }
      }
    } else if (msg.type === 'powerupTaken') {
      // arbitrage serveur : le bonus est pris (réapparaîtra à msg.until) ; si
      // c'est moi, j'applique l'effet du type TIRÉ PAR LE SERVEUR (mystère 🎁)
      if (msg.hole === state.hole) {
        state.takenPU.set(msg.id, msg.until || (serverNow() + 10000));
        if (msg.by === net.id && msg.kind) applyPowerup(msg.kind);
      }
    } else if (msg.type === 'effect') {
      onEffect(msg);
    } else if (msg.type === 'emote') {
      fx.emotes.push({ id: msg.id, e: msg.e | 0, born: performance.now() });
      sfx('emote');
    } else if (msg.type === 'suspect') {
      // anticheat serveur : l'action impossible d'un joueur est annoncée à tous
      flash(`🚨 ${msg.name} : ${msg.reason} !`);
      sfx('invert');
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

// --- Parcours remplaçable à l'exécution ---
// Le builtin (course.js) reste la référence par défaut ; on la capture AVANT
// toute réassignation de COURSE.
const BUILTIN_COURSE = COURSE;
function clampHole(i) { return Math.max(0, Math.min(i | 0, COURSE.length - 1)); }

// Garantit que la géométrie du parcours `courseId` est chargée localement.
// Tant qu'elle ne l'est pas, la boucle n'exécute AUCUNE frame de jeu (les
// lectures COURSE[state.hole] dans update/draw/collideWalls/sink ne sont pas
// gardées : un client jouant un parcours non chargé planterait chaque frame).
function ensureCourse(courseId) {
  const target = courseId || 'builtin';
  if (net.loadedCourseId === target) { net.courseReady = true; return; }
  if (net.courseLoading === target) return; // fetch déjà en cours
  net.courseReady = false;
  net.courseLoading = target;
  if (target === 'builtin') { applyCourse(BUILTIN_COURSE, target); return; }
  fetch('/api/levels/' + encodeURIComponent(target))
    .then((r) => { if (!r.ok) throw new Error('http ' + r.status); return r.json(); })
    .then((lv) => { if (net.courseLoading === target) applyCourse(lv && lv.holes, target); })
    .catch(() => { if (net.courseLoading === target) applyCourse(BUILTIN_COURSE, target); }); // repli : jamais bloqué
}
function applyCourse(holes, target) {
  COURSE = (Array.isArray(holes) && holes.length) ? holes : BUILTIN_COURSE;
  window.COURSE = COURSE;
  net.loadedCourseId = target; // marqué chargé même en repli -> pas de re-fetch en boucle
  net.courseLoading = null;
  net.courseReady = true;
  const g = net.game;
  const idx = g ? clampHole(g.hole) : 0;
  loadHole(idx);
  net.positions.clear();
  net.loadedHole = idx;
  net.loadedPhase = g ? g.phase : null;
}

function drawLoadingCourse() {
  ctx.fillStyle = '#123'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#7CFFA0'; ctx.font = 'bold 22px system-ui'; ctx.textAlign = 'center';
  ctx.fillText('⏳ Chargement du niveau…', W / 2, H / 2);
  ctx.textAlign = 'left';
}

function onGameState(g) {
  const prevPhase = net.game ? net.game.phase : null;
  net.game = g;
  net.clockOffset = g.now - Date.now();
  selectedTime = g.holeTimeMs;
  net.selectedCourseId = g.courseId; // reflète le choix serveur

  // liste autoritative des murs 🧱 actifs (remplace, gère l'arrivée en cours)
  if (Array.isArray(g.tempWalls)) state.tempWalls = g.tempWalls.slice();

  // rattrapage de mes effets subis (arrivée en cours de partie / reconnexion)
  const myP = g.players.find((p) => p.id === net.id);
  if (myP) {
    if ((myP.frozenUntil || 0) > state.frozenUntil) state.frozenUntil = myP.frozenUntil;
    if ((myP.invertUntil || 0) > state.invertUntil) state.invertUntil = myP.invertUntil;
  }

  // mode course : annonce mon rang d'arrivée sur ce trou (une seule fois)
  if (g.scoreMode === 'race' && g.phase === 'playing' && !state.raceFlashed &&
      Array.isArray(g.finishOrder)) {
    const rank = g.finishOrder.indexOf(net.id);
    if (rank !== -1) {
      state.raceFlashed = true;
      flash(rank === 0 ? '🏁 Arrivé 1ᵉʳ !' : `🏁 Arrivé ${rank + 1}ᵉ`);
    }
  }

  if (g.phase === 'results' && prevPhase !== 'results') sfx('win');

  ensureCourse(g.courseId); // (re)charge la géométrie si le parcours a changé

  // synchro du trou UNIQUEMENT si la bonne géométrie est prête
  if (net.courseReady && net.loadedCourseId === g.courseId) {
    if (g.phase === 'playing') {
      if (net.loadedPhase !== 'playing' || net.loadedHole !== g.hole) {
        loadHole(clampHole(g.hole));
        net.positions.clear();
      }
    } else {
      if (net.loadedHole !== g.hole) loadHole(clampHole(g.hole));
    }
    net.loadedPhase = g.phase;
    net.loadedHole = g.hole;
  }

  // power-ups momentanément pris sur le trou courant (autorité serveur : gère
  // les arrivées en cours de partie et les reconnexions)
  if (Array.isArray(g.takenPowerups)) {
    for (const t of g.takenPowerups) {
      if (t && typeof t === 'object') state.takenPU.set(t.id, t.until);
    }
  }

  renderBoard();
  renderOverlay();
}

// --- Tableau des scores ---
function me() { return net.game && net.game.players.find((p) => p.id === net.id); }
function isHost() { return net.game && net.game.hostId === net.id; }

// Comparateur de classement selon le mode : coups = croissant, course = décroissant.
function totalCmp(g) {
  return g && g.scoreMode === 'race'
    ? (a, b) => b.total - a.total || a.id - b.id
    : (a, b) => a.total - b.total || a.strokes - b.strokes;
}
function isRace() { return !!(net.game && net.game.scoreMode === 'race'); }

function renderBoard() {
  if (!net.game) { boardList.innerHTML = '<li class="muted">Hors ligne</li>'; return; }
  const playing = net.game.phase === 'playing';
  const race = isRace();
  const rows = net.game.players.map((p) => ({ ...p, me: p.id === net.id }));
  rows.sort(totalCmp(net.game));
  boardList.innerHTML = rows.map((r) =>
    `<li class="${r.me ? 'me' : ''}">
       <span class="dot" style="background:${r.color}"></span>
       <span class="pname">${esc(r.name)}${r.me ? ' (toi)' : ''}</span>
       <span class="pscore">${r.total}${race ? '<small> pts</small>' : ''}${playing ? ` <small>(${r.finished ? '✓' : r.strokes})</small>` : ''}</span>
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
  if (g.phase === 'lobby') {
    fetchLevels();          // rafraîchit la liste (throttlé) -> « ajout auto »
    maybeAnnounceBuiltin(g); // corrige le nb de trous affiché pour le builtin
    el.overlayCard.innerHTML = lobbyHTML(g);
  }
  else if (g.phase === 'intermission') el.overlayCard.innerHTML = intermissionHTML(g);
  else if (g.phase === 'results') el.overlayCard.innerHTML = resultsHTML(g);
}

// Liste des niveaux (pour le sélecteur). Throttle léger ; refetch forcé possible.
let levelsFetchedAt = 0;
function fetchLevels(force) {
  const now = performance.now();
  if (!force && now - levelsFetchedAt < 1500) return;
  levelsFetchedAt = now;
  fetch('/api/levels')
    .then((r) => r.json())
    .then((list) => {
      if (!Array.isArray(list)) return;
      net.levelList = list;
      if (net.game && net.game.phase === 'lobby') el.overlayCard.innerHTML = lobbyHTML(net.game);
    })
    .catch(() => {});
}

// En revenant sur l'onglet du jeu après avoir sauvegardé dans l'éditeur, on
// rafraîchit la liste des niveaux → le nouveau apparaît « automatiquement ».
window.addEventListener('focus', () => { if (net.game && net.game.phase === 'lobby') fetchLevels(true); });

// L'hôte annonce les pars du builtin pour que le nb de trous s'affiche (le
// serveur ne connaît pas la géométrie du builtin). Auto-limité : s'arrête dès
// que le serveur a le bon holeCount.
function maybeAnnounceBuiltin(g) {
  if (isHost() && g.courseId === 'builtin' && g.holeCount !== BUILTIN_COURSE.length) {
    send({ type: 'selectCourse', courseId: 'builtin', pars: BUILTIN_COURSE.map((c) => c.par) });
  }
}

function playersListHTML(g, withReady) {
  return '<ul class="lobby-players">' + g.players.map((p) => {
    const tags = [];
    if (p.career && p.career.wins > 0) tags.push(`<span class="career" title="${p.career.wins} victoire(s) en ${p.career.games} partie(s)">🏆${p.career.wins}</span>`);
    if (p.id === g.hostId) tags.push('👑');
    if (withReady) tags.push(p.ready ? '<span class="rd ok">prêt</span>' : '<span class="rd">…</span>');
    return `<li><span class="dot" style="background:${p.color}"></span>
      <span class="pname">${esc(p.name)}${p.id === net.id ? ' (toi)' : ''}</span>
      <span class="tags">${tags.join(' ')}</span></li>`;
  }).join('') + '</ul>';
}

function courseSelectorHTML(g, host) {
  const opts = [`<option value="builtin" ${g.courseId === 'builtin' ? 'selected' : ''}>Parcours classique (${BUILTIN_COURSE.length} trous)</option>`];
  for (const l of net.levelList) {
    opts.push(`<option value="${esc(l.id)}" ${g.courseId === l.id ? 'selected' : ''}>${esc(l.name)} — ${esc(l.author)} (${l.holeCount}t)</option>`);
  }
  // le parcours courant peut ne pas encore être dans la liste fetchée
  if (g.courseId !== 'builtin' && !net.levelList.some((l) => l.id === g.courseId)) {
    opts.push(`<option value="${esc(g.courseId)}" selected>${esc(g.courseName || 'Niveau')}</option>`);
  }
  return `
    <div class="lobby-course">
      <label>Parcours <select id="course-select" ${host ? '' : 'disabled'}>${opts.join('')}</select></label>
      <button class="mini-btn" data-action="refresh-levels" title="Rafraîchir la liste">↻</button>
      <button class="mini-btn" data-action="editor" title="Créer / éditer un niveau">✏️ Éditeur</button>
    </div>`;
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
  const scoreBtns = `
    <button class="time-btn ${g.scoreMode !== 'race' ? 'sel' : ''}" data-action="scoremode" data-sm="strokes" ${host ? '' : 'disabled'} title="Classique : le moins de coups gagne">🎯 Coups</button>
    <button class="time-btn ${g.scoreMode === 'race' ? 'sel' : ''}" data-action="scoremode" data-sm="race" ${host ? '' : 'disabled'} title="Course : des points selon l'ordre d'arrivée (1er = ${Math.max(2, g.players.length)} pts), les coups ne comptent pas">🏁 Course</button>`;
  return `
    <h2>⛳ Salon</h2>
    ${playersListHTML(g, true)}
    ${courseSelectorHTML(g, host)}
    <div class="lobby-time">Temps / trou : <div class="time-row">${timeBtns}</div></div>
    <div class="lobby-time">Mode de jeu : <div class="time-row">${modeBtns}</div></div>
    <div class="lobby-time">Score : <div class="time-row">${scoreBtns}</div></div>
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
  const race = g.scoreMode === 'race';
  const sorted = [...g.players].sort(totalCmp(g));
  const winner = sorted[0];
  const trophies = (g.trophies || []).map((t) =>
    `<span class="trophy" title="${esc(t.label)}">${t.emoji} <b>${esc(t.label)}</b> : ${esc(t.name)} (${t.v})</span>`).join('');
  const careers = g.players
    .filter((p) => p.career && p.career.wins > 0)
    .sort((a, b) => b.career.wins - a.career.wins)
    .map((p) => `${esc(p.name)} 🏆${p.career.wins}`).join(' · ');
  return `
    <h2>🏆 Résultats</h2>
    ${winner ? `<p class="winner">Vainqueur : <b style="color:${winner.color}">${esc(winner.name)}</b> (${winner.total}${race ? ' pts' : ''})</p>` : ''}
    ${trophies ? `<div class="trophies">${trophies}</div>` : ''}
    ${scorecardHTML(g)}
    ${careers ? `<p class="muted small">Palmarès : ${careers}</p>` : ''}
    ${isHost() ? '<button data-action="restart" class="primary">Rejouer</button>'
               : '<p class="muted">En attente de l\'hôte…</p>'}`;
}

function standingsHTML(g) {
  const sorted = [...g.players].sort(totalCmp(g));
  return '<ol class="standings">' + sorted.map((p) =>
    `<li><span class="dot" style="background:${p.color}"></span>
      <span class="pname">${esc(p.name)}${p.id === net.id ? ' (toi)' : ''}</span>
      <span class="pscore">${p.total}${g.scoreMode === 'race' ? ' pts' : ''}</span></li>`).join('') + '</ol>';
}

// Carte de score détaillée trou par trou. En mode course, les cases sont des
// POINTS (ordre d'arrivée) : la ligne « Par » n'a pas de sens, on ne l'affiche pas.
function scorecardHTML(g) {
  const race = g.scoreMode === 'race';
  const n = g.holeCount;
  const pars = g.pars || [];
  const sorted = [...g.players].sort(totalCmp(g));
  let head = '<th></th><th class="namecol">Joueur</th>';
  for (let i = 0; i < n; i++) head += `<th>${i + 1}</th>`;
  head += `<th class="tot">${race ? 'Pts' : 'Tot'}</th>`;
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
    <thead><tr>${head}</tr>${race ? '' : `<tr class="parrow">${parRow}</tr>`}</thead>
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
  else if (a === 'scoremode') { send({ type: 'config', scoreMode: btn.dataset.sm }); }
  else if (a === 'restart') send({ type: 'restart' });
  else if (a === 'editor') window.open('editor.html', '_blank');
  else if (a === 'refresh-levels') fetchLevels(true);
});

// Le sélecteur de parcours émet un 'change' (pas un 'click')
el.overlayCard.addEventListener('change', (e) => {
  if (e.target.id !== 'course-select') return;
  const cid = e.target.value;
  net.selectedCourseId = cid;
  if (cid === 'builtin') send({ type: 'selectCourse', courseId: 'builtin', pars: BUILTIN_COURSE.map((c) => c.par) });
  else send({ type: 'selectCourse', courseId: cid });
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
function updateGhosts() {
  for (const p of net.positions.values()) {
    // dead reckoning : on avance la cible avec la dernière vitesse connue,
    // amortie par la friction, puis on lisse la position rendue vers elle.
    // À chaque message 'pos', tx/ty et vx/vy sont resynchronisés sur le réel.
    p.tx += (p.vx || 0); p.ty += (p.vy || 0);
    p.vx = (p.vx || 0) * FRICTION; p.vy = (p.vy || 0) * FRICTION;
    p.x += (p.tx - p.x) * GHOST_LERP;
    p.y += (p.ty - p.y) * GHOST_LERP;
  }
}

function drawFx() {
  // traînée (couleur cosmétique)
  const trailCol = net.trailColor || '#ffffff';
  for (const t of fx.trail) {
    ctx.globalAlpha = t.life * 0.35;
    ctx.fillStyle = trailCol;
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

// drawBoosters/drawMovers/drawIce/drawWind/drawBumpers/drawGates/drawPortals/
// drawPowerups : voir render.js (via drawHoleScene).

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
  roundRect(ctx, W / 2 - w / 2, 12, w, 30, 8); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.fillText(label, W / 2, 32);
  ctx.textAlign = 'left';
  ctx.restore();
}

// Effet subi par un joueur (fusion gamestate serveur + messages 'effect')
function effectActive(id, p, field) {
  const e = net.effects.get(id);
  const until = Math.max((e && e[field]) || 0, (p && p[field]) || 0);
  return until > serverNow();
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
    ctx.fillStyle = p.ballColor || p.color;
    ctx.beginPath(); ctx.arc(pos.x, pos.y, BALL_R, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.4)'; ctx.lineWidth = 2; ctx.stroke();
    ctx.globalAlpha = 1; ctx.fillStyle = '#fff';
    ctx.font = 'bold 11px system-ui'; ctx.textAlign = 'center';
    ctx.fillText(p.name || '?', pos.x, pos.y - BALL_R - 5);
    // badge des effets subis (gel / inversion)
    if (effectActive(id, p, 'frozenUntil')) {
      ctx.strokeStyle = '#7fd7ff'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(pos.x, pos.y, BALL_R + 3, 0, Math.PI * 2); ctx.stroke();
      ctx.font = '13px system-ui'; ctx.fillText('❄', pos.x + BALL_R + 8, pos.y - 4);
    }
    if (effectActive(id, p, 'invertUntil')) {
      ctx.font = '13px system-ui'; ctx.fillText('💫', pos.x - BALL_R - 8, pos.y - 4);
    }
    ctx.textAlign = 'left';
    ctx.restore();
  }
}

// Murs 🧱 temporaires : posés par power-up, expirent (fondu sur la fin de vie)
function drawTempWalls() {
  const now = serverNow();
  for (const w of activeTempWalls()) {
    const rem = w.until - now;
    ctx.save();
    ctx.globalAlpha = rem < 3000 ? Math.max(0.25, rem / 3000) : 1;
    ctx.fillStyle = '#8a5a2b';
    roundRect(ctx, w.x, w.y, w.w, w.h, 4); ctx.fill();
    ctx.strokeStyle = 'rgba(255,220,150,0.8)'; ctx.lineWidth = 2; ctx.setLineDash([5, 4]);
    roundRect(ctx, w.x, w.y, w.w, w.h, 4); ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }
}

// Ondes de choc (bombe 💣)
function drawRings() {
  for (const r of fx.rings) {
    ctx.save();
    ctx.globalAlpha = Math.max(0, r.life) * 0.8;
    ctx.strokeStyle = r.color; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
  }
}

// Emotes flottantes au-dessus des balles (2,2 s, montent et s'estompent)
function drawEmotes() {
  const now = performance.now();
  for (const em of fx.emotes) {
    const age = (now - em.born) / 2200; // 0..1
    let x, y;
    if (em.id === net.id) { x = state.ball.x; y = state.ball.y; }
    else {
      const pos = net.positions.get(em.id);
      if (pos) { x = pos.x; y = pos.y; }
      else { x = W / 2; y = 70; } // joueur sans position connue (salon…)
    }
    ctx.save();
    ctx.globalAlpha = age < 0.7 ? 1 : Math.max(0, 1 - (age - 0.7) / 0.3);
    ctx.font = '26px system-ui'; ctx.textAlign = 'center';
    ctx.fillText(EMOTES[em.e] || '❓', x, y - BALL_R - 14 - age * 34);
    ctx.textAlign = 'left';
    ctx.restore();
  }
}

// Aperçu du mur 🧱 en cours de placement (suit la souris, R pour pivoter)
function drawWallPreview() {
  if (!state.placingWall || state.wallCharges <= 0) return;
  const r = tempWallRect(lastMouse.x, lastMouse.y);
  ctx.save();
  ctx.globalAlpha = 0.55;
  ctx.fillStyle = '#8a5a2b';
  roundRect(ctx, r.x, r.y, r.w, r.h, 4); ctx.fill();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = '#ffe14d'; ctx.lineWidth = 2; ctx.setLineDash([5, 4]);
  roundRect(ctx, r.x, r.y, r.w, r.h, 4); ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = '#fff'; ctx.font = 'bold 12px system-ui'; ctx.textAlign = 'center';
  ctx.fillText('clic : poser · R : pivoter', r.x + r.w / 2, r.y - 8);
  ctx.textAlign = 'left';
  ctx.restore();
}

function draw() {
  const h = COURSE[state.hole];

  // scène statique (partagée avec l'éditeur) : fond + tous les obstacles + trou
  drawHoleScene(ctx, h, serverNow() / 1000, { takenPU: takenPUSet() });
  drawTempWalls();

  if (state.aiming) {
    const b = state.ball;
    // Aperçu VOLONTAIREMENT non inversé sous l'effet 💫 : la flèche montre où
    // tu vises, la balle partira à l'opposé (endAim passe par aimDelta) — c'est
    // toute la blague ; à toi de compenser de tête.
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
  ctx.fillStyle = net.ballColor || '#ffffff';
  ctx.beginPath(); ctx.arc(b.x, b.y, BALL_R, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  ctx.fillStyle = 'rgba(0,0,0,0.12)';
  ctx.beginPath(); ctx.arc(b.x - 2, b.y - 2, BALL_R - 3, 0, Math.PI * 2); ctx.fill();

  // état de MA balle : coup de bowling 🎳 / gelée 🧊 / visée inversée 💫
  if (state.bowlingActive || state.bowlingShots > 0) {
    ctx.strokeStyle = '#a98fff'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(b.x, b.y, BALL_R + 4, 0, Math.PI * 2); ctx.stroke();
  }
  if (state.frozenUntil > serverNow()) {
    ctx.save();
    ctx.globalAlpha = 0.55; ctx.fillStyle = '#aee6ff';
    ctx.beginPath(); ctx.arc(b.x, b.y, BALL_R + 3, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = 1; ctx.fillStyle = '#fff';
    ctx.font = '14px system-ui'; ctx.textAlign = 'center';
    ctx.fillText('🧊', b.x, b.y - BALL_R - 8);
    ctx.textAlign = 'left';
    ctx.restore();
  } else if (state.invertUntil > serverNow()) {
    ctx.font = '14px system-ui'; ctx.textAlign = 'center'; ctx.fillStyle = '#fff';
    ctx.fillText('💫', b.x, b.y - BALL_R - 8);
    ctx.textAlign = 'left';
  }

  drawRings();
  drawEmotes();
  drawWallPreview();
  drawTurnBanner();

  if (flashMsg && performance.now() < flashUntil) {
    ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.font = 'bold 26px system-ui'; ctx.textAlign = 'center';
    ctx.fillText(flashMsg, W / 2 + 2, 82);
    ctx.fillStyle = '#fff'; ctx.fillText(flashMsg, W / 2, 80);
    ctx.textAlign = 'left';
  }
}

function loop() {
  const g = net.game;
  // Tant que la géométrie du parcours sélectionné n'est pas chargée : écran de
  // chargement, AUCUNE frame de jeu (évite le crash COURSE[state.hole]).
  const notReady = g && (!net.courseReady || net.loadedCourseId !== g.courseId);
  if (notReady) {
    drawLoadingCourse();
  } else {
    update();
    updateGhosts();
    updateFx();
    draw();
  }
  updateClocks();
  updatePowerupHud();
  // diffuse ma position ET ma vitesse pendant le jeu (~12/s) pour le dead reckoning
  if (!notReady && g && g.phase === 'playing' && !state.finished) {
    const now = performance.now();
    if (now - net.lastPos > 80) {
      net.lastPos = now;
      send({ type: 'pos',
        x: Math.round(state.ball.x), y: Math.round(state.ball.y),
        vx: Math.round(state.ball.vx * 10) / 10, vy: Math.round(state.ball.vy * 10) / 10 });
    }
  }
  requestAnimationFrame(loop);
}

loadHole(0);
connect();
loop();

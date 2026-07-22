// Serveur HTTP statique + hub WebSocket pour le jeu de golf (zéro dépendance)
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const ROOT = path.join(__dirname, 'public');
const LEVELS_FILE = path.join(__dirname, 'levels.json');
const STATS_FILE = path.join(__dirname, 'stats.json');

// ---- Stockage des niveaux (base de données fichier, zéro dépendance) ----
const CANVAS_W = 800, CANVAS_H = 560; // dimensions du terrain (cf. canvas)
const MAX_BODY = 512 * 1024;          // taille max d'un POST de niveau
const MAX_HOLES = 50, MAX_OBJS = 40;  // plafonds anti-abus
const levels = new Map();             // id -> { id, name, author, createdAt, holes: [...] }

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

// ---------- Serveur HTTP statique ----------
const server = http.createServer((req, res) => {
  let urlPath = decodeURIComponent(req.url.split('?')[0]);
  if (urlPath === '/') urlPath = '/index.html';

  // Routes API (niveaux) — AVANT le service de fichiers statiques
  if (urlPath.startsWith('/api/')) { handleApi(req, res, urlPath); return; }

  const filePath = path.join(ROOT, path.normalize(urlPath));
  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404 - Introuvable');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    res.end(data);
  });
});

// ================== WebSocket (implémentation minimale) ==================
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const COLORS = ['#ff5d5d', '#ffd23f', '#3fa7ff', '#b06bff', '#ff8c42', '#46e8a0', '#ff6fd8'];

let nextId = 1;
const clients = new Map(); // id -> { socket, id, name, color, x, y, strokes, finished, total, ready }

// ---- État de partie autoritatif ----
const HOLE_TIME_DEFAULT = 60000; // chrono par trou (ms)
const INTERMISSION_MS = 6000;    // pause entre les trous
const DNF_PENALTY = 2;           // coups ajoutés au par si trou non terminé
const TURN_TIME = 30000;         // temps max d'un tour (mode tour par tour)

const game = {
  phase: 'lobby',        // 'lobby' | 'playing' | 'intermission' | 'results'
  hole: 0,
  holeCount: 3,
  pars: [3, 3, 3],
  holeTimeMs: HOLE_TIME_DEFAULT,
  holeEndsAt: 0,
  intermissionEndsAt: 0,
  timer: null,
  turnMode: false,       // tour par tour activé ?
  activeId: null,        // joueur dont c'est le tour (null = simultané)
  turnTimer: null,
  powerupsTaken: new Map(), // id -> horodatage de réapparition (bonus respawnent)
  courseId: 'builtin',   // niveau sélectionné ('builtin' = parcours par défaut client)
  courseName: 'Parcours classique',
  scoreMode: 'strokes',  // 'strokes' (moins de coups) | 'race' (points à l'arrivée)
  finishOrder: [],       // ids dans l'ordre d'arrivée sur le trou courant
  tempWalls: [],         // murs temporaires posés (power-up 🧱) : {x,y,w,h,until}
  trophies: [],          // titres de fin de partie (calculés aux résultats)
};

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const HEX = /^#[0-9a-fA-F]{6}$/;
const safeColor = (c, fallback) => (typeof c === 'string' && HEX.test(c) ? c : fallback);

// ==================== API des niveaux (BDD fichier) ====================
function loadLevels() {
  try {
    const arr = JSON.parse(fs.readFileSync(LEVELS_FILE, 'utf8'));
    if (Array.isArray(arr)) for (const lv of arr) if (lv && lv.id) levels.set(lv.id, lv);
    console.log(`   ${levels.size} niveau(x) chargé(s) depuis levels.json`);
  } catch { /* fichier absent/corrompu -> base vide */ }
}

function saveLevels() {
  const tmp = LEVELS_FILE + '.tmp';
  try { // écriture atomique : fichier temporaire puis rename
    fs.writeFileSync(tmp, JSON.stringify([...levels.values()]));
    fs.renameSync(tmp, LEVELS_FILE);
  } catch (e) { console.error('Sauvegarde niveaux échouée:', e.message); }
}

function listLevels() {
  return [...levels.values()].map((lv) => ({
    id: lv.id, name: lv.name, author: lv.author,
    holeCount: lv.holes.length, createdAt: lv.createdAt,
  }));
}

// ==================== Stats persistantes (par IP LAN) ====================
// Identité = IP du joueur (fixe sur le LAN des joueurs). Deux onglets sur la
// même machine partagent donc leurs stats ; pour les distinguer (ou pour les
// tests), on peut se connecter avec  ws://…/?statskey=xxx  (accepté uniquement
// depuis localhost).
const stats = new Map(); // clé -> { name, games, wins, holesInOne, water, collisions, effects, lastSeen }

function loadStats() {
  try {
    const obj = JSON.parse(fs.readFileSync(STATS_FILE, 'utf8'));
    if (obj && typeof obj === 'object') for (const [k, v] of Object.entries(obj)) stats.set(k, v);
  } catch { /* fichier absent/corrompu -> base vide */ }
}

function saveStats() {
  const tmp = STATS_FILE + '.tmp';
  try { // écriture atomique, comme levels.json
    fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(stats)));
    fs.renameSync(tmp, STATS_FILE);
  } catch (e) { console.error('Sauvegarde stats échouée:', e.message); }
}

// Normalise l'adresse IP (IPv4-mappée, loopback IPv6) en clé stable.
function statsKey(req, socket) {
  let ip = String(socket.remoteAddress || '').replace(/^::ffff:/, '');
  if (ip === '::1') ip = '127.0.0.1';
  // hook local : ?statskey=xxx pour distinguer 2 onglets / injecter en test
  if (ip === '127.0.0.1' && req && req.url) {
    const m = req.url.match(/[?&]statskey=([^&]+)/);
    if (m) ip = decodeURIComponent(m[1]).slice(0, 45);
  }
  return ip || 'inconnu';
}

function career(key) {
  let c = stats.get(key);
  if (!c) {
    c = { name: '', games: 0, wins: 0, holesInOne: 0, water: 0, collisions: 0, effects: 0, lastSeen: 0 };
    stats.set(key, c);
  }
  return c;
}

const freshGameStats = () => ({ holesInOne: 0, water: 0, collisions: 0, effects: 0, suspect: 0 });

// Fusionne les stats de la partie dans le palmarès + calcule les trophées.
// Ne compte que les vraies parties (≥ 2 joueurs) : le solo n'inflate rien.
function finalizeStats() {
  const players = [...clients.values()];
  game.trophies = computeTrophies(players);
  if (players.length < 2) return;
  const race = game.scoreMode === 'race';
  const best = race
    ? Math.max(...players.map((p) => p.total))
    : Math.min(...players.map((p) => p.total));
  for (const c of players) {
    const ca = c.careerRef;
    if (!ca) continue;
    ca.name = c.name;
    ca.lastSeen = Date.now();
    ca.games++;
    if (c.total === best) ca.wins++; // égalité -> tous vainqueurs
    ca.holesInOne += c.gameStats.holesInOne;
    ca.water += c.gameStats.water;
    ca.collisions += c.gameStats.collisions;
    ca.effects += c.gameStats.effects;
    ca.suspect = (ca.suspect || 0) + c.gameStats.suspect; // le casier suit 🤡
  }
  saveStats();
}

function computeTrophies(players) {
  const out = [];
  const top = (field, emoji, label) => {
    let best = null;
    for (const c of players) {
      const v = c.gameStats ? c.gameStats[field] : 0;
      if (v > 0 && (!best || v > best.v)) best = { v, name: c.name, color: c.color };
    }
    if (best) out.push({ emoji, label, name: best.name, color: best.color, v: best.v });
  };
  top('holesInOne', '🎯', 'Sniper');
  top('water', '🌊', 'Poisson');
  top('collisions', '🥊', 'Brute');
  top('effects', '😈', 'Vilain');
  top('suspect', '🤡', 'Tricheur'); // la honte publique, très efficace entre collègues
  return out;
}

// ---- Power-ups offensifs : durées des effets (autorité serveur) ----
const EFFECT_MS = { freeze: 4000, invert: 8000, wall: 15000 };
const MAX_TEMP_WALLS = 8;
const activeTempWalls = () => (game.tempWalls = game.tempWalls.filter((w) => w.until > Date.now()));

// ---- Bonus mystère 🎁 : le TYPE est tiré au hasard par le serveur au moment
// du ramassage (même surprise pour tout le monde), puis le jeton réapparaît.
const PU_RESPAWN_MS = 10000;
const PU_POOL = ['magnet', 'shield', 'speed', 'mulligan',
  'bowling', 'freeze', 'bomb', 'invert', 'wall'];
// Hook de test (sondes) : GOLF_TEST_DETERMINISTIC=1 -> tirage cyclique prévisible.
const TEST_MODE = !!process.env.GOLF_TEST_DETERMINISTIC;
let puRollIdx = 0;
const rollPowerup = () => TEST_MODE
  ? PU_POOL[puRollIdx++ % PU_POOL.length]
  : PU_POOL[Math.floor(Math.random() * PU_POOL.length)];

// ==================== Anticheat niveau 1 (serveur arbitre) ====================
// Le jeu reste client-autoritatif ; on rend simplement les états IMPOSSIBLES
// détectables : téléportation, score sous-déclaré, impulsion démesurée, bonus
// ramassé de loin, effet utilisé sans avoir tiré le bonus. Les coups suspects
// ne bloquent pas la partie (pas de faux positif rageant) : ils sont annoncés
// à tous (🚨) et valent le trophée 🤡 Tricheur. Limite assumée : un client qui
// sous-déclare ses 'stroke' EN DIRECT ou un aimbot restent indétectables sans
// physique serveur (niveau 2).

// Géométrie du parcours builtin : course.js est un fichier de données pur, on
// l'évalue côté serveur pour connaître trous/portails/bonus (comme les clients).
let BUILTIN_HOLES = null;
try {
  const src = fs.readFileSync(path.join(ROOT, 'course.js'), 'utf8');
  BUILTIN_HOLES = new Function(src + '\n;return COURSE;')();
  if (!Array.isArray(BUILTIN_HOLES) || !BUILTIN_HOLES.length) BUILTIN_HOLES = null;
} catch (e) { console.error('course.js illisible (vérifs géométriques désactivées):', e.message); }

// Géométrie du trou en cours (builtin ou niveau custom) ; null = pas de verdict.
function holeGeom() {
  const holes = game.courseId === 'builtin'
    ? BUILTIN_HOLES
    : (levels.get(game.courseId) || {}).holes;
  return (holes && holes[game.hole]) || null;
}
// Dimensions du monde du trou en cours (pour clamper bombes/murs posés).
function worldDims() {
  const g = holeGeom();
  const w = g && g.world;
  return { w: (w && w.w) || CANVAS_W, h: (w && w.h) || CANVAS_H };
}

const MAX_IMPULSE = 26;        // vitesse max légitime d'une balle (~MAX_BALL_SPEED client)
const GEOM_TOLERANCE = 160;    // marge généreuse : pos relayée toutes les ~80 ms
const TELEPORT_MIN = 160;      // déplacement minimal pour envisager une téléportation

function suspect(c, reason) {
  if (c.gameStats) c.gameStats.suspect = (c.gameStats.suspect || 0) + 1;
  const now = Date.now();
  if (now - (c.lastSuspectAt || 0) > 3000) { // pas de spam d'alertes
    c.lastSuspectAt = now;
    broadcast({ type: 'suspect', id: c.id, name: c.name, reason });
  }
}

// Un grand saut de position est-il légitime ? (portail, retour à l'eau,
// début de trou, souffle de bombe — ou géométrie inconnue : pas de verdict)
function legitJump(c, nx, ny, now) {
  if (now - (game.holeStartAt || 0) < 2500) return true;
  if (now - (game.lastBombAt || 0) < 2000) return true;
  const geom = holeGeom();
  if (!geom) return true;
  if (geom.start && Math.hypot(nx - geom.start.x, ny - geom.start.y) < 60) return true; // plouf/reset
  for (const p of (geom.portals || [])) {
    const r = (p.r || 22) + 100;
    if (Math.hypot(c.x - p.ax, c.y - p.ay) < r || Math.hypot(c.x - p.bx, c.y - p.by) < r ||
        Math.hypot(nx - p.ax, ny - p.ay) < r || Math.hypot(nx - p.bx, ny - p.by) < r) return true;
  }
  return false;
}
// jetons actuellement « pris » (en attente de réapparition)
function takenPowerupsMsg() {
  const now = Date.now();
  const out = [];
  for (const [pid, until] of game.powerupsTaken) if (until > now) out.push({ id: pid, until });
  return out;
}

// --- Validation stricte : on REJETTE (throw 400) ; les clients simulent cette
// géométrie, donc un champ manquant crasherait tout le monde. ---
function fail(msg) { const e = new Error(msg); e.status = 400; throw e; }
function optNum(v, lo, hi, def) {
  const n = Number(v);
  return Number.isFinite(n) ? clamp(n, lo, hi) : def;
}
function arr(v) { return Array.isArray(v) ? v.slice(0, MAX_OBJS) : []; }
const GATE_DIRS = new Set(['up', 'down', 'left', 'right']);
const MAX_WORLD_W = 3200, MAX_WORLD_H = 2240; // plafond des grands terrains

function buildHole(h, i) {
  if (!h || typeof h !== 'object') fail(`trou ${i + 1} invalide`);
  const par = Number(h.par);
  if (!Number.isInteger(par) || par < 1 || par > 12) fail(`trou ${i + 1} : par invalide (1..12)`);

  // Dimensions du MONDE de ce trou (défaut 800×560, bornées) — toutes les
  // coordonnées ci-dessous sont validées/clampées par rapport à CE monde,
  // pas au canvas : un grand terrain garde ses objets au-delà de 800 px.
  const ww = optNum(h.world && h.world.w, CANVAS_W, MAX_WORLD_W, CANVAS_W);
  const wh = optNum(h.world && h.world.h, CANVAS_H, MAX_WORLD_H, CANVAS_H);
  const reqW = (v, hi, name) => {
    const n = Number(v);
    if (!Number.isFinite(n)) fail(`${name} invalide`);
    return clamp(n, 0, hi);
  };
  const pointW = (o, name) => {
    if (!o || typeof o !== 'object') fail(`${name} manquant`);
    return { x: reqW(o.x, ww, `${name}.x`), y: reqW(o.y, wh, `${name}.y`) };
  };
  const rectW = (o) => ({
    x: optNum(o && o.x, 0, ww, 0), y: optNum(o && o.y, 0, wh, 0),
    w: optNum(o && o.w, 1, ww, 10), h: optNum(o && o.h, 1, wh, 10),
  });
  const rects = (v) => arr(v).map(rectW);
  const forceZone = (o) => ({ ...rectW(o), ax: optNum(o && o.ax, -2, 2, 0), ay: optNum(o && o.ay, -2, 2, 0) });

  const out = {
    par,
    start: pointW(h.start, `trou ${i + 1} départ`),
    hole: pointW(h.hole, `trou ${i + 1} trou`),
  };
  if (ww !== CANVAS_W || wh !== CANVAS_H) out.world = { w: ww, h: wh };
  if (h.walls) out.walls = rects(h.walls);
  if (h.sand) out.sand = rects(h.sand);
  if (h.ice) out.ice = rects(h.ice);
  if (h.water) out.water = rects(h.water);
  if (h.ramps) out.ramps = rects(h.ramps);          // tremplins 🛫 (saut)
  if (h.boosters) out.boosters = arr(h.boosters).map(forceZone);
  if (h.wind) out.wind = arr(h.wind).map(forceZone);
  if (h.slopes) out.slopes = arr(h.slopes).map(forceZone); // pentes ⛰
  if (h.bumpers) out.bumpers = arr(h.bumpers).map((o) => ({ x: reqW(o && o.x, ww, 'bumper.x'), y: reqW(o && o.y, wh, 'bumper.y'), r: optNum(o && o.r, 8, 60, 26) }));
  if (h.gates) out.gates = arr(h.gates).map((o) => {
    if (!GATE_DIRS.has(o && o.dir)) fail('gate.dir invalide');
    return { ...rectW(o), dir: o.dir };
  });
  if (h.portals) out.portals = arr(h.portals).map((o) => ({
    ax: reqW(o && o.ax, ww, 'portal.ax'), ay: reqW(o && o.ay, wh, 'portal.ay'),
    bx: reqW(o && o.bx, ww, 'portal.bx'), by: reqW(o && o.by, wh, 'portal.by'),
    r: optNum(o && o.r, 8, 60, 22),
  }));
  if (h.movers) out.movers = arr(h.movers).map((o) => {
    if (o && o.axis !== 'x' && o.axis !== 'y') fail('mover.axis invalide');
    return { ...rectW(o), axis: o.axis, range: optNum(o.range, 0, ww, 100), period: optNum(o.period, 0.5, 20, 3), phase: optNum(o.phase, -100, 100, 0) };
  });
  if (h.mills) out.mills = arr(h.mills).map((o) => ({ // moulins 🎡
    x: reqW(o && o.x, ww, 'mill.x'), y: reqW(o && o.y, wh, 'mill.y'),
    r: optNum(o && o.r, 30, 140, 70), period: optNum(o && o.period, 1, 20, 6),
    blades: clamp(((o && o.blades) | 0) || 4, 2, 4), phase: optNum(o && o.phase, -100, 100, 0),
  }));
  // bonus mystère : seule la POSITION compte (le type est tiré au ramassage) ;
  // un éventuel champ `kind` d'anciens niveaux est simplement ignoré.
  if (h.powerups) out.powerups = arr(h.powerups).map((o, k) => {
    if (!o || typeof o !== 'object') fail('powerup invalide');
    return { id: k, x: reqW(o.x, ww, 'powerup.x'), y: reqW(o.y, wh, 'powerup.y') };
  });
  return out;
}

function buildLevel(body) {
  if (!body || typeof body !== 'object') fail('corps invalide');
  const name = String(body.name || '').trim().slice(0, 40);
  if (!name) fail('nom requis');
  const author = String(body.author || '').trim().slice(0, 16) || 'Anonyme';
  if (!Array.isArray(body.holes) || body.holes.length < 1) fail('au moins un trou requis');
  if (body.holes.length > MAX_HOLES) fail(`maximum ${MAX_HOLES} trous`);
  const holes = body.holes.map(buildHole);
  return { name, author, holes };
}

function sendJson(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

function readJsonBody(req, cap, cb) {
  let size = 0, done = false;
  const chunks = [];
  const finish = (err, val) => { if (!done) { done = true; cb(err, val); } };
  req.on('data', (c) => {
    size += c.length;
    if (size > cap) { finish(new Error('corps trop volumineux')); req.destroy(); return; }
    chunks.push(c);
  });
  req.on('end', () => {
    try { finish(null, JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
    catch { finish(new Error('JSON invalide')); }
  });
  req.on('error', () => finish(new Error('erreur de lecture')));
}

function handleApi(req, res, urlPath) {
  const m = urlPath.match(/^\/api\/levels(?:\/([^/]+))?$/);
  if (!m) { sendJson(res, 404, { error: 'route inconnue' }); return; }
  const id = m[1];
  if (req.method === 'GET' && !id) { sendJson(res, 200, listLevels()); return; }
  if (req.method === 'GET' && id) {
    const lv = levels.get(id);
    sendJson(res, lv ? 200 : 404, lv || { error: 'niveau introuvable' });
    return;
  }
  if (req.method === 'POST' && !id) {
    readJsonBody(req, MAX_BODY, (err, body) => {
      if (err) { sendJson(res, 400, { error: err.message }); return; }
      let level;
      try { level = buildLevel(body); }
      catch (e) { sendJson(res, e.status || 500, { error: e.message }); return; }
      level.id = crypto.randomUUID();
      level.createdAt = Date.now();
      levels.set(level.id, level);
      saveLevels();
      sendJson(res, 200, { id: level.id, name: level.name });
    });
    return;
  }
  sendJson(res, 405, { error: 'méthode non permise' });
}

function hostId() {
  let m = Infinity;
  for (const id of clients.keys()) if (id < m) m = id;
  return m === Infinity ? null : m;
}

function gameStateMsg() {
  return {
    type: 'gamestate',
    now: Date.now(),
    phase: game.phase,
    hole: game.hole,
    holeCount: game.holeCount,
    holeTimeMs: game.holeTimeMs,
    holeEndsAt: game.holeEndsAt,
    intermissionEndsAt: game.intermissionEndsAt,
    hostId: hostId(),
    pars: game.pars,
    turnMode: game.turnMode,
    activeId: game.activeId,
    courseId: game.courseId,
    courseName: game.courseName,
    takenPowerups: takenPowerupsMsg(), // [{id, until}] : pris, réapparaît à `until`
    scoreMode: game.scoreMode,
    finishOrder: game.finishOrder,
    tempWalls: activeTempWalls(),
    trophies: game.trophies,
    players: [...clients.values()].map((c) => ({
      id: c.id, name: c.name, color: c.color, ready: c.ready,
      ballColor: c.ballColor, trailColor: c.trailColor,
      strokes: c.strokes, finished: c.finished, total: c.total,
      scores: c.scores,
      frozenUntil: c.frozenUntil || 0, invertUntil: c.invertUntil || 0,
      career: c.careerRef ? { wins: c.careerRef.wins, games: c.careerRef.games } : null,
    })),
  };
}
function broadcastGameState() { broadcast(gameStateMsg()); }

function startGame(meta) {
  if (game.phase !== 'lobby' && game.phase !== 'results') return;
  // Parcours custom : les pars viennent du niveau stocké (autorité serveur).
  // Builtin/inconnu : on garde les pars envoyés par le client.
  const lv = levels.get(game.courseId);
  if (lv) {
    game.pars = lv.holes.map((h) => h.par);
    game.holeCount = lv.holes.length;
  } else if (meta && Array.isArray(meta.pars) && meta.pars.length) {
    game.pars = meta.pars;
    game.holeCount = meta.pars.length;
  }
  if (meta && meta.holeTimeMs) game.holeTimeMs = clamp(meta.holeTimeMs, 15000, 300000);
  if (meta && typeof meta.turnMode === 'boolean') game.turnMode = meta.turnMode;
  game.trophies = [];
  for (const c of clients.values()) { c.total = 0; c.scores = []; c.gameStats = freshGameStats(); }
  startHole(0);
}

// --- Mode tour par tour : qui joue ---
function setTurn(id) {
  clearTimeout(game.turnTimer);
  game.activeId = id;
  if (id != null) game.turnTimer = setTimeout(advanceTurn, TURN_TIME);
}

function advanceTurn() {
  if (game.phase !== 'playing' || !game.turnMode) return;
  const ids = [...clients.keys()].sort((a, b) => a - b);
  const active = ids.filter((id) => !clients.get(id).finished);
  if (!active.length) { endHole(); return; }
  const idx = active.indexOf(game.activeId);
  setTurn(active[(idx + 1) % active.length]); // idx === -1 (joueur sorti) -> premier actif
  broadcastGameState();
}

function startHole(i) {
  clearTimeout(game.timer);
  game.phase = 'playing';
  game.hole = i;
  game.holeEndsAt = Date.now() + game.holeTimeMs;
  game.holeStartAt = Date.now();  // tolérance anticheat en début de trou
  game.powerupsTaken = new Map(); // les bonus du nouveau trou sont tous libres
  game.finishOrder = [];          // ordre d'arrivée (mode course)
  game.tempWalls = [];            // les murs posés ne survivent pas au trou
  for (const c of clients.values()) {
    c.strokes = 0; c.finished = false;
    c.frozenUntil = 0; c.invertUntil = 0; // les effets ne survivent pas au trou
    c.allow = { freeze: 0, bomb: 0, invert: 0, wall: 0 }; // droits d'effets (anticheat)
    c.posT = 0; // repart sans historique de position (anti-téléportation)
  }
  if (game.turnMode) {
    const ids = [...clients.keys()].sort((a, b) => a - b);
    setTurn(ids[0] ?? null);
  } else setTurn(null);
  broadcastGameState();
  game.timer = setTimeout(endHole, game.holeTimeMs);
}

function maybeEndEarly() {
  if (game.phase !== 'playing') return;
  const active = [...clients.values()];
  if (active.length && active.every((c) => c.finished)) endHole();
}

function endHole() {
  if (game.phase !== 'playing') return;
  clearTimeout(game.timer);
  clearTimeout(game.turnTimer);
  if (game.scoreMode === 'race') {
    // Course : des points selon l'ordre d'arrivée (1er = N pts … dernier = 1),
    // trou non fini = 0. Le nombre de coups ne compte pas.
    const n = clients.size;
    for (const c of clients.values()) {
      const rank = game.finishOrder.indexOf(c.id);
      const pts = rank === -1 ? 0 : Math.max(1, n - rank);
      c.scores[game.hole] = pts;
      c.total += pts;
    }
  } else {
    const par = game.pars[game.hole] ?? 3;
    for (const c of clients.values()) {
      const s = c.finished ? c.strokes : par + DNF_PENALTY; // DNF = par + pénalité
      c.scores[game.hole] = s;
      c.total += s;
    }
  }
  if (game.hole + 1 < game.holeCount) {
    game.phase = 'intermission';
    game.intermissionEndsAt = Date.now() + INTERMISSION_MS;
    broadcastGameState();
    game.timer = setTimeout(() => startHole(game.hole + 1), INTERMISSION_MS);
  } else {
    game.phase = 'results';
    finalizeStats(); // palmarès (par IP) + trophées de la partie
    broadcastGameState();
  }
}

function restartToLobby() {
  clearTimeout(game.timer);
  clearTimeout(game.turnTimer);
  game.phase = 'lobby';
  game.hole = 0;
  game.activeId = null;
  for (const c of clients.values()) {
    c.ready = false; c.total = 0; c.strokes = 0; c.finished = false; c.scores = [];
  }
  broadcastGameState();
}

function sha1Accept(key) {
  return crypto.createHash('sha1').update(key + GUID).digest('base64');
}

// Encode une trame texte serveur->client (non masquée)
function encodeFrame(str) {
  const payload = Buffer.from(str, 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.from([0x81, len]);
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81; header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81; header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function send(socket, obj) {
  if (socket.writable) socket.write(encodeFrame(JSON.stringify(obj)));
}

function broadcast(obj, exceptId) {
  const frame = encodeFrame(JSON.stringify(obj));
  for (const c of clients.values()) {
    if (c.id !== exceptId && c.socket.writable) c.socket.write(frame);
  }
}

server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key) { socket.destroy(); return; }

  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${sha1Accept(key)}\r\n\r\n`
  );

  const id = nextId++;
  const color = COLORS[(id - 1) % COLORS.length];
  const client = {
    socket, id, color, name: `Joueur ${id}`,
    ballColor: '#ffffff', trailColor: '#ffffff',
    x: 0, y: 0, strokes: 0, finished: false, total: 0, ready: false, scores: [],
    frozenUntil: 0, invertUntil: 0,
    careerRef: career(statsKey(req, socket)), // stats persistantes (clé = IP LAN)
    gameStats: freshGameStats(),
    allow: { freeze: 0, bomb: 0, invert: 0, wall: 0 }, // droits d'effets (anticheat)
    posT: 0,
  };
  // un joueur qui arrive en cours de partie peut jouer le trou en cours
  if (game.phase === 'playing') { client.finished = false; client.strokes = 0; }
  clients.set(id, client);

  // accueil : son identité, puis l'état complet de la partie à tous
  send(socket, { type: 'welcome', id, color });
  broadcastGameState();

  let buf = Buffer.alloc(0);

  socket.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    // parse autant de trames complètes que possible
    while (buf.length >= 2) {
      const b1 = buf[1];
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let offset = 2;
      if (len === 126) {
        if (buf.length < 4) break;
        len = buf.readUInt16BE(2); offset = 4;
      } else if (len === 127) {
        if (buf.length < 10) break;
        len = Number(buf.readBigUInt64BE(2)); offset = 10;
      }
      const maskLen = masked ? 4 : 0;
      if (buf.length < offset + maskLen + len) break; // trame incomplète

      const opcode = buf[0] & 0x0f;
      let payload = buf.slice(offset + maskLen, offset + maskLen + len);
      if (masked) {
        const mask = buf.slice(offset, offset + 4);
        const out = Buffer.alloc(len);
        for (let i = 0; i < len; i++) out[i] = payload[i] ^ mask[i & 3];
        payload = out;
      }
      buf = buf.slice(offset + maskLen + len);

      if (opcode === 0x8) { closeClient(); return; }       // close
      if (opcode === 0x9) { socket.write(Buffer.from([0x8a, 0])); continue; } // ping->pong
      if (opcode === 0x1) handleMessage(payload.toString('utf8'));
    }
  });

  function handleMessage(text) {
    let msg;
    try { msg = JSON.parse(text); } catch { return; }
    const isHost = hostId() === id;

    switch (msg.type) {
      case 'setName':
        if (typeof msg.name === 'string') client.name = msg.name.slice(0, 16) || `Joueur ${id}`;
        broadcastGameState();
        break;

      case 'ready':
        if (game.phase === 'lobby') { client.ready = !!msg.ready; broadcastGameState(); }
        break;

      case 'config': // l'hôte règle le temps par trou / le mode dans le salon
        if (isHost && game.phase === 'lobby') {
          if (msg.holeTimeMs) game.holeTimeMs = clamp(msg.holeTimeMs | 0, 15000, 300000);
          if (typeof msg.turnMode === 'boolean') game.turnMode = msg.turnMode;
          if (msg.scoreMode === 'strokes' || msg.scoreMode === 'race') game.scoreMode = msg.scoreMode;
          broadcastGameState();
        }
        break;

      case 'selectCourse': // l'hôte choisit le parcours dans le salon
        if (isHost && game.phase === 'lobby') {
          const cid = typeof msg.courseId === 'string' ? msg.courseId : 'builtin';
          const lv = levels.get(cid);
          if (lv) {
            game.courseId = cid; game.courseName = lv.name;
            game.pars = lv.holes.map((h) => h.par);
            game.holeCount = lv.holes.length;
          } else { // builtin : la géométrie/pars viennent du client
            game.courseId = 'builtin'; game.courseName = 'Parcours classique';
            if (Array.isArray(msg.pars) && msg.pars.length) {
              game.pars = msg.pars; game.holeCount = msg.pars.length;
            }
          }
          broadcastGameState();
        }
        break;

      case 'start':
        if (isHost) startGame(msg);
        break;

      case 'restart':
        if (isHost && game.phase === 'results') restartToLobby();
        break;

      case 'pos': { // position + vitesse de balle (léger, relayé pour le dead reckoning)
        const nx = msg.x | 0, ny = msg.y | 0;
        const now = Date.now();
        // anti-téléportation : déplacement impossible entre deux pos rapprochées
        if (client.posT && game.phase === 'playing' && !client.finished) {
          const dt = now - client.posT;
          const d = Math.hypot(nx - client.x, ny - client.y);
          // vitesse max ~24 px/frame à 60 fps ≈ 1,45 px/ms, marge comprise
          if (d > TELEPORT_MIN && d > 30 + 1.6 * dt && !legitJump(client, nx, ny, now)) {
            suspect(client, 'téléportation');
          }
        }
        client.x = nx; client.y = ny; client.posT = now;
        broadcast({ type: 'pos', id, x: client.x, y: client.y, vx: +msg.vx || 0, vy: +msg.vy || 0,
          z: clamp(+msg.z || 0, 0, 120) }, id); // z = altitude (saut)
        break;
      }

      case 'setSkin': // couleurs cosmétiques (balle / traînée)
        client.ballColor = safeColor(msg.ballColor, client.ballColor);
        client.trailColor = safeColor(msg.trailColor, client.trailColor);
        broadcastGameState();
        break;

      case 'claimPowerup': { // arbitrage par id : premier arrivé, premier servi.
        // Le serveur TIRE le type au hasard (bonus mystère) et fixe l'heure de
        // réapparition — personne ne peut prédire ni dupliquer un bonus.
        if (game.phase !== 'playing' || (msg.hole | 0) !== game.hole) break;
        const pid = msg.id | 0;
        const now = Date.now();
        // anticheat : le bonus doit exister et la balle être dessus (à la marge près)
        const geom = holeGeom();
        if (geom) {
          const pu = (geom.powerups || []).find((p) => p.id === pid);
          if (!pu) { suspect(client, 'bonus inexistant'); break; }
          if (Math.hypot(client.x - pu.x, client.y - pu.y) > GEOM_TOLERANCE) {
            suspect(client, 'bonus ramassé de loin'); break;
          }
        }
        if ((game.powerupsTaken.get(pid) || 0) <= now) {
          const until = now + PU_RESPAWN_MS;
          const kind = rollPowerup();
          // droit d'utiliser l'effet correspondant (anticheat des 'effect')
          if (client.allow[kind] != null) client.allow[kind]++;
          game.powerupsTaken.set(pid, until);
          broadcast({ type: 'powerupTaken', hole: game.hole, id: pid, by: id, kind, until });
        }
        break;
      }

      case 'impulse': // collision : pousser la balle d'un autre joueur
        if (game.phase === 'playing') {
          const t = clients.get(msg.target | 0);
          if (t && t.socket.writable && !t.finished) {
            // anticheat : magnitude bornée à la vitesse max du jeu avant relais
            let ix = +msg.ix || 0, iy = +msg.iy || 0;
            const im = Math.hypot(ix, iy);
            if (im > MAX_IMPULSE * 2.5) suspect(client, 'impulsion démesurée');
            if (im > MAX_IMPULSE) { ix = (ix / im) * MAX_IMPULSE; iy = (iy / im) * MAX_IMPULSE; }
            client.gameStats.collisions++; // stat « Brute » : chocs infligés
            send(t.socket, { type: 'impulse', from: id, ix, iy });
          }
        }
        break;

      case 'emote': { // réaction emoji, relayée à tous (émetteur compris)
        const e = msg.e | 0;
        const now = Date.now();
        if (e >= 0 && e < 8 && now - (client.lastEmote || 0) > 600) {
          client.lastEmote = now;
          broadcast({ type: 'emote', id, e });
        }
        break;
      }

      case 'effect': { // power-ups offensifs — VALIDÉ puis relayé (les clients
        // injectent ces données dans leur physique : rejet strict, cf. buildHole)
        if (game.phase !== 'playing') break;
        const now = Date.now();
        if (now - (client.lastEffect || 0) < 250) break; // anti-spam léger
        const k = msg.kind;
        // anticheat : il faut avoir tiré ce kind d'une boîte 🎁 sur ce trou
        if (client.allow[k] == null) break; // kind inconnu
        if (client.allow[k] <= 0) { suspect(client, 'effet sans bonus'); break; }
        if (k === 'freeze' || k === 'invert') {
          const t = clients.get(msg.target | 0);
          if (!t || t.finished) break;
          const until = now + EFFECT_MS[k];
          if (k === 'freeze') t.frozenUntil = until; else t.invertUntil = until;
          client.allow[k]--;
          client.lastEffect = now;
          client.gameStats.effects++;
          broadcast({ type: 'effect', kind: k, from: id, target: t.id, until });
        } else if (k === 'bomb') {
          const x = Number(msg.x), y = Number(msg.y);
          if (!Number.isFinite(x) || !Number.isFinite(y)) break;
          client.allow[k]--;
          client.lastEffect = now;
          client.gameStats.effects++;
          game.lastBombAt = now; // tolérance anti-téléportation (balles soufflées)
          const wd = worldDims();
          broadcast({ type: 'effect', kind: 'bomb', from: id, x: clamp(x, 0, wd.w), y: clamp(y, 0, wd.h) });
        } else if (k === 'wall') {
          const x = Number(msg.x), y = Number(msg.y), w = Number(msg.w), h = Number(msg.h);
          if (![x, y, w, h].every(Number.isFinite)) break;
          if (activeTempWalls().length >= MAX_TEMP_WALLS) break;
          const wd = worldDims();
          const wall = {
            x: clamp(x, 0, wd.w), y: clamp(y, 0, wd.h),
            w: clamp(w, 10, 140), h: clamp(h, 10, 140),
            until: now + EFFECT_MS.wall,
          };
          game.tempWalls.push(wall);
          client.allow[k]--;
          client.lastEffect = now;
          client.gameStats.effects++;
          broadcast({ type: 'effect', kind: 'wall', from: id, ...wall });
        }
        break;
      }

      case 'event': // événements de stats déclarés par le client (plouf…)
        if (game.phase === 'playing' && msg.kind === 'water') {
          const now = Date.now();
          if (now - (client.lastEvent || 0) > 300) { // anti-spam
            client.lastEvent = now;
            client.gameStats.water++;
          }
        }
        break;

      case 'stroke': // nombre de coups du trou en cours (maj du tableau)
        if (game.phase === 'playing' && !client.finished) {
          client.strokes = Math.max(0, msg.strokes | 0);
          broadcastGameState();
        }
        break;

      case 'endTurn': // mode tour par tour : la balle s'est arrêtée -> joueur suivant
        if (game.turnMode && game.phase === 'playing' && game.activeId === id && !client.finished) {
          advanceTurn();
        }
        break;

      case 'sunk': // le joueur a rentré la balle
        if (game.phase === 'playing' && !client.finished) {
          // anticheat : le score final ne peut pas être INFÉRIEUR aux coups déjà
          // déclarés au fil du trou ('stroke') — on garde le plus défavorable.
          // (Un client qui sous-déclare ses 'stroke' en direct reste indétectable
          // sans physique serveur ; c'est visible au tableau des scores, cela dit.)
          const declared = Math.max(1, msg.strokes | 0);
          const tally = Math.max(1, client.strokes | 0);
          if (declared < tally) suspect(client, 'score sous-déclaré');
          client.strokes = Math.max(declared, tally);
          // anticheat : la balle doit être près du trou au moment du 'sunk'
          const geom = holeGeom();
          if (geom && geom.hole &&
              Math.hypot(client.x - geom.hole.x, client.y - geom.hole.y) > GEOM_TOLERANCE) {
            suspect(client, 'trou rentré de loin'); // annoncé mais pas bloqué (pas de faux positif rageant)
          }
          client.finished = true;
          game.finishOrder.push(id); // ordre d'arrivée (mode course)
          if (client.strokes === 1) client.gameStats.holesInOne++;
          if (game.turnMode && game.activeId === id) {
            advanceTurn(); // diffuse l'état et passe au suivant (ou termine le trou)
          } else {
            broadcastGameState();
            maybeEndEarly();
          }
        }
        break;
    }
  }

  function closeClient() {
    if (!clients.has(id)) return;
    const wasActive = game.activeId === id;
    clients.delete(id);
    if (clients.size === 0) restartToLobby(); // plus personne -> on réinitialise
    else if (game.turnMode && game.phase === 'playing' && wasActive) {
      advanceTurn(); // le joueur actif est parti -> au suivant
    } else { broadcastGameState(); maybeEndEarly(); }
    socket.destroy();
  }

  socket.on('close', closeClient);
  socket.on('error', closeClient);
});

loadLevels();
loadStats();
server.listen(PORT, () => {
  console.log(`⛳ Jeu de golf lancé sur http://localhost:${PORT}`);
  console.log(`   Multijoueur local : partage ton IP réseau (ex: http://192.168.x.x:${PORT})`);
});

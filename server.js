// Serveur HTTP statique + hub WebSocket pour le jeu de golf (zéro dépendance)
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const ROOT = path.join(__dirname, 'public');
const LEVELS_FILE = path.join(__dirname, 'levels.json');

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
  powerupsTaken: new Set(), // ids des power-ups déjà pris sur le trou courant
  courseId: 'builtin',   // niveau sélectionné ('builtin' = parcours par défaut client)
  courseName: 'Parcours classique',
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

// --- Validation stricte : on REJETTE (throw 400) ; les clients simulent cette
// géométrie, donc un champ manquant crasherait tout le monde. ---
function fail(msg) { const e = new Error(msg); e.status = 400; throw e; }
function reqNum(v, lo, hi, name) {
  const n = Number(v);
  if (!Number.isFinite(n)) fail(`${name} invalide`);
  return clamp(n, lo, hi);
}
function optNum(v, lo, hi, def) {
  const n = Number(v);
  return Number.isFinite(n) ? clamp(n, lo, hi) : def;
}
function reqPoint(o, name) {
  if (!o || typeof o !== 'object') fail(`${name} manquant`);
  return { x: reqNum(o.x, 0, CANVAS_W, `${name}.x`), y: reqNum(o.y, 0, CANVAS_H, `${name}.y`) };
}
function arr(v) { return Array.isArray(v) ? v.slice(0, MAX_OBJS) : []; }
function rect(o) {
  return {
    x: optNum(o && o.x, 0, CANVAS_W, 0), y: optNum(o && o.y, 0, CANVAS_H, 0),
    w: optNum(o && o.w, 1, CANVAS_W, 10), h: optNum(o && o.h, 1, CANVAS_H, 10),
  };
}
const GATE_DIRS = new Set(['up', 'down', 'left', 'right']);
const PU_KINDS = new Set(['magnet', 'shield', 'speed', 'mulligan']);

function buildHole(h, i) {
  if (!h || typeof h !== 'object') fail(`trou ${i + 1} invalide`);
  const par = Number(h.par);
  if (!Number.isInteger(par) || par < 1 || par > 12) fail(`trou ${i + 1} : par invalide (1..12)`);
  const out = {
    par,
    start: reqPoint(h.start, `trou ${i + 1} départ`),
    hole: reqPoint(h.hole, `trou ${i + 1} trou`),
  };
  const rects = (v) => arr(v).map(rect);
  if (h.walls) out.walls = rects(h.walls);
  if (h.sand) out.sand = rects(h.sand);
  if (h.ice) out.ice = rects(h.ice);
  if (h.water) out.water = rects(h.water);
  if (h.boosters) out.boosters = arr(h.boosters).map((o) => ({ ...rect(o), ax: optNum(o && o.ax, -2, 2, 0), ay: optNum(o && o.ay, -2, 2, 0) }));
  if (h.wind) out.wind = arr(h.wind).map((o) => ({ ...rect(o), ax: optNum(o && o.ax, -2, 2, 0), ay: optNum(o && o.ay, -2, 2, 0) }));
  if (h.bumpers) out.bumpers = arr(h.bumpers).map((o) => ({ x: reqNum(o && o.x, 0, CANVAS_W, 'bumper.x'), y: reqNum(o && o.y, 0, CANVAS_H, 'bumper.y'), r: optNum(o && o.r, 8, 60, 26) }));
  if (h.gates) out.gates = arr(h.gates).map((o) => {
    if (!GATE_DIRS.has(o && o.dir)) fail('gate.dir invalide');
    return { ...rect(o), dir: o.dir };
  });
  if (h.portals) out.portals = arr(h.portals).map((o) => ({
    ax: reqNum(o && o.ax, 0, CANVAS_W, 'portal.ax'), ay: reqNum(o && o.ay, 0, CANVAS_H, 'portal.ay'),
    bx: reqNum(o && o.bx, 0, CANVAS_W, 'portal.bx'), by: reqNum(o && o.by, 0, CANVAS_H, 'portal.by'),
    r: optNum(o && o.r, 8, 60, 22),
  }));
  if (h.movers) out.movers = arr(h.movers).map((o) => {
    if (o && o.axis !== 'x' && o.axis !== 'y') fail('mover.axis invalide');
    return { ...rect(o), axis: o.axis, range: optNum(o.range, 0, CANVAS_W, 100), period: optNum(o.period, 0.5, 20, 3), phase: optNum(o.phase, -100, 100, 0) };
  });
  if (h.powerups) out.powerups = arr(h.powerups).map((o, k) => {
    if (!PU_KINDS.has(o && o.kind)) fail('powerup.kind invalide');
    return { id: k, x: reqNum(o.x, 0, CANVAS_W, 'powerup.x'), y: reqNum(o.y, 0, CANVAS_H, 'powerup.y'), kind: o.kind };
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
    takenPowerups: [...game.powerupsTaken],
    players: [...clients.values()].map((c) => ({
      id: c.id, name: c.name, color: c.color, ready: c.ready,
      ballColor: c.ballColor, trailColor: c.trailColor,
      strokes: c.strokes, finished: c.finished, total: c.total,
      scores: c.scores,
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
  for (const c of clients.values()) { c.total = 0; c.scores = []; }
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
  game.powerupsTaken = new Set(); // les bonus du nouveau trou sont tous libres
  for (const c of clients.values()) { c.strokes = 0; c.finished = false; }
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
  const par = game.pars[game.hole] ?? 3;
  for (const c of clients.values()) {
    const s = c.finished ? c.strokes : par + DNF_PENALTY; // DNF = par + pénalité
    c.scores[game.hole] = s;
    c.total += s;
  }
  if (game.hole + 1 < game.holeCount) {
    game.phase = 'intermission';
    game.intermissionEndsAt = Date.now() + INTERMISSION_MS;
    broadcastGameState();
    game.timer = setTimeout(() => startHole(game.hole + 1), INTERMISSION_MS);
  } else {
    game.phase = 'results';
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

      case 'pos': // position + vitesse de balle (léger, relayé pour le dead reckoning)
        client.x = msg.x | 0; client.y = msg.y | 0;
        broadcast({ type: 'pos', id, x: client.x, y: client.y, vx: +msg.vx || 0, vy: +msg.vy || 0 }, id);
        break;

      case 'setSkin': // couleurs cosmétiques (balle / traînée)
        client.ballColor = safeColor(msg.ballColor, client.ballColor);
        client.trailColor = safeColor(msg.trailColor, client.trailColor);
        broadcastGameState();
        break;

      case 'claimPowerup': // arbitrage par id : premier arrivé, premier servi
        if (game.phase === 'playing' && (msg.hole | 0) === game.hole) {
          const pid = msg.id | 0;
          if (!game.powerupsTaken.has(pid)) {
            game.powerupsTaken.add(pid);
            broadcast({ type: 'powerupTaken', hole: game.hole, id: pid, by: id });
          }
        }
        break;

      case 'impulse': // collision : pousser la balle d'un autre joueur
        if (game.phase === 'playing') {
          const t = clients.get(msg.target | 0);
          if (t && t.socket.writable && !t.finished) {
            send(t.socket, { type: 'impulse', from: id, ix: +msg.ix || 0, iy: +msg.iy || 0 });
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
          client.finished = true;
          client.strokes = Math.max(1, msg.strokes | 0);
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
server.listen(PORT, () => {
  console.log(`⛳ Jeu de golf lancé sur http://localhost:${PORT}`);
  console.log(`   Multijoueur local : partage ton IP réseau (ex: http://192.168.x.x:${PORT})`);
});

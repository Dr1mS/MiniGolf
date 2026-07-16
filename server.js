// Serveur HTTP statique + hub WebSocket pour le jeu de golf (zéro dépendance)
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const ROOT = path.join(__dirname, 'public');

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
};

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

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
    players: [...clients.values()].map((c) => ({
      id: c.id, name: c.name, color: c.color, ready: c.ready,
      strokes: c.strokes, finished: c.finished, total: c.total,
      scores: c.scores,
    })),
  };
}
function broadcastGameState() { broadcast(gameStateMsg()); }

function startGame(meta) {
  if (game.phase !== 'lobby' && game.phase !== 'results') return;
  if (meta && Array.isArray(meta.pars) && meta.pars.length) {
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

      case 'start':
        if (isHost) startGame(msg);
        break;

      case 'restart':
        if (isHost && game.phase === 'results') restartToLobby();
        break;

      case 'pos': // position de balle (léger, relayé tel quel)
        client.x = msg.x | 0; client.y = msg.y | 0;
        broadcast({ type: 'pos', id, x: client.x, y: client.y }, id);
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

server.listen(PORT, () => {
  console.log(`⛳ Jeu de golf lancé sur http://localhost:${PORT}`);
  console.log(`   Multijoueur local : partage ton IP réseau (ex: http://192.168.x.x:${PORT})`);
});

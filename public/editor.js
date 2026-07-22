// ===== Éditeur de niveaux — réutilise render.js (drawHoleScene) =====
const canvas = document.getElementById('ed-canvas');
const ctx = canvas.getContext('2d');
const W = canvas.width, H = canvas.height;
const MIN_RECT = 8;

const edName = document.getElementById('ed-name');
const edAuthor = document.getElementById('ed-author');
const edStatus = document.getElementById('ed-status');
const edTools = document.getElementById('ed-tools');
const edParams = document.getElementById('ed-params');
const edHoles = document.getElementById('ed-holes');
const edPar = document.getElementById('ed-par');
const edWorld = document.getElementById('ed-world');
const edTest = document.getElementById('ed-test');

edAuthor.value = localStorage.getItem('golf-name') || '';

// --- Modèle ---
function emptyHole() {
  return {
    par: 3, start: { x: 100, y: 280 }, hole: { x: 700, y: 280 },
    walls: [], sand: [], ice: [], water: [], boosters: [], wind: [],
    bumpers: [], gates: [], movers: [], portals: [], powerups: [],
    ramps: [], slopes: [], mills: [],
  };
}
const holes = [emptyHole()];
let curHole = 0;
let tool = 'select';
let selected = null;        // { key, index?, end? } | { key:'start'|'hole' }
let pendingPortal = null;   // { ax, ay } en attente du 2e clic
let drag = null;            // interaction en cours
const params = { ax: 0, ay: -0.2, dir: 'up', axis: 'y', range: 120, period: 3, r: 26, millR: 70, millPeriod: 6, blades: 4 };

const RECT_TOOLS = { wall: 'walls', sand: 'sand', ice: 'ice', water: 'water', booster: 'boosters', wind: 'wind', gate: 'gates', mover: 'movers', ramp: 'ramps', slope: 'slopes' };
const KEY_TO_TYPE = { walls: 'wall', sand: 'sand', ice: 'ice', water: 'water', boosters: 'booster', wind: 'wind', gates: 'gate', movers: 'mover', bumpers: 'bumper', portals: 'portal', powerups: 'powerup', ramps: 'ramp', slopes: 'slope', mills: 'mill' };

const TOOLS = [
  ['select', '⤢ Sélection'], ['erase', '✖ Gomme'],
  ['start', '🏁 Départ'], ['hole', '⛳ Trou'],
  ['wall', '▭ Mur'], ['sand', '▨ Sable'], ['ice', '❄ Glace'], ['water', '≈ Eau'],
  ['booster', '» Booster'], ['wind', '💨 Vent'], ['bumper', '◉ Plot'], ['gate', '⛩ Sas'],
  ['mover', '↕ Mobile'], ['portal', '🌀 Portail'], ['powerup', '🎁 Bonus'],
  ['ramp', '🛫 Tremplin'], ['slope', '⛰ Pente'], ['mill', '🎡 Moulin'],
];

// --- Monde du trou courant + zoom d'ajustement (grands terrains) ---
// Le canvas reste 800×560 : on dessine le monde à l'échelle `viewScale()` et
// on reconvertit les positions de souris en coordonnées MONDE dans pos().
function curWorld() { return holeWorld(holes[curHole]); }
function viewScale() {
  const wd = curWorld();
  return Math.min(W / wd.w, H / wd.h);
}

// --- Helpers géométrie ---
const clampX = (v) => Math.max(0, Math.min(curWorld().w, v));
const clampY = (v) => Math.max(0, Math.min(curWorld().h, v));
const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const inRect = (x, y, r) => x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.h;
function setStatus(msg, cls) { edStatus.textContent = msg; edStatus.className = cls || ''; }

// --- UI : outils ---
edTools.innerHTML = TOOLS.map(([id, label]) =>
  `<button data-tool="${id}" class="${id === tool ? 'sel' : ''}">${label}</button>`).join('');
edTools.addEventListener('click', (e) => {
  const b = e.target.closest('[data-tool]'); if (!b) return;
  stopTest(); // reprendre l'édition si on était en train de tester
  tool = b.dataset.tool;
  selected = null; pendingPortal = null;
  [...edTools.children].forEach((c) => c.classList.toggle('sel', c.dataset.tool === tool));
  renderParams();
});

// --- UI : trous ---
function renderHoles() {
  let html = holes.map((_, i) =>
    `<button data-hole="${i}" class="${i === curHole ? 'sel' : ''}">${i + 1}</button>`).join('');
  html += `<button data-hole="add" title="Ajouter un trou">＋</button>`;
  if (holes.length > 1) html += `<button data-hole="del" title="Supprimer ce trou">🗑</button>`;
  edHoles.innerHTML = html;
  edPar.value = holes[curHole].par;
  const wd = curWorld();
  edWorld.value = `${wd.w}x${wd.h}`;
}
// Taille du terrain du trou courant (défaut 800×560 : pas de champ `world`)
edWorld.addEventListener('change', () => {
  stopTest();
  const m = String(edWorld.value).match(/^(\d+)x(\d+)$/);
  if (!m) return;
  const w = +m[1], hh = +m[2];
  if (w === 800 && hh === 560) delete holes[curHole].world;
  else holes[curHole].world = { w, h: hh };
});
edHoles.addEventListener('click', (e) => {
  const b = e.target.closest('[data-hole]'); if (!b) return;
  stopTest(); // le trou testé peut changer/disparaître : on quitte le test
  const v = b.dataset.hole;
  if (v === 'add') { holes.push(emptyHole()); curHole = holes.length - 1; }
  else if (v === 'del') { if (holes.length > 1) { holes.splice(curHole, 1); curHole = Math.min(curHole, holes.length - 1); } }
  else { curHole = +v; }
  selected = null; pendingPortal = null;
  renderHoles(); renderParams();
});
edPar.addEventListener('input', () => {
  let p = parseInt(edPar.value, 10); if (!Number.isFinite(p)) p = 3;
  holes[curHole].par = Math.max(1, Math.min(12, p));
});

// --- UI : paramètres contextuels ---
function currentType() {
  if (selected && KEY_TO_TYPE[selected.key]) return KEY_TO_TYPE[selected.key];
  return tool;
}
function currentTarget() {
  if (selected && KEY_TO_TYPE[selected.key]) return selectedObj();
  return params;
}
function selectedObj() {
  const h = holes[curHole];
  if (selected.key === 'start') return h.start;
  if (selected.key === 'hole') return h.hole;
  return h[selected.key][selected.index];
}
function renderParams() {
  const type = currentType();
  const t = currentTarget();
  const num = (f, label, min, max, step) =>
    `<div class="ed-row"><label>${label}</label><input type="number" data-field="${f}" value="${t[f] ?? 0}" min="${min}" max="${max}" step="${step}"></div>`;
  const sel = (f, label, opts) =>
    `<div class="ed-row"><label>${label}</label><select data-field="${f}">` +
    opts.map(([v, l]) => `<option value="${v}" ${t[f] === v ? 'selected' : ''}>${l}</option>`).join('') + `</select></div>`;
  let html = '';
  if (type === 'booster' || type === 'wind' || type === 'slope') html = num('ax', 'Force X', -2, 2, 0.02) + num('ay', 'Force Y', -2, 2, 0.02);
  else if (type === 'mover') html = sel('axis', 'Axe', [['x', 'Horizontal'], ['y', 'Vertical']]) + num('range', 'Amplitude', 0, 800, 1) + num('period', 'Période', 0.5, 20, 0.1);
  else if (type === 'bumper' || type === 'portal') html = num('r', 'Rayon', 8, 60, 1);
  else if (type === 'mill') {
    // objet sélectionné : champs réels (r/period/blades) ; outil : préréglages
    if (selected) html = num('r', 'Rayon', 30, 140, 1) + num('period', 'Période', 1, 20, 0.5) + sel('blades', 'Pales', [[2, '2'], [3, '3'], [4, '4']]);
    else html = num('millR', 'Rayon', 30, 140, 1) + num('millPeriod', 'Période', 1, 20, 0.5) + sel('blades', 'Pales', [[2, '2'], [3, '3'], [4, '4']]);
  }
  else if (type === 'gate') html = sel('dir', 'Sens autorisé', [['up', 'Haut'], ['down', 'Bas'], ['left', 'Gauche'], ['right', 'Droite']]);
  else if (type === 'powerup') html = '<p style="opacity:.7;font-size:.8rem">🎁 Bonus mystère : le type (aimant, bombe, gel…) est tiré au hasard quand un joueur le ramasse, puis le jeton réapparaît.</p>';
  else if (type === 'ramp') html = '<p style="opacity:.7;font-size:.8rem">🛫 La balle décolle en roulant dessus (plus elle va vite, plus elle saute loin) et survole murs et eau.</p>';
  else html = '<p style="opacity:.6;font-size:.8rem">Aucun paramètre pour cet outil.</p>';
  if (selected) html += '<p style="opacity:.6;font-size:.75rem;margin-top:8px">Objet sélectionné — édite ci-dessus, glisse pour déplacer, <b>Suppr</b> pour effacer.</p>';
  edParams.innerHTML = html;
}
edParams.addEventListener('input', (e) => {
  const f = e.target.dataset.field; if (!f) return;
  const t = currentTarget();
  if (f === 'blades') t[f] = Math.max(2, Math.min(4, parseInt(e.target.value, 10) || 4));
  else t[f] = e.target.type === 'number' ? parseFloat(e.target.value) : e.target.value;
});

// --- Interaction souris/tactile (coordonnées MONDE) ---
// Édition : vue zoomée-ajustée (division par viewScale).
// Test : vue 1:1 suivie par la caméra (ajout de l'offset test.cam).
function pos(e) {
  const r = canvas.getBoundingClientRect();
  const p = e.touches ? e.touches[0] : e;
  const sx = (p.clientX - r.left) * (W / r.width);
  const sy = (p.clientY - r.top) * (H / r.height);
  if (testing) return { x: sx + test.cam.x, y: sy + test.cam.y };
  const s = viewScale();
  return { x: sx / s, y: sy / s };
}
function hitTest(x, y) {
  const h = holes[curHole];
  if (dist(x, y, h.hole.x, h.hole.y) < HOLE_R + 4) return { key: 'hole' };
  if (dist(x, y, h.start.x, h.start.y) < 14) return { key: 'start' };
  for (let i = h.bumpers.length - 1; i >= 0; i--) if (dist(x, y, h.bumpers[i].x, h.bumpers[i].y) < (h.bumpers[i].r || BUMPER_R)) return { key: 'bumpers', index: i };
  for (let i = (h.mills || []).length - 1; i >= 0; i--) if (dist(x, y, h.mills[i].x, h.mills[i].y) < (h.mills[i].r || 70)) return { key: 'mills', index: i };
  for (let i = h.powerups.length - 1; i >= 0; i--) if (dist(x, y, h.powerups[i].x, h.powerups[i].y) < PU_R + 4) return { key: 'powerups', index: i };
  for (let i = h.portals.length - 1; i >= 0; i--) {
    const o = h.portals[i];
    if (dist(x, y, o.ax, o.ay) < (o.r || 22)) return { key: 'portals', index: i, end: 'a' };
    if (dist(x, y, o.bx, o.by) < (o.r || 22)) return { key: 'portals', index: i, end: 'b' };
  }
  for (const key of ['movers', 'gates', 'walls', 'boosters', 'wind', 'ramps', 'slopes', 'ice', 'sand', 'water']) {
    for (let i = (h[key] || []).length - 1; i >= 0; i--) if (inRect(x, y, h[key][i])) return { key, index: i };
  }
  return null;
}
function onDown(e) {
  if (testing) { testAimStart(e); if (e.cancelable) e.preventDefault(); return; }
  const p = pos(e); const x = clampX(p.x), y = clampY(p.y); const h = holes[curHole];
  if (RECT_TOOLS[tool]) { drag = { mode: 'rect', key: RECT_TOOLS[tool], x0: x, y0: y, x1: x, y1: y }; }
  else if (tool === 'start') { h.start = { x, y }; }
  else if (tool === 'hole') { h.hole = { x, y }; }
  else if (tool === 'bumper') { h.bumpers.push({ x, y, r: clampR(params.r) }); }
  else if (tool === 'mill') { h.mills.push({ x, y, r: Math.max(30, Math.min(140, +params.millR || 70)), period: Math.max(1, Math.min(20, +params.millPeriod || 6)), blades: params.blades || 4, phase: 0 }); }
  else if (tool === 'powerup') { h.powerups.push({ x, y }); } // type tiré au ramassage
  else if (tool === 'portal') {
    if (!pendingPortal) pendingPortal = { ax: x, ay: y };
    else { h.portals.push({ ax: pendingPortal.ax, ay: pendingPortal.ay, bx: x, by: y, r: clampR(params.r) }); pendingPortal = null; }
  }
  else if (tool === 'erase') { const hit = hitTest(x, y); if (hit && hit.index != null) h[hit.key].splice(hit.index, 1); }
  else if (tool === 'select') {
    const hit = hitTest(x, y);
    selected = hit;
    if (hit) drag = { mode: 'move', lx: x, ly: y };
    renderParams();
  }
  if (e.cancelable) e.preventDefault();
}
function onMove(e) {
  if (testing) {
    if (test.aiming) { test.aimCur = pos(e); if (e.cancelable) e.preventDefault(); }
    return;
  }
  if (!drag) return;
  const p = pos(e); const x = clampX(p.x), y = clampY(p.y);
  if (drag.mode === 'rect') { drag.x1 = x; drag.y1 = y; }
  else if (drag.mode === 'move' && selected) { moveSelected(x - drag.lx, y - drag.ly); drag.lx = x; drag.ly = y; }
  if (e.cancelable) e.preventDefault();
}
function onUp(e) {
  if (testing) { testAimEnd(); return; }
  if (drag && drag.mode === 'rect') {
    const x = Math.min(drag.x0, drag.x1), y = Math.min(drag.y0, drag.y1);
    const w = Math.abs(drag.x1 - drag.x0), hh = Math.abs(drag.y1 - drag.y0);
    if (w >= MIN_RECT && hh >= MIN_RECT) {
      const o = { x, y, w, h: hh };
      if (drag.key === 'boosters' || drag.key === 'wind' || drag.key === 'slopes') { o.ax = params.ax; o.ay = params.ay; }
      else if (drag.key === 'gates') { o.dir = params.dir; }
      else if (drag.key === 'movers') { o.axis = params.axis; o.range = params.range; o.period = params.period; o.phase = 0; }
      holes[curHole][drag.key].push(o);
    }
  }
  drag = null;
}
function moveSelected(dx, dy) {
  const h = holes[curHole];
  if (selected.key === 'start') { h.start.x = clampX(h.start.x + dx); h.start.y = clampY(h.start.y + dy); return; }
  if (selected.key === 'hole') { h.hole.x = clampX(h.hole.x + dx); h.hole.y = clampY(h.hole.y + dy); return; }
  const o = h[selected.key][selected.index];
  if (selected.key === 'portals') {
    if (selected.end === 'b') { o.bx = clampX(o.bx + dx); o.by = clampY(o.by + dy); }
    else { o.ax = clampX(o.ax + dx); o.ay = clampY(o.ay + dy); }
  } else { o.x = clampX(o.x + dx); o.y = clampY(o.y + dy); }
}
const clampR = (v) => Math.max(8, Math.min(60, +v || 26));

canvas.addEventListener('mousedown', onDown);
window.addEventListener('mousemove', onMove);
window.addEventListener('mouseup', onUp);
canvas.addEventListener('touchstart', onDown, { passive: false });
canvas.addEventListener('touchmove', onMove, { passive: false });
canvas.addEventListener('touchend', onUp);
window.addEventListener('keydown', (e) => {
  if (testing) {
    if (e.key === 'Escape') stopTest();
    else if (e.key === 'r' || e.key === 'R') respawnTestBall();
    return;
  }
  if ((e.key === 'Delete' || e.key === 'Backspace') && selected && selected.index != null) {
    holes[curHole][selected.key].splice(selected.index, 1);
    selected = null; renderParams();
  }
});

// ==================== Mode test : jouer le trou courant ====================
// Physique COPIÉE de game.js (une balle, pas de réseau/power-ups) avec les
// constantes partagées de render.js — la sonde testparity.js vérifie qu'un
// même tir atterrit exactement au même endroit dans les deux moteurs.
// Vue 1:1 suivie par la caméra (comme en jeu), pas la vue zoomée d'édition.
let testing = false;
const test = {
  ball: { x: 0, y: 0, vx: 0, vy: 0, z: 0, vz: 0 },
  strokes: 0, aiming: false, aimStart: null, aimCur: null,
  finished: false, resetAt: 0, portalCd: 0,
  cam: { x: 0, y: 0 },
  msg: '', msgUntil: 0,
};

function startTest() {
  testing = true;
  respawnTestBall();
  edTest.textContent = '✏️ Reprendre l\'édition';
  setStatus('Mode test — R : replacer la balle · Échap : quitter.');
  selected = null; pendingPortal = null; drag = null;
  renderParams();
}
function stopTest() {
  if (!testing) return;
  testing = false;
  test.aiming = false;
  edTest.textContent = '▶ Tester';
  setStatus('');
}
edTest.addEventListener('click', () => (testing ? stopTest() : startTest()));

function respawnTestBall() {
  const h = holes[curHole];
  const b = test.ball;
  b.x = h.start.x; b.y = h.start.y;
  b.vx = 0; b.vy = 0; b.z = 0; b.vz = 0;
  test.strokes = 0; test.finished = false; test.aiming = false; test.portalCd = 0;
  testCamUpdate(true);
}

function testFlash(m) { test.msg = m; test.msgUntil = performance.now() + 1500; }

function testCamUpdate(snap) {
  const wd = curWorld();
  const tx = Math.max(0, Math.min(test.ball.x - W / 2, wd.w - W));
  const ty = Math.max(0, Math.min(test.ball.y - H / 2, wd.h - H));
  if (snap) { test.cam.x = tx; test.cam.y = ty; }
  else { test.cam.x += (tx - test.cam.x) * 0.12; test.cam.y += (ty - test.cam.y) * 0.12; }
}

function testMoving() {
  const b = test.ball;
  return Math.hypot(b.vx, b.vy) > STOP_SPEED || b.z > 0 || Math.abs(b.vz) > 0.01;
}

function testAimStart(e) {
  if (test.finished || testMoving()) return;
  const p = pos(e);
  const b = test.ball;
  if (Math.hypot(p.x - b.x, p.y - b.y) > 40) return;
  test.aiming = true;
  test.aimStart = { x: b.x, y: b.y };
  test.aimCur = p;
}
function testAimEnd() {
  if (!test.aiming) return;
  test.aiming = false;
  const b = test.ball;
  const dx = test.aimStart.x - test.aimCur.x;
  const dy = test.aimStart.y - test.aimCur.y;
  const d = Math.hypot(dx, dy);
  if (d < 6) return;
  const power = Math.min(d / 8, MAX_POWER);
  b.vx = (dx / d) * power;
  b.vy = (dy / d) * power;
  test.strokes++;
  sfx('hit', { power });
}

// --- Physique (mêmes formules que game.js) ---
function testCollideRect(b, w) {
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
function testGatePassable(b, g) {
  switch (g.dir) {
    case 'up': return b.vy < 0;
    case 'down': return b.vy > 0;
    case 'left': return b.vx < 0;
    case 'right': return b.vx > 0;
    default: return false;
  }
}
function testCollideBumper(b, m) {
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
  sfx('bumper');
}
function testCollideMills(b, h, t) {
  for (const m of (h.mills || [])) {
    const R = m.r || 70;
    if (Math.hypot(b.x - m.x, b.y - m.y) > R + BALL_R + 6) continue;
    for (let i = 0; i < (m.blades || 4); i++) {
      const a = millAngle(m, t, i);
      const ca = Math.cos(a), sa = Math.sin(a);
      for (let d = 0; d <= R; d += 10) {
        testCollideBumper(b, { x: m.x + ca * d, y: m.y + sa * d, r: MILL_BLADE_R });
      }
    }
  }
}
function testPortals(b, h) {
  if (performance.now() < test.portalCd) return;
  for (const p of (h.portals || [])) {
    const r = (p.r || 22);
    const nearA = Math.hypot(b.x - p.ax, b.y - p.ay) < r;
    const nearB = nearA ? false : Math.hypot(b.x - p.bx, b.y - p.by) < r;
    if (!nearA && !nearB) continue;
    const ex = nearA ? p.bx : p.ax;
    const ey = nearA ? p.by : p.ay;
    const sp = Math.hypot(b.vx, b.vy) || 1;
    b.x = ex + (b.vx / sp) * (r + BALL_R + 4);
    b.y = ey + (b.vy / sp) * (r + BALL_R + 4);
    test.portalCd = performance.now() + PORTAL_COOLDOWN;
    sfx('portal');
    return;
  }
}

function testStep(t) {
  const h = holes[curHole];
  const wd = curWorld();
  const b = test.ball;
  if (test.finished) {
    if (performance.now() > test.resetAt) respawnTestBall();
    return;
  }
  if (!testMoving()) return;

  b.x += b.vx; b.y += b.vy;

  // saut : intégration verticale + atterrissage (copie game.js)
  if (b.z > 0 || b.vz !== 0) {
    b.z += b.vz; b.vz -= GRAVITY_Z;
    if (b.z <= 0) {
      b.z = 0;
      if (b.vz < -2.5) { b.vz = -b.vz * 0.45; sfx('bounce'); }
      else b.vz = 0;
    }
  }
  const airborne = b.z > 0;

  if (airborne) {
    b.vx *= 0.999; b.vy *= 0.999;
  } else {
    let f = FRICTION;
    if ((h.sand || []).some((s) => inRect(b.x, b.y, s))) f = SAND_FRICTION;
    if ((h.ice || []).some((s) => inRect(b.x, b.y, s))) f = ICE_FRICTION;
    b.vx *= f; b.vy *= f;
    for (const z of (h.boosters || [])) if (inRect(b.x, b.y, z)) { b.vx += z.ax; b.vy += z.ay; }
    for (const z of (h.wind || [])) if (inRect(b.x, b.y, z)) { b.vx += z.ax; b.vy += z.ay; }
    for (const z of (h.slopes || [])) if (inRect(b.x, b.y, z)) { b.vx += z.ax; b.vy += z.ay; }
    for (const rz of (h.ramps || [])) {
      if (inRect(b.x, b.y, rz)) {
        const sp = Math.hypot(b.vx, b.vy);
        if (sp > RAMP_MIN_SPEED) {
          b.vz = Math.min(JUMP_VZ_MAX, 3.5 + sp * 0.5);
          b.z = 0.01;
          sfx('jump');
        }
        break;
      }
    }
  }

  if (b.x < BALL_R) { b.x = BALL_R; b.vx *= -0.7; }
  if (b.x > wd.w - BALL_R) { b.x = wd.w - BALL_R; b.vx *= -0.7; }
  if (b.y < BALL_R) { b.y = BALL_R; b.vy *= -0.7; }
  if (b.y > wd.h - BALL_R) { b.y = wd.h - BALL_R; b.vy *= -0.7; }

  if (!airborne) {
    for (const w of (h.walls || [])) testCollideRect(b, w);
    for (const w of currentMovers(h, t)) testCollideRect(b, w);
    for (const g of (h.gates || [])) if (!testGatePassable(b, g)) testCollideRect(b, g);
    for (const m of (h.bumpers || [])) testCollideBumper(b, m);
    testCollideMills(b, h, t);
    testPortals(b, h);
  }

  if (!airborne && (h.water || []).some((wt) => inRect(b.x, b.y, wt))) {
    b.x = h.start.x; b.y = h.start.y; b.vx = 0; b.vy = 0; b.z = 0; b.vz = 0;
    test.strokes++;
    sfx('splash');
    testFlash('Splash ! +1 coup');
  }

  if (!airborne) {
    const dh = Math.hypot(b.x - h.hole.x, b.y - h.hole.y);
    if (dh < HOLE_R - 4 && Math.hypot(b.vx, b.vy) < 6) {
      test.finished = true;
      b.x = h.hole.x; b.y = h.hole.y; b.vx = 0; b.vy = 0; b.z = 0; b.vz = 0;
      test.resetAt = performance.now() + 1600;
      testFlash(`⛳ En ${test.strokes} coup${test.strokes > 1 ? 's' : ''} !`);
      sfx('sink');
    } else if (dh < HOLE_R && Math.hypot(b.vx, b.vy) < 9) {
      b.vx += (h.hole.x - b.x) * 0.08;
      b.vy += (h.hole.y - b.y) * 0.08;
    }
  }

  if (!testMoving()) { b.vx = 0; b.vy = 0; }
}

// --- Rendu du mode test (1:1, caméra) ---
function drawTestMode(t) {
  const h = holes[curHole];
  const b = test.ball;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#12241a'; ctx.fillRect(0, 0, W, H);
  ctx.translate(-Math.round(test.cam.x), -Math.round(test.cam.y));

  drawHoleScene(ctx, h, t, {});
  drawStartMarker(h.start);

  if (test.aiming) {
    const dx = test.aimStart.x - test.aimCur.x;
    const dy = test.aimStart.y - test.aimCur.y;
    const d = Math.hypot(dx, dy);
    const power = Math.min(d / 8, MAX_POWER);
    const len = (power / MAX_POWER) * 120;
    const a = Math.atan2(dy, dx);
    const k = power / MAX_POWER;
    ctx.strokeStyle = `rgb(${Math.round(120 + k * 135)},${Math.round(220 - k * 180)},80)`;
    ctx.lineWidth = 4; ctx.setLineDash([8, 6]);
    ctx.beginPath(); ctx.moveTo(b.x, b.y);
    ctx.lineTo(b.x + Math.cos(a) * len, b.y + Math.sin(a) * len); ctx.stroke();
    ctx.setLineDash([]);
  }

  // balle (avec altitude + ombre, comme en jeu)
  const by = b.y - b.z;
  if (b.z > 1) {
    const sh = Math.max(0.35, 1 - b.z / 90);
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    ctx.beginPath(); ctx.ellipse(b.x, b.y + 3, BALL_R * sh, BALL_R * 0.6 * sh, 0, 0, Math.PI * 2); ctx.fill();
  }
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.4)'; ctx.shadowBlur = 6; ctx.shadowOffsetY = 3;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.arc(b.x, by, BALL_R, 0, Math.PI * 2); ctx.fill();
  ctx.restore();

  ctx.restore(); // espace écran : HUD du test
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  roundRect(ctx, 10, 10, 200, 30, 8); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.font = 'bold 14px system-ui';
  ctx.fillText(`▶ Test — coups : ${test.strokes}`, 22, 30);
  if (test.msg && performance.now() < test.msgUntil) {
    ctx.font = 'bold 24px system-ui'; ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillText(test.msg, W / 2 + 2, 82);
    ctx.fillStyle = '#fff'; ctx.fillText(test.msg, W / 2, 80);
    ctx.textAlign = 'left';
  }
}

// --- Rendu ---
function drawStartMarker(s) {
  ctx.save();
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(s.x, s.y, 9, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.font = 'bold 10px system-ui'; ctx.textAlign = 'center';
  ctx.fillText('DÉP', s.x, s.y - 13);
  ctx.textAlign = 'left'; ctx.restore();
}
function outline(o, key, end) {
  ctx.save();
  ctx.strokeStyle = '#ffe14d'; ctx.lineWidth = 2.5; ctx.setLineDash([6, 4]);
  if (key === 'start' || key === 'hole') { ctx.beginPath(); ctx.arc(o.x, o.y, key === 'hole' ? HOLE_R + 3 : 12, 0, Math.PI * 2); ctx.stroke(); }
  else if (key === 'portals') { const cx = end === 'b' ? o.bx : o.ax, cy = end === 'b' ? o.by : o.ay; ctx.beginPath(); ctx.arc(cx, cy, (o.r || 22) + 3, 0, Math.PI * 2); ctx.stroke(); }
  else if (key === 'bumpers') { ctx.beginPath(); ctx.arc(o.x, o.y, (o.r || BUMPER_R) + 3, 0, Math.PI * 2); ctx.stroke(); }
  else if (key === 'mills') { ctx.beginPath(); ctx.arc(o.x, o.y, (o.r || 70) + 3, 0, Math.PI * 2); ctx.stroke(); }
  else if (key === 'powerups') { ctx.beginPath(); ctx.arc(o.x, o.y, PU_R + 4, 0, Math.PI * 2); ctx.stroke(); }
  else { ctx.strokeRect(o.x - 2, o.y - 2, o.w + 4, o.h + 4); }
  ctx.setLineDash([]); ctx.restore();
}
function render() {
  if (testing) { // mode test : physique + rendu 1:1 caméra
    const t = performance.now() / 1000;
    testStep(t);
    testCamUpdate();
    drawTestMode(t);
    requestAnimationFrame(render);
    return;
  }
  const h = holes[curHole];
  const s = viewScale();
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#12241a'; ctx.fillRect(0, 0, W, H); // fond hors-monde
  ctx.scale(s, s); // le monde entier tient dans le canvas (grands terrains)
  drawHoleScene(ctx, h, performance.now() / 1000, {});
  drawStartMarker(h.start);

  if (drag && drag.mode === 'rect') {
    const x = Math.min(drag.x0, drag.x1), y = Math.min(drag.y0, drag.y1);
    ctx.save(); ctx.strokeStyle = '#fff'; ctx.setLineDash([5, 4]); ctx.lineWidth = 2 / s;
    ctx.strokeRect(x, y, Math.abs(drag.x1 - drag.x0), Math.abs(drag.y1 - drag.y0));
    ctx.setLineDash([]); ctx.restore();
  }
  if (pendingPortal) {
    ctx.save(); ctx.strokeStyle = '#9b6bff'; ctx.lineWidth = 2; ctx.setLineDash([4, 3]);
    ctx.beginPath(); ctx.arc(pendingPortal.ax, pendingPortal.ay, clampR(params.r), 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]); ctx.fillStyle = '#c79cff'; ctx.font = '11px system-ui'; ctx.textAlign = 'center';
    ctx.fillText('sortie ?', pendingPortal.ax, pendingPortal.ay - clampR(params.r) - 4); ctx.textAlign = 'left'; ctx.restore();
  }
  if (selected) { const o = selected.key === 'start' ? h.start : selected.key === 'hole' ? h.hole : h[selected.key][selected.index]; if (o) outline(o, selected.key, selected.end); }
  ctx.restore();
  requestAnimationFrame(render);
}

// --- Sauvegarde (POST) ---
function save() {
  const name = edName.value.trim();
  if (!name) { setStatus('Donne un nom au parcours.', 'err'); return; }
  for (let i = 0; i < holes.length; i++) {
    if (!holes[i].start || !holes[i].hole) { setStatus(`Trou ${i + 1} : place le départ et le trou.`, 'err'); return; }
  }
  const body = { name, author: edAuthor.value.trim(), holes };
  setStatus('Enregistrement…');
  fetch('/api/levels', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    .then((r) => r.json().then((j) => ({ ok: r.ok, j })))
    .then(({ ok, j }) => {
      if (ok && j.id) setStatus(`✅ Enregistré ! « ${j.name} » apparaît dans le sélecteur du salon.`, 'ok');
      else setStatus('Erreur : ' + (j.error || 'inconnue'), 'err');
    })
    .catch(() => setStatus('Erreur réseau — le serveur tourne ?', 'err'));
}
document.getElementById('ed-save').addEventListener('click', save);

// --- Démarrage ---
renderHoles();
renderParams();
render();

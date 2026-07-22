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
  const m = String(edWorld.value).match(/^(\d+)x(\d+)$/);
  if (!m) return;
  const w = +m[1], hh = +m[2];
  if (w === 800 && hh === 560) delete holes[curHole].world;
  else holes[curHole].world = { w, h: hh };
});
edHoles.addEventListener('click', (e) => {
  const b = e.target.closest('[data-hole]'); if (!b) return;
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

// --- Interaction souris/tactile (coordonnées MONDE via le zoom) ---
function pos(e) {
  const r = canvas.getBoundingClientRect();
  const p = e.touches ? e.touches[0] : e;
  const s = viewScale();
  return {
    x: (p.clientX - r.left) * (W / r.width) / s,
    y: (p.clientY - r.top) * (H / r.height) / s,
  };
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
  if (!drag) return;
  const p = pos(e); const x = clampX(p.x), y = clampY(p.y);
  if (drag.mode === 'rect') { drag.x1 = x; drag.y1 = y; }
  else if (drag.mode === 'move' && selected) { moveSelected(x - drag.lx, y - drag.ly); drag.lx = x; drag.ly = y; }
  if (e.cancelable) e.preventDefault();
}
function onUp(e) {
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
  if ((e.key === 'Delete' || e.key === 'Backspace') && selected && selected.index != null) {
    holes[curHole][selected.key].splice(selected.index, 1);
    selected = null; renderParams();
  }
});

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

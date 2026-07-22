// ===== Rendu partagé du terrain (jeu + éditeur) =====
// Fonctions AUTONOMES : le contexte `ctx` est passé en paramètre, aucune
// dépendance à l'état du jeu. Chargé AVANT game.js (index.html) et avant
// editor.js (editor.html). Les couches dynamiques (balle, visée, fantômes,
// bannière, fx) restent dans game.js.

const HOLE_R = 16;               // rayon du trou (partagé rendu + physique)
const BUMPER_R = 26;             // rayon par défaut d'un plot
const PU_R = 14;                 // rayon d'un jeton de power-up
// Les bonus sont des boîtes MYSTÈRE : le type (aimant, bombe, gel…) est tiré
// au hasard par le serveur au moment du ramassage — le jeton est donc rendu
// pareil partout : un 🎁 avec un anneau arc-en-ciel.
const EMPTY_SET = new Set();

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// position courante d'un mur mobile (t = horloge en secondes)
function moverRect(m, t) {
  const off = Math.sin((t / m.period) * Math.PI * 2 + m.phase) * m.range;
  return m.axis === 'x'
    ? { x: m.x + off, y: m.y, w: m.w, h: m.h }
    : { x: m.x, y: m.y + off, w: m.w, h: m.h };
}
function currentMovers(h, t) {
  return (h.movers || []).map((m) => moverRect(m, t));
}

function drawBoosters(ctx, h) {
  for (const z of (h.boosters || [])) {
    ctx.fillStyle = 'rgba(110,225,255,0.18)';
    roundRect(ctx, z.x, z.y, z.w, z.h, 10); ctx.fill();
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

function drawMovers(ctx, h, t) {
  for (const w of currentMovers(h, t)) {
    ctx.fillStyle = '#7a4a8c'; roundRect(ctx, w.x, w.y, w.w, w.h, 5); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.12)'; roundRect(ctx, w.x, w.y, w.w, 4, 2); ctx.fill();
  }
}

function drawIce(ctx, h) {
  for (const z of (h.ice || [])) {
    ctx.fillStyle = 'rgba(200,235,255,0.55)'; roundRect(ctx, z.x, z.y, z.w, z.h, 14); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = 2;
    roundRect(ctx, z.x, z.y, z.w, z.h, 14); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.25)'; roundRect(ctx, z.x + 8, z.y + 8, z.w - 16, 8, 4); ctx.fill();
  }
}

function drawWind(ctx, h, t) {
  for (const z of (h.wind || [])) {
    ctx.fillStyle = 'rgba(180,220,255,0.10)'; roundRect(ctx, z.x, z.y, z.w, z.h, 8); ctx.fill();
    const ang = Math.atan2(z.ay, z.ax);
    const dx = Math.cos(ang), dy = Math.sin(ang);
    const drift = (t * 60) % 40;
    ctx.strokeStyle = 'rgba(210,235,255,0.35)'; ctx.lineWidth = 2;
    for (let gx = z.x + 20; gx < z.x + z.w - 10; gx += 46) {
      for (let gy = z.y + 20; gy < z.y + z.h - 10; gy += 46) {
        const ox = gx + dx * drift, oy = gy + dy * drift;
        ctx.beginPath();
        ctx.moveTo(ox - dx * 12, oy - dy * 12);
        ctx.lineTo(ox + dx * 12, oy + dy * 12);
        ctx.stroke();
      }
    }
  }
}

function drawBumpers(ctx, h) {
  for (const m of (h.bumpers || [])) {
    const r = m.r || BUMPER_R;
    ctx.fillStyle = '#c23b86'; ctx.beginPath(); ctx.arc(m.x, m.y, r, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ff8ec9'; ctx.beginPath(); ctx.arc(m.x, m.y, r * 0.58, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.6)'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(m.x, m.y, r, 0, Math.PI * 2); ctx.stroke();
  }
}

function drawGates(ctx, h) {
  for (const g of (h.gates || [])) {
    ctx.fillStyle = 'rgba(120,210,150,0.30)'; roundRect(ctx, g.x, g.y, g.w, g.h, 4); ctx.fill();
    ctx.strokeStyle = 'rgba(150,240,180,0.6)'; ctx.lineWidth = 2; roundRect(ctx, g.x, g.y, g.w, g.h, 4); ctx.stroke();
    const cx = g.x + g.w / 2, cy = g.y + g.h / 2;
    const dir = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[g.dir] || [0, -1];
    const a = Math.atan2(dir[1], dir[0]);
    ctx.strokeStyle = 'rgba(230,255,235,0.9)'; ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx - dir[0] * 10, cy - dir[1] * 10);
    ctx.lineTo(cx + dir[0] * 10, cy + dir[1] * 10);
    ctx.lineTo(cx + dir[0] * 10 - Math.cos(a - 0.5) * 7, cy + dir[1] * 10 - Math.sin(a - 0.5) * 7);
    ctx.stroke();
  }
}

function drawPortals(ctx, h, t) {
  for (const p of (h.portals || [])) {
    drawPortalEnd(ctx, p.ax, p.ay, p.r || 22, '#9b6bff', t);
    drawPortalEnd(ctx, p.bx, p.by, p.r || 22, '#ff9a3f', t);
  }
}
function drawPortalEnd(ctx, x, y, r, col, t) {
  const spin = (t * 2) % (Math.PI * 2);
  ctx.save();
  ctx.strokeStyle = col; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
  ctx.globalAlpha = 0.6;
  for (let k = 0; k < 3; k++) {
    ctx.beginPath();
    ctx.arc(x, y, r * (0.35 + k * 0.22), spin + k * 1.4, spin + k * 1.4 + Math.PI);
    ctx.stroke();
  }
  ctx.globalAlpha = 1; ctx.restore();
}

// `taken` = Set d'ids momentanément pris (en attente de respawn) ; l'éditeur
// passe un Set vide. Rendu « boîte mystère » identique quel que soit le contenu.
function drawPowerups(ctx, h, t, taken) {
  taken = taken || EMPTY_SET;
  for (const pu of (h.powerups || [])) {
    if (taken.has(pu.id)) continue;
    const pulse = 1 + Math.sin(t * 4 + pu.id) * 0.08;
    const hue = Math.floor((t * 80 + pu.id * 60) % 360);
    ctx.save();
    ctx.globalAlpha = 0.9;
    ctx.fillStyle = '#2b2140';
    ctx.beginPath(); ctx.arc(pu.x, pu.y, PU_R * pulse, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = `hsl(${hue}, 85%, 65%)`; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(pu.x, pu.y, PU_R * pulse, 0, Math.PI * 2); ctx.stroke();
    ctx.font = '15px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('🎁', pu.x, pu.y + 1);
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.restore();
  }
}

// Scène statique complète d'un trou (fond + tous les obstacles + trou).
// opts.takenPU : Set d'ids de power-ups déjà pris (jeu) ; absent pour l'éditeur.
function drawHoleScene(ctx, h, t, opts) {
  opts = opts || {};
  const W = ctx.canvas.width, H = ctx.canvas.height;

  // pelouse rayée + bordure
  ctx.fillStyle = '#2f8f4e'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#2b8347';
  for (let i = 0; i < W; i += 64) ctx.fillRect(i, 0, 32, H);
  ctx.strokeStyle = '#1d5e33'; ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, W - 10, H - 10);

  for (const s of (h.sand || [])) { ctx.fillStyle = '#e3d08a'; roundRect(ctx, s.x, s.y, s.w, s.h, 14); ctx.fill(); }
  drawIce(ctx, h);
  for (const wt of (h.water || [])) {
    ctx.fillStyle = '#2f78c4'; roundRect(ctx, wt.x, wt.y, wt.w, wt.h, 14); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.12)'; roundRect(ctx, wt.x + 8, wt.y + 8, wt.w - 16, 10, 6); ctx.fill();
  }
  drawBoosters(ctx, h);
  drawWind(ctx, h, t);
  drawPortals(ctx, h, t);

  // trou + drapeau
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

  drawGates(ctx, h);
  drawBumpers(ctx, h);
  for (const w of (h.walls || [])) {
    ctx.fillStyle = '#5b3a21'; roundRect(ctx, w.x, w.y, w.w, w.h, 5); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.08)'; roundRect(ctx, w.x, w.y, w.w, 4, 2); ctx.fill();
  }
  drawMovers(ctx, h, t);
  drawPowerups(ctx, h, t, opts.takenPU);
}

if (typeof window !== 'undefined') window.drawHoleScene = drawHoleScene;

// ===== Rendu partagé du terrain (jeu + éditeur) =====
// Fonctions AUTONOMES : le contexte `ctx` est passé en paramètre, aucune
// dépendance à l'état du jeu. Chargé AVANT game.js (index.html) et avant
// editor.js (editor.html). Les couches dynamiques (balle, visée, fantômes,
// bannière, fx) restent dans game.js.

const HOLE_R = 16;               // rayon du trou (partagé rendu + physique)
const BUMPER_R = 26;             // rayon par défaut d'un plot
const PU_R = 14;                 // rayon d'un jeton de power-up

// --- Constantes PHYSIQUES partagées (jeu + mode test de l'éditeur) ---
// Une seule source de vérité : si on retouche une valeur ici, le jeu ET le
// test de l'éditeur changent ensemble (sinon l'aperçu mentirait au créateur).
// game.js ne doit PAS les redéclarer (portée globale partagée -> SyntaxError).
const BALL_R = 9;
const FRICTION = 0.985;
const SAND_FRICTION = 0.90;
const ICE_FRICTION = 0.997;       // glace : freine à peine
const BUMPER_BOOST = 1.35;        // gain d'énergie au rebond sur un plot
const PORTAL_COOLDOWN = 350;      // ms d'immunité après téléportation (anti-boucle)
const STOP_SPEED = 0.12;
const MAX_POWER = 16;
const MAX_BALL_SPEED = MAX_POWER * 1.5; // borne de vitesse (impulsions, plots…)
const GRAVITY_Z = 0.55;           // gravité verticale du saut (px/frame²)
const RAMP_MIN_SPEED = 2;         // vitesse minimale pour décoller d'un tremplin
const JUMP_VZ_MAX = 10;           // vitesse verticale max au décollage
const MILL_BLADE_R = 7;           // demi-épaisseur d'une pale de moulin (collision)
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

// Dimensions du monde d'un trou (défaut : la taille historique 800×560).
// Un trou peut déclarer `world: { w, h }` pour un terrain plus grand que
// l'écran (le jeu le suit alors à la caméra, l'éditeur zoome pour l'afficher).
function holeWorld(h) {
  const w = h && h.world;
  return { w: (w && w.w) || 800, h: (w && w.h) || 560 };
}

// --- Rendu 2.5D : bloc extrudé (ombre portée + face latérale + face du haut) ---
const WALL_EXTRUDE = 7;
function drawWallBlock(ctx, w, topColor, sideColor, r) {
  ctx.fillStyle = 'rgba(0,0,0,0.22)';                       // ombre portée
  roundRect(ctx, w.x + 4, w.y + 6, w.w, w.h, r); ctx.fill();
  ctx.fillStyle = sideColor;                                // face latérale (base)
  roundRect(ctx, w.x, w.y, w.w, w.h, r); ctx.fill();
  ctx.fillStyle = topColor;                                 // dessus, décalé vers le haut
  roundRect(ctx, w.x, w.y - WALL_EXTRUDE, w.w, w.h, r); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.10)';                 // liseré lumineux
  roundRect(ctx, w.x, w.y - WALL_EXTRUDE, w.w, 4, 2); ctx.fill();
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
  for (const w of currentMovers(h, t)) drawWallBlock(ctx, w, '#8a55a0', '#4e2c5c', 5);
}

// Tremplin 🛫 : rectangle qui fait décoller la balle (chevrons « saut »)
function drawRamps(ctx, h) {
  for (const z of (h.ramps || [])) {
    ctx.fillStyle = '#caa64c'; roundRect(ctx, z.x, z.y, z.w, z.h, 8); ctx.fill();
    ctx.fillStyle = 'rgba(120,80,20,0.5)'; roundRect(ctx, z.x, z.y + z.h - 6, z.w, 6, 3); ctx.fill();
    const cx = z.x + z.w / 2;
    ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 3;
    for (let k = 0; k < 3; k++) {
      const cy = z.y + z.h / 2 + 10 - k * 9;
      ctx.beginPath();
      ctx.moveTo(cx - 9, cy + 5); ctx.lineTo(cx, cy - 3); ctx.lineTo(cx + 9, cy + 5);
      ctx.stroke();
    }
  }
}

// Pente ⛰ : zone de force rendue en dégradé (sombre en haut de pente,
// clair en bas) + chevrons dans le sens de la descente (= sens de la poussée).
function drawSlopes(ctx, h) {
  for (const s of (h.slopes || [])) {
    const ang = Math.atan2(s.ay, s.ax);
    const cx = s.x + s.w / 2, cy = s.y + s.h / 2;
    const half = (Math.abs(Math.cos(ang)) * s.w + Math.abs(Math.sin(ang)) * s.h) / 2 || 1;
    let fill = 'rgba(0,0,0,0.15)';
    if (ctx.createLinearGradient) {
      const g = ctx.createLinearGradient(cx - Math.cos(ang) * half, cy - Math.sin(ang) * half,
        cx + Math.cos(ang) * half, cy + Math.sin(ang) * half);
      if (g && g.addColorStop) {
        g.addColorStop(0, 'rgba(0,0,0,0.22)');
        g.addColorStop(1, 'rgba(255,255,255,0.14)');
        fill = g;
      }
    }
    ctx.fillStyle = fill; roundRect(ctx, s.x, s.y, s.w, s.h, 10); ctx.fill();
    const dx = Math.cos(ang), dy = Math.sin(ang);
    ctx.strokeStyle = 'rgba(255,255,255,0.4)'; ctx.lineWidth = 2;
    for (let gx = s.x + 24; gx < s.x + s.w - 12; gx += 52) {
      for (let gy = s.y + 24; gy < s.y + s.h - 12; gy += 52) {
        ctx.beginPath();
        ctx.moveTo(gx - dx * 9, gy - dy * 9);
        ctx.lineTo(gx + dx * 9, gy + dy * 9);
        ctx.lineTo(gx + dx * 9 - Math.cos(ang - 0.5) * 6, gy + dy * 9 - Math.sin(ang - 0.5) * 6);
        ctx.stroke();
      }
    }
  }
}

// Moulin 🎡 : pales en rotation (l'angle vient de l'horloge serveur, comme
// les movers → identique chez tous les joueurs). La physique échantillonne
// les pales en petits cercles (cf. collideMills, game.js).
function millAngle(m, t, i) {
  const blades = m.blades || 4;
  const period = m.period || 6;
  // Réduire AVANT usage : t est une horloge epoch (~1,8e9 s) et ctx.rotate()
  // travaille en float32 — non réduit, l'angle serait quantifié par pas
  // énormes et le moulin paraîtrait immobile (les portails font pareil).
  const spin = ((t % period) / period) * Math.PI * 2;
  return spin + (m.phase || 0) + (i * Math.PI * 2) / blades;
}
function drawMills(ctx, h, t) {
  for (const m of (h.mills || [])) {
    const R = m.r || 70;
    const blades = m.blades || 4;
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.20)';                    // ombre du moulin
    ctx.beginPath(); ctx.arc(m.x + 5, m.y + 7, 15, 0, Math.PI * 2); ctx.fill();
    for (let i = 0; i < blades; i++) {
      const a = millAngle(m, t, i);
      ctx.save();
      ctx.translate(m.x, m.y); ctx.rotate(a);
      ctx.fillStyle = 'rgba(0,0,0,0.18)';
      roundRect(ctx, 0, -6 + 5, R, 12, 6); ctx.fill();      // ombre de pale
      ctx.fillStyle = '#a33c3c';
      roundRect(ctx, 0, -6, R, 12, 6); ctx.fill();          // pale
      ctx.fillStyle = 'rgba(255,255,255,0.25)';
      roundRect(ctx, 0, -6, R, 4, 2); ctx.fill();
      ctx.restore();
    }
    ctx.fillStyle = '#5b3a21';                              // moyeu
    ctx.beginPath(); ctx.arc(m.x, m.y, 13, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#8a5a2b';
    ctx.beginPath(); ctx.arc(m.x, m.y, 7, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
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
    ctx.fillStyle = 'rgba(0,0,0,0.22)';                    // ombre (relief 2.5D)
    ctx.beginPath(); ctx.arc(m.x + 4, m.y + 6, r, 0, Math.PI * 2); ctx.fill();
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
// Dessine aux dimensions du MONDE du trou (holeWorld) — pas du canvas : le jeu
// applique une translation caméra, l'éditeur une échelle d'ajustement.
function drawHoleScene(ctx, h, t, opts) {
  opts = opts || {};
  const wd = holeWorld(h);
  const W = wd.w, H = wd.h;

  // pelouse rayée + bordure
  ctx.fillStyle = '#2f8f4e'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#2b8347';
  for (let i = 0; i < W; i += 64) ctx.fillRect(i, 0, 32, H);
  ctx.strokeStyle = '#1d5e33'; ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, W - 10, H - 10);

  drawSlopes(ctx, h); // relief du sol, sous tout le reste
  for (const s of (h.sand || [])) { ctx.fillStyle = '#e3d08a'; roundRect(ctx, s.x, s.y, s.w, s.h, 14); ctx.fill(); }
  drawIce(ctx, h);
  for (const wt of (h.water || [])) {
    ctx.fillStyle = '#2f78c4'; roundRect(ctx, wt.x, wt.y, wt.w, wt.h, 14); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.12)'; roundRect(ctx, wt.x + 8, wt.y + 8, wt.w - 16, 10, 6); ctx.fill();
  }
  drawBoosters(ctx, h);
  drawRamps(ctx, h);
  drawWind(ctx, h, t);
  drawPortals(ctx, h, t);

  // trou + drapeau (avec ombre du mât)
  ctx.fillStyle = '#0c130d';
  ctx.beginPath(); ctx.arc(h.hole.x, h.hole.y, HOLE_R, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.25)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(h.hole.x, h.hole.y); ctx.lineTo(h.hole.x + 14, h.hole.y + 10); ctx.stroke();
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
  for (const w of (h.walls || [])) drawWallBlock(ctx, w, '#6b4527', '#3a2010', 5);
  drawMovers(ctx, h, t);
  drawMills(ctx, h, t);
  drawPowerups(ctx, h, t, opts.takenPU);
}

if (typeof window !== 'undefined') window.drawHoleScene = drawHoleScene;

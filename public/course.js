// ===== Données de parcours du Mini Golf =====
// Ce fichier ne contient QUE des données (aucune logique). Il est chargé AVANT
// game.js dans index.html, et expose le tableau global `COURSE`.
//
// Ajouter un trou = ajouter une entrée ici. Format d'un trou :
//   par       : nombre de coups de référence
//   start     : { x, y }  position de départ de la balle
//   hole      : { x, y }  position du trou
//   walls     : [{ x, y, w, h }]                 murs pleins (rebond)
//   sand      : [{ x, y, w, h }]                 sable (ralentit fort)
//   ice       : [{ x, y, w, h }]                 glace (glisse, freine à peine)
//   water     : [{ x, y, w, h }]                 eau (+1 coup, retour au départ)
//   boosters  : [{ x, y, w, h, ax, ay }]         accélérateur constant (tapis)
//   wind      : [{ x, y, w, h, ax, ay }]         poussée continue douce (vent)
//   bumpers   : [{ x, y, r }]                    plot rebondissant (gagne de l'énergie)
//   gates     : [{ x, y, w, h, dir }]            sas à sens unique ('up'|'down'|'left'|'right')
//   portals   : [{ ax, ay, bx, by, r }]          paire de téléporteurs (bidirectionnel)
//   movers    : [{ x, y, w, h, axis, range, period, phase }]  mur oscillant
//   ramps     : [{ x, y, w, h }]                 tremplin 🛫 (la balle décolle selon sa vitesse)
//   slopes    : [{ x, y, w, h, ax, ay }]         pente ⛰ (force continue, rendue en dégradé)
//   mills     : [{ x, y, r, period, blades, phase }]  moulin 🎡 (pales tournantes)
//   world     : { w, h }                         taille du terrain (défaut 800×560 ;
//                                                plus grand -> caméra + minimap en jeu)
//   powerups  : [{ id, x, y }]                   bonus MYSTÈRE 🎁 : le type
//       (magnet/shield/speed/mulligan/bowling/freeze/bomb/invert/wall) est
//       tiré au hasard PAR LE SERVEUR au ramassage, puis le jeton réapparaît.
//
// Tous les obstacles sauf `powerups` sont 100 % côté client (le serveur ne
// connaît que les `par`). Les power-ups sont arbitrés par le serveur via leur `id`
// (unique DANS un trou).

// `let` (et non `const`) : game.js réassigne COURSE à l'exécution pour charger
// un parcours custom venu du serveur. En scripts classiques, ce binding de
// portée globale est partagé, donc la réassignation est vue par game.js.
let COURSE = [
  // ---------- Trous d'origine (1 à 9) ----------
  { par: 2, start: { x: 120, y: 280 }, hole: { x: 680, y: 280 },
    walls: [{ x: 385, y: 120, w: 30, h: 130 }, { x: 385, y: 310, w: 30, h: 130 }],
    sand: [{ x: 470, y: 210, w: 110, h: 140 }], water: [],
    movers: [{ x: 600, y: 140, w: 26, h: 110, axis: 'y', range: 120, period: 3.4, phase: 0 }] },

  { par: 3, start: { x: 90, y: 470 }, hole: { x: 710, y: 90 },
    walls: [{ x: 280, y: 0, w: 30, h: 320 }, { x: 520, y: 240, w: 30, h: 320 }],
    sand: [{ x: 600, y: 130, w: 110, h: 90 }], water: [{ x: 360, y: 300, w: 120, h: 130 }],
    powerups: [{ id: 0, x: 420, y: 120 }] },

  { par: 3, start: { x: 100, y: 470 }, hole: { x: 700, y: 100 },
    walls: [{ x: 250, y: 200, w: 30, h: 360 }, { x: 500, y: 0, w: 30, h: 360 }],
    sand: [{ x: 330, y: 380, w: 120, h: 120 }], water: [],
    boosters: [{ x: 540, y: 380, w: 150, h: 120, ax: 0, ay: -0.28 }] },

  { par: 4, start: { x: 130, y: 120 }, hole: { x: 130, y: 450 },
    walls: [{ x: 0, y: 265, w: 540, h: 30 }],
    sand: [{ x: 560, y: 200, w: 120, h: 160 }], water: [],
    powerups: [{ id: 0, x: 650, y: 450 }] },

  { par: 3, start: { x: 110, y: 470 }, hole: { x: 700, y: 110 },
    walls: [],
    sand: [{ x: 600, y: 380, w: 140, h: 120 }], water: [{ x: 280, y: 180, w: 280, h: 240 }],
    movers: [{ x: 120, y: 60, w: 120, h: 24, axis: 'x', range: 150, period: 3, phase: 0 }] },

  { par: 4, start: { x: 90, y: 90 }, hole: { x: 710, y: 470 },
    walls: [{ x: 220, y: 0, w: 30, h: 400 }, { x: 430, y: 160, w: 30, h: 400 }, { x: 620, y: 0, w: 30, h: 400 }],
    sand: [{ x: 300, y: 430, w: 100, h: 100 }], water: [],
    powerups: [{ id: 0, x: 340, y: 80 }] },

  { par: 3, start: { x: 120, y: 440 }, hole: { x: 680, y: 120 },
    walls: [{ x: 330, y: 0, w: 30, h: 300 }, { x: 470, y: 260, w: 30, h: 300 }],
    sand: [{ x: 250, y: 380, w: 120, h: 120 }, { x: 540, y: 120, w: 120, h: 120 }], water: [] },

  { par: 4, start: { x: 120, y: 470 }, hole: { x: 680, y: 90 },
    walls: [{ x: 300, y: 150, w: 200, h: 260 }],
    sand: [{ x: 150, y: 120, w: 120, h: 120 }], water: [{ x: 540, y: 380, w: 160, h: 120 }],
    powerups: [{ id: 0, x: 400, y: 480 }] },

  { par: 5, start: { x: 80, y: 500 }, hole: { x: 720, y: 60 },
    walls: [{ x: 200, y: 0, w: 30, h: 380 }, { x: 380, y: 200, w: 30, h: 360 }, { x: 560, y: 0, w: 30, h: 380 }],
    sand: [{ x: 620, y: 420, w: 140, h: 120 }], water: [{ x: 260, y: 420, w: 100, h: 100 }],
    powerups: [{ id: 0, x: 300, y: 100 }] },

  // ---------- Nouveaux trous (10 à 15) ----------

  // 10 — Patinoire : grande plaque de glace, la balle glisse loin.
  { par: 3, start: { x: 100, y: 280 }, hole: { x: 700, y: 280 },
    walls: [{ x: 390, y: 0, w: 30, h: 150 }, { x: 390, y: 410, w: 30, h: 150 }],
    ice: [{ x: 250, y: 170, w: 320, h: 220 }],
    powerups: [{ id: 0, x: 405, y: 90 }] },

  // 11 — Flipper : des plots renvoient la balle avec plus d'énergie.
  { par: 3, start: { x: 100, y: 480 }, hole: { x: 700, y: 90 },
    bumpers: [{ x: 340, y: 320, r: 28 }, { x: 500, y: 210, r: 28 }, { x: 250, y: 190, r: 22 }],
    powerups: [{ id: 0, x: 640, y: 470 }, { id: 1, x: 150, y: 150 }] },

  // 12 — Téléporteur : une rivière coupe le terrain, le portail la franchit.
  { par: 3, start: { x: 100, y: 280 }, hole: { x: 700, y: 280 },
    water: [{ x: 360, y: 0, w: 80, h: 560 }],
    portals: [{ ax: 220, ay: 280, bx: 580, by: 280, r: 24 }],
    powerups: [{ id: 0, x: 580, y: 110 }] },

  // 13 — Cliquet : un sas ne laisse passer que vers le haut (pas de retour).
  { par: 4, start: { x: 110, y: 470 }, hole: { x: 700, y: 90 },
    walls: [{ x: 250, y: 250, w: 30, h: 310 }, { x: 470, y: 0, w: 30, h: 300 }],
    sand: [{ x: 320, y: 120, w: 120, h: 110 }],
    gates: [{ x: 280, y: 210, w: 190, h: 22, dir: 'up' }],
    powerups: [{ id: 0, x: 150, y: 110 }, { id: 1, x: 600, y: 470 }] },

  // 14 — Souffle : un courant ascendant pousse la balle vers le trou.
  { par: 4, start: { x: 110, y: 480 }, hole: { x: 700, y: 100 },
    wind: [{ x: 300, y: 0, w: 200, h: 560, ax: 0, ay: -0.12 }],
    sand: [{ x: 560, y: 390, w: 150, h: 130 }],
    walls: [{ x: 250, y: 300, w: 30, h: 260 }],
    powerups: [{ id: 0, x: 400, y: 300 }] },

  // 15 — Grande finale : glace + plots + mur mobile + portail + deux bonus.
  { par: 5, start: { x: 80, y: 500 }, hole: { x: 720, y: 60 },
    walls: [{ x: 200, y: 0, w: 30, h: 360 }, { x: 560, y: 200, w: 30, h: 360 }],
    ice: [{ x: 300, y: 380, w: 150, h: 150 }],
    bumpers: [{ x: 430, y: 150, r: 24 }],
    portals: [{ ax: 120, ay: 120, bx: 470, by: 470, r: 22 }],
    movers: [{ x: 630, y: 100, w: 26, h: 130, axis: 'y', range: 130, period: 3.2, phase: 0 }],
    powerups: [{ id: 0, x: 680, y: 430 }, { id: 1, x: 300, y: 90 }, { id: 2, x: 500, y: 300 }] },

  // ---------- Trous 16 à 18 : saut, moulin, grand monde ----------

  // 16 — Tremplin : une rivière trop large… sauf en la survolant. Prends de
  // l'élan, roule sur le tremplin et la balle décolle par-dessus l'eau.
  // Le bunker de sable derrière la rivière rattrape les tirs trop puissants
  // (sinon la balle re-roulerait dans l'eau au retour).
  { par: 3, start: { x: 100, y: 280 }, hole: { x: 700, y: 280 },
    water: [{ x: 340, y: 40, w: 130, h: 480 }],
    ramps: [{ x: 210, y: 220, w: 100, h: 120 }],
    sand: [{ x: 480, y: 190, w: 170, h: 180 }],
    powerups: [{ id: 0, x: 620, y: 110 }] },

  // 17 — Moulin : des pales tournantes gardent l'approche du trou.
  { par: 3, start: { x: 100, y: 280 }, hole: { x: 660, y: 280 },
    mills: [{ x: 450, y: 280, r: 85, period: 5, blades: 4, phase: 0 }],
    walls: [{ x: 250, y: 0, w: 26, h: 170 }, { x: 250, y: 390, w: 26, h: 170 }],
    powerups: [{ id: 0, x: 420, y: 80 }] },

  // 18 — Grand voyage : monde 1600×1120 (caméra + minimap), pentes, tremplin
  // au-dessus d'un lac, moulin final. Un vrai par 6 en plusieurs zones.
  { par: 6, world: { w: 1600, h: 1120 }, start: { x: 140, y: 980 }, hole: { x: 1460, y: 140 },
    walls: [
      { x: 0, y: 760, w: 900, h: 28 },        // séparation zone départ
      { x: 1100, y: 340, w: 28, h: 780 },     // couloir final
      { x: 520, y: 300, w: 28, h: 320 },
    ],
    slopes: [
      { x: 60, y: 820, w: 380, h: 240, ax: 0.09, ay: 0 },   // pousse vers la droite
      { x: 1160, y: 500, w: 380, h: 260, ax: 0, ay: -0.07 },// remontée du couloir final
    ],
    sand: [{ x: 620, y: 820, w: 200, h: 160 }],
    water: [{ x: 700, y: 300, w: 300, h: 380 }],
    ramps: [{ x: 560, y: 640, w: 120, h: 100 }],            // saute le lac vers le nord-est
    ice: [{ x: 1180, y: 120, w: 260, h: 220 }],
    bumpers: [{ x: 1000, y: 180, r: 26 }, { x: 880, y: 120, r: 22 }],
    mills: [{ x: 1330, y: 380, r: 90, period: 6, blades: 3, phase: 0 }],
    portals: [{ ax: 160, ay: 120, bx: 480, by: 900, r: 24 }],
    powerups: [{ id: 0, x: 300, y: 640 }, { id: 1, x: 1240, y: 900 }, { id: 2, x: 700, y: 120 }] },
];

// Rend le parcours accessible aussi via window (robustesse selon l'ordre de chargement).
if (typeof window !== 'undefined') window.COURSE = COURSE;

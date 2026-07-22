// ===== Sons synthétisés (Web Audio, zéro fichier, zéro dépendance) =====
// API globale : sfx('hit', { power }) — appelable depuis game.js.
// No-op complet si Web Audio est indisponible (tests headless, vieux
// navigateurs) : AUCUNE exception ne doit sortir d'ici.

const sound = {
  on: true,
  ctx: null,
  last: {}, // dernier déclenchement par nom (throttle anti-mitraille)
};
try { sound.on = localStorage.getItem('golf-sound') !== '0'; } catch { /* headless */ }

function audioCtx() {
  const AC = (typeof window !== 'undefined') && (window.AudioContext || window.webkitAudioContext);
  if (!AC) return null;
  if (!sound.ctx) { try { sound.ctx = new AC(); } catch { return null; } }
  // les navigateurs démarrent l'audio « suspendu » tant qu'aucun geste utilisateur
  if (sound.ctx.state === 'suspended') { try { sound.ctx.resume(); } catch { /* pas encore de geste */ } }
  return sound.ctx;
}

// Oscillateur avec enveloppe (freq -> to sur la durée)
function tone(ac, o) {
  const t0 = ac.currentTime + (o.delay || 0);
  const dur = o.dur || 0.15;
  const osc = ac.createOscillator(), g = ac.createGain();
  osc.type = o.type || 'sine';
  osc.frequency.setValueAtTime(o.freq || 440, t0);
  if (o.to && o.to !== o.freq) osc.frequency.exponentialRampToValueAtTime(Math.max(30, o.to), t0 + dur);
  g.gain.setValueAtTime(o.vol || 0.2, t0);
  g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
  osc.connect(g); g.connect(ac.destination);
  osc.start(t0); osc.stop(t0 + dur + 0.03);
}

// Bruit blanc filtré avec enveloppe (impacts, eau, explosion)
function noiseBurst(ac, o) {
  const dur = o.dur || 0.2;
  const t0 = ac.currentTime + (o.delay || 0);
  const n = Math.max(1, Math.floor(ac.sampleRate * dur));
  const buf = ac.createBuffer(1, n, ac.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
  const src = ac.createBufferSource(); src.buffer = buf;
  const f = ac.createBiquadFilter();
  f.type = o.filter || 'lowpass';
  f.frequency.setValueAtTime(o.freq || 1000, t0);
  if (o.slide) f.frequency.exponentialRampToValueAtTime(Math.max(40, (o.freq || 1000) + o.slide), t0 + dur);
  const g = ac.createGain();
  g.gain.setValueAtTime(o.vol || 0.2, t0);
  g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
  src.connect(f); f.connect(g); g.connect(ac.destination);
  src.start(t0);
}

// Catalogue : chaque son est une petite recette synthétique.
const SFX = {
  hit(ac, o) { // frappe : intensité selon la puissance du coup
    const p = Math.min(1, ((o && o.power) || 8) / 16);
    noiseBurst(ac, { dur: 0.06, vol: 0.12 + p * 0.2, freq: 700 + p * 1600 });
    tone(ac, { type: 'triangle', freq: 170 + p * 170, to: 90, dur: 0.09, vol: 0.25 });
  },
  bounce(ac) { tone(ac, { type: 'triangle', freq: 320, to: 190, dur: 0.06, vol: 0.13 }); },
  bumper(ac) { tone(ac, { type: 'square', freq: 520, to: 740, dur: 0.08, vol: 0.1 }); },
  portal(ac) { tone(ac, { type: 'sine', freq: 300, to: 1200, dur: 0.22, vol: 0.12 }); },
  splash(ac) {
    noiseBurst(ac, { dur: 0.35, vol: 0.28, freq: 900, slide: -700 });
    tone(ac, { type: 'sine', freq: 300, to: 80, dur: 0.3, vol: 0.12 });
  },
  sink(ac) {
    tone(ac, { type: 'sine', freq: 660, dur: 0.12, vol: 0.2 });
    tone(ac, { type: 'sine', freq: 880, dur: 0.22, vol: 0.2, delay: 0.1 });
  },
  powerup(ac) { [523, 659, 784].forEach((f, i) => tone(ac, { type: 'triangle', freq: f, dur: 0.1, vol: 0.14, delay: i * 0.07 })); },
  collide(ac) {
    noiseBurst(ac, { dur: 0.05, vol: 0.22, freq: 2200 });
    tone(ac, { type: 'triangle', freq: 240, to: 150, dur: 0.07, vol: 0.2 });
  },
  bomb(ac) {
    noiseBurst(ac, { dur: 0.5, vol: 0.4, freq: 450, slide: -380 });
    tone(ac, { type: 'sine', freq: 120, to: 40, dur: 0.45, vol: 0.35 });
  },
  freeze(ac) { [1400, 1800, 2300].forEach((f, i) => tone(ac, { type: 'sine', freq: f, to: f * 0.8, dur: 0.14, vol: 0.07, delay: i * 0.05 })); },
  invert(ac) {
    tone(ac, { type: 'sawtooth', freq: 400, to: 150, dur: 0.3, vol: 0.09 });
    tone(ac, { type: 'sawtooth', freq: 430, to: 170, dur: 0.3, vol: 0.07, delay: 0.05 });
  },
  wall(ac) {
    tone(ac, { type: 'square', freq: 140, dur: 0.08, vol: 0.16 });
    tone(ac, { type: 'square', freq: 140, dur: 0.06, vol: 0.12, delay: 0.09 });
  },
  emote(ac) { tone(ac, { type: 'sine', freq: 700, to: 1050, dur: 0.09, vol: 0.09 }); },
  jump(ac) { tone(ac, { type: 'sine', freq: 250, to: 720, dur: 0.18, vol: 0.13 }); },
  mill(ac) { tone(ac, { type: 'square', freq: 200, to: 320, dur: 0.09, vol: 0.12 }); },
  win(ac) { [523, 659, 784, 1047].forEach((f, i) => tone(ac, { type: 'triangle', freq: f, dur: i === 3 ? 0.4 : 0.13, vol: 0.16, delay: i * 0.13 })); },
};

// Certains sons peuvent se déclencher en rafale (rebonds) : throttle par nom.
const SFX_MIN_GAP = { bounce: 70, collide: 130, bumper: 90, emote: 90, wall: 120 };

function sfx(name, opts) {
  if (!sound.on) return;
  try {
    const ac = audioCtx();
    if (!ac) return;
    const now = (typeof performance !== 'undefined' ? performance.now() : 0);
    if (now - (sound.last[name] || 0) < (SFX_MIN_GAP[name] || 40)) return;
    sound.last[name] = now;
    const fn = SFX[name];
    if (fn) fn(ac, opts);
  } catch { /* l'audio ne doit jamais casser le jeu */ }
}

function toggleSound() {
  sound.on = !sound.on;
  try { localStorage.setItem('golf-sound', sound.on ? '1' : '0'); } catch { /* headless */ }
  return sound.on;
}

// Débloque l'AudioContext au premier geste utilisateur (politique navigateur).
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  const unlock = () => { if (sound.on) audioCtx(); };
  window.addEventListener('mousedown', unlock);
  window.addEventListener('touchstart', unlock);
  window.addEventListener('keydown', unlock);
}

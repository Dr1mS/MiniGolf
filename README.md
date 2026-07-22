# ⛳ Mini Golf

Jeu de mini-golf **multijoueur en temps réel**, pensé pour les soirées LAN entre amis (testé jusqu'à 6 joueurs). **Zéro dépendance** : un seul `server.js` en Node.js pur (HTTP + WebSocket faits main), un client canvas 2D — rien à installer.

```bash
node server.js
# puis ouvre http://localhost:3000
# multijoueur : partage http://<ton-ip-lan>:3000 avec les autres
```

---

## 🎮 Le jeu

- **Visée au glisser** : clique sur ta balle, tire vers l'arrière, relâche — plus tu tires loin, plus c'est fort.
- **18 trous intégrés** à difficulté progressive, du par 2 tranquille au **par 6 géant** en plusieurs zones.
- **Salon multijoueur** : pseudo, couleurs de balle/traînée personnalisables, hôte (👑) qui règle la partie.
- **Modes de jeu** : simultané (chaos assumé) ou tour par tour · chrono par trou configurable.
- **Modes de score** :
  - 🎯 **Coups** — golf classique, le moins de coups gagne ;
  - 🏁 **Course** — des points selon l'ordre d'arrivée (1ᵉʳ = N pts… dernier = 1, non-fini = 0), les coups ne comptent pas : on joue vite et sale.
- **Rendu 2.5D** : murs extrudés, ombres portées, balle qui **saute** avec son ombre au sol.
- **Grands terrains** : certains trous dépassent l'écran — caméra qui suit la balle, **minimap**, flèches vers les adversaires hors-champ.
- **Sons** synthétisés en Web Audio (zéro fichier) — frappe, rebonds, plouf, fanfare… bouton 🔇 pour couper.

## 🧱 Les obstacles

| | |
|---|---|
| ▭ **Murs** (et murs **mobiles** oscillants) | rebond |
| ▨ **Sable** / ❄ **Glace** | freine fort / ne freine presque pas |
| ≈ **Eau** | +1 coup, retour au départ |
| » **Boosters** / 💨 **Vent** / ⛰ **Pentes** | poussée continue |
| ◉ **Plots** | rebond flipper avec gain d'énergie |
| ⛩ **Sas** | franchissable dans un seul sens |
| 🌀 **Portails** | téléporteurs appariés |
| 🛫 **Tremplins** | la balle **décolle** (∝ vitesse) et survole murs, eau, sas et balles |
| 🎡 **Moulins** | pales tournantes (synchronisées chez tous les joueurs) |

## 🎁 Bonus mystère

Des boîtes 🎁 sur le terrain : le contenu est **tiré au hasard par le serveur** au ramassage (impossible à prédire ou dupliquer), puis le jeton **réapparaît** ~10 s après.

| Perso | Offensifs 😈 |
|---|---|
| 🧲 Aimant (attire vers le trou) | 🎳 **Bowling** — ton prochain coup traverse et éjecte les balles touchées |
| 🛡️ Bouclier (annule un plouf) | ❄ **Gel** — fige l'adversaire le plus proche |
| ⚡ Turbo (accélère la balle) | 💣 **Bombe** — souffle toutes les balles autour de toi |
| ↺ Mulligan (annule ton coup, touche **U**) | 💫 **Inversion** — le leader vise à l'envers (la flèche ne le prévient pas 😉) |
| | 🧱 **Mur posable** — touche **W**, place un mur temporaire où ça fait mal (R : pivoter) |

Les **collisions entre balles** sont bien réelles : percuter la balle d'un adversaire l'envoie valser (chez tout le monde, pas juste chez toi).

## 😂 Social

- **Emotes** au-dessus des balles : touches **1-6** ou la barre sous le terrain.
- **Trophées de fin de partie** : 🎯 Sniper (trous en un), 🌊 Poisson (ploufs), 🥊 Brute (collisions infligées), 😈 Vilain (bonus offensifs)… et 🤡 **Tricheur** (voir plus bas).
- **Palmarès persistant** (par IP sur le LAN, `stats.json`) : victoires cumulées affichées à côté des pseudos — la rivalité survit aux soirées. Deux joueurs sur la même machine ? `http://…:3000/?statskey=tonnom` pour des stats séparées.

## ✏️ Éditeur de niveaux

Bouton **✏️ Éditeur** dans le salon :

- **Tous les obstacles**, placement au clic ou au glisser, sélection/déplacement/suppression, paramètres par objet.
- **Multi-trous** (1 à 50) avec par, **taille de terrain par trou** (jusqu'à 2400×1680, affiché zoomé).
- **▶ Tester** : joue le trou en cours avec la **vraie physique du jeu** (mêmes constantes, parité vérifiée par sonde) — R replace la balle, Échap revient à l'édition.
- **💾 Enregistrer** : le niveau part dans la base du serveur (`levels.json`) et apparaît **immédiatement dans le sélecteur de parcours de tout le monde**. Validation stricte côté serveur : un niveau cassé est refusé, jamais distribué.

## 🚨 Anticheat (niveau 1)

Le serveur connaît la géométrie des parcours et arbitre les états impossibles :

- score final ≥ coups déclarés en cours de trou (le faux « trou en un » redevient 3 coups) ;
- téléportations détectées (avec tolérance pour portails, retours à l'eau, bombes) ;
- impulsions de collision bornées à la vitesse max du jeu ;
- bonus ramassés seulement s'ils existent **et** que la balle est dessus ;
- effets offensifs utilisables seulement si on a vraiment tiré le bonus 🎁.

Rien n'est bloquant (pas de faux positif rageant) : le coup suspect est **annoncé à tous** (« 🚨 Kevin : téléportation ! ») et vaut le trophée 🤡 aux résultats. La honte fait le reste.

## 🗂 Architecture (pour bidouiller)

```
server.js            serveur HTTP + WebSocket maison : salon, arbitrage (bonus,
                     effets, scores, stats, anticheat), API REST des niveaux
public/
  index.html         page du jeu
  render.js          rendu du terrain PARTAGÉ (jeu + éditeur) + constantes physiques
  course.js          les 18 trous intégrés (données pures)
  audio.js           sons synthétisés Web Audio
  game.js            jeu : physique, réseau, HUD, caméra, minimap
  editor.html/.js    éditeur de niveaux + mode test
levels.json          base des niveaux créés   (générée à l'exécution, non versionnée)
stats.json           palmarès persistant       (généré à l'exécution, non versionné)
```

- **Physique côté client** : chaque client simule *sa* balle ; les autres sont des fantômes interpolés (dead reckoning). Le serveur relaie, arbitre et valide — il ne calcule pas la physique.
- Les éléments dépendant du temps (murs mobiles, moulins) utilisent **l'horloge du serveur** : identiques chez tous les joueurs.
- Un niveau = un parcours de 1 à N trous ; le serveur est la **source de vérité** de la géométrie des niveaux custom (un client ne joue jamais une frame avant d'avoir chargé le bon parcours).

## ⌨️ Raccourcis

| Touche | Action |
|---|---|
| **U** | utiliser un mulligan ↺ |
| **W** puis clic | poser un mur 🧱 (**R** : pivoter) |
| **1-6** | emotes |
| *Éditeur* : **Suppr** | effacer l'objet sélectionné |
| *Éditeur test* : **R** / **Échap** | replacer la balle / quitter le test |

// flux.js — champ de flux des robots au sol (§ E6.FLUX, docs/carte-megabonk/conception.md, chantier 1).
//
// Grille de GRID : DIM × DIM cases de CELL m, coin à (MIN, MIN). Trois tableaux en lecture seule pour enemies.js :
//   OMBRE[c] = 1 : le centre de la case c ne voit pas le héros (un obstacle coupe la ligne de cases) ;
//   DIRX[c], DIRZ[c] : direction unitaire vers la case voisine la plus proche du héros (0, 0 si aucune).
// Recalcul (suivre) quand le héros change de case, au plus une fois par FLUX.periodeMin. Aucune allocation après
// construire() : tableaux typés, entiers dans les boucles (§ V).
import { FLUX, GRID, WORLD } from './config.js';

const DIM = GRID.dim;
const N = DIM * DIM;
const CELL = GRID.cellSize;
const MIN = GRID.min;
const DROIT = 10; // coûts entiers d'un pas : droit 10, diagonale 14 (≈ 10 √2)
const DIAG = 14;
const INF = 0x3fffffff;
const SHIFT = 12; // clé du tas : (coût << SHIFT) | case — N = 4096 = 2^12
const MASK = N - 1;

export const OMBRE = new Uint8Array(N);
export const DIRX = new Float32Array(N);
export const DIRZ = new Float32Array(N);
export const BLOQUE = new Uint8Array(N); // 1 = obstacle (gonflé de FLUX.marge) ou hors de l'arène
export const DIST = new Int32Array(N); // coût du chemin jusqu'au héros (INF : injoignable), lu par les tests

const SUIV = new Int32Array(N); // case suivante sur le chemin (−1 : aucune)
const tas = new Int32Array(N * 8 + 16); // insertions paresseuses : au plus 8 par case
// [0] case du héros au dernier calcul (−1 : jamais), [1] construit (0/1), [2] calculs faits (compteur, tests)
const ETAT = new Int32Array(3);
ETAT[0] = -1;
const ATTENTE = new Float64Array(1); // s avant le prochain recalcul permis

// voisins : dx, dz, coût ; les 4 diagonales ensuite
const VX = new Int8Array([1, -1, 0, 0, 1, 1, -1, -1]);
const VZ = new Int8Array([0, 0, 1, -1, 1, -1, 1, -1]);
const VC = new Int32Array([DROIT, DROIT, DROIT, DROIT, DIAG, DIAG, DIAG, DIAG]);

/** Case de la grille qui contient (x, z), bornée aux bords. */
export function caseDe(x, z) {
  let cx = Math.floor((x - MIN) / CELL);
  let cz = Math.floor((z - MIN) / CELL);
  if (cx < 0) cx = 0;
  else if (cx > DIM - 1) cx = DIM - 1;
  if (cz < 0) cz = 0;
  else if (cz > DIM - 1) cz = DIM - 1;
  return cz * DIM + cx;
}

/**
 * Cases bloquées, d'après les obstacles (x, z, r en suite dans obs, nObs cercles : world.obstacles, statiques) et le
 * bord de l'arène. Une fois par page (enemies.js l'appelle au premier pas) ; à rappeler si les obstacles changent.
 */
export function construire(obs, nObs) {
  const lim = WORLD.half + FLUX.bordArene;
  const m = FLUX.marge;
  for (let cz = 0; cz < DIM; cz++) {
    const z = MIN + (cz + 0.5) * CELL;
    for (let cx = 0; cx < DIM; cx++) {
      const x = MIN + (cx + 0.5) * CELL;
      let b = x < -lim || x > lim || z < -lim || z > lim ? 1 : 0;
      for (let k = 0; b === 0 && k < nObs; k++) {
        const ox = obs[k * 3] - x;
        const oz = obs[k * 3 + 1] - z;
        const r = obs[k * 3 + 2] + m;
        if (ox * ox + oz * oz < r * r) b = 1;
      }
      BLOQUE[cz * DIM + cx] = b;
    }
  }
  ETAT[0] = -1;
  ETAT[1] = 1;
  ATTENTE[0] = 0;
}

/** Oublie le dernier calcul (nouvelle partie) : le prochain suivre() recalcule. */
export function reset() {
  ETAT[0] = -1;
  ATTENTE[0] = 0;
  OMBRE.fill(0);
}

/**
 * Suit le héros, en case (hc = cz * DIM + cx, entier) : recalcule si sa case a changé et que la période est écoulée.
 * dt passe par un tableau (§ V : aucun flottant en argument d'un appel fait à chaque image).
 */
export const PAS = new Float64Array(1);
export function suivre(hc) {
  if (ETAT[1] === 0) return; // construire() pas encore appelé : aucun champ (OMBRE = 0, les robots vont droit)
  ATTENTE[0] -= PAS[0];
  if (hc === ETAT[0] || ATTENTE[0] > 0) return;
  ATTENTE[0] = FLUX.periodeMin;
  ETAT[0] = hc;
  ETAT[2]++;
  distances(hc);
  directions();
  visibilite(hc);
}

/** Vrai si construire() a été appelé. */
export function construit() {
  return ETAT[1] === 1;
}

/** Lecture pour les tests : [case du héros, construit, nombre de calculs]. */
export function etat(out) {
  out.caseHeros = ETAT[0];
  out.construit = ETAT[1];
  out.calculs = ETAT[2];
  return out;
}

// ----- Dijkstra (tas binaire d'entiers, insertions paresseuses) ---------------------------------------------------
function distances(depart) {
  DIST.fill(INF);
  DIST[depart] = 0;
  let n = 0;
  tas[n++] = depart; // coût 0
  while (n > 0) {
    // extraire le minimum
    const top = tas[0];
    n--;
    if (n > 0) {
      const v = tas[n];
      let i = 0;
      for (;;) {
        const g = 2 * i + 1;
        if (g >= n) break;
        const d = g + 1 < n && tas[g + 1] < tas[g] ? g + 1 : g;
        if (tas[d] >= v) break;
        tas[i] = tas[d];
        i = d;
      }
      tas[i] = v;
    }
    const c = top & MASK;
    const cout = top >>> SHIFT;
    if (cout !== DIST[c]) continue; // entrée périmée
    const cx = c % DIM;
    const cz = (c - cx) / DIM;
    for (let k = 0; k < 8; k++) {
      const nx = cx + VX[k];
      const nz = cz + VZ[k];
      if (nx < 0 || nz < 0 || nx >= DIM || nz >= DIM) continue;
      const v = nz * DIM + nx;
      if (BLOQUE[v] === 1) continue;
      if (k >= 4 && (BLOQUE[cz * DIM + nx] === 1 || BLOQUE[nz * DIM + cx] === 1)) continue; // pas de coin coupé
      const nc = cout + VC[k];
      if (nc >= DIST[v]) continue;
      DIST[v] = nc;
      if (n >= tas.length) continue; // impossible en pratique (borne 8 N) : on n'écrit jamais hors du tas
      // insérer
      const cle = (nc << SHIFT) | v;
      let i = n++;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (tas[p] <= cle) break;
        tas[i] = tas[p];
        i = p;
      }
      tas[i] = cle;
    }
  }
}

// ----- Direction : le long du chemin vers le héros ---------------------------------------------------------
function directions() {
  for (let c = 0; c < N; c++) {
    DIRX[c] = 0;
    DIRZ[c] = 0;
    SUIV[c] = -1;
    const d0 = DIST[c];
    if (d0 === 0) continue;
    // case bloquée (un robot dont le centre déborde dans la marge d'un obstacle) : elle n'a pas de distance, on la fait
    // sortir vers la voisine libre la plus proche du héros (coin coupé permis : on s'échappe)
    const bloquee = BLOQUE[c] === 1;
    if (!bloquee && d0 >= INF) continue;
    const cx = c % DIM;
    const cz = (c - cx) / DIM;
    let best = bloquee ? INF : d0;
    let bk = -1;
    for (let k = 0; k < 8; k++) {
      const nx = cx + VX[k];
      const nz = cz + VZ[k];
      if (nx < 0 || nz < 0 || nx >= DIM || nz >= DIM) continue;
      const v = nz * DIM + nx;
      if (BLOQUE[v] === 1 || DIST[v] >= best) continue;
      if (!bloquee && k >= 4 && (BLOQUE[cz * DIM + nx] === 1 || BLOQUE[nz * DIM + cx] === 1)) continue;
      best = DIST[v];
      bk = k;
    }
    if (bk < 0) continue;
    SUIV[c] = (cz + VZ[bk]) * DIM + cx + VX[bk];
  }
  // Direction lissée : vers la case atteinte après FLUX.anticipation pas du chemin (une seule voisine donnerait 8 caps
  // possibles : marche en escalier). Une case bloquée vise sa première voisine (elle s'échappe d'abord).
  const L = FLUX.anticipation;
  for (let c = 0; c < N; c++) {
    if (SUIV[c] < 0) continue;
    let e = SUIV[c];
    if (BLOQUE[c] === 0) for (let k = 1; k < L && SUIV[e] >= 0; k++) e = SUIV[e];
    const cx = c % DIM;
    const cz = (c - cx) / DIM;
    const ex = e % DIM;
    const ez = (e - ex) / DIM;
    const vx = ex - cx;
    const vz = ez - cz;
    const inv = 1 / Math.sqrt(vx * vx + vz * vz);
    DIRX[c] = vx * inv;
    DIRZ[c] = vz * inv;
  }
}

// ----- Visibilité : toutes les cases que traverse la ligne de centre à centre jusqu'au héros (entiers) ------------
// Chaque case touchée par le segment compte (pas seulement une par pas, comme Bresenham) : un robot dont la ligne frôle
// un obstacle passe dans l'ombre et le contourne au lieu de buter dessus. Au passage exact par un coin, les deux cases
// voisines comptent aussi. Une case bloquée est toujours dans l'ombre : elle suit sa direction de sortie.
function visibilite(hc) {
  const hx = hc % DIM;
  const hz = (hc - hx) / DIM;
  for (let c = 0; c < N; c++) {
    if (DIRX[c] === 0 && DIRZ[c] === 0) {
      OMBRE[c] = 0; // aucune direction (case du héros, injoignable) : ligne droite, comme avant
      continue;
    }
    if (BLOQUE[c] === 1) {
      OMBRE[c] = 1;
      continue;
    }
    let x = c % DIM;
    let z = (c - x) / DIM;
    const nx = hx > x ? hx - x : x - hx;
    const nz = hz > z ? hz - z : z - hz;
    const sx = x < hx ? 1 : -1;
    const sz = z < hz ? 1 : -1;
    let ix = 0;
    let iz = 0;
    let cache = 0;
    while (ix < nx || iz < nz) {
      const dec = (1 + 2 * ix) * nz - (1 + 2 * iz) * nx;
      if (dec === 0) {
        // par le coin : les deux cases qui le bordent comptent
        if (BLOQUE[z * DIM + x + sx] === 1 || BLOQUE[(z + sz) * DIM + x] === 1) {
          cache = 1;
          break;
        }
        x += sx;
        z += sz;
        ix++;
        iz++;
      } else if (dec < 0) {
        x += sx;
        ix++;
      } else {
        z += sz;
        iz++;
      }
      if (BLOQUE[z * DIM + x] === 1 && (x !== hx || z !== hz)) {
        cache = 1;
        break;
      }
    }
    OMBRE[c] = cache;
  }
}

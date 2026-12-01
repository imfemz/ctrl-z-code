// carte/generateur.js — carte procédurale à la Megabonk (§ E6.CARTE, docs/carte-megabonk/conception.md, chantier 2).
// Module PUR : aucun rendu, aucun état de partie ; même graine → même carte (multi à 3 : seule la graine circule).
//
// Méthode (lue dans le code de Megabonk, réécrite) :
//   1. labyrinthe parfait par parcours en profondeur aléatoire depuis la tuile centrale (le processeur) : un arbre qui
//      relie toutes les tuiles ;
//   2. niveaux en descendant l'arbre : une tuile qui est un COULOIR DROIT (un parent, un seul enfant, alignés) devient,
//      avec la probabilité CARTE.volatilite, une rampe de ±1 niveau ; une rampe se prolonge dans le même sens sur le
//      couloir suivant ; le sens est tiré au hasard, retourné s'il sortait de 0..niveauxMax ;
//   3. falaises : entre deux tuiles voisines de hauteurs différentes à leur bord commun, que l'arbre ne relie pas.
// Les liens de l'arbre sont toujours franchissables (plat, ou rampe dans son sens) : toute la carte est accessible.
import { CARTE } from '../config.js';

// directions : 0 +x, 1 −x, 2 +z, 3 −z
const DX = [1, -1, 0, 0];
const DZ = [0, 0, 1, -1];

/** Générateur pseudo-aléatoire de la graine (mulberry32, comme world.js). */
function hasard(graine) {
  let s = graine | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Carte de la graine. P = réglages (CARTE par défaut). Rend un objet :
 *   n, tuile, niveau, demi (demi-côté en m), racine (indice de tuile),
 *   parent : Int16Array (−1 à la racine), niv : Int8Array (niveau d'ENTRÉE de la tuile, côté parent),
 *   rampe : Int8Array (0 : plate ; +1 / −1 : rampe qui monte / descend en s'éloignant du parent),
 *   sens : Int8Array (direction parent → tuile, 0..3 ; −1 à la racine).
 */
export function generer(graine, P = CARTE) {
  const n = P.tuiles;
  const N = n * n;
  const rnd = hasard(graine);
  const parent = new Int16Array(N).fill(-1);
  const sens = new Int8Array(N).fill(-1);
  const vu = new Uint8Array(N);
  const enfants = new Int16Array(N * 4).fill(-1);
  const nEnf = new Uint8Array(N);
  const racine = (n >> 1) * n + (n >> 1);
  // 1. labyrinthe
  const pile = new Int16Array(N);
  let h = 0;
  pile[h++] = racine;
  vu[racine] = 1;
  const libres = new Int8Array(4);
  while (h > 0) {
    const c = pile[h - 1];
    const cx = c % n;
    const cz = (c - cx) / n;
    let k = 0;
    for (let d = 0; d < 4; d++) {
      const x = cx + DX[d];
      const z = cz + DZ[d];
      if (x >= 0 && z >= 0 && x < n && z < n && !vu[z * n + x]) libres[k++] = d;
    }
    if (k === 0) {
      h--;
      continue;
    }
    const d = libres[Math.floor(rnd() * k)];
    const v = (cz + DZ[d]) * n + cx + DX[d];
    vu[v] = 1;
    parent[v] = c;
    sens[v] = d;
    enfants[c * 4 + nEnf[c]++] = v;
    pile[h++] = v;
  }
  // 2. niveaux, en descendant l'arbre (ordre de la pile : parent avant enfants)
  const niv = new Int8Array(N);
  const rampe = new Int8Array(N);
  const herite = new Int8Array(N);
  h = 0;
  pile[h++] = racine;
  while (h > 0) {
    const c = pile[--h];
    let r = 0;
    if (parent[c] >= 0 && nEnf[c] === 1 && sens[enfants[c * 4]] === sens[c] && rnd() < P.volatilite) {
      r = herite[c] !== 0 ? herite[c] : rnd() < 0.5 ? 1 : -1;
      if (niv[c] + r < 0 || niv[c] + r > P.niveauxMax) r = -r;
      if (niv[c] + r < 0 || niv[c] + r > P.niveauxMax) r = 0;
    }
    rampe[c] = r;
    for (let e = 0; e < nEnf[c]; e++) {
      const v = enfants[c * 4 + e];
      niv[v] = niv[c] + r;
      herite[v] = r;
      pile[h++] = v;
    }
  }
  return { n, tuile: P.tuile, niveau: P.niveau, demi: (n * P.tuile) / 2, racine, parent, niv, rampe, sens, graine };
}

/** Hauteur du sol (m) au point (x, z) du monde (origine au centre de la carte). Hors carte : bord le plus proche. */
export function hauteur(carte, x, z) {
  const { n, tuile, niveau, demi } = carte;
  let u = (x + demi) / tuile;
  let w = (z + demi) / tuile;
  let tx = Math.floor(u);
  let tz = Math.floor(w);
  if (tx < 0) tx = 0;
  else if (tx > n - 1) tx = n - 1;
  if (tz < 0) tz = 0;
  else if (tz > n - 1) tz = n - 1;
  const t = tz * n + tx;
  const base = carte.niv[t] * niveau;
  const r = carte.rampe[t];
  if (r === 0) return base;
  // avancée dans la tuile, du bord du parent (0) au bord opposé (1)
  const d = carte.sens[t];
  let f = d === 0 ? u - tx : d === 1 ? 1 - (u - tx) : d === 2 ? w - tz : 1 - (w - tz);
  if (f < 0) f = 0;
  else if (f > 1) f = 1;
  return base + r * niveau * f;
}

/** Nombre de rampes et niveaux extrêmes (contrôles, planches). */
export function resume(carte) {
  let rampes = 0;
  let min = 127;
  let max = -128;
  for (let t = 0; t < carte.niv.length; t++) {
    if (carte.rampe[t] !== 0) rampes++;
    const a = carte.niv[t];
    const b = a + carte.rampe[t];
    if (a < min) min = a;
    if (b < min) min = b;
    if (a > max) max = a;
    if (b > max) max = b;
  }
  return { rampes, min, max };
}

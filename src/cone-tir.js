//#region e6:R1
// § E6.R1 point 5 (Femz, 29/11 : « il se retourne et tire auto à 360 degrés, c'est trop simple de raser tous les mobs
// autour ») — CÔNE DE TIR du héros. Les armes qui CHOISISSENT une cible (blaster, pompe, rail, roquettes, ricochet, lame,
// boomerang, fiole, katana, grenades, canon, frappe automatique…) ne la choisissent que dans un cône devant le héros :
// l'axe est la visée (mode Souris : l'avant de la caméra) ou, en mode Clavier, la direction de marche — la dernière tant
// qu'il est immobile (P.moveX, P.moveZ). Les armes de zone ou en orbite (orbitaux, I.E.M, mines, nuage, tourelles posées)
// ne changent pas. Réglage : CONE_TIR_R1 (config.js, région e6:R1).
//
// Aucune allocation : l'état est un Float64Array écrit une fois par pas de simulation (poser, appelée par weapons.update
// après le déplacement du héros) ; dans(i) ne reçoit qu'un entier et rend 0 / 1. Le filtre n'agit QUE pendant une
// recherche de cible : allumer(1) … allumer(0) autour de la recherche (grid.js, weapons.js, armes-heros.js le lisent).
import { CONE_TIR_R1, EFLAG, ENEMIES, ENEMY_COUNT } from './config.js';
import { E, P, run } from './state.js';

// types qui tirent À DISTANCE (bloc `ranged` : tireur, poseur) — la portée de visée ne les touche pas : ils gardent 7-12 m
// et tirent jusqu'à 18 m, le héros doit pouvoir leur répondre ; le boss non plus (ses obus partent de loin), ni les cibles
// « objectif » : drones-boucliers du boss, cibles prioritaires, élites, gardes d'une capsule (OBJECTIF ci-dessous)
const LOIN = new Uint8Array(ENEMY_COUNT);
for (let t = 0; t < ENEMY_COUNT; t++) LOIN[t] = ENEMIES.types[t] && (ENEMIES.types[t].ranged || CONE_TIR_R1.porteeExemptes.indexOf(ENEMIES.types[t].key) >= 0) ? 1 : 0;
const OBJECTIF = EFLAG.SHIELD_DRONE | EFLAG.PRIORITY | EFLAG.ELITE | EFLAG.GUARD;
/** 1 si le robot i échappe à la portée de visée (tire de loin, boss, cible « objectif »). */
function horsPortee(i) {
  return LOIN[E.type[i]] === 1 || i === E.bossIndex || (E.flags[i] & OBJECTIF) !== 0 ? 1 : 0;
}

// [0] cône en service (1/0, lu dans la config à chaque pas), [1] x, [2] z du héros, [3] ax, [4] az (axe unitaire),
// [5] cosinus du demi-angle, [6] rayon sous lequel un robot est toujours « devant » (contact : jamais tiré dans le dos,
// réglé à 0 par défaut), [7] filtre allumé pendant une recherche (1/0), [8] carré de la portée de visée (m² ; 0 = celle
// de chaque arme) : un robot plus loin n'est pas une cible, même dans l'axe (le danger vient à vous, retour 3 de Femz)
export const CT = new Float64Array(9);
// relevés (tests) : recherches filtrées, robots écartés
export const RELEVES = new Int32Array(2);

/** Pas de simulation : pose l'origine et l'axe du cône. (ax, az) lus dans AXE (aucun flottant passé en argument). */
export const AXE = new Float64Array(2);
/** Vue fixe : axe au curseur, écrit par visee.update — [0] 1 = valable (le curseur a servi), [1] ax, [2] az (unitaire). */
export const CURSEUR_VF = new Float64Array(3);
/** Relevés (tests) : [0] 1 si l'axe a été ramené au bord au dernier pas. */
export const BORNE = new Float64Array(1);

/** Vue fixe (Femz 29/11) : l'axe AXE (curseur) est ramené à ± CONE_TIR_R1.vueFixe.ecartMarche degrés de la direction de
 * marche (P.moveX, P.moveZ) tant que le héros avance (vitesse > vitesseMarche) ; à l'arrêt il reste libre. */
export function borner() {
  BORNE[0] = 0;
  const VF = CONE_TIR_R1.vueFixe;
  const v2 = P.vx * P.vx + P.vz * P.vz;
  if (!(v2 > VF.vitesseMarche * VF.vitesseMarche)) return;
  const mx = P.moveX;
  const mz = P.moveZ;
  const ml = Math.sqrt(mx * mx + mz * mz);
  if (!(ml > 1e-6)) return;
  const ux = mx / ml;
  const uz = mz / ml;
  const ax = AXE[0];
  const az = AXE[1];
  const c = ax * ux + az * uz;
  const lim = Math.cos((VF.ecartMarche * Math.PI) / 180);
  if (c >= lim) return;
  // côté de l'axe par rapport à la marche (produit vectoriel), puis rotation de la marche de ± ecartMarche
  const cote = ux * az - uz * ax >= 0 ? 1 : -1;
  const sn = Math.sin((VF.ecartMarche * Math.PI) / 180) * cote;
  AXE[0] = ux * lim - uz * sn;
  AXE[1] = uz * lim + ux * sn;
  BORNE[0] = 1;
}
export function poser() {
  CT[0] = CONE_TIR_R1.actif ? 1 : 0;
  CT[1] = P.x;
  CT[2] = P.z;
  let ax = AXE[0];
  let az = AXE[1];
  const l = Math.sqrt(ax * ax + az * az);
  if (l > 1e-6) {
    ax /= l;
    az /= l;
  } else {
    ax = 0;
    az = -1;
  }
  CT[3] = ax;
  CT[4] = az;
  CT[5] = Math.cos((CONE_TIR_R1.degres * Math.PI) / 360);
  CT[6] = CONE_TIR_R1.rayonToujours;
  const pv = porteeVague();
  CT[8] = pv > 0 ? pv * pv : 0;
}

/** Portée de visée de la vague en cours : un nombre (toutes les vagues) ou une table [[dès la vague, m]…]. Entiers et
 * lectures de tableau seulement (aucune allocation). */
function porteeVague() {
  const T = CONE_TIR_R1.porteeVisee;
  if (typeof T === 'number') return T;
  const n = run.wave > 0 ? run.wave : 1;
  let m = T[0][1];
  for (let k = 0; k < T.length; k++) if (n >= T[k][0]) m = T[k][1];
  return m;
}

/** Allume (1) ou éteint (0) le filtre pendant une recherche de cible. */
export function allumer(on) {
  CT[7] = on === 1 && CT[0] === 1 ? 1 : 0;
  if (CT[7] === 1) RELEVES[0]++;
}

/** 1 si le robot i est dans le cône (ou filtre éteint), 0 sinon. Centre du robot ; boss compris. */
export function dans(i) {
  if (CT[7] !== 1) return 1;
  const dx = E.x[i] - CT[1];
  const dz = E.z[i] - CT[2];
  const d2 = dx * dx + dz * dz;
  const r = CT[6];
  if (CT[8] > 0 && d2 > CT[8] && horsPortee(i) === 0) {
    RELEVES[1]++;
    return 0;
  }
  if (d2 <= r * r || d2 < 1e-8) return 1;
  if (dx * CT[3] + dz * CT[4] >= CT[5] * Math.sqrt(d2)) return 1;
  RELEVES[1]++;
  return 0;
}

/** 1 si le point (V[0], V[1]) est dans le cône (ou filtre éteint). */
export const V = new Float64Array(2);
export function dansPoint() {
  if (CT[7] !== 1) return 1;
  const dx = V[0] - CT[1];
  const dz = V[1] - CT[2];
  const d2 = dx * dx + dz * dz;
  const r = CT[6];
  if (CT[8] > 0 && d2 > CT[8]) return 0;
  if (d2 <= r * r || d2 < 1e-8) return 1;
  return dx * CT[3] + dz * CT[4] >= CT[5] * Math.sqrt(d2) ? 1 : 0;
}

/** Même test, filtre allumé ou non (pré-visée du buste, sonde des tests) : le robot i est-il devant le héros ? */
export function devant(i) {
  if (CT[0] !== 1) return 1;
  const dx = E.x[i] - CT[1];
  const dz = E.z[i] - CT[2];
  const d2 = dx * dx + dz * dz;
  const r = CT[6];
  if (CT[8] > 0 && d2 > CT[8] && horsPortee(i) === 0) return 0;
  if (d2 <= r * r || d2 < 1e-8) return 1;
  return dx * CT[3] + dz * CT[4] >= CT[5] * Math.sqrt(d2) ? 1 : 0;
}
//#endregion e6:R1

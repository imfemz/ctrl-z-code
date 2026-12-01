// REFONTE, CHANTIER C10 : ascension.js — passif qui grandit avec le niveau et Ascension par agent (ARCHITECTURE.md
// § E6.C10 ; docs/refonte-vs.md G13). Réglages : région e6:C10 de src/config.js (AGENTS_C10, ASCENSION_C10).
//
// Passif qui grandit : un palier tous les AGENTS_C10.pasNiveaux niveaux (plafond paliersMax). Éclaireur : cadence de
// toutes les armes × (1 + 0,05 k), lue par weapons.recompute dans ASC[ASC_CADENCE] ; Bastion : mods.damageTakenMul passe
// de S × … à (S − 0,02 k) × … (rapport : les cartes Plaques ablatives gardent leur part ; Conversion suit par
// agents.onModsChanged) ; Shinobi : mods.critNear = 0,25 + 0,03 k.
//
// Ascension : une jauge par agent (ASC[ASC_JAUGE]), remplie par son mini-objectif, ouvre une forme de `duree` s.
//   Éclaireur : dashs comptés à leur départ (dash-agents.DASHS), un coup reçu (damage.COUPS_RECUS) remet à 0 → forme au
//               nom de ASCENSION_C10.eclaireur.nom (« Hyperfréquence », § E6.C10b), cadence × 2 (ASC[ASC_CADENCE]).
//   Bastion   : chaque blindé détruit lâche de la ferraille (onKillF) ; ramassée au contact (attirée à `aimant` m) →
//               Forteresse, tourelles × 2 (ASC[ASC_TOURELLES], weapons.updateTurrets) et vitesse × 0,7 (ASC[ASC_VITESSE],
//               player.update).
//   Shinobi   : une élite à l'écran est marquée (anneaux à sa couleur) ; la détruire remplit la jauge → Ombre, critique
//               garanti à moins de 3 m (ASC[ASC_OMBRE], damage.hitEnemyF → critGarantiF) et intouchable 2 s après un robot
//               détruit, au plus une fois toutes les 6 s (§ E6.C10b).
// Déclenchement (§ E6.C10b) : automatique, dès que la jauge est pleine.
// La forme ne fige rien (multi : jamais de pause). Tout ce qui est temporaire passe par ASC (lu là où il sert) et jamais
// par mods : une carte prise pendant la forme garde toute sa valeur à la fin.
//
// Appels : agents.init → init ; agents.reset → reset (après le profil de l'agent dans mods) ; player.update → update(dt)
// (chaque image de jeu, après le dash) ; damage.killEnemyF / killBatchF → onKillF(i, t) (un robot détruit, hors purge).
// Aucune allocation par image (§ V) : tableaux typés créés ici, mêmes appels que dash-agents (spawnRing une fois par pouls).
import * as THREE from 'three';
import { AGENT, AGENTS, AGENTS_C10, ASCENSION_C10, CAPS, EFLAG, ENEMY, TOAST_C10, TRAUMA, ascensionDe, objectifAscensionC10, palierPassifC10 } from './config.js';
import { ASC, ASC_AGENT, ASC_CADENCE, ASC_COMPTE, ASC_E, ASC_ETAT, ASC_JAUGE, ASC_OBJECTIF, ASC_OMBRE, ASC_PALIER, ASC_PALIER_CADENCE, ASC_RESTE, ASC_TOURELLES, ASC_VITESSE, E, P, mods, run } from './state.js';
import { DASHS } from './dash-agents.js';

const A = ASCENSION_C10;
const FB = A.bastion;
const FS = A.shinobi;
const FX = A.effets;
const CAP = CAPS.ferraille;


let ctx = null;
let mesh = null;
let matArr = null;

// [0] palier appliqué, [1] niveau lu, [2] dashs vus, [3] coups reçus vus, [4] compte du mini-objectif,
// [5] temps de forme restant, [6] prochain pouls, [7] uid de l'élite marquée (0 : aucune), [8] indice de l'élite marquée,
// [9] vie du contrat, [10] attente avant le prochain marquage, [11] prochain anneau du contrat, [12] horloge,
// [13] prochain test des élites, [14] s avant que l'Ombre puisse redonner l'intouchabilité (§ E6.C10b)
const S = new Float64Array(16);
const S_PALIER = 0;
const S_NIVEAU = 1;
const S_DASHS = 2;
const S_COUPS = 3;
const S_COMPTE = 4;
const S_RESTE = 5;
const S_POULS = 6;
const S_UID = 7;
const S_IDX = 8;
const S_VIE = 9;
const S_ATTENTE = 10;
const S_ANNEAU = 11;
const S_HORLOGE = 12;
const S_SCAN = 13;
const S_ICD = 14;
// Relevés (tests, mesure) : [0] formes lancées, [1] secondes de forme, [2] dashs comptés, [3] chaînes cassées,
// [4] ferrailles lâchées, [5] ferrailles ramassées, [6] ferrailles perdues, [7] contrats posés, [8] contrats remplis,
// [9] contrats tombés, [10] critiques garantis par l'Ombre (au-delà du tirage), [11] intouchable posé, [12] paliers,
// [13] jauges pleines, [14] s intouchable cumulées (Ombre), [15] tourelles max vues pendant la Forteresse
export const N = new Float64Array(16);
// Ferraille au sol
const fX = new Float32Array(CAP);
const fZ = new Float32Array(CAP);
const fAge = new Float32Array(CAP);
const fPull = new Uint8Array(CAP); // 1 = attirée par le héros
let fN = 0;
// Agent de la partie, Ascension débloquée (1) pour lui
const AG = new Int8Array(2);

export function init(context) {
  ctx = context;
  if (!ctx.render || !ctx.render.createInstanced) return;
  const r = ctx.render;
  // pièce de ferraille : une plaque tordue et un écrou (gris acier), une arête ambrée (émissive : le Bastion)
  const plaque = r.makePart(new THREE.BoxGeometry(1, 0.22, 0.7), FB.couleur, 0);
  const ecrou = new THREE.CylinderGeometry(0.22, 0.22, 0.26, 6);
  ecrou.translate(0.18, 0.2, 0.05);
  const arete = new THREE.BoxGeometry(1.04, 0.06, 0.12);
  arete.translate(0, 0.1, -0.33);
  const geo = r.mergeParts([plaque, r.makePart(ecrou, 0xc8d0d6, 0), r.makePart(arete, FB.lueur, 1)]);
  mesh = r.createInstanced(geo, r.createLitMaterial({ glowColor: FB.lueur }), CAP, { castShadow: true, name: 'ferraille' });
  matArr = mesh.instanceMatrix.array;
}

/**
 * Crochet du chantier C12 (succès) : C12.cleDebloquee(cle) → vrai si la clé `ascension:<agent>` est gagnée. null : la
 * méta est lue (meta.cleDebloquee, si C12 l'ajoute ; absente avant C12 : verrouillée hors du mode 'tout').
 */
export const C12 = { cleDebloquee: null };

/** L'Ascension de l'agent a est-elle débloquée ? Réglage ASCENSION_C10.debloquee, puis C12 / la méta. Hors combat. */
export function debloquee(a) {
  if (!A.actif) return false;
  if (A.debloquee) return true;
  const cle = A.cle + AGENTS[a].key;
  if (typeof C12.cleDebloquee === 'function') return !!C12.cleDebloquee(cle);
  const meta = ctx && ctx.meta;
  if (meta && meta.getMode && meta.getMode() === 'tout') return true;
  return !!(meta && typeof meta.cleDebloquee === 'function' && meta.cleDebloquee(cle));
}

/** agents.reset (hors combat, après le profil de l'agent dans mods) : tout à zéro, passif au palier du niveau de départ. */
export function reset() {
  S.fill(0);
  N.fill(0);
  fN = 0;
  if (mesh !== null) ctx.render.commit(mesh, 0);
  const a = run.agent >= 0 && run.agent < AGENTS.length ? run.agent : 0;
  AG[0] = a;
  AG[1] = debloquee(a) ? 1 : 0;
  ASC.fill(0);
  ASC[ASC_CADENCE] = 1;
  ASC[ASC_VITESSE] = 1;
  ASC[ASC_TOURELLES] = 1;
  ASC[ASC_PALIER_CADENCE] = 1;
  ASC[ASC_AGENT] = a;
  ASC[ASC_OBJECTIF] = objectifAscensionC10(a);
  ASC[ASC_ETAT] = AG[1] === 1 ? ASC_E.REMPLIT : ASC_E.ETEINTE;
  S[S_DASHS] = DASHS[0];
  S[S_COUPS] = ctx && ctx.damage && ctx.damage.COUPS_RECUS ? ctx.damage.COUPS_RECUS[0] : 0;
  S[S_ATTENTE] = FS.attente;
  S[S_NIVEAU] = run.level;
  poserPalier(palierPassifC10(run.level), false);
}

// ----- Passif qui grandit -------------------------------------------------------------------------------------------

/** Pose le palier k du passif de l'agent (rapport sur ce qui est déjà posé). toast : notification (en partie). */
function poserPalier(k, toast) {
  const old = S[S_PALIER];
  if (k === old) return;
  const a = AG[0];
  if (a === AGENT.ECLAIREUR) {
    ASC[ASC_PALIER_CADENCE] = 1 + AGENTS_C10.eclaireur.cadence * k;
    majCadence();
  } else if (a === AGENT.BASTION) {
    const base = AGENTS[a].stats.damageTakenMul;
    const g = AGENTS_C10.bastion.blindage;
    mods.damageTakenMul *= (base - g * k) / (base - g * old);
    if (ctx && ctx.agents) ctx.agents.onModsChanged(); // Conversion : +2 % de dégâts par palier
    if (ctx && ctx.weapons) ctx.weapons.markDirty();
  } else if (a === AGENT.SHINOBI) {
    const P0 = AGENTS[a].passive.critNear;
    mods.critNear = P0 > 0 ? P0 + AGENTS_C10.shinobi.critPres * k : 0;
  }
  S[S_PALIER] = k;
  ASC[ASC_PALIER] = k;
  if (toast && k > old) {
    N[12]++;
    if (ctx.ui && ctx.ui.toastSucces) ctx.ui.toastSucces(TOAST_C10.PALIER);
  }
}

function majCadence() {
  const f = ASC[ASC_PALIER_CADENCE] * (ASC[ASC_ETAT] === ASC_E.FORME && AG[0] === AGENT.ECLAIREUR ? A.eclaireur.cadenceMul : 1);
  if (f !== ASC[ASC_CADENCE]) {
    ASC[ASC_CADENCE] = f;
    if (ctx && ctx.weapons) ctx.weapons.markDirty();
  }
}

// ----- Chaque image de jeu ------------------------------------------------------------------------------------------

/** player.update, après le dash (temps de jeu). */
export function update(dt) {
  S[S_HORLOGE] += dt;
  if (run.level !== S[S_NIVEAU]) {
    S[S_NIVEAU] = run.level;
    poserPalier(palierPassifC10(run.level), true);
  }
  if (fN > 0) ferrailleTic(dt);
  const etat = ASC[ASC_ETAT];
  if (etat === ASC_E.ETEINTE) return;
  const a = AG[0];
  if (etat === ASC_E.FORME) {
    formeTic(dt);
    return;
  }
  if (etat === ASC_E.REMPLIT) {
    if (a === AGENT.ECLAIREUR) dashsTic();
    else if (a === AGENT.SHINOBI) contratTic(dt);
    if (S[S_COMPTE] >= ASC[ASC_OBJECTIF]) pleine();
  } else if (etat === ASC_E.PRETE) lancer(); // § E6.C10b : jamais plus d'une image (pleine() lance aussitôt)
}

function majJauge() {
  ASC[ASC_COMPTE] = S[S_COMPTE];
  const o = ASC[ASC_OBJECTIF];
  ASC[ASC_JAUGE] = o > 0 ? (S[S_COMPTE] < o ? S[S_COMPTE] / o : 1) : 0;
}

function pleine() {
  S[S_COMPTE] = ASC[ASC_OBJECTIF];
  majJauge();
  ASC[ASC_ETAT] = ASC_E.PRETE;
  N[13]++;
  ctx.audio.play(A.sons.plein);
  ctx.fx.spawnRing(P.x, P.z, FX.plein.rayon, AGENTS[AG[0]].accent, FX.plein.secondes);
  if (a0Shinobi() && S[S_UID] !== 0) lacherContrat(); // la jauge est pleine : plus de marque
  if (ctx.ui && ctx.ui.toastSucces) ctx.ui.toastSucces(TOAST_C10.PLEIN);
  lancer(); // § E6.C10b : déclenchement automatique
}

function a0Shinobi() {
  return AG[0] === AGENT.SHINOBI;
}

/** La forme part (touche ou jauge pleine en mode auto ; debugLancer). */
function lancer() {
  const a = AG[0];
  const F = ascensionDe(a);
  ASC[ASC_ETAT] = ASC_E.FORME;
  S[S_RESTE] = F.duree;
  ASC[ASC_RESTE] = F.duree;
  ASC[ASC_JAUGE] = 1;
  S[S_POULS] = FX.pouls.toutes;
  S[S_ICD] = 0;
  N[0]++;
  if (a === AGENT.ECLAIREUR) majCadence();
  else if (a === AGENT.BASTION) {
    ASC[ASC_TOURELLES] = FB.tourellesMul;
    ASC[ASC_VITESSE] = FB.vitesseMul;
    if (ctx.weapons) ctx.weapons.markDirty();
  } else if (a === AGENT.SHINOBI) ASC[ASC_OMBRE] = 1;
  const c = AGENTS[a].accent;
  ctx.fx.spawnRing(P.x, P.z, FX.depart.rayon, c, FX.depart.secondes);
  ctx.fx.spawnRing(P.x, P.z, FX.depart.second, c, FX.depart.secondes * 0.7);
  ctx.camera.addTrauma(FX.depart.trauma, TRAUMA.BOSS);
  ctx.audio.play(A.sons.depart);
}

function formeTic(dt) {
  S[S_RESTE] -= dt;
  N[1] += dt;
  if (S[S_ICD] > 0) S[S_ICD] -= dt;
  const a = AG[0];
  if (a === AGENT.SHINOBI && P.invulnT > 0) N[14] += dt;
  if (a === AGENT.BASTION && ctx.weapons && ctx.weapons.getTurretCount) {
    const t = ctx.weapons.getTurretCount();
    if (t > N[15]) N[15] = t;
  }
  if (S[S_RESTE] <= 0) {
    finir();
    return;
  }
  ASC[ASC_RESTE] = S[S_RESTE];
  ASC[ASC_JAUGE] = S[S_RESTE] / ascensionDe(a).duree;
  S[S_POULS] -= dt;
  if (S[S_POULS] <= 0) {
    S[S_POULS] = FX.pouls.toutes;
    ctx.fx.spawnRing(P.x, P.z, FX.pouls.rayon, AGENTS[a].accent, FX.pouls.secondes);
  }
}

function finir() {
  const a = AG[0];
  ASC[ASC_ETAT] = ASC_E.REMPLIT;
  S[S_RESTE] = 0;
  ASC[ASC_RESTE] = 0;
  S[S_COMPTE] = 0;
  S[S_DASHS] = DASHS[0];
  S[S_COUPS] = ctx.damage && ctx.damage.COUPS_RECUS ? ctx.damage.COUPS_RECUS[0] : 0;
  S[S_ATTENTE] = FS.attente;
  majJauge();
  ASC[ASC_OMBRE] = 0;
  ASC[ASC_TOURELLES] = 1;
  ASC[ASC_VITESSE] = 1;
  if (a === AGENT.ECLAIREUR) majCadence();
  else if (ctx.weapons) ctx.weapons.markDirty();
  ctx.fx.spawnRing(P.x, P.z, FX.fin.rayon, AGENTS[a].accent, FX.fin.secondes);
}

// ----- Éclaireur : dashs sans être touché ---------------------------------------------------------------------------

function dashsTic() {
  const coups = ctx.damage && ctx.damage.COUPS_RECUS ? ctx.damage.COUPS_RECUS[0] : 0;
  if (coups !== S[S_COUPS]) {
    S[S_COUPS] = coups;
    if (S[S_COMPTE] > 0) N[3]++;
    S[S_COMPTE] = 0;
    S[S_DASHS] = DASHS[0];
    majJauge();
  }
  const d = DASHS[0] - S[S_DASHS];
  if (d > 0) {
    S[S_DASHS] = DASHS[0];
    S[S_COMPTE] += d;
    N[2] += d;
    majJauge();
  }
}

// ----- Bastion : ferraille des blindés ------------------------------------------------------------------------------

function lacherFerraille(x, z, n) {
  for (let k = 0; k < n; k++) {
    if (fN >= CAP) {
      N[6]++;
      continue;
    }
    const i = fN++;
    // éparpillées autour du point de mort (angle d'or : aucun hasard, le flux de la simulation n'est pas touché)
    const ang = (N[4] + k) * 2.39996;
    const r = k === 0 && n === 1 ? 0 : FB.eparpille * (0.4 + 0.6 * (((N[4] + k) * 0.618) % 1));
    fX[i] = x + Math.cos(ang) * r;
    fZ[i] = z + Math.sin(ang) * r;
    fAge[i] = 0;
    fPull[i] = 0;
  }
  N[4] += n;
}

function retirer(i) {
  const l = --fN;
  fX[i] = fX[l];
  fZ[i] = fZ[l];
  fAge[i] = fAge[l];
  fPull[i] = fPull[l];
}

function ferrailleTic(dt) {
  const r2a = FB.aimant * FB.aimant;
  const r2p = FB.ramassage * FB.ramassage;
  const prend = ASC[ASC_ETAT] === ASC_E.REMPLIT && P.alive;
  for (let i = fN - 1; i >= 0; i--) {
    fAge[i] += dt;
    if (fAge[i] >= FB.vie) {
      retirer(i);
      N[6]++;
      continue;
    }
    const dx = P.x - fX[i];
    const dz = P.z - fZ[i];
    const d2 = dx * dx + dz * dz;
    if (prend && d2 <= r2p) {
      retirer(i);
      N[5]++;
      S[S_COMPTE]++;
      majJauge();
      ctx.audio.play(A.sons.ferraille, P.x, P.z);
      continue;
    }
    if (prend && (fPull[i] === 1 || d2 <= r2a) && d2 > 1e-6) {
      fPull[i] = 1;
      const d = Math.sqrt(d2);
      let step = FB.vitesseAimant * dt;
      if (step > d) step = d;
      fX[i] += (dx / d) * step;
      fZ[i] += (dz / d) * step;
    }
  }
  if (ASC[ASC_ETAT] === ASC_E.REMPLIT && S[S_COMPTE] >= ASC[ASC_OBJECTIF]) pleine();
  syncFerraille();
}

/** Matrices des pièces au sol (écrites dans le pas de jeu : flottement, rotation, clignotement de fin de vie). */
function syncFerraille() {
  if (mesh === null) return;
  const fxArr = mesh.geometry.attributes.aFx.array;
  const t = S[S_HORLOGE];
  let n = 0;
  for (let i = 0; i < fN; i++) {
    const reste = FB.vie - fAge[i];
    // clignote les `clignote` dernières secondes : une image sur deux cachée (3 Hz)
    if (reste < FB.clignote && ((reste * 6) | 0) % 2 === 1) continue;
    const yaw = fAge[i] * FB.rotation + i;
    const c = Math.cos(yaw) * FB.taille;
    const s = Math.sin(yaw) * FB.taille;
    const o = n * 16;
    matArr[o] = c;
    matArr[o + 1] = 0;
    matArr[o + 2] = -s;
    matArr[o + 3] = 0;
    matArr[o + 4] = 0;
    matArr[o + 5] = FB.taille;
    matArr[o + 6] = 0;
    matArr[o + 7] = 0;
    matArr[o + 8] = s;
    matArr[o + 9] = 0;
    matArr[o + 10] = c;
    matArr[o + 11] = 0;
    matArr[o + 12] = fX[i];
    matArr[o + 13] = FB.hauteur + FB.flottement * Math.sin(t * 3 + i);
    matArr[o + 14] = fZ[i];
    matArr[o + 15] = 1;
    fxArr[n * 2] = 0;
    fxArr[n * 2 + 1] = 0.6 + 0.4 * Math.sin(t * 5 + i);
    n++;
  }
  ctx.render.commit(mesh, n);
}

// ----- Shinobi : contrat sur une élite marquée ----------------------------------------------------------------------

function lacherContrat() {
  S[S_UID] = 0;
  S[S_IDX] = -1;
  S[S_ATTENTE] = FS.attente;
}

function contratTic(dt) {
  if (S[S_UID] !== 0) {
    // la compaction de fin d'image (enemies.flushDead) déplace les robots : l'élite est retrouvée par son uid
    if (!(S[S_IDX] < E.count) || E.uid[S[S_IDX]] !== S[S_UID]) S[S_IDX] = chercherUid(S[S_UID]);
    const i = S[S_IDX];
    // l'élite a disparu sans être détruite (purge, repli, garée) : le contrat tombe (une mort passe par onKillF)
    if (i < 0 || E.alive[i] === 0 || E.sus[i] !== 0) {
      N[9]++;
      lacherContrat();
      return;
    }
    S[S_VIE] -= dt;
    if (S[S_VIE] <= 0) {
      N[9]++;
      lacherContrat();
      return;
    }
    S[S_ANNEAU] -= dt;
    if (S[S_ANNEAU] <= 0) {
      S[S_ANNEAU] = FS.anneauToutes;
      ctx.fx.spawnRing(E.x[i], E.z[i], FS.anneau + E.radius[i], FS.couleur, FS.anneauToutes);
    }
    return;
  }
  if (S[S_ATTENTE] > 0) {
    S[S_ATTENTE] -= dt;
    return;
  }
  S[S_SCAN] -= dt;
  if (S[S_SCAN] > 0) return;
  S[S_SCAN] = FS.periode;
  // l'élite vivante la plus proche du héros, à moins de `portee` m (jamais le boss ni un robot en repli)
  let best = -1;
  let bd = FS.portee * FS.portee;
  for (let i = 0; i < E.count; i++) {
    if (E.alive[i] === 0 || E.sus[i] !== 0 || (E.flags[i] & EFLAG.ELITE) === 0 || E.type[i] === ENEMY.BOSS) continue;
    const dx = E.x[i] - P.x;
    const dz = E.z[i] - P.z;
    const d = dx * dx + dz * dz;
    if (d < bd) {
      bd = d;
      best = i;
    }
  }
  if (best < 0) return;
  S[S_IDX] = best;
  S[S_UID] = E.uid[best];
  S[S_VIE] = FS.vie;
  S[S_ANNEAU] = 0;
  N[7]++;
  ctx.audio.play(A.sons.contrat, E.x[best], E.z[best]);
}

/** Indice du robot d'uid u (−1 : plus là). Seulement quand la compaction l'a déplacé. */
function chercherUid(u) {
  for (let i = 0; i < E.count; i++) if (E.uid[i] === u && E.alive[i] === 1) return i;
  return -1;
}

// ----- Robots détruits ----------------------------------------------------------------------------------------------

/**
 * damage.killEnemyF / killBatchF (robot i de type t détruit par le joueur, hors purge). E.x / E.z sont encore lisibles.
 * Entiers en argument (§ V). Rien si l'Ascension est éteinte.
 */
export function onKillF(i, t) {
  const etat = ASC[ASC_ETAT];
  if (etat === ASC_E.ETEINTE) return;
  const a = AG[0];
  if (a === AGENT.BASTION) {
    if (t === ENEMY.BLINDE && etat === ASC_E.REMPLIT) lacherFerraille(E.x[i], E.z[i], (E.flags[i] & EFLAG.ELITE) !== 0 ? FB.parElite : FB.parBlinde);
  } else if (a === AGENT.SHINOBI) {
    if (etat === ASC_E.FORME) {
      // Ombre : intouchable `intouchable` s après un robot détruit (jamais raccourci), au plus une fois toutes les
      // `intouchableToutes` s (§ E6.C10b)
      if (S[S_ICD] <= 0) {
        if (P.invulnT < FS.intouchable) P.invulnT = FS.intouchable;
        S[S_ICD] = FS.intouchableToutes;
        N[11]++;
      }
    } else if (etat === ASC_E.REMPLIT && S[S_UID] !== 0 && E.uid[i] === S[S_UID]) {
      S[S_UID] = 0;
      S[S_IDX] = -1;
      S[S_ATTENTE] = FS.attente;
      S[S_COMPTE]++;
      N[8]++;
      majJauge();
      ctx.audio.play(A.sons.rempli, E.x[i], E.z[i]);
    }
  }
}

/**
 * Ombre (damage.hitEnemyF, critique ; § E6.C10b) : appelée seulement quand le tirage a raté et que le robot est à moins
 * de la distance de Frappe de l'ombre (« near » de hitEnemyF) — le critique est garanti. Compte et rend 1 (entier, § V).
 */
export function critGarantiF() {
  N[10]++;
  return 1;
}

// ----- Tests et planches --------------------------------------------------------------------------------------------

/** Pose le compte du mini-objectif (tests, planches) ; plein : la jauge passe à « pleine » à l'image suivante. */
export function debugCompte(n) {
  if (ASC[ASC_ETAT] !== ASC_E.REMPLIT) return false;
  S[S_COMPTE] = n;
  majJauge();
  return true;
}

/** Lance la forme tout de suite (tests, planches), quel que soit le remplissage. */
export function debugLancer() {
  if (ASC[ASC_ETAT] === ASC_E.ETEINTE || ASC[ASC_ETAT] === ASC_E.FORME) return false;
  lancer();
  return true;
}

/** Lâche n ferrailles en (x, z) (tests, planches). */
export function debugFerraille(x, z, n) {
  lacherFerraille(x, z, n);
  return fN;
}

/** Marque l'élite i (tests) : le contrat commence. */
export function debugMarquer(i) {
  if (!(i >= 0 && i < E.count) || E.alive[i] === 0) return false;
  S[S_IDX] = i;
  S[S_UID] = E.uid[i];
  S[S_VIE] = FS.vie;
  S[S_ANNEAU] = 0;
  N[7]++;
  return true;
}

export function inspect(out = {}) {
  const nom = ['eteinte', 'remplit', 'prete', 'forme'];
  out.agent = AG[0];
  out.debloquee = AG[1] === 1;
  out.etat = nom[ASC[ASC_ETAT]];
  out.jauge = ASC[ASC_JAUGE];
  out.compte = S[S_COMPTE];
  out.objectif = ASC[ASC_OBJECTIF];
  out.reste = S[S_RESTE];
  out.palier = S[S_PALIER];
  out.cadence = ASC[ASC_CADENCE];
  out.vitesse = ASC[ASC_VITESSE];
  out.tourelles = ASC[ASC_TOURELLES];
  out.ombre = ASC[ASC_OMBRE] === 1;
  out.contrat = S[S_UID] !== 0 ? { i: S[S_IDX], uid: S[S_UID], vie: S[S_VIE] } : null;
  out.ferraille = [];
  for (let i = 0; i < fN; i++) out.ferraille.push({ x: fX[i], z: fZ[i], age: fAge[i] });
  out.instances = mesh !== null ? mesh.count : 0;
  out.releves = {
    formes: N[0], secondesForme: N[1], dashs: N[2], chainesCassees: N[3], ferraillesLachees: N[4], ferraillesRamassees: N[5],
    ferraillesPerdues: N[6], contratsPoses: N[7], contratsRemplis: N[8], contratsTombes: N[9], critiquesGarantis: N[10],
    intouchablePose: N[11], paliers: N[12], jaugesPleines: N[13], secondesIntouchable: N[14], tourellesMax: N[15],
  };
  return out;
}

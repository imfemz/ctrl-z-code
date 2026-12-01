// BOSS FINAL « LE MARIONNETTISTE » — corps en pièces (§ E6.BOSS ; modèle assets/modeles/boss-final.glb, 24 pièces :
// outils/blender/boss_final.py). Un SkinnedMesh, un os par pièce (même méthode que boss-corps.js et heros-anim.js) :
//   corps (racine) → tete ; bras_<h|m|b>_<g|d> (ÉPAULE) → avbras_… (COUDE) → main_… (POIGNET) ; jambe_<g|d> (HANCHE) →
//   tibia_… (GENOU). Femz, 29/11 : « ses bras sont trop droits, il lui faut des articulations aux coudes et aux genoux » ;
//   « il fait trop statique ».
// La pose est écrite par boss.js (région e6:BOSS) dans MP avant chaque sync() — tout en temps de JEU, sans à-coups :
//   racine : il PEND de ses câbles — la pose tourne autour du point d'attache du dos (pendule : tangage et roulis amortis,
//   simulés par boss.js, qui réagissent à ses accélérations, aux coups reçus et aux passages de phase) ;
//   bras : au repos, coudes FLÉCHIS, bras qui ondulent en décalé, poignets qui « pianotent » comme s'ils tiraient les fils ;
//   une attaque fait VISER un bras (cible, poids) avec un pli du coude (ARMÉ : coude plié pendant l'annonce ; DÉTENTE :
//   bras tendu à l'impact) ;
//   jambes : pendent et se plient comme celles d'une marionnette (cuisse en balancier retardé, genou qui suit) ;
//   tête : suit le héros.
// Sorties (repère du monde, relues par boss.js pour les fils, les câbles et leurs ombres) : MAINS (6 × xyz, paumes),
// CABLES (4 × xyz, haut du dos), COEUR, VISIERE. Aucune allocation par image (objets temporaires créés une fois).
import * as THREE from 'three';

export const NB_BRAS = 6;
const NOMS_BRAS = ['h_g', 'm_g', 'b_g', 'h_d', 'm_d', 'b_d']; // index des bras : 0-2 gauche (haut → bas), 3-5 droite
// MP : pose écrite par boss.js
export const MP_X = 0;
export const MP_Y = 1; // hauteur des pieds (m), corps droit
export const MP_Z = 2;
export const MP_ROT = 3; // cap (rad, comme E.rot : 0 = +Z)
export const MP_ROLL = 4; // roulis du pendule (rad, autour de son axe avant)
export const MP_TEMPS = 5; // s (horloge du boss, temps de jeu)
export const MP_JAMBES = 6; // rad — balancier des cuisses (vers l'avant > 0)
export const MP_TETE = 7; // rad — tête tournée (cap relatif)
export const MP_FLASH = 8; // flash blanc 0..1 (uFx.x)
export const MP_LUEUR = 9; // lueur 0..1 (uFx.y)
export const MP_TIRE = 10; // amplitude du geste « tirer les fils » au repos (rad)
export const MP_TANGAGE = 11; // tangage du pendule (rad, vers l'avant > 0)
export const MP_SPASME = 12; // 0..1 : spasme des bras (passage de phase), décroît dans boss.js
export const MP_JAMBES_L = 13; // rad — écart latéral des jambes (suit le roulis avec retard)
export const MP_BRAS = 14; // 6 × [cible x, y, z, poids, pli du coude 0..1]
export const BRAS_PAS = 5;
export const MP = new Float64Array(MP_BRAS + NB_BRAS * BRAS_PAS);

export const MAINS = new Float64Array(NB_BRAS * 3);
export const CABLES = new Float64Array(4 * 3);
export const COEUR = new Float64Array(3);
export const VISIERE = new Float64Array(3);

let mesh = null;
let pret = false;
let uFx = null;
let hauteurAttache = 0; // y (repère du modèle) du point d'attache des câbles : pivot du pendule
const os = {}; // nom → THREE.Bone
const brasOs = []; // [bras, avbras, main] par index de bras
const repos = []; // direction de repos épaule → main (repère du modèle), par bras
const axeCoude = []; // axe de flexion du coude (repère du modèle), par bras
const epaule = []; // pivot de l'épaule (repère du modèle), par bras
const paumeLocale = []; // paume dans le repère de l'os de la main
const cableLocal = []; // haut du dos dans le repère de l'os du corps
const coeurLocal = new THREE.Vector3();
const visiereLocale = new THREE.Vector3();
let teteOs = null;
let corpsOs = null;
const jambes = []; // [jambe_g, jambe_d, tibia_g, tibia_d]
// temporaires
const qA = new THREE.Quaternion();
const qB = new THREE.Quaternion();
const qC = new THREE.Quaternion();
const qI = new THREE.Quaternion();
const qT = new THREE.Quaternion();
const vA = new THREE.Vector3();
const vB = new THREE.Vector3();
const vP = new THREE.Vector3();
const mInv = new THREE.Matrix4();
const eTmp = new THREE.Euler();
const HAUT = new THREE.Vector3(0, 1, 0);

function squelette(d) {
  const g = d.geometry;
  const n = g.attributes.position.count;
  const piece = g.attributes.piece.array;
  const si = new Uint16Array(n * 4);
  const sw = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    si[i * 4] = piece[i] + 1;
    sw[i * 4] = 1;
  }
  g.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
  const root = new THREE.Bone();
  const list = [root];
  const objs = d.pieces.map((p) => {
    const b = new THREE.Bone();
    b.name = p.nom;
    os[p.nom] = b;
    list.push(b);
    return b;
  });
  d.pieces.forEach((p, i) => {
    const parent = p.parent >= 0 ? objs[p.parent] : root;
    const pp = p.parent >= 0 ? d.pieces[p.parent].pivot : [0, 0, 0];
    objs[i].position.set(p.pivot[0] - pp[0], p.pivot[1] - pp[1], p.pivot[2] - pp[2]);
    parent.add(objs[i]);
  });
  return { root, list };
}

/** Modèle arrivé (boss.setModeleFinal) : donnees = chargerPieces('boss-final.glb'), materiau = matériau peint du boss final. */
export function init({ scene, materiau, donnees }) {
  const d = donnees;
  const piv = (nom) => {
    const p = d.pieces.find((x) => x.nom === nom);
    return p ? p.pivot : [0, 0, 0];
  };
  const { root, list } = squelette(d);
  mesh = new THREE.SkinnedMesh(d.geometry, materiau);
  mesh.name = 'boss-final';
  mesh.add(root);
  mesh.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(list));
  mesh.frustumCulled = false;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  mesh.visible = false;
  scene.add(mesh);
  uFx = materiau.userData && materiau.userData.uniforms && materiau.userData.uniforms.uFx ? materiau.userData.uniforms.uFx.value : null;
  corpsOs = os.corps || null;
  teteOs = os.tete || null;
  jambes.length = 0;
  for (const n of ['jambe_g', 'jambe_d', 'tibia_g', 'tibia_d']) jambes.push(os[n] || null);
  for (let k = 0; k < NB_BRAS; k++) {
    const nb = NOMS_BRAS[k];
    brasOs[k] = [os['bras_' + nb] || null, os['avbras_' + nb] || null, os['main_' + nb] || null];
    const S = piv('bras_' + nb);
    const M = piv('main_' + nb);
    const pv = d.vides['paume_' + nb] || d.vides['main_' + nb];
    const P = pv ? pv.position : M;
    epaule[k] = new THREE.Vector3(S[0], S[1], S[2]);
    repos[k] = new THREE.Vector3(P[0] - S[0], P[1] - S[1], P[2] - S[2]).normalize();
    // axe du coude : horizontal, en travers du bras ; un angle négatif plie l'avant-bras vers le bas et vers l'avant
    axeCoude[k] = new THREE.Vector3().crossVectors(repos[k], HAUT).normalize();
    paumeLocale[k] = new THREE.Vector3(P[0] - M[0], P[1] - M[1], P[2] - M[2]);
  }
  const pc = piv('corps');
  cableLocal.length = 0;
  let ys = 0;
  for (let c = 1; c <= 4; c++) {
    const v = d.vides['cable_' + c];
    const p = v ? v.position : [(c - 2.5) * 0.4, pc[1] + 2, -0.5];
    ys += p[1];
    cableLocal.push(new THREE.Vector3(p[0] - pc[0], p[1] - pc[1], p[2] - pc[2]));
  }
  hauteurAttache = ys / 4;
  const vc = d.vides.coeur ? d.vides.coeur.position : [0, pc[1] + 1.4, 0.4];
  coeurLocal.set(vc[0] - pc[0], vc[1] - pc[1], vc[2] - pc[2]);
  const pt = piv('tete');
  const vv = d.vides.visiere ? d.vides.visiere.position : [0, pt[1] + 0.4, 0.3];
  visiereLocale.set(vv[0] - pt[0], vv[1] - pt[1], vv[2] - pt[2]);
  pret = true;
}

export function estPret() {
  return pret;
}

/** Hauteur du point d'attache des câbles au-dessus des pieds (m) : pivot du pendule (lu par boss.js). */
export function attache() {
  return hauteurAttache;
}

export function setVisible(on) {
  if (mesh !== null) mesh.visible = !!on;
}

/** Pose depuis MP, puis sorties (mains, câbles, cœur) dans le repère du monde. */
export function sync() {
  if (!pret || !mesh.visible) return;
  const t = MP[MP_TEMPS];
  // racine : il pend de ses câbles — rotation (cap, tangage, roulis) AUTOUR du point d'attache du dos
  eTmp.set(MP[MP_TANGAGE], MP[MP_ROT], MP[MP_ROLL], 'YXZ');
  mesh.quaternion.setFromEuler(eTmp);
  vP.set(0, hauteurAttache, 0).applyQuaternion(mesh.quaternion);
  mesh.position.set(MP[MP_X] - vP.x, MP[MP_Y] + hauteurAttache - vP.y, MP[MP_Z] - vP.z);
  mesh.updateMatrix();
  mesh.updateMatrixWorld(false);
  mInv.copy(mesh.matrixWorld).invert();
  // tête : suit le héros, légèrement penchée vers l'arène, petit hochement
  if (teteOs !== null) {
    eTmp.set(0.22 + Math.sin(t * 0.9) * 0.04, MP[MP_TETE], Math.sin(t * 0.7) * 0.05, 'YXZ');
    teteOs.quaternion.setFromEuler(eTmp);
  }
  // jambes de marionnette : cuisses en balancier retardé (boss.js), genoux qui se plient quand la cuisse part en avant,
  // ballottement propre à chaque jambe (déphasé)
  const bal = MP[MP_JAMBES];
  const lat = MP[MP_JAMBES_L];
  for (let s = 0; s < 2; s++) {
    const j = jambes[s];
    const ti = jambes[2 + s];
    const ph = s === 0 ? 0 : 2.1;
    const b = bal + Math.sin(t * 1.9 + ph) * 0.09;
    if (j !== null) {
      eTmp.set(b, Math.sin(t * 1.3 + ph) * 0.06, (s === 0 ? 1 : -1) * 0.05 + lat + Math.sin(t * 1.6 + ph) * 0.05, 'XYZ');
      j.quaternion.setFromEuler(eTmp);
    }
    if (ti !== null) {
      // genou : plié vers l'arrière (pied qui pend), davantage quand la cuisse monte vers l'avant
      const genou = 0.42 + (b > 0 ? b * 0.9 : 0) + Math.sin(t * 2.3 + ph + 0.8) * 0.1;
      eTmp.set(genou, 0, 0, 'XYZ');
      ti.quaternion.setFromEuler(eTmp);
    }
  }
  // bras
  const amp = MP[MP_TIRE];
  const sp = MP[MP_SPASME];
  for (let k = 0; k < NB_BRAS; k++) {
    const [b, a, m] = brasOs[k];
    if (b === null) continue;
    const sgn = k < 3 ? 1 : -1;
    // repos : épaule un peu basse et en avant, qui ondule (décalée d'un bras à l'autre) ; spasme au passage de phase
    const ph = t * 1.7 + k * 1.05;
    const ond = Math.sin(ph);
    const spz = sp * Math.sin(t * 23 + k * 2.3) * 0.35;
    eTmp.set(0, sgn * (-0.22 + Math.sin(ph * 0.7 + 1) * 0.1), sgn * (-0.1 + ond * amp * 0.5 + spz), 'YXZ');
    qA.setFromEuler(eTmp);
    const o = MP_BRAS + k * BRAS_PAS;
    const w = MP[o + 3] > 1 ? 1 : MP[o + 3];
    // coude : fléchi au repos (et qui « tire » en rythme), pli imposé par l'attaque (armé / détente)
    const pliRepos = 0.55 + Math.sin(ph + 0.9) * amp * 0.6;
    const pli = pliRepos * (1 - w) + MP[o + 4] * 1.35 * w;
    qB.setFromAxisAngle(axeCoude[k], -pli);
    eTmp.set(0, sgn * -0.35 * (1 - w), 0, 'YXZ'); // avant-bras ramené vers l'avant (pose de marionnettiste)
    qT.setFromEuler(eTmp);
    qB.premultiply(qT);
    if (w > 0) {
      // visée : la direction épaule → cible dans le repère du modèle ; le bras y pointe (le coude garde son pli)
      vA.set(MP[o], MP[o + 1], MP[o + 2]).applyMatrix4(mInv).sub(epaule[k]);
      if (vA.lengthSq() > 1e-6) {
        vA.normalize();
        qI.setFromUnitVectors(repos[k], vA);
        qA.slerp(qI, w);
      }
    }
    b.quaternion.copy(qA);
    if (a !== null) a.quaternion.copy(qB);
    if (m !== null) {
      // poignet : « pianote » (petites flexions rapides, décalées) comme s'il tirait les fils ; détendu pendant une frappe
      const pia = (Math.sin(t * 7.1 + k * 1.9) * 0.22 + Math.sin(t * 11.3 + k * 0.7) * 0.1) * (1 - 0.7 * w);
      qC.setFromAxisAngle(axeCoude[k], -0.25 + pia);
      m.quaternion.copy(qC);
    }
  }
  mesh.updateMatrixWorld(true);
  for (let k = 0; k < NB_BRAS; k++) {
    const m = brasOs[k][2] || brasOs[k][1];
    if (m === null) continue;
    vB.copy(paumeLocale[k]).applyMatrix4(m.matrixWorld);
    MAINS[k * 3] = vB.x;
    MAINS[k * 3 + 1] = vB.y;
    MAINS[k * 3 + 2] = vB.z;
  }
  if (corpsOs !== null) {
    for (let c = 0; c < 4; c++) {
      vB.copy(cableLocal[c]).applyMatrix4(corpsOs.matrixWorld);
      CABLES[c * 3] = vB.x;
      CABLES[c * 3 + 1] = vB.y;
      CABLES[c * 3 + 2] = vB.z;
    }
    vB.copy(coeurLocal).applyMatrix4(corpsOs.matrixWorld);
    COEUR[0] = vB.x;
    COEUR[1] = vB.y;
    COEUR[2] = vB.z;
  }
  if (teteOs !== null) {
    vB.copy(visiereLocale).applyMatrix4(teteOs.matrixWorld);
    VISIERE[0] = vB.x;
    VISIERE[1] = vB.y;
    VISIERE[2] = vB.z;
  }
  if (uFx !== null) {
    uFx.x = MP[MP_FLASH];
    uFx.y = MP[MP_LUEUR];
  }
}

/** Le maillage (tests : visibilité, modèle posé). */
export function maillage() {
  return mesh;
}

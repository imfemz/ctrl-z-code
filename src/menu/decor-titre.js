// § E6.U1 — DÉCOR 3D DES MENUS (refonte, Femz 23/11 : « l'ancien décor 3D carte mère vu par la caméra actuelle des
// menus (vitrine) »). Remplace les fonds peints du titre, du Noyau et de la fiche d'un agent (VITRINE.fonds.titre /
// agents) quand VITRINE.decor3d.actif.
//   - décor : celui de l'ancien écran titre (decor-menu.js, DA carte mère, docs/da-carte-mere.md § 7) — carte au shader
//     de circuit, condensateur géant, horizon de composants, ciel en grille, brume — et ses particules (effets-menu.js :
//     poussière et braises, VITRINE.decor3d.braises) ; boss géants seulement si VITRINE.decor3d.boss (⚑ Femz) ; PAS de
//     héros du menu : l'agent est celui de la vitrine (src/pause-agent.js), recopié dans sa toile par-dessus ;
//   - chaîne d'image : post-menu.js (profondeur de champ, brume, bloom, passe finale du prototype avec le CRT du jeu) ;
//   - caméra : celle de la vitrine ouverte (pauseAgent.cameraVitrine : cadre titre ou fiche), tournée de lacetTitreDeg /
//     lacetFicheDeg autour des pieds puis portée aux pieds : sur le PLAN du dessus du condensateur, hors de son bossage
//     central (VITRINE.decor3d.appui, decalageVersCamera ; mesuré par tests/u1-pieds.mjs). Relue seulement quand
//     la vitrine se recadre (pauseAgent.mesuresVitrine) ; vitrine fermée ou pas encore mesurée : la caméra du cadre titre
//     (VITRINE.cadres.titre, sans rapprochement).
// API : const d = await creerDecorTitre({ renderer, base }) puis
//   d.DT[0] = dt ; d.image() — une image (mise à jour + rendu plein canvas), APRÈS pauseAgent.renderVitrine (la vitrine se sert du coin
//                 bas-gauche du canvas du jeu avant de le recopier dans sa toile ; le décor le recouvre ensuite) ;
//   d.cacher()  — cibles de rendu plein écran libérées (partie lancée) ; d.image les recrée ;
//   d.liberer() — tout libérer ;
//   d.etat()    — tests : { visible, cadre, images, pieds } ; d.camera, d.decor, d.pieds (tests).
// Aucune allocation par image (tests/ecran-titre.test.mjs, HeapProfiler).
import * as THREE from 'three';
import { MENU } from './reglages-menu.js';
import { VITRINE } from '../config.js';
import { creerDecor } from './decor-menu.js';
import { creerEffets } from './effets-menu.js';
import { creerPost } from './post-menu.js';
import * as pauseAgent from '../pause-agent.js';

const DEG = Math.PI / 180;
const TAU = Math.PI * 2;

export async function creerDecorTitre({ renderer, base = '/' }) {
  const R = VITRINE.decor3d;
  const scene = new THREE.Scene();
  scene.name = 'menu-decor';
  const camera = new THREE.PerspectiveCamera(40, 16 / 9, MENU.camera.near, MENU.camera.far);
  // [0] temps (s), [1] dt, [2] vent : horloge lue par decor-menu et effets-menu (aucun flottant passé en argument, § V)
  const T = new Float64Array(3);
  const decor = await creerDecor({ scene, base, horloge: T });
  // pieds de l'agent : là où se tenait le héros de l'ancien titre (MENU.heros.position), à la hauteur du PLAN du dessus du
  // condensateur sous ses semelles — médiane de la hauteur sur la couronne VITRINE.decor3d.appui (m autour de l'axe des
  // pieds) : le dessus porte au centre un bossage de 2,4 cm (le point le plus haut, où l'ancien héros se posait par IK) et des
  // nervures ; les semelles plates de la vitrine reposent sur le plan, pas sur le bossage (tests/u1-pieds.mjs)
  // Les semelles de l'Éclaireur et du Bastion (appuis serrés) mordaient sur le bossage : l'axe des pieds est avancé de
  // R.decalageVersCamera m vers la caméra du titre (direction horizontale de VITRINE.cadres.titre.position) — le bossage
  // passe entre et derrière les pieds, la caméra suit (le cadrage à l'écran ne change pas, seul le décor glisse)
  const CTp = VITRINE.cadres.titre.position;
  const nh = Math.hypot(CTp[0], CTp[2]) || 1;
  const H = [MENU.heros.position[0] + (R.decalageVersCamera * CTp[0]) / nh, MENU.heros.position[1] + (R.decalageVersCamera * CTp[2]) / nh];
  const A = R.appui;
  const ech = new Float64Array(A.directions * A.rayons);
  for (let i = 0; i < A.rayons; i++) {
    const r = A.rMin + ((A.rMax - A.rMin) * i) / Math.max(1, A.rayons - 1);
    for (let k = 0; k < A.directions; k++) {
      const a = (k / A.directions) * TAU;
      ech[i * A.directions + k] = decor.solY(H[0] + r * Math.cos(a), H[1] + r * Math.sin(a));
    }
  }
  ech.sort();
  const pieds = [H[0], ech[ech.length >> 1], H[1]];
  const PIEDS = new THREE.Vector3(pieds[0], pieds[1], pieds[2]);
  const effets = R.braises ? creerEffets({ scene, dirSoleil: decor.dirSoleil, solY: decor.solY, horloge: T }) : null;
  let boss = null;
  if (R.boss) {
    const { creerBoss } = await import('./boss-menu.js');
    // pas des boss : bouffées de poussière seulement (pas de son : MENU.sonsUnites, pas de secousse : caméra fixe)
    const evenement = (type, x, y, z, k) => {
      if (effets && type === 'PAS') effets.bouffee(x, y, z, 12, k * 0.9);
      else if (effets && type === 'IMPACT') effets.bouffee(x, y, z, 22, 0.55);
    };
    // pas des boss par tableau (T = [x, y, z, échelle]) : aucun flottant passé à chaque pas (§ V)
    const evenementT = (type, P) => {
      if (effets === null || type !== 'PAS') return;
      P[3] *= 0.9;
      effets.bouffeeT(P, 12);
    };
    boss = await creerBoss({ scene, base, solY: decor.solY, solYT: decor.solYT, heros: pieds, evenement, evenementT, horloge: T });
  }
  const post = creerPost(renderer);

  // [0] mesure de la vitrine lue (−2 : jamais), [1] cadre (−1 : repli titre, 0 fiche, 1 titre), [2] visible,
  // [3] largeur, [4] hauteur du tampon des cibles, [5] images rendues, [6] préchauffé
  const N = new Int32Array(7);
  const BV = new Int32Array([-1]); // boss montrés (1), cachés (0), pas encore décidé (−1)
  N[0] = -2;
  N[1] = -1;
  const tampon = new THREE.Vector2();
  const Q = new THREE.Quaternion();
  const AXE_Y = new THREE.Vector3(0, 1, 0);
  const CT = VITRINE.cadres.titre;

  /** Caméra : celle de la vitrine (ou du cadre titre), tournée du lacet du cadre, portée aux pieds. Hors image. */
  function cadrer() {
    N[0] = pauseAgent.mesuresVitrine();
    const c = pauseAgent.cameraVitrine(camera);
    N[1] = c;
    if (c < 0) {
      camera.position.set(CT.position[0], CT.position[1], CT.position[2]);
      camera.quaternion.set(CT.quaternion[0], CT.quaternion[1], CT.quaternion[2], CT.quaternion[3]);
      camera.fov = CT.fov;
      camera.filmGauge = CT.filmGauge;
      camera.filmOffset = CT.filmOffset;
      camera.zoom = 1;
      camera.aspect = N[3] / Math.max(1, N[4]);
      camera.clearViewOffset(); // met aussi la projection à jour
    }
    // § E6.U5 (Femz 30/11) : boss seulement sur les cadres de VITRINE.decor3d.bossCadres (le titre) — cachés et PAS mis à
    // jour ailleurs (page Agents) ; hors image (au changement de cadre)
    if (boss !== null) {
      const voir = c === 0 ? R.bossCadres.fiche === true : R.bossCadres.titre !== false;
      if ((BV[0] === 1) !== voir) {
        boss.montrer(voir);
        BV[0] = voir ? 1 : 0;
      }
    }
    Q.setFromAxisAngle(AXE_Y, (c === 0 ? R.lacetFicheDeg : R.lacetTitreDeg) * DEG);
    camera.position.applyQuaternion(Q).add(PIEDS);
    camera.quaternion.premultiply(Q);
    camera.updateMatrixWorld(true);
    if (effets) effets.echelle(N[4], camera.fov);
  }

  /** Cibles à la taille du tampon de dessin du jeu (relu à chaque image : redimensionnement, niveau de qualité). */
  function redimensionner() {
    renderer.getDrawingBufferSize(tampon);
    N[3] = Math.max(1, tampon.x);
    N[4] = Math.max(1, tampon.y);
    post.setSize(N[3], N[4]);
    N[0] = -2; // caméra relue (aspect du repli, échelle des points)
  }

  /**
   * Préchauffage (comme menu.js) : une image avec tout visible et sans élimination hors champ — chaque maillage et chaque
   * programme envoyés au GPU d'un coup, au chargement, pas au premier affichage.
   */
  function prechauffer() {
    N[6] = 1;
    const garde = [];
    scene.traverse((o) => {
      if (o.isLight || o.isCamera) return;
      garde.push(o, o.visible, o.frustumCulled);
      o.visible = true;
      o.frustumCulled = false;
    });
    post.rendre(scene, camera);
    for (let i = 0; i < garde.length; i += 3) {
      garde[i].visible = garde[i + 1];
      garde[i].frustumCulled = garde[i + 2];
    }
  }

  // pas de l'image (s), posé par l'appelant : aucun flottant passé en argument (V8 l'emballerait : § V)
  const DT = new Float64Array(1);
  function image() {
    const dt = DT[0];
    if (N[2] === 0) {
      N[2] = 1;
      redimensionner();
    } else {
      renderer.getDrawingBufferSize(tampon);
      if (tampon.x !== N[3] || tampon.y !== N[4]) redimensionner();
    }
    if (pauseAgent.mesuresVitrine() !== N[0]) cadrer();
    T[0] += dt;
    T[1] = dt;
    const t = T[0];
    if (boss !== null && BV[0] === 1) boss.update(); // pas et temps lus dans T (horloge) : aucun flottant passé ; cachés : rien
    if (effets !== null) {
      const V = MENU.vent;
      T[2] = V.base + V.rafale * (0.5 + 0.5 * Math.sin(TAU * V.rafaleHz * t)) * (0.6 + 0.4 * Math.sin(TAU * V.rafaleHz2 * t + 0.7));
      effets.update();
    }
    decor.update(undefined, camera, pieds);
    post.rendre(scene, camera);
    N[5]++;
  }

  function cacher() {
    if (N[2] === 0) return;
    N[2] = 0;
    post.vider(); // la mémoire lourde : cibles de rendu plein écran
  }

  function liberer() {
    cacher();
    if (boss !== null) boss.liberer();
    if (effets !== null) effets.liberer();
    decor.liberer();
    post.liberer();
  }

  // chargement : cibles à la taille du tampon, caméra du cadre titre, programmes compilés (l'écran titre arrive prêt)
  N[2] = 1;
  redimensionner();
  cadrer();
  prechauffer();

  return {
    DT,
    image,
    cacher,
    liberer,
    scene,
    camera,
    decor,
    post,
    pieds,
    etat: () => ({ visible: N[2] === 1, cadre: N[1] === 0 ? 'fiche' : N[1] === 1 ? 'titre' : 'repli', images: N[5], pieds: pieds.slice(), boss: boss !== null, bossVisibles: BV[0] === 1, braises: effets !== null }),
  };
}

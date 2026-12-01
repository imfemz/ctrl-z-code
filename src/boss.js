// LOT : boss — boss à 2 phases : arrivée annoncée (alarme, marque au sol, chute), déplacement, changement de phase,
// 4 attaques télégraphiées au sol (frappe, ruée, obus, invocation), mort, maillage et ombre
// (contrat : ARCHITECTURE.md § J.4, § J.2, § H.2, § H.3, § G.3, § G.4, § N).
//
// Qui fait quoi :
//   • le boss vit dans E (type ENEMY.BOSS) : damage, les armes et la grille le traitent comme un robot ;
//   • enemies.update (S5) décompte E.timer et E.cd du boss et le fait frapper au contact ; ce module (S6) est le
//     SEUL à écrire E.x, E.z, E.vx, E.vz et E.rot du boss ;
//   • E.state = état de l'IA, E.timer = durée restante de l'état (arrêt, récupération, tir), E.cd = pause commune
//     entre deux attaques, E.ai0…ai3 = ruée (direction, distance restante, joueur déjà touché) ;
//   • les zones au sol ont leurs propres minuteries (privées) : ce sont elles qui déclenchent les frappes. Le
//     télégraphe d'une attaque dure donc exactement sa clé « telegraph », et tout se fige quand les robots sont
//     figés (debug.areEnemiesFrozen) ;
//   • un seul boss à la fois : l'état privé est rattaché à E.uid du boss suivi, jamais à un indice.
//
// Lisibilité (ce qui se voit quoi qu'il y ait à l'écran) :
//   • les fonds des zones sont des décalques au sol, que la horde cache ; leurs CONTOURS (traits des cercles,
//     bordures et barres du couloir) sont dessinés par-dessus les robots — voir « Contours » plus bas ;
//   • le corps du boss s'ouvre autour du joueur qu'il cacherait (fenêtre découpée dans son matériau, addReveal).
import * as THREE from 'three';
import {
  BMUT,
  BMUT_COUNT,
  BOSS,
  CAPS,
  DMG,
  DMG_SRC,
  EFLAG,
  ENEMIES,
  ENEMY,
  FXK,
  HURT,
  PLAYER,
  RENDER,
  SFX,
  TRAUMA,
  WAVES,
  WORLD,
  bossFragments,
  bossMutations,
  bossRank,
} from './config.js';
import { E, P, PRIO, rand, run } from './state.js';
import { ARGF, F_T, F_V, F_X, F_Z } from './state.js'; // § E5.X8
import { CHESTS, CHEST_FLAG } from './config.js'; // § E2.C ; § E2.G bis (coffre du boss gardé)
import { CHEST_FLAG_BOSS } from './config.js'; // § E3.A : taille du coffre du boss
//#region e5:X8-lot8
import { LOT8 } from './config.js'; // § E5.X8 (E9) : récupération lisible, récupération après les obus
// XB : [0] × émissifs, [1] s entre deux bouffées, [2] minuterie de la vapeur, [3] hauteur, [4] rayon, [5] gain du son,
// [6] sa vitesse, [7] × émissifs appliqué en ce moment (1 hors récupération)
const XB = new Float64Array([LOT8.bossRecup.emissifs, LOT8.bossRecup.vapeurEcart, 0, LOT8.bossRecup.vapeurHauteur, LOT8.bossRecup.vapeurRayon, LOT8.bossRecup.son.gain, LOT8.bossRecup.son.vitesse, 1]);
const XB_SON = LOT8.bossRecup.son.id | 0;
const XB_VAPEUR = LOT8.bossRecup.vapeurCouleur;
let recX8 = 0; // 1 = le boss est en récupération (S_RECOVER) à la dernière image
let recupsX8 = 0; // récupérations commencées (tests)
let vapeursX8 = 0; // bouffées de vapeur (tests)
let recupsObusX8 = 0; // récupérations après les obus (tests)
//#endregion e5:X8-lot8
import { CAUSE } from './config.js'; // § E5.Q (C2) : cause des coups du boss ; (B13) sons d'annonce par attaque
import { CONFORT_FLASHS as CF } from './config.js'; // § E5.X5 (audit C12) : réglage « Flashs »
// Animation (étape « animations », ARCHITECTURE.md § Z sexies) : le corps en pièces (marche à genoux, pieds posés,
// gestes, flammes simulées aux cheminées, son des pas au contact du pied) et les obus / invocations qui partent de son
// corps. Le maillage « boss » ci-dessous reste l'ancre de pose (matrice, visibilité, uniformes) sur le calque 7.
import * as bossCorps from './anim/boss-corps.js';
import { appliquerTexturesModele } from './rendu/materiaux.js'; // boss allégé à texture cuite (17/11)
import * as bossAnim from './anim/boss-anim.js';
//#region e6:C1
import { BOSS_INTRO, bossIntro } from './config.js'; // § E6.C1 : boss d'introduction (rang 1 de la vague 5)
import { bossPvC2, bossDegatsC2, invocPvC2, invocDegatsC2, droneBouclierPvC2, droneBouclierDegatsC2 } from './config.js'; // § E6.C2 (G9)
//#endregion e6:C1
import { BOSS_C2B, finalC2b, rang5C2b } from './config.js'; // § E6.C2b : boss de rang 5 (fissure), boss final à 3 phases
//#region e6:BOSS
import { ACTION, BOSS_MARIO, marioBoss } from './config.js'; // § E6.BOSS : boss final « le Marionnettiste »
import * as mCorps from './anim/marionnettiste-corps.js';
import { creerLot, envoyer, segmentF, SF } from './rendu/fils.js';
//#endregion e6:BOSS

const TWO_PI = Math.PI * 2;

let ctx = null;
let enemies = null;
let camera = null;
let audio = null;
let fx = null;
let pickups = null;
let chests = null; // § E2.C : coffre du boss
let debug = null;
let damage = null;
let render = null;
let view = null;

// ----- Maillages (tous créés à l'init, jamais recréés) -----------------------------------------------------------------
let mesh = null; // corps : Mesh simple, projette une ombre
let overlay = null; // pièces incandescentes de la phase 2 (enfant du corps, cachées en phase 1)
let modele = false; // modèle Blender posé (setModele, § Z quinquies)
let uFx = null; // Vector2 du corps : x = flash blanc, y = lueur rouge
let uFxOverlay = null;
let uBoost = null; // uniforme { value } : gain des émissifs du corps
let uBoostOverlay = null;
let discMesh = null; // zones circulaires, au sol (décalques instanciés : fond + disque qui grandit)
let ringMesh = null; // contours des zones circulaires (traits du fond et du disque), par-dessus les robots
let quadMesh = null; // couloir de la ruée (rectangles instanciés : fond et remplissage au sol, bordures et barres par-dessus)
let laserMesh = null; // § E1.D : rayons du balayage laser et liens des drones-boucliers (boîtes additives instanciées)

// ----- Contours par-dessus les robots ----------------------------------------------------------------------------------
// Un contour reste un décalque avec test de profondeur, mais il est posé à la hauteur CONTOUR_Y et décalé de
// (CONTOUR_D[0], CONTOUR_D[1]) le long de l’axe de visée : en projection orthographique il tombe exactement sur son
// tracé au sol, quelle que soit la secousse (décalage dans le plan de l'écran, roulis autour de l'axe de visée).
// Rien de ce qui est plus bas que CONTOUR_Y ne le cache (robots, joueur, rochers) ; le haut du boss et les
// falaises le cachent encore, comme il se doit. Sous le corps du boss, les contours restent au sol (BODY_R).
let CONTOUR_Y = 0;
// § E5.AB : décalage des contours dans un tableau typé — refait à chaque image où la souris tourne la caméra (onPitch) :
// une variable de module qui reçoit un flottant coûterait un nombre alloué à chaque écriture (§ V)
const CONTOUR_D = new Float64Array(2); // x, z
const BODY_R = BOSS.radius * 1.2; // m — emprise du corps (épaules comprises) autour de son centre
const STOP_EPS = 0.01; // m — il ne repart pas pour moins que cela (E.x et E.z sont en simple précision)

// ----- Fenêtre sur le joueur (uniformes partagés par le corps et les pièces de la phase 2) ---------------------------
const uHole = new THREE.Vector4(0, 0, 0, 0); // xyz : centre du joueur ; w : rayon (0 = aucune fenêtre)
const uHoleDir = new THREE.Vector3(0, -1, 0); // axe de visée, de la caméra vers le sol (unitaire)
let revealReady = false; // les insertions du shader ont trouvé leurs repères

// ----- Arrivée (hors de E) ---------------------------------------------------------------------------------------------
const A_NONE = 0;
const A_ALARM = 1; // alarme : marque au sol, rien dans le ciel
const A_DROP = 2; // chute
const A_LAND = 3; // au sol, en attente d'un emplacement libre dans E (nouvel essai à chaque image)
const ARRIVAL_NAMES = ['none', 'alarm', 'drop', 'landing', 'mario']; // § E6.BOSS : 4 = entrée du Marionnettiste
let arrival = A_NONE;
let arrWave = 1; // (le point de chute est dans T : T_AX, T_AZ)

// ----- IA du boss (E.state) --------------------------------------------------------------------------------------------
const S_CHASE = 0; // marche vers le joueur, choisit une attaque
const S_SLAM = 1; // frappe : télégraphe, immobile
const S_AIM = 2; // ruée : télégraphe, il vise puis verrouille
const S_RUSH = 3; // ruée
const S_CAST = 4; // obus : tir, immobile (les obus tombent ensuite pendant qu'il marche)
const S_SUMMON = 5; // invocation : télégraphe, immobile
const S_STUN = 6; // changement de phase : arrêt
const S_RECOVER = 7; // récupération après un atterrissage ou une attaque
const S_SWEEP = 8; // balayage laser (§ E1.D) : annonce puis rayon, immobile, il tourne avec le rayon
const S_LASER = 9; // § E6.C2b : laser qui suit (boss final) — annonce puis rayon, immobile, il tourne avec le rayon
const STATE_NAMES = ['chase', 'slam', 'aim', 'rush', 'cast', 'summon', 'stun', 'recover', 'sweep', 'laser'];

const ATK_NONE = 0;
const ATK_SLAM = 1;
const ATK_CHARGE = 2;
const ATK_MORTAR = 3;
const ATK_SUMMON = 4;
const ATK_SWEEP = 5; // § E1.D : rang 2 et suivants
const NATK_BASE = 6; // attaques décrites dans BOSS.attacks
// § E6.C2b : attaques neuves (réglages dans BOSS_C2B) — fissure (rang 5), piliers, laser qui suit, sol qui se dérobe (final)
const ATK_FISSURE = 6;
const ATK_PILIERS = 7;
const ATK_LASER = 8;
const ATK_SOL = 9;
// § E6.BOSS : 10 à 15 = attaques du Marionnettiste (région e6:BOSS)
const NATK = 16;
const ATTACK_NAMES = [null, 'slam', 'charge', 'mortar', 'summon', 'sweep', 'fissure', 'piliers', 'laser', 'sol', 'attacher', 'eventail', 'balayage', 'lancer', 'attrape', 'rappel'];
const ATTACK_KEYS = ['', 'slam', 'charge', 'mortar', 'summon', 'sweep', 'fissure', 'piliers', 'laser', 'sol', 'attacher', 'eventail', 'balayage', 'lancer', 'attrape', 'rappel'];

let trackedUid = 0; // E.uid du boss pris en charge (0 = aucun)
let phase = 1; // 1, 2, ou 3 (enragé, § E1.D)
let flashDue = false; // changement de phase en cours : l'allumage (flash blanc) reste à faire, au milieu de l'arrêt
let ignited = false; // la phase 2 est visible (pièces incandescentes allumées au milieu de l'arrêt)
let curAttack = ATK_NONE; // attaque en cours, télégraphe compris
let flickerStep = -1; // dernier palier écrit du vacillement des pièces incandescentes
let mortarLeft = 0; // obus encore en l'air
let summonLeft = 0; // points d'invocation encore marqués
const atkCd = new Float64Array(NATK); // recharge propre à chaque attaque (s), index = ATK_*
const allowed = new Uint8Array(NATK * 4); // [attaque × 4 + phase] : l'attaque existe-t-elle dans cette phase, pour ce rang ?

// ----- Mutations du boss suivi (§ E1.D) : écrites une fois par boss, à sa prise en charge (applyRank) -----------------
const MUT = new Float64Array(BMUT_COUNT); // bossMutations(rang) : index BMUT.*
let rank = 1; // rang du boss suivi (bossRank de sa vague)
let bossWave = 1; // vague du boss suivi (PV des drones-boucliers)
let beams = 0; // rayons du balayage (0 = pas de balayage)
let summonType = BOSS.attacks.summon.type;
let summonCount = BOSS.attacks.summon.count;
let droneCount = 0; // drones-boucliers voulus
let slamLeft = 0; // frappes encore à venir dans la série en cours (enragé : BOSS.enrage.slamRepeat)
let sweepHit = 0; // masque : rayons du balayage en cours qui ont déjà touché le joueur
//#region e6:C1
let intro = false; // § E6.C1 : boss d'introduction (frappe et ruée seulement, annonces BOSS_INTRO.annonce)
let teleSlam = BOSS.attacks.slam.telegraph; // s d'annonce de la frappe du boss suivi (applyRank)
let teleCharge = BOSS.attacks.charge.telegraph; // s d'annonce de la ruée du boss suivi (applyRank)
//#endregion e6:C1
const F_SD = EFLAG.SHIELD_DRONE;
const RAD = Math.PI / 180;

// ----- Zones au sol (pool privé) ---------------------------------------------------------------------------------------
const Z_SLAM = 1; // cercle de la frappe
const Z_CHARGE = 2; // couloir de la ruée pendant son télégraphe
const Z_LANE = 3; // couloir pendant la ruée (ce qu'il reste à parcourir)
const Z_MORTAR = 4; // cercle d'un obus
const Z_SUMMON = 5; // point d'invocation
const Z_SWEEP = 6; // balayage laser pendant son annonce (centre = le boss, zRot = angle de départ, zLen = portée)
const Z_BEAM = 7; // balayage laser pendant que le rayon tourne (zT = s restantes, zD = durée du balayage)
// § E6.C2b
const Z_FISSURE = 8; // cercle d'une fissure (rang 5)
const Z_PILIER = 9; // cercle d'un pilier (boss final) : la colonne tombe pendant BOSS_C2B.final.piliers.chute
const Z_LASER_A = 10; // laser qui suit pendant son annonce (centre = le boss, zRot = cap visé, zLen = portée)
const Z_LASER = 11; // laser qui suit pendant le tir (zRot tourne vers le joueur ; zTic = s avant le prochain coup)
const Z_SOL = 12; // sol qui se dérobe pendant son annonce
const Z_TROU = 13; // sol ouvert (zT = s restantes ; zTic = s avant le prochain coup)
const ZONE_NAMES = ['', 'slam', 'charge', 'lane', 'mortar', 'summon', 'sweep', 'beam', 'fissure', 'pilier', 'laserAnnonce', 'laser', 'sol', 'trou', 'accroche', 'bras', 'filAnnonce', 'fil', 'lancer', 'main', 'rappelAnnonce', 'rappel']; // § E6.BOSS : 14 à 21
const ZCAP = CAPS.telegraphs;
const zKind = new Uint8Array(ZCAP);
const zX = new Float32Array(ZCAP);
const zZ = new Float32Array(ZCAP);
const zR = new Float32Array(ZCAP); // rayon (cercle) ou demi-largeur (couloir)
const zT = new Float32Array(ZCAP); // s restantes avant la frappe
const zD = new Float32Array(ZCAP); // durée totale du télégraphe
const zV = new Float32Array(ZCAP); // dégâts au joueur, multiplicateur de vague compris
const zRot = new Float32Array(ZCAP); // cap du couloir
const zLen = new Float32Array(ZCAP); // longueur du couloir
const zTic = new Float32Array(ZCAP); // § E6.C2b : s avant le prochain coup d'une zone qui blesse par tics (laser, trou)
let zCount = 0;

const DISC_PER_ZONE = 2; // fond + disque qui grandit (et, dans ringMesh, le trait de chacun)
const DISC_CAP = (ZCAP + 1) * DISC_PER_ZONE; // + la marque d'arrivée
// un seul couloir à la fois : fond, remplissage, 5 bordures (2 côtés × 2 niveaux, le bout), barres (16 au plus) ; ou
// l'arc d'un balayage laser (§ E1.D) : par rayon, un rectangle de départ et des rayons fins (3 × (1 + 6) au plus)
const QUAD_CAP = 40;
const LASER_CAP = 16; // 3 rayons × (trait visière → rayon, rayon au sol, son cœur) + 6 liens de drones-boucliers
const QD_STRIDE = 6;
const QD = new Float32Array(QUAD_CAP * QD_STRIDE); // rectangles du couloir : latéral, départ, largeur, longueur, gain, niveau (0 sol, 1 contour)

// ----- Scalaires réécrits à chaque image : dans un tableau typé (§ V) -------------------------------------------------
const T_ARR = 0; // s écoulées dans l'étape d'arrivée en cours
const T_CLOCK = 1; // horloge simulée du module (clignotements, barres du couloir, tremblement)
const T_WALK = 2; // phase du pas (rad)
const T_GAIT = 3; // 0..1 : il marche
const T_LEAN = 4; // penché vers l'avant (rad)
const T_LIFT = 5; // surélévation (m)
const T_SQUASH = 6; // écrasement (> 0) ou étirement (< 0) vertical
const T_SHAKE = 7; // tremblement (m)
const T_FLASH = 8; // flash blanc du changement de phase, 1 → 0
const T_DROP_Y = 9; // hauteur du maillage pendant la chute (m)
const T_TELE = 10; // avancement 0..1 du télégraphe lié au boss (frappe, visée, invocation)
const T_LAND = 11; // s écoulées depuis l'impact de l'atterrissage (délai de grâce)
const T_AX = 12; // point de chute, figé au début de l'alarme
const T_AZ = 13;
// Pose du maillage, rassemblée par sync avant d'écrire sa matrice. Elle passe par ce tableau et non par des
// variables locales : dans une variable alimentée par deux branches, V8 (Maglev) garde la valeur « étiquetée »
// dès qu'une des branches lui donne un nombre déjà emballé, et emballe alors tous les autres flottants
// (mesuré : 40 à 55 octets par image dans sync une fois qu'une arrivée avait eu lieu).
const T_PX = 14;
const T_PY = 15;
const T_PZ = 16;
const T_ROT = 17;
const T_TILT = 18; // penché vers l'avant écrit
const T_ROLL = 19;
const T_SQ = 20; // écrasement écrit
const T_SW_A0 = 21; // balayage laser (§ E1.D) : angle de départ du premier rayon (rad, même convention que E.rot)
const T_SW_DIR = 22; // sens du balayage (+1 / −1)
const T_ORBIT = 23; // phase de l'orbite des drones-boucliers (rad)
const T = new Float64Array(24);
const SEG = new Float64Array(9); // segment à dessiner dans laserMesh : ax, ay, az, bx, by, bz, largeur, gain, épaisseur (§ V : aucun flottant en argument)

// Compteurs depuis le chargement (comme camera.grantedTotal : jamais remis à zéro ; lus par les tests).
let nArrivals = 0;
let nLandings = 0;
let nSlams = 0;
let nCharges = 0;
let nMortars = 0;
let nSummons = 0;
let nStrikes = 0; // explosions déclenchées (frappes + obus)
let nSummoned = 0; // robots invoqués
let nChargeHits = 0; // ruées qui ont touché le joueur
let nPhaseChanges = 0;
let nDeaths = 0;
let nSweeps = 0; // balayages laser lancés (§ E1.D)
let nSweepHits = 0; // rayons qui ont touché le joueur
let nEnrages = 0; // passages en phase 3
let nShieldDrones = 0; // drones-boucliers créés

// =====================================================================================================================
// Initialisation
// =====================================================================================================================

export function init(context) {
  ctx = context;
  enemies = ctx.enemies;
  camera = ctx.camera;
  audio = ctx.audio;
  fx = ctx.fx;
  pickups = ctx.pickups;
  chests = ctx.chests || null; // § E2.C
  debug = ctx.debug;
  damage = ctx.damage;
  render = ctx.render;
  view = ctx.camera.view;

  applyRank(1);

  const type = ENEMIES.types[ENEMY.BOSS];

  // ----- Axe de visée et niveau des contours (les vecteurs de view sont justes dès camera.init, § C.1)
  let top = BOSS.zone.contourHeight;
  if (PLAYER.height + BOSS.zone.contourMargin > top) top = PLAYER.height + BOSS.zone.contourMargin;
  for (let t = 0; t < ENEMIES.types.length; t++) {
    if (t === ENEMY.BOSS) continue;
    const h = (ENEMIES.types[t].height || 0) + (ENEMIES.types[t].hover || 0) + BOSS.zone.contourMargin;
    if (h > top) top = h;
  }
  CONTOUR_Y = top;
  // § E3.L : axe de visée et décalage des contours refaits à chaque changement d'inclinaison (réglage de caméra)
  const axeVisee = () => {
    const gph = view.groundPerHeight;
    const inv = 1 / Math.sqrt(1 + gph * gph);
    uHoleDir.set(view.upX * gph * inv, -inv, view.upZ * gph * inv);
    CONTOUR_D[0] = -view.upX * CONTOUR_Y * gph;
    CONTOUR_D[1] = -view.upZ * CONTOUR_Y * gph;
  };
  axeVisee();
  if (ctx.camera.onPitch) ctx.camera.onPitch(axeVisee);

  // ----- Corps : modèle Blender du boss (assets/modeles/boss.glb sans ses nœuds de phase 2, § Z quinquies), posé par
  // setModele() à son arrivée (main.js) ; d'ici là une géométrie vide. Avant = +Z local, pieds à y = 0, hauteur BOSS.height.
  const bodyMaterial = render.createLitMaterial({ glowColor: type.glowColor, profil: 'boss' }); // profil peint (§ Z quater)
  revealReady = addReveal(bodyMaterial);
  uFx = bodyMaterial.userData.uniforms.uFx.value;
  uBoost = bodyMaterial.userData.uniforms.uEmissiveBoost;
  mesh = new THREE.Mesh(render.emptyModelGeometry(), bodyMaterial);
  mesh.name = 'boss';
  mesh.matrixAutoUpdate = false; // sa matrice est écrite en ligne dans sync (aucun appel à arguments flottants, § V)
  mesh.visible = false;
  render.makeShadowCaster(mesh);
  mesh.receiveShadow = true; // rendu peint (§ Z quater)
  ctx.scene.add(mesh);

  // ----- Pièces de la phase 2 (nœuds extras.phase = 2 du même fichier : flammes des cheminées, réacteur, fissures,
  // bandes, poings et tibias chauffés ; émissif chaud), même repère et même échelle que le corps
  const hotMaterial = render.createLitMaterial({ glowColor: type.glowColor, emissiveBoost: BOSS.phase2.emissiveBoost, profil: 'boss' });
  addReveal(hotMaterial);
  uFxOverlay = hotMaterial.userData.uniforms.uFx.value;
  uBoostOverlay = hotMaterial.userData.uniforms.uEmissiveBoost;
  overlay = new THREE.Mesh(render.emptyModelGeometry(), hotMaterial);
  overlay.name = 'boss-phase-2';
  overlay.matrixAutoUpdate = false; // même repère que le corps
  overlay.receiveShadow = true;
  overlay.visible = false;
  mesh.add(overlay);

  // ----- Zones : décalques transparents sans écriture de profondeur (§ G.3). Couleur de sommet = rouge du
  // télégraphe ; la couleur d'instance porte le gain. Les fonds (disques pleins) sont au sol ; les traits, plus
  // vifs (au-dessus du seuil du bloom), ont leur propre maillage pour passer par-dessus les robots.
  const Zc = BOSS.zone;
  const disc = new THREE.CircleGeometry(1, Zc.segments);
  disc.rotateX(-Math.PI / 2);
  discMesh = render.createInstanced(
    render.makePart(disc, BOSS.telegraphColor, 0),
    render.createUnlitMaterial({ transparent: true, opacity: BOSS.telegraphOpacity }),
    DISC_CAP,
    { instanceColor: true, name: 'boss-zones' },
  );
  discMesh.renderOrder = RENDER.decals.telegraph.order;

  const rim = new THREE.RingGeometry(1 - Zc.edge, 1, Zc.segments);
  rim.rotateX(-Math.PI / 2);
  const rimPart = render.makePart(rim, BOSS.telegraphColor, 0);
  boostColors(rimPart, Zc.edgeBoost);
  ringMesh = render.createInstanced(
    rimPart,
    render.createUnlitMaterial({ transparent: true, opacity: BOSS.telegraphOpacity }),
    DISC_CAP,
    { instanceColor: true, name: 'boss-zones-contours' },
  );
  ringMesh.renderOrder = RENDER.decals.telegraph.order + 0.5; // après les fonds, avant l'anneau de l'EMP

  const quad = new THREE.PlaneGeometry(1, 1);
  quad.rotateX(-Math.PI / 2);
  quad.translate(0, 0, 0.5); // x ∈ [−0,5 ; 0,5], z ∈ [0 ; 1] : le couloir part de son origine
  quadMesh = render.createInstanced(
    render.makePart(quad, BOSS.telegraphColor, 0),
    render.createUnlitMaterial({ transparent: true, opacity: BOSS.telegraphOpacity }),
    QUAD_CAP,
    { instanceColor: true, name: 'boss-couloir' },
  );
  quadMesh.renderOrder = RENDER.decals.telegraph.order;

  // ----- Rayons du balayage laser et liens des drones-boucliers (§ E1.D) : boîtes unitaires (x, y ∈ [−0,5 ; 0,5],
  // z ∈ [0 ; 1]) additives, étirées d'un point à l'autre ; la couleur d'instance porte le gain. Un seul appel de dessin.
  const box = new THREE.BoxGeometry(1, 1, 1);
  box.translate(0, 0, 0.5);
  laserMesh = render.createInstanced(
    render.makePart(box, BOSS.attacks.sweep.color, 0),
    render.createUnlitMaterial({ additive: true }),
    LASER_CAP,
    { instanceColor: true, name: 'boss-laser' },
  );
  laserMesh.renderOrder = RENDER.decals.telegraph.order + 1;
  initMario(); // § E6.BOSS : fils, câbles, ombre du Marionnettiste
}

/**
 * Mutations du boss de la vague donnée (§ E1.D) : rang, table des attaques permises par phase, type et nombre
 * d'invocations, rayons, drones-boucliers. Une fois par boss (prise en charge) : hors du chemin chaud.
 */
function applyRank(wave) {
  bossWave = wave > 1 ? wave : 1;
  rank = bossRank(bossWave);
  bossMutations(rank, MUT);
  beams = MUT[BMUT.BEAMS] | 0;
  summonType = MUT[BMUT.SUMMON_TYPE] | 0;
  summonCount = MUT[BMUT.SUMMON_COUNT] | 0;
  droneCount = MUT[BMUT.DRONES] | 0;
  allowed.fill(0);
  for (let a = 1; a < NATK_BASE; a++) {
    const phases = BOSS.attacks[ATTACK_KEYS[a]].phases;
    for (let p = 1; p <= 3; p++) allowed[a * 4 + p] = phases.indexOf(p) >= 0 ? 1 : 0;
  }
  if (beams === 0) for (let p = 1; p <= 3; p++) allowed[ATK_SWEEP * 4 + p] = 0;
  if (MUT[BMUT.MORTAR_P1] === 1) allowed[ATK_MORTAR * 4 + 1] = 1;
  //#region e6:C1
  // Boss d'introduction : seules les attaques de BOSS_INTRO.attaques restent permises, annoncées BOSS_INTRO.annonce s.
  intro = bossIntro(bossWave);
  if (intro) {
    for (let a = 1; a < NATK; a++) {
      if (BOSS_INTRO.attaques.indexOf(ATTACK_KEYS[a]) >= 0) continue;
      for (let p = 1; p <= 3; p++) allowed[a * 4 + p] = 0;
    }
  }
  teleSlam = intro ? BOSS_INTRO.annonce : BOSS.attacks.slam.telegraph;
  teleCharge = intro ? BOSS_INTRO.annonce : BOSS.attacks.charge.telegraph;
  //#endregion e6:C1
  rangC2b(); // § E6.C2b : rang 5 (fissure) et boss final (attaques par phase, seuils, drones, invocations)
  rangMario(); // § E6.BOSS : le boss final est le Marionnettiste (ses attaques à la place de toutes les autres)
  bossAnim.setTypeInvocation(summonType); // le robot qui sort de la trappe est celui qu'il invoque
}

/** Multiplie les couleurs de sommet d'une pièce (trait plus vif que le fond). */
function boostColors(part, gain) {
  const c = part.attributes.color.array;
  for (let k = 0; k < c.length; k++) c[k] *= gain;
}

/**
 * Fenêtre sur le joueur : le matériau du boss ne dessine pas ce qui se trouve DEVANT le joueur, à moins de
 * uHole.w de son centre dans le plan de l'écran, et cercle le bord de la fenêtre de la couleur du joueur.
 * Le test se fait dans le repère du monde, le long de l'axe de visée (caméra orthographique : tous les rayons
 * sont parallèles) : il ne dépend ni de la taille du tampon, ni de la densité d'écran, ni de la secousse.
 * Les insertions s'ajoutent à celles de render.createLitMaterial (§ G.2) ; le programme a sa propre clé, il est
 * compilé au prewarm comme les autres. Renvoie false sans rien changer si un repère du shader manque.
 */
function addReveal(material) {
  const R = BOSS.reveal;
  if (!(R.radius > 0) || typeof material.onBeforeCompile !== 'function') return false;
  const baseCompile = material.onBeforeCompile;
  const baseKey = material.customProgramCacheKey;
  const uniforms = {
    uSrHole: { value: uHole },
    uSrHoleDir: { value: uHoleDir },
    uSrHoleEdge: { value: R.edge },
    uSrHoleColor: { value: new THREE.Color(R.color).multiplyScalar(R.boost) },
  };
  let ok = true;
  material.onBeforeCompile = (shader, renderer) => {
    baseCompile.call(material, shader, renderer);
    const vs = shader.vertexShader;
    const fs = shader.fragmentShader;
    if (!vs.includes(HOLE_MAIN) || !vs.includes(HOLE_VERT_AT) || !fs.includes(HOLE_MAIN) || !fs.includes(HOLE_FRAG_AT)) {
      ok = false; // shader inattendu : pas de fenêtre plutôt qu'une erreur de compilation
      return;
    }
    shader.uniforms.uSrHole = uniforms.uSrHole;
    shader.uniforms.uSrHoleDir = uniforms.uSrHoleDir;
    shader.uniforms.uSrHoleEdge = uniforms.uSrHoleEdge;
    shader.uniforms.uSrHoleColor = uniforms.uSrHoleColor;
    shader.vertexShader = vs.replace(HOLE_MAIN, HOLE_VERT_PARS + HOLE_MAIN).replace(HOLE_VERT_AT, HOLE_VERT_AT + HOLE_VERT_MAIN);
    shader.fragmentShader = fs.replace(HOLE_MAIN, HOLE_FRAG_PARS + HOLE_MAIN + HOLE_FRAG_TEST).replace(HOLE_FRAG_AT, HOLE_FRAG_EDGE + HOLE_FRAG_AT);
  };
  material.customProgramCacheKey = () => (typeof baseKey === 'function' ? baseKey.call(material) : '') + '|boss-fenetre';
  material.userData.reveal = { uniforms, isReady: () => ok };
  return true;
}

const HOLE_MAIN = 'void main() {';
const HOLE_VERT_AT = '#include <project_vertex>';
const HOLE_FRAG_AT = '#include <opaque_fragment>';
const HOLE_VERT_PARS = 'varying vec3 vSrHoleW;\n';
const HOLE_VERT_MAIN = '\n\tvSrHoleW = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;';
const HOLE_FRAG_PARS = 'uniform vec4 uSrHole;\nuniform vec3 uSrHoleDir;\nuniform float uSrHoleEdge;\nuniform vec3 uSrHoleColor;\nvarying vec3 vSrHoleW;\n';
// Devant le joueur (srAlong > 0) et à moins du rayon de l'axe qui passe par lui : pas dessiné. Juste autour :
// liseré, adouci sur un pixel. Les dérivées sont prises hors de tout branchement.
const HOLE_FRAG_TEST = `
	float srHoleEdge = 0.0;
	vec3 srTo = uSrHole.xyz - vSrHoleW;
	float srAlong = dot( srTo, uSrHoleDir );
	float srR = length( srTo - uSrHoleDir * srAlong );
	float srAa = max( fwidth( srR ), 1e-4 );
	if ( uSrHole.w > 0.0 && srAlong > 0.0 ) {
		if ( srR < uSrHole.w ) discard;
		float srOut = uSrHole.w + uSrHoleEdge;
		srHoleEdge = 1.0 - smoothstep( srOut - srAa, srOut, srR );
	}
`;
const HOLE_FRAG_EDGE = 'outgoingLight = mix( outgoingLight, uSrHoleColor, srHoleEdge );\n\t';

/**
 * Modèle du boss arrivé (main.js, une fois) : corps = phase 1 du fichier, chaud = sa surcouche de phase 2 (données de
 * src/rendu/modeles.js, même échelle). Les deux maillages les prennent ; leurs géométries vides sont libérées.
 */
export function setModele(corps, chaud, complet) {
  // modèle allégé à texture cuite (17/11) : atlas sur le matériau du corps, que « boss-anime » partage ; la surcouche de
  // phase 2 (décalques émissifs, sans image) garde son matériau
  appliquerTexturesModele(mesh.material, (complet && complet.textures) || corps.textures);
  render.setModelGeometry(mesh, corps);
  render.setModelGeometry(overlay, chaud);
  modele = true;
  if (!complet) return;
  // Corps animé (§ Z sexies) : un SkinnedMesh « boss-anime » de TOUT le fichier (pièces de phase 2 comprises, montrées
  // par l'échelle de leur os), même matériau que « boss ». « boss » et « boss-phase-2 » passent sur le calque 7 : ils
  // restent l'ancre de pose (matrice, visibilité, uniformes, lumière émise) mais ne sont plus dessinés.
  bossCorps.init({ scene: ctx.scene, materiau: mesh.material, donnees: complet, T, chaud: estChaud, ancien: mesh });
  bossCorps.setActif(true);
  bossCorps.surPas.f = pasLourd;
  // obus depuis les cheminées, invocations depuis le ventre : après la pose du modèle du drone (main.poserModeles)
  bossAnim.init(ctx.scene, { kind: zKind, x: zX, z: zZ, t: zT, d: zD, count: nZones });
  bossAnim.setActif(true);
}
/** Phase 2 allumée (lu par boss-corps : pièces incandescentes, flammes). */
function estChaud() {
  return ignited;
}
function nZones() {
  return zCount;
}
/** Contact d'un pied du modèle animé avec le sol (boss-corps.surPas) : son d'un pas lourd, à sa position. */
function pasLourd(x, z) {
  audio.play(SFX.BOSS_STEP, x, z);
}

// =====================================================================================================================
// Cycle de vie
// =====================================================================================================================

/**
 * Peut être appelé à tout moment, y compris en pleine alarme ou en pleine chute : annule l'arrivée, efface les
 * zones, cache le maillage et la marque. Ne touche pas à E. Ne crée rien.
 */
export function reset() {
  arrival = A_NONE;
  zCount = 0;
  curAttack = ATK_NONE;
  mortarLeft = 0;
  summonLeft = 0;
  trackedUid = 0;
  phase = 1;
  flashDue = false;
  ignited = false;
  slamLeft = 0;
  sweepHit = 0;
  atkC2bReset(); // § E6.C2b
  resetMario(); // § E6.BOSS
  mario = false;
  marioEntree = false;
  mMorts = 0;
  atkCd.fill(0);
  T.fill(0);
  enemies.SHIELDRING[4] = 0;
  E.bossShield = 0;
  PRIO[0] = 0;
  flickerStep = -1;
  mesh.visible = false;
  overlay.visible = false;
  uFx.x = 0;
  uFx.y = 0;
  uFxOverlay.x = 0;
  uFxOverlay.y = 0;
  uBoost.value = RENDER.emissiveBoost;
  uHole.w = 0;
  recX8 = 0; // § E5.X8
  XB[7] = 1;
  recupsX8 = vapeursX8 = recupsObusX8 = 0;
  render.commit(discMesh, 0);
  render.commit(ringMesh, 0);
  render.commit(quadMesh, 0);
  render.commit(laserMesh, 0);
  mCorps.setVisible(false); // § E6.BOSS
  if (camera.ZOOM_PLAFOND) camera.ZOOM_PLAFOND[0] = 0;
  if (ombreMesh !== null) ombreMesh.visible = false;
  if (lotFils !== null) envoyer(lotFils, 0, view.widthPx, view.heightPx);
  if (lotCables !== null) envoyer(lotCables, 0, view.widthPx, view.heightPx);
  if (lotOmbres !== null) envoyer(lotOmbres, 0, view.widthPx, view.heightPx);
  bossCorps.reset();
  bossAnim.reset();
}

/** Lancé par waves (et par __game.spawnBoss) : alarme, marque au sol, chute, puis apparition dans E. */
let arrWaveDrop = 1; // § E6.BOSS : vague de l'arrivée en cours de calcul (hauteur du boss dans setDropPoint)
export function spawn(wave) {
  if (isActive()) return;
  arrWaveDrop = wave;
  const A = BOSS.arrival;
  // Point de chute : à spawnDist du joueur, en direction du centre de l'arène (vers le haut de l'écran si le
  // joueur est au centre), figé maintenant.
  let dx = -P.x;
  let dz = -P.z;
  const d = Math.sqrt(dx * dx + dz * dz);
  if (d < 1) {
    dx = view.upX;
    dz = view.upZ;
  } else {
    dx /= d;
    dz /= d;
  }
  // Il n'atterrit pas dans un rocher : si le point touche un obstacle, la direction tourne par pas de
  // ±dropTurnDeg (dropTries essais au plus) ; sans point libre, celui de la direction d'origine est gardé.
  const step = (A.dropTurnDeg * Math.PI) / 180;
  const clear = BOSS.radius + A.dropClearance;
  let x0 = 0;
  let z0 = 0;
  let free = false;
  for (let k = 0; k <= A.dropTries && !free; k++) {
    const turn = ((k + 1) >> 1) * step * ((k & 1) === 1 ? 1 : -1); // 0, +1, −1, +2, −2… pas
    const c = Math.cos(turn);
    const s = Math.sin(turn);
    setDropPoint(dx * c - dz * s, dx * s + dz * c);
    if (k === 0) {
      x0 = T[T_AX];
      z0 = T[T_AZ];
    }
    free = !ctx.world.overlaps(T[T_AX], T[T_AZ], clear);
  }
  if (!free) {
    T[T_AX] = x0;
    T[T_AZ] = z0;
  }
  arrWave = wave;
  if (marioBoss(wave) && modeleFinal) {
    T[T_ROT] = Math.atan2(P.x - T[T_AX], P.z - T[T_AZ]);
    spawnMario(); // § E6.BOSS : entrée en scène du Marionnettiste (descente suspendue)
    return;
  }
  arrival = A_ALARM;
  T[T_ARR] = 0;
  T[T_DROP_Y] = A.dropHeight;
  nArrivals++;
  audio.play(SFX.BOSS_ALARM);
}

/**
 * Point de chute dans la direction unitaire (dx, dz), écrit dans T[T_AX], T[T_AZ]. Il doit tomber DANS l'écran
 * (arrivée annoncée) et sous le HUD : la distance est réduite si la fenêtre est étroite ou si le sommet du boss
 * arriverait dans la bande du haut de l'écran, sans jamais passer sous minDist. Borné à l'arène. Les tailles de
 * view se lisent au moment de servir (§ N).
 */
const PJD = new Float64Array(6); // § E5.AB.12 : projection du point de chute (perspective)
function setDropPoint(dx, dz) {
  const A = BOSS.arrival;
  let dist = A.spawnDist;
  const a = dx * view.rightX + dz * view.rightZ; // part du trajet le long de la droite de l'écran
  const b = dx * view.upX + dz * view.upZ; // … et le long du haut de l'écran
  //#region e5:M-dangers-guide
  // § E5.M (B11) : bande du HUD en fraction de la hauteur d'écran (hudTopPx = 120 px fixes était périmé : le HUD descend à
  // 0,19 × la hauteur), en profondeur au sol : frac × hauteur d'écran en m (2 × halfH) × halfD / halfH
  const hud = A.hudTopFrac > 0 ? A.hudTopFrac * 2 * view.halfD : (A.hudTopPx / view.pxPerMeter) * (view.halfD / view.halfH);
  //#endregion
  const maxA = view.halfW - A.screenMargin;
  const hb = marioBoss(arrWaveDrop) ? BOSS_MARIO.hauteur + BOSS_MARIO.vol.hauteur[0] : BOSS.height; // § E6.BOSS : le Marionnettiste est plus grand
  const maxUp = view.halfD - (hud > A.screenMargin ? hud : A.screenMargin) - hb * view.groundPerHeight; // sa tête dépasse vers le haut
  const maxDown = view.halfD - A.screenMargin;
  if ((a < 0 ? -a : a) * dist > maxA) dist = maxA / (a < 0 ? -a : a);
  if (b > 0 && b * dist > maxUp) dist = maxUp / b;
  if (b < 0 && -b * dist > maxDown) dist = maxDown / -b;
  if (dist < A.minDist) dist = A.minDist;
  //#region e5:AB-camera-3p
  // § E5.AB.12 : perspective — le rectangle de view englobe le trapèze vu (plus large et plus profond que l'écran vers
  // le bas) : le point est vérifié par la vraie projection (pieds, sommet), sous la bande du HUD, et rapproché sinon
  // § E6.CAM3P : en 3e personne, le point de chute suit le champ de jeu (celui de l'ancienne Caméra libre, même lacet) —
  // la vraie projection d'une vue rasante ramènerait un boss de 12 m à minDist de l'agent
  if (view.persp === 1 && !(camera.getMode3P && camera.getMode3P())) {
    const mp = A.screenMargin * view.visPxPerMeter;
    const haut = (A.hudTopFrac > 0 ? A.hudTopFrac : 0.2) * view.heightPx;
    for (let k = 0; k < 16 && dist > A.minDist; k++) {
      PJD[0] = P.x + dx * dist;
      PJD[1] = 0;
      PJD[2] = P.z + dz * dist;
      camera.ecranT(PJD);
      const ok0 = PJD[5] === 1 && PJD[3] > mp && PJD[3] < view.widthPx - mp && PJD[4] < view.heightPx - mp;
      PJD[1] = hb;
      camera.ecranT(PJD);
      if (ok0 && PJD[4] > haut) break;
      dist *= 0.88;
      if (dist < A.minDist) dist = A.minDist;
    }
  }
  //#endregion e5:AB-camera-3p
  const lim = WORLD.half - BOSS.radius;
  const x = P.x + dx * dist;
  const z = P.z + dz * dist;
  T[T_AX] = x > lim ? lim : x < -lim ? -lim : x;
  T[T_AZ] = z > lim ? lim : z < -lim ? -lim : z;
}

/** Arrivée en cours OU boss dans E. */
export function isActive() {
  return arrival !== A_NONE || E.bossIndex >= 0;
}

/**
 * 0 = pas de boss dans E ; 1, 2, ou 3 (enragé, § E1.D : rang 4 et suivants). Une phase est acquise dès que les PV
 * passent sous son seuil (BOSS.phase2At ; seuil d'enragement du rang).
 */
export function getPhase() {
  const i = E.bossIndex;
  if (i < 0) return 0;
  const tracked = E.uid[i] === trackedUid;
  if (tracked) {
    if (phase === 3) return 3;
    const en = MUT[BMUT.ENRAGE_AT];
    if (en > 0 && E.hp[i] <= en * E.maxHp[i]) return 3;
    if (phase === 2) return 2;
  }
  return E.hp[i] > C2B[C_P2AT] * E.maxHp[i] ? 1 : 2; // § E6.C2b : BOSS.phase2At, ou 66 % pour le boss final
}

/** Rang du boss suivi (1 à la vague 5, 2 à la vague 10…) : lu par l'interface (libellé de la barre). */
export function getRank() {
  return rank;
}

/** Seuil d'enragement du boss suivi, en centièmes des PV (0 = il ne s'enrage pas) : lu par l'interface, à l'apparition de la barre. */
export function getEnragePercent() {
  return Math.round(MUT[BMUT.ENRAGE_AT] * 100);
}

/** Efface zones télégraphiées et attaques en cours (fin de vague, mort du boss, reset). Le boss reprend sa marche. */
export function clearHazards() {
  zCount = 0;
  mortarLeft = 0;
  summonLeft = 0;
  slamLeft = 0;
  atkC2bReset(); // § E6.C2b
  clearMario(); // § E6.BOSS
  if (curAttack === ATK_NONE) return;
  curAttack = ATK_NONE;
  const i = E.bossIndex;
  if (i < 0 || E.alive[i] === 0 || E.uid[i] !== trackedUid) return;
  const st = E.state[i];
  if (st === S_SLAM || st === S_AIM || st === S_RUSH || st === S_CAST || st === S_SUMMON || st === S_SWEEP || st === S_LASER) {
    E.state[i] = S_CHASE;
    const gap = BOSS.attackGap[phase - 1] * MUT[BMUT.CD_MUL];
    if (E.cd[i] < gap) E.cd[i] = gap;
  }
}

/**
 * Appelé par damage.killEnemy, avant la compaction (E.bossIndex vaut déjà −1). flags = ceux du coup fatal :
 * SILENT (ni explosion, ni secousse, ni son) et NO_LOOT sont respectés et transmis aux sbires.
 * N'appelle jamais damage.explode (§ H.3).
 */
export function onDeath(i, flags) {
  const x = E.x[i];
  const z = E.z[i];
  nDeaths++;
  // 1. explosion, secousse, punch, son
  if ((flags & DMG.SILENT) === 0) {
    fx.spawnExplosion(x, z, BOSS.death.explosionRadius, FXK.BOSS_DEATH);
    camera.addTrauma(BOSS.death.trauma, TRAUMA.BOSS);
    camera.punchZoom(BOSS.death.punch);
    audio.play(SFX.BOSS_DEATH, x, z);
    fx.hitstop(); // mort d'un gros robot (§ O) : killEnemy saute cette étape pour le boss
  }
  // 2. butin
  if ((flags & DMG.NO_LOOT) === 0) {
    const L = BOSS.loot;
    pickups.beginKeep(); // § E2.G bis G1 règle 2a : le butin du boss est toujours aspiré en fin de vague
    for (let k = 0; k < L.gems; k++) {
      const a = (k / L.gems) * TWO_PI;
      pickups.spawnGem(x + Math.cos(a) * L.gemRing, z + Math.sin(a) * L.gemRing, L.gemXp);
    }
    const total = bossFragments(run.wave);
    const each = Math.floor(total / L.fragmentPickups);
    let rest = total - each * L.fragmentPickups;
    for (let k = 0; k < L.fragmentPickups; k++) {
      const a = (k / L.fragmentPickups) * TWO_PI + 0.3;
      const v = each + (rest > 0 ? 1 : 0);
      if (rest > 0) rest--;
      if (v > 0) pickups.spawnFragment(x + Math.cos(a) * L.fragmentRing, z + Math.sin(a) * L.fragmentRing, v);
    }
    pickups.endKeep();
    if (ctx.disquette) ctx.disquette.onBossDeath(i); // § E4.Q : chance de lâcher une Sauvegarde (rang du boss tué)
    if (chests !== null && CHESTS.bossChest) chests.dropAt(x, z, CHESTS.bossMinRarity, CHEST_FLAG.KEEP | CHEST_FLAG_BOSS); // § E3.A : CHEST_FLAG_BOSS = coffre de 3 ou 5 lots selon le rang ; // § E2.C : coffre garanti, lots « Optimisé » au moins ; § E2.G bis : gardé
  }
  // 3. sbires (death.minionLoot = false : ils meurent sans butin)
  if (BOSS.death.killMinions) enemies.killAll((flags & (DMG.SILENT | DMG.NO_LOOT)) | (BOSS.death.minionLoot ? 0 : DMG.NO_LOOT));
  // 4. plus rien d'actif
  clearHazards();
  if (mario) mMorts++; // § E6.BOSS : l'exploit (purge.js le lit)
  resetMario(); // § E6.BOSS : les pantins sont morts avec lui (killMinions) ; rien ne reste tenu
  arrival = A_NONE;
  trackedUid = 0;
  phase = 1;
  flashDue = false;
  ignited = false;
  enemies.SHIELDRING[4] = 0;
  E.bossShield = 0;
  PRIO[0] = 0;
}

// =====================================================================================================================
// Simulation (S6)
// =====================================================================================================================

/** S6. Ne fait rien si les robots sont figés (debug). */
export function update(dt) {
  countShields(); // même robots figés : un drone-bouclier tué par le debug cesse aussitôt de protéger
  if (debug.areEnemiesFrozen()) {
    const f = E.bossIndex;
    if (f >= 0) {
      E.vx[f] = 0; // il ne bouge pas : sa vitesse effective est nulle
      E.vz[f] = 0;
    }
    return;
  }
  T[T_CLOCK] += dt;
  if (T[T_FLASH] > 0) {
    const fl = T[T_FLASH] - dt / BOSS.phase2.flashSeconds;
    T[T_FLASH] = fl > 0 ? fl : 0;
  }
  if (arrival !== A_NONE) updateArrival(dt);
  if (zCount > 0) updateZones(dt);
  const i = E.bossIndex;
  if (i >= 0 && E.alive[i] === 1) {
    if (E.uid[i] !== trackedUid) adopt(i, run.wave); // boss posé directement dans E : pris en charge, en phase 1
    updateBoss(i, dt);
    recupX8F(i, dt); // § E5.X8 (E9)
  } else enemies.SHIELDRING[4] = 0;
  // animation (§ Z sexies) : phase du pas sur la vitesse réelle, gestes, appuis ; temps des obus et invocations
  bossCorps.update(dt);
  bossAnim.update(dt);
}

/** Alarme, chute, impact, puis apparition dans E (nouvel essai à chaque image si E est plein). */
function updateArrival(dt) {
  if (arrival === A_MARIO) {
    entreeMario(dt); // § E6.BOSS
    return;
  }
  const A = BOSS.arrival;
  if (arrival === A_ALARM) {
    T[T_ARR] += dt;
    if (T[T_ARR] < A.alarmSeconds) return;
    T[T_ARR] -= A.alarmSeconds; // le reste du pas entame la chute
    arrival = A_DROP;
  } else if (arrival === A_DROP) {
    T[T_ARR] += dt;
  }
  if (arrival === A_DROP) {
    if (T[T_ARR] < A.dropSeconds) {
      const u = T[T_ARR] / A.dropSeconds;
      T[T_DROP_Y] = A.dropHeight * (1 - u * u); // chute accélérée
      T[T_SQUASH] = -BOSS.anim.dropStretch; // étiré par la vitesse
      return;
    }
    // Impact : secoue, ne blesse pas.
    arrival = A_LAND;
    T[T_DROP_Y] = 0;
    T[T_LAND] = 0;
    T[T_SQUASH] = BOSS.anim.landSquash;
    nLandings++;
    camera.addTrauma(A.trauma, TRAUMA.BOSS);
    camera.punchZoom(A.punch);
    audio.play(SFX.BOSS_SLAM, T[T_AX], T[T_AZ]);
    fx.spawnExplosion(T[T_AX], T[T_AZ], A.blastRadius, FXK.BOSS_SLAM); // poussière et onde : effet seul, aucun dégât
    fx.hitstop();
  } else if (T[T_SQUASH] !== 0) {
    // au sol, pas encore dans E : l'écrasement de l'impact se détend quand même
    const sq = T[T_SQUASH] * Math.exp(-BOSS.anim.squashRate * dt);
    T[T_SQUASH] = sq > 1e-3 || sq < -1e-3 ? sq : 0;
  }
  // L'impact ne blesse pas : si le joueur est SOUS le boss, celui-ci n'entre dans E (où enemies le fait frapper
  // au contact) qu'après graceSeconds, ou dès que le joueur est sorti de son cercle.
  if (T[T_LAND] < A.graceSeconds && P.alive) {
    const gx = P.x - T[T_AX];
    const gz = P.z - T[T_AZ];
    const reach = BOSS.radius + P.radius;
    if (gx * gx + gz * gz < reach * reach) {
      T[T_LAND] += dt;
      return;
    }
  }
  // § E4.T.3 : le boss d'une vague de boss suit la prise en main des robots de sa vague (vague 5 : dégâts × 0,55) ;
  // § E5.A.2 : ses PV sont bossPvMul (vague 5 : 3 000 PV, décision de Femz du 17/11)
  // § E6.C1 : boss d'introduction (vague 5) — ses coups (frappe, ruée, contact) × BOSS_INTRO.degats
  const dmgIntro = bossIntro(arrWave) ? BOSS_INTRO.degats : 1;
  // § E6.C2 (G9) : PV = base du rang × niveau du joueur (bossPvC2) ; dégâts sur la courbe des boss (bossDegatsC2) ;
  // BOSS_C2.actif = false (ou boss hors vague de boss) : bossPvMul et waveDmgMul × bossPriseEnMain, comme avant
  const i = enemies.spawn(ENEMY.BOSS, T[T_AX], T[T_AZ], bossPvC2(arrWave, run.level), bossDegatsC2(arrWave) * dmgIntro);
  if (i < 0) return; // E plein (ou un autre boss posé entre-temps) : nouvel essai à l'image suivante
  arrival = A_NONE;
  adopt(i, arrWave);
  E.state[i] = S_RECOVER; // il se relève avant de marcher
  E.timer[i] = A.recoverSeconds;
}

/**
 * Drones-boucliers en vie (§ E1.D) : E.bossShield et la liste PRIO des cibles prioritaires (state.js), recomptés à
 * chaque pas. Sans boss dans E, ou pour un boss sans drones : zéro, sans parcourir E.
 */
function countShields() {
  let n = 0;
  if (droneCount > 0 && E.bossIndex >= 0) {
    const FL = E.flags;
    const AL = E.alive;
    const total = E.count;
    const cap = PRIO.length - 1;
    for (let j = 0; j < total; j++) {
      if (AL[j] === 1 && (FL[j] & F_SD) !== 0) {
        if (n < cap) PRIO[1 + n] = j;
        n++;
      }
    }
  }
  PRIO[0] = n < PRIO.length - 1 ? n : PRIO.length - 1;
  E.bossShield = n;
}

/**
 * Pose les drones-boucliers qui manquent autour du boss i (prise en charge, puis chaque changement de phase) : robots
 * de type drone, drapeaux SHIELD_DRONE | PRIORITY | NO_LOOT, PV = shieldDrones.hp × bossHpMul(vague), place sur
 * l'orbite dans E.rev0. Plafond de vivants et E plein respectés (un drone qui n'entre pas est abandonné).
 */
function spawnShieldDrones(i) {
  if (droneCount === 0) return;
  countShields();
  const S = BOSS.shieldDrones;
  const hp = droneBouclierPvC2(bossWave); // § E4.T.3 ; § E6.C2 : PV de la horde de C7 (avant : × bossHpMul × bossPriseEnMain)
  const dd = droneBouclierDegatsC2(bossWave); // § E6.C2 : dégâts de la horde (null : ceux du boss, comme avant)
  const ring = enemies.SHIELDRING;
  ring[0] = E.x[i];
  ring[1] = E.z[i];
  ring[2] = S.orbitRadius;
  ring[3] = T[T_ORBIT];
  ring[4] = 1;
  for (let k = E.bossShield; k < droneCount; k++) {
    if (E.aliveCount >= WAVES.maxAlive) break;
    const a = (k / droneCount) * TWO_PI;
    const x = E.x[i] + Math.sin(a + T[T_ORBIT]) * S.orbitRadius;
    const z = E.z[i] + Math.cos(a + T[T_ORBIT]) * S.orbitRadius;
    const j = enemies.spawn(ENEMY.DRONE, x, z, 1, dd === null ? E.mul[i] : dd);
    if (j < 0) break;
    E.hp[j] = hp;
    E.maxHp[j] = hp;
    E.flags[j] = EFLAG.SHIELD_DRONE | EFLAG.PRIORITY | EFLAG.NO_LOOT;
    E.rev0[j] = a;
    fx.spawnRing(x, z, S.orbitRadius * 0.35, BOSS.telegraphColor);
    nShieldDrones++;
  }
  countShields();
}

/** Prend en charge le boss présent à l'indice i (vague `wave` : son rang) : phase 1, aucune attaque en cours, recharges à zéro. */
function adopt(i, wave) {
  trackedUid = E.uid[i];
  applyRank(wave);
  phase = 1;
  flashDue = false;
  ignited = false;
  recX8 = 0; // § E5.X8
  XB[7] = 1;
  curAttack = ATK_NONE;
  mortarLeft = 0;
  summonLeft = 0;
  slamLeft = 0;
  sweepHit = 0;
  zCount = 0;
  atkC2bReset(); // § E6.C2b
  atkCd.fill(0);
  E.state[i] = S_CHASE;
  E.timer[i] = 0;
  E.cd[i] = BOSS.firstAttackDelay;
  E.glow[i] = 0;
  if (mario) adoptMario(i); // § E6.BOSS
  T[T_LEAN] = 0;
  T[T_LIFT] = 0;
  T[T_SHAKE] = 0;
  T[T_GAIT] = 0;
  T[T_FLASH] = 0;
  T[T_TELE] = 0;
  uBoost.value = RENDER.emissiveBoost;
  spawnShieldDrones(i);
}

/** Ajoute une zone au sol ; renvoie son indice, ou −1 si le pool est plein. Appelé par attaque, pas par image. */
function addZone(kind, x, z, r, seconds, value) {
  if (zCount >= ZCAP) return -1;
  const k = zCount++;
  zKind[k] = kind;
  zX[k] = x;
  zZ[k] = z;
  zR[k] = r;
  zT[k] = seconds;
  zD[k] = seconds;
  zV[k] = value;
  zRot[k] = 0;
  zLen[k] = 0;
  zTic[k] = 0;
  return k;
}

function findZone(kind) {
  for (let k = 0; k < zCount; k++) if (zKind[k] === kind) return k;
  return -1;
}

/** Retire la zone k par échange avec la dernière. */
function removeZone(k) {
  const last = --zCount;
  if (k === last) return;
  zKind[k] = zKind[last];
  zX[k] = zX[last];
  zZ[k] = zZ[last];
  zR[k] = zR[last];
  zT[k] = zT[last];
  zD[k] = zD[last];
  zV[k] = zV[last];
  zRot[k] = zRot[last];
  zLen[k] = zLen[last];
  zTic[k] = zTic[last];
}

/** Fin d'une attaque liée au corps du boss : pause commune, puis récupération (ou marche tout de suite). */
function endAttack(i, recover) {
  curAttack = ATK_NONE;
  E.cd[i] = BOSS.attackGap[phase - 1] * MUT[BMUT.CD_MUL];
  if (recover > 0) {
    E.state[i] = S_RECOVER;
    E.timer[i] = recover;
  } else {
    E.state[i] = S_CHASE;
  }
}

// ----- Départ des attaques (un appel par attaque) ------------------------------------------------------------------------

function startSlam(i) {
  const S = BOSS.attacks.slam;
  if (addZone(Z_SLAM, E.x[i], E.z[i], S.radius, teleSlam, S.dmg * E.mul[i]) < 0) return; // § E6.C1 : teleSlam
  curAttack = ATK_SLAM;
  atkCd[ATK_SLAM] = S.cooldown[phase - 1] * MUT[BMUT.CD_MUL];
  slamLeft = phase === 3 ? BOSS.enrage.slamRepeat : 1; // enragé : la frappe retombe plusieurs fois, chacune annoncée
  E.state[i] = S_SLAM;
  nSlams++;
  audio.play(SFX.BOSS_TELEGRAPH);
}

function startCharge(i) {
  const C = BOSS.attacks.charge;
  const k = addZone(Z_CHARGE, E.x[i], E.z[i], C.width * 0.5, teleCharge, C.dmg * E.mul[i]); // § E6.C1 : teleCharge
  if (k < 0) return;
  zRot[k] = E.rot[i];
  zLen[k] = C.length + C.width * 0.5; // le corps dépasse le point d'arrivée d'une demi-largeur
  curAttack = ATK_CHARGE;
  atkCd[ATK_CHARGE] = C.cooldown[phase - 1] * MUT[BMUT.CD_MUL];
  E.state[i] = S_AIM;
  nCharges++;
  audio.play(SFX.BOSS_ANNONCE_RUEE); // § E5.Q (B13) : un son d'annonce par attaque
}

/** Le joueur peut-il se tenir en (x, z) ? Dans l'arène, hors de tout obstacle. */
function standable(x, z) {
  return ctx.world.isInsideArena(x, z, P.radius) && !ctx.world.overlaps(x, z, P.radius);
}

function startMortar(i) {
  const M = BOSS.attacks.mortar;
  const lim = WORLD.half - 1;
  const dmg = M.dmg * E.mul[i];
  const px = P.x;
  const pz = P.z;
  // Le premier obus tombe sur le joueur ; les autres autour de lui, mais jamais dans l'arc de sortie. La sortie
  // est un point où le joueur peut réellement aller : à exitDist de lui, dans l'arène, hors de tout obstacle,
  // trajet compris (aux deux tiers du chemin les échantillons sont assez serrés pour le plus petit rocher).
  // Sans direction libre après exitTries tirages : vers le centre de l'arène.
  const reach = M.radius + P.radius;
  const exitDist = reach + M.exitMargin;
  let safe = 0;
  let found = false;
  for (let t = 0; t < M.exitTries && !found; t++) {
    safe = rand() * TWO_PI;
    const cx = Math.cos(safe) * exitDist;
    const cz = Math.sin(safe) * exitDist;
    found = standable(px + cx, pz + cz) && standable(px + cx * 0.667, pz + cz * 0.667) && standable(px + cx * 0.333, pz + cz * 0.333);
  }
  if (!found) safe = px * px + pz * pz > 1e-6 ? Math.atan2(-pz, -px) : 0;
  const sx = px + Math.cos(safe) * exitDist;
  const sz = pz + Math.sin(safe) * exitDist;
  // Aucun autre obus à moins de reach + exitClear de la sortie, APRÈS bornage à l'arène (ramené sur un mur, un
  // obus pouvait fermer la sortie) : il est retiré jusqu'à shellTries fois, puis abandonné.
  const keep = reach + M.exitClear;
  const half = (M.safeArcDeg * Math.PI) / 360;
  const others = M.count - 1;
  let made = 0;
  for (let k = 0; k < M.count; k++) {
    let x = px;
    let z = pz;
    let ok = true;
    if (k > 0) {
      ok = false;
      for (let t = 0; t < M.shellTries && !ok; t++) {
        const a = safe + half + ((k - 1 + rand()) / others) * (TWO_PI - 2 * half);
        const dist = M.minDist + rand() * (M.spread - M.minDist);
        x = px + Math.cos(a) * dist;
        z = pz + Math.sin(a) * dist;
        x = x > lim ? lim : x < -lim ? -lim : x;
        z = z > lim ? lim : z < -lim ? -lim : z;
        const ex = x - sx;
        const ez = z - sz;
        ok = ex * ex + ez * ez >= keep * keep;
      }
    }
    if (ok && addZone(Z_MORTAR, x, z, M.radius, M.telegraph + k * M.stagger, dmg) >= 0) made++;
  }
  if (made === 0) return;
  mortarLeft = made;
  curAttack = ATK_MORTAR;
  atkCd[ATK_MORTAR] = M.cooldown[phase - 1] * MUT[BMUT.CD_MUL];
  E.state[i] = S_CAST;
  E.timer[i] = M.castSeconds;
  nMortars++;
  audio.play(SFX.BOSS_ANNONCE_OBUS); // § E5.Q (B13)
}

function startSummon(i) {
  const S = BOSS.attacks.summon;
  const lim = WORLD.half - ENEMIES.types[summonType].radius;
  const a0 = rand() * TWO_PI;
  let made = 0;
  for (let k = 0; k < summonCount; k++) {
    const a = a0 + (k / summonCount) * TWO_PI;
    let x = E.x[i] + Math.cos(a) * S.spawnRadius;
    let z = E.z[i] + Math.sin(a) * S.spawnRadius;
    x = x > lim ? lim : x < -lim ? -lim : x;
    z = z > lim ? lim : z < -lim ? -lim : z;
    if (addZone(Z_SUMMON, x, z, S.markRadius, S.telegraph, 0) >= 0) made++;
  }
  if (made === 0) return;
  summonLeft = made;
  curAttack = ATK_SUMMON;
  atkCd[ATK_SUMMON] = S.cooldown[phase - 1] * MUT[BMUT.CD_MUL];
  E.state[i] = S_SUMMON;
  nSummons++;
  audio.play(SFX.BOSS_ANNONCE_INVOCATION); // § E5.Q (B13)
}

/**
 * Balayage laser (§ E1.D) : l'arc est centré sur la direction du joueur à cet instant, le sens est tiré au sort. La
 * zone Z_SWEEP porte l'annonce ; à son échéance elle devient Z_BEAM (le rayon tourne) : voir updateZones.
 */
function startSweep(i) {
  const W = BOSS.attacks.sweep;
  const k = addZone(Z_SWEEP, E.x[i], E.z[i], W.width * 0.5, W.telegraph, W.dmg * E.mul[i]);
  if (k < 0) return;
  const dir = rand() < 0.5 ? 1 : -1;
  T[T_SW_DIR] = dir;
  T[T_SW_A0] = Math.atan2(P.x - E.x[i], P.z - E.z[i]) - dir * W.arcDeg * RAD * 0.5;
  zRot[k] = T[T_SW_A0];
  zLen[k] = W.length;
  sweepHit = 0;
  curAttack = ATK_SWEEP;
  atkCd[ATK_SWEEP] = W.cooldown[phase - 1] * MUT[BMUT.CD_MUL];
  E.state[i] = S_SWEEP;
  nSweeps++;
  audio.play(SFX.BOSS_ANNONCE_BALAYAGE); // § E5.Q (B13)
}

/**
 * Un pas du rayon (zone k, Z_BEAM). Le joueur est touché si le rayon passe sur lui PENDANT ce pas : son angle vu du
 * boss est dans l'intervalle balayé, élargi de la demi-largeur du rayon et de son rayon — le test ne dépend donc pas
 * de la cadence. Une fois par rayon ; un joueur invulnérable (dash) laisse passer le rayon. À la fin : récupération.
 */
function sweepStep(k, dt) {
  const W = BOSS.attacks.sweep;
  const i = E.bossIndex;
  const before = zT[k];
  let left = before - dt;
  if (left < 0) left = 0;
  zT[k] = left;
  if (i >= 0 && P.alive) {
    const dx = P.x - zX[k];
    const dz = P.z - zZ[k];
    const d = Math.sqrt(dx * dx + dz * dz);
    if (d <= zLen[k] + P.rayonDegats) { // § E5.N (B5) : rayon de dégâts (était P.radius)
      const arc = W.arcDeg * RAD;
      const o0 = (1 - before / zD[k]) * arc;
      const o1 = (1 - left / zD[k]) * arc;
      const reach = W.width * 0.5 + P.rayonDegats; // § E5.N (B5)
      const margin = d > reach ? Math.asin(reach / d) : Math.PI;
      const theta = Math.atan2(dx, dz);
      for (let b = 0; b < beams; b++) {
        if ((sweepHit & (1 << b)) !== 0) continue;
        // angle du joueur compté depuis le départ du rayon b, dans le sens du balayage, ramené autour du milieu de l'arc
        let rel = (theta - T[T_SW_A0] - (b * TWO_PI) / beams) * T[T_SW_DIR];
        rel -= Math.round((rel - arc * 0.5) / TWO_PI) * TWO_PI;
        if (rel >= o0 - margin && rel <= o1 + margin && damage.hitPlayer(zV[k], HURT.BOSS, zX[k], zZ[k], CAUSE.BOSS_BALAYAGE) > 0) {
          sweepHit |= 1 << b;
          nSweepHits++;
        }
      }
    }
  }
  if (left <= 0) {
    removeZone(k);
    if (i >= 0) endAttack(i, W.recover);
    else curAttack = ATK_NONE;
  }
}

/**
 * Changement de phase (2, ou 3 = enragé, § E1.D) : l'attaque en cours est abandonnée, arrêt, secousse, son ; recharges
 * de la nouvelle phase ; les drones-boucliers reviennent.
 */
function enterPhase(i, to) {
  const A = BOSS.attacks;
  const C = BOSS.phaseChange;
  const m = MUT[BMUT.CD_MUL];
  const p = to - 1;
  phase = to;
  flashDue = true;
  nPhaseChanges++;
  if (to === 3) nEnrages++;
  zCount = 0;
  mortarLeft = 0;
  summonLeft = 0;
  slamLeft = 0;
  atkC2bReset(); // § E6.C2b
  curAttack = ATK_NONE;
  E.state[i] = S_STUN;
  E.timer[i] = C.stunSeconds;
  E.cd[i] = 0;
  // les attaques nouvelles se montrent vite
  atkCd[ATK_MORTAR] = to === 3 ? BOSS.enrage.mortarDelay : C.mortarDelay;
  atkCd[ATK_SUMMON] = to === 3 ? BOSS.enrage.summonDelay : C.summonDelay;
  if (to === 3) atkCd[ATK_SWEEP] = BOSS.enrage.sweepDelay;
  else if (atkCd[ATK_SWEEP] > A.sweep.cooldown[p] * m) atkCd[ATK_SWEEP] = A.sweep.cooldown[p] * m;
  if (atkCd[ATK_SLAM] > A.slam.cooldown[p] * m) atkCd[ATK_SLAM] = A.slam.cooldown[p] * m;
  if (atkCd[ATK_CHARGE] > A.charge.cooldown[p] * m) atkCd[ATK_CHARGE] = A.charge.cooldown[p] * m;
  camera.addTrauma(C.trauma, TRAUMA.BOSS);
  audio.play(SFX.BOSS_PHASE);
  fx.spawnRing(E.x[i], E.z[i], C.ringRadius, BOSS.telegraphColor);
  phaseC2b(to); // § E6.C2b : l'attaque neuve de la phase se montre vite
  phaseMario(to); // § E6.BOSS
  spawnShieldDrones(i);
}

/** Minuteries des zones ; à l'échéance : frappe, départ de la ruée, obus, invocation. */
function updateZones(dt) {
  const A = BOSS.attacks;
  for (let k = zCount - 1; k >= 0; k--) {
    const kind = zKind[k];
    if (kind === Z_LANE) continue; // suit la ruée : retirée quand elle s'arrête
    if (kind >= Z_ACCROCHE && zoneMario(k, dt)) continue; // § E6.BOSS : zones du Marionnettiste
    if (kind === Z_BEAM) {
      sweepStep(k, dt); // le rayon tourne : dégâts au passage, fin du balayage
      continue;
    }
    if (kind === Z_LASER || kind === Z_TROU) {
      ticC2b(k, dt); // § E6.C2b : laser qui suit, sol ouvert — dégâts par tics, fin de l'attaque
      continue;
    }
    const t = zT[k] - dt;
    if (t > 0) {
      zT[k] = t;
      continue;
    }
    zT[k] = 0;
    const i = E.bossIndex;
    if (kind === Z_SWEEP) {
      // Fin de l'annonce : le rayon part de la visière et tourne pendant sweep.seconds.
      zKind[k] = Z_BEAM;
      zT[k] = A.sweep.seconds;
      zD[k] = A.sweep.seconds;
      audio.play(SFX.BOSS_LASER, zX[k], zZ[k]);
      continue;
    }
    if (kind === Z_LASER_A || kind === Z_SOL) {
      echeanceC2b(k); // § E6.C2b : fin de l'annonce — le laser part, le sol s'ouvre
      continue;
    }
    if (kind === Z_CHARGE) {
      // Fin du télégraphe : la direction est figée, la ruée part ; le couloir reste affiché jusqu'au bout.
      zKind[k] = Z_LANE;
      if (i >= 0) {
        const rot = zRot[k]; // = E.rot du boss : le couloir suit son cap pendant la visée
        E.state[i] = S_RUSH;
        E.ai0[i] = Math.sin(rot);
        E.ai1[i] = Math.cos(rot);
        E.ai2[i] = A.charge.length;
        E.ai3[i] = 0;
      }
      continue;
    }
    const x = zX[k];
    const z = zZ[k];
    const r = zR[k];
    const v = zV[k];
    removeZone(k); // la zone venue de la fin du pool a déjà été traitée (parcours descendant)
    if (kind === Z_SLAM) {
      nStrikes++;
      damage.explode(x, z, r, 0, v, DMG_SRC.BOSS, DMG.NONE, FXK.BOSS_SLAM, A.slam.trauma, A.slam.punch, 0, -1, CAUSE.BOSS_FRAPPE);
      audio.play(SFX.BOSS_SLAM, x, z);
      fx.hitstop();
      T[T_SQUASH] = BOSS.anim.slamSquash;
      if (i >= 0 && --slamLeft > 0 && addZone(Z_SLAM, E.x[i], E.z[i], r, teleSlam, v) >= 0) { // § E6.C1 : teleSlam
        audio.play(SFX.BOSS_TELEGRAPH); // enragé : la frappe suivante de la série est annoncée à son tour (il reste en S_SLAM)
      } else if (i >= 0) endAttack(i, A.slam.recover);
      else curAttack = ATK_NONE;
    } else if (kind === Z_MORTAR) {
      nStrikes++;
      damage.explode(x, z, r, 0, v, DMG_SRC.BOSS, DMG.NONE, FXK.BOSS_SLAM, A.mortar.trauma, A.mortar.punch, 0, -1, CAUSE.BOSS_OBUS);
      if (--mortarLeft <= 0) {
        // dernier obus : l'attaque est finie (le boss marche déjà)
        curAttack = ATK_NONE;
        if (i >= 0) E.cd[i] = BOSS.attackGap[phase - 1] * MUT[BMUT.CD_MUL];
      }
    } else if (kind === Z_SUMMON) {
      // Un −1 est abandonné. Le plafond de vivants du cahier (400) vaut aussi pour les invocations.
      if (E.aliveCount < WAVES.maxAlive) {
        const w = run.wave > 1 ? run.wave : 1;
        if (enemies.spawn(typeInvocC2b(), x, z, invocPvC2(w), invocDegatsC2(w)) >= 0) { // § E4.T.3 ; § E6.C2 : horde de C7 ; § E6.C2b : « tout le monde » (final, phase 3)
          nSummoned++;
          fx.spawnRing(x, z, r * A.summon.ringScale, BOSS.telegraphColor);
        }
      }
      if (--summonLeft <= 0) {
        if (i >= 0) endAttack(i, A.summon.recover);
        else curAttack = ATK_NONE;
      }
    } else if (kind === Z_FISSURE || kind === Z_PILIER) impactC2b(kind, x, z, r, v); // § E6.C2b
  }
}

/** IA, déplacement et pose du boss. Seul endroit où E.x, E.z, E.vx, E.vz et E.rot du boss sont écrits. */
function updateBoss(i, dt) {
  if (mario) {
    updateMario(i, dt); // § E6.BOSS : le Marionnettiste vole et attaque à sa façon
    return;
  }
  const A = BOSS.attacks;
  const M = BOSS.anim;

  // Recharges propres à chaque attaque (privées ; E.cd et E.timer sont décomptés par enemies.update).
  for (let k = 1; k < NATK; k++) {
    if (atkCd[k] > 0) {
      const c = atkCd[k] - dt;
      atkCd[k] = c > 0 ? c : 0;
    }
  }

  // Phase 2 sous BOSS.phase2At, phase 3 (enragé, § E1.D) sous le seuil du rang : une fois pour toutes.
  const en = MUT[BMUT.ENRAGE_AT];
  if (phase < 3 && en > 0 && E.hp[i] <= en * E.maxHp[i]) enterPhase(i, 3);
  else if (phase === 1 && E.hp[i] <= C2B[C_P2AT] * E.maxHp[i]) enterPhase(i, 2); // § E6.C2b : BOSS.phase2At (66 % : boss final)
  if (pilAVenir > 0) piliersStep(i, dt); // § E6.C2b : les piliers d'une salve suivent le joueur, un toutes les `ecart` s
  const p = phase - 1;

  // Orbite des drones-boucliers (§ E1.D) : elle suit le boss et tourne ; lue par enemies.update à l'image suivante.
  if (droneCount > 0) {
    const ring = enemies.SHIELDRING;
    T[T_ORBIT] += BOSS.shieldDrones.orbitSpeed * dt;
    ring[0] = E.x[i];
    ring[1] = E.z[i];
    ring[2] = BOSS.shieldDrones.orbitRadius;
    ring[3] = T[T_ORBIT];
    ring[4] = 1;
  }

  const x = E.x[i];
  const z = E.z[i];
  const dx = P.x - x;
  const dz = P.z - z;
  const d = Math.sqrt(dx * dx + dz * dz);
  const lim = WORLD.half - BOSS.radius;

  // Choix d'une attaque : une seule à la fois, après la pause commune. Ordre fixe, conditions de distance.
  // L'invocation ne part que s'il reste de la place sous le plafond de vivants : sinon ses marques resteraient
  // vides, et le boss immobile pour rien — il passe à l'attaque suivante.
  if (E.state[i] === S_CHASE && curAttack === ATK_NONE && E.cd[i] <= 0 && P.alive) {
    if (allowed[ATK_SUMMON * 4 + phase] === 1 && atkCd[ATK_SUMMON] <= 0 && E.aliveByType[summonType] < A.summon.maxAlive && E.aliveCount < WAVES.maxAlive) startSummon(i);
    else if (allowed[ATK_SLAM * 4 + phase] === 1 && atkCd[ATK_SLAM] <= 0 && d <= A.slam.triggerDist) startSlam(i);
    else if (choisirC2b(i, d)) {} // § E6.C2b : fissure (rang 5) ; laser, sol, piliers (final)
    else if (allowed[ATK_SWEEP * 4 + phase] === 1 && atkCd[ATK_SWEEP] <= 0 && d <= A.sweep.maxDist) startSweep(i);
    else if (allowed[ATK_MORTAR * 4 + phase] === 1 && atkCd[ATK_MORTAR] <= 0) startMortar(i);
    else if (allowed[ATK_CHARGE * 4 + phase] === 1 && atkCd[ATK_CHARGE] <= 0 && d >= A.charge.minDist) startCharge(i);
  }

  let nx = x;
  let nz = z;
  let rot = E.rot[i];
  let wantRot = rot;
  let turn = 0; // rad/s ; 0 = il ne tourne pas
  let walk = 0; // m/s de marche (cadence du pas)
  let tLean = 0;
  let tLift = 0;
  let tShake = 0;
  let tGlow = ignited ? (phase === 3 ? BOSS.enrage.glow : BOSS.phase2.glow) + BOSS.phase2.glowPulse * Math.sin(T[T_CLOCK] * TWO_PI * BOSS.phase2.pulseHz) : 0;
  let laneK = -1; // couloir à réorienter après la rotation
  let rushHit = false;
  let rushEnd = false;

  switch (E.state[i]) {
    case S_CHASE: {
      // Il s'arrête à stopDist, hors de portée de contact : le dernier pas n'avance que de ce qui reste.
      const speed = (phase === 3 ? BOSS.enrage.speed : phase === 2 ? BOSS.phase2Speed : BOSS.speed) * E.slow[i];
      if (d > BOSS.stopDist + STOP_EPS) {
        let step = speed * dt;
        if (step > d - BOSS.stopDist) step = d - BOSS.stopDist;
        nx = x + (dx / d) * step;
        nz = z + (dz / d) * step;
        walk = speed;
      }
      if (d > 0.05) wantRot = Math.atan2(dx, dz);
      turn = BOSS.turnRate[p];
      tLean = M.walkLean[p];
      break;
    }
    case S_SLAM: {
      // Il se cabre pendant le télégraphe, puis s'abat (écrasement posé par la frappe).
      const k = findZone(Z_SLAM);
      const u = k >= 0 ? 1 - zT[k] / zD[k] : 1;
      T[T_TELE] = u;
      tLean = -M.rearLean * u;
      tLift = M.rearLift * u;
      if (M.telegraphGlow * u > tGlow) tGlow = M.telegraphGlow * u;
      break;
    }
    case S_AIM: {
      // Il vise le joueur, puis verrouille sa direction lockSeconds avant de partir : le couloir ne bouge plus.
      const k = findZone(Z_CHARGE);
      const u = k >= 0 ? 1 - zT[k] / zD[k] : 1;
      T[T_TELE] = u;
      if (k >= 0 && zT[k] > A.charge.lockSeconds) {
        if (d > 0.05) wantRot = Math.atan2(dx, dz);
        turn = A.charge.aimTurnRate;
        laneK = k;
      }
      tLean = -M.aimLean * u;
      tShake = M.aimShake * u;
      if (M.telegraphGlow * u > tGlow) tGlow = M.telegraphGlow * u;
      break;
    }
    case S_RUSH: {
      // Ligne droite à charge.speed sur charge.length m ; la dernière image n'avance que de ce qui reste.
      const C = A.charge;
      let left = E.ai2[i];
      let step = C.speed * dt;
      if (step > left) step = left;
      nx = x + E.ai0[i] * step;
      nz = z + E.ai1[i] * step;
      if (nx > lim || nx < -lim || nz > lim || nz < -lim) rushEnd = true; // le mur arrête la ruée
      left -= step;
      E.ai2[i] = left;
      if (left <= 1e-4) rushEnd = true;
      // Joueur traversé : à moins de width / 2 + P.radius du trajet de l'image. Une fois par ruée au plus.
      if (E.ai3[i] === 0 && P.alive) {
        const sx = nx - x;
        const sz = nz - z;
        const l2 = sx * sx + sz * sz;
        let t = l2 > 1e-12 ? (dx * sx + dz * sz) / l2 : 0;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const ex = dx - sx * t;
        const ez = dz - sz * t;
        const reach = C.width * 0.5 + P.rayonDegats; // § E5.N (B5) : rayon de dégâts (était P.radius)
        rushHit = ex * ex + ez * ez < reach * reach;
      }
      tLean = M.rushLean;
      tGlow = M.telegraphGlow;
      break;
    }
    case S_CAST: {
      tLean = -M.castLean;
      if (M.telegraphGlow > tGlow) tGlow = M.telegraphGlow;
      if (E.timer[i] <= 0) {
        // § E5.X8 (E9) : une récupération après le tir (les obus tombent pendant ce temps), puis il reprend sa marche
        if (LOT8.bossRecup.obus > 0) {
          E.state[i] = S_RECOVER;
          E.timer[i] = LOT8.bossRecup.obus;
          recupsObusX8++;
        } else E.state[i] = S_CHASE;
      }
      break;
    }
    case S_SUMMON: {
      const k = findZone(Z_SUMMON);
      const u = k >= 0 ? 1 - zT[k] / zD[k] : 1;
      T[T_TELE] = u;
      tLift = M.summonLift * u;
      tLean = -M.castLean * u;
      if (M.telegraphGlow * u > tGlow) tGlow = M.telegraphGlow * u;
      break;
    }
    case S_STUN: {
      // Changement de phase : il s'arrête, tremble, chauffe ; les pièces incandescentes s'allument à mi-course.
      const stun = BOSS.phaseChange.stunSeconds;
      const u = stun > 0 ? 1 - E.timer[i] / stun : 1;
      tLean = M.stunLean;
      tShake = M.stunShake;
      tGlow = M.stunGlow * u;
      if (flashDue && u >= BOSS.phaseChange.igniteAt) ignite();
      if (E.timer[i] <= 0) {
        if (flashDue) ignite();
        E.state[i] = S_CHASE;
        E.cd[i] = BOSS.phaseChange.resumeDelay;
      }
      break;
    }
    case S_LASER: {
      // § E6.C2b : laser qui suit — pendant l'annonce il se tourne vers le cap visé ; ensuite son corps suit le rayon.
      let k = findZone(Z_LASER);
      if (k >= 0) {
        rot = zRot[k];
        tLean = M.castLean;
        tShake = M.aimShake;
        tGlow = M.telegraphGlow;
      } else {
        k = findZone(Z_LASER_A);
        const u = k >= 0 ? 1 - zT[k] / zD[k] : 1;
        T[T_TELE] = u;
        if (k >= 0) wantRot = zRot[k];
        turn = BOSS.attacks.sweep.aimTurnRate;
        tLean = -M.aimLean * u;
        if (M.telegraphGlow * u > tGlow) tGlow = M.telegraphGlow * u;
        if (k < 0) E.state[i] = S_CHASE; // annonce effacée (fin de vague) : il reprend sa marche
      }
      break;
    }
    case S_SWEEP: {
      // Balayage laser (§ E1.D) : pendant l'annonce il se tourne vers le départ de l'arc ; ensuite son corps tourne
      // avec le rayon (le rayon part de sa visière).
      const W = A.sweep;
      let k = findZone(Z_BEAM);
      if (k >= 0) {
        rot = T[T_SW_A0] + T[T_SW_DIR] * (1 - zT[k] / zD[k]) * W.arcDeg * RAD;
        tLean = M.castLean;
        tShake = M.aimShake;
        tGlow = M.telegraphGlow;
      } else {
        k = findZone(Z_SWEEP);
        const u = k >= 0 ? 1 - zT[k] / zD[k] : 1;
        T[T_TELE] = u;
        wantRot = T[T_SW_A0];
        turn = W.aimTurnRate;
        tLean = -M.aimLean * u;
        if (M.telegraphGlow * u > tGlow) tGlow = M.telegraphGlow * u;
      }
      break;
    }
    default: {
      // S_RECOVER : accroupi après l'impact, il se relève
      tLean = M.recoverLean;
      if (E.timer[i] <= 0) E.state[i] = S_CHASE;
      break;
    }
  }

  // Cap : rejoint la direction voulue à vitesse angulaire bornée.
  if (turn > 0) {
    let diff = wantRot - rot;
    diff -= Math.round(diff / TWO_PI) * TWO_PI;
    const maxStep = turn * dt;
    rot += diff > maxStep ? maxStep : diff < -maxStep ? -maxStep : diff;
    if (laneK >= 0) zRot[laneK] = rot;
  }

  // Position bornée à l'arène ; rochers ignorés. Vitesse = déplacement effectif de l'image.
  nx = nx > lim ? lim : nx < -lim ? -lim : nx;
  nz = nz > lim ? lim : nz < -lim ? -lim : nz;
  E.x[i] = nx;
  E.z[i] = nz;
  E.vx[i] = (nx - x) / dt;
  E.vz[i] = (nz - z) / dt;
  E.rot[i] = rot;

  if (rushHit && damage.hitPlayer(A.charge.dmg * E.mul[i], HURT.BOSS, nx, nz, CAUSE.BOSS_RUEE) > 0) {
    E.ai3[i] = 1;
    nChargeHits++;
  }
  if (rushEnd) {
    const k = findZone(Z_LANE);
    if (k >= 0) removeZone(k);
    endAttack(i, A.charge.recover);
  }

  // Pose : lissages exponentiels (aucune dépendance à la cadence), écrasement qui se détend.
  const kp = 1 - Math.exp(-M.poseRate * dt);
  T[T_LEAN] += (tLean - T[T_LEAN]) * kp;
  T[T_LIFT] += (tLift - T[T_LIFT]) * kp;
  T[T_SHAKE] += (tShake - T[T_SHAKE]) * kp;
  T[T_GAIT] += ((walk > 0 ? 1 : 0) - T[T_GAIT]) * kp;
  if (T[T_SQUASH] !== 0) {
    const sq = T[T_SQUASH] * Math.exp(-M.squashRate * dt);
    T[T_SQUASH] = sq > 1e-3 || sq < -1e-3 ? sq : 0;
  }
  T[T_WALK] += walk * M.stride * dt;
  // Son d'un pas lourd : au contact d'un pied du modèle animé (src/anim/boss-corps.js, surPas → pasLourd).
  E.glow[i] += (tGlow - E.glow[i]) * (1 - Math.exp(-M.glowRate * dt));
}

/** La nouvelle phase devient visible : flash blanc, pièces incandescentes, émissifs poussés (plus fort une fois enragé). */
function ignite() {
  ignited = true;
  flashDue = false;
  T[T_FLASH] = 1;
  uBoost.value = phase === 3 ? BOSS.enrage.emissiveBoost : BOSS.phase2.emissiveBoost;
}

//#region e5:X8-lot8
/**
 * § E5.X8 (E9) : récupération lisible — à l'entrée de S_RECOVER, émissifs × XB[0] (uniformes écrits à l'entrée et à la
 * sortie seulement : un flottant écrit dans { value } alloue, § V) et son de refroidissement ; pendant, une bouffée de
 * vapeur toutes les XB[1] s au-dessus du corps.
 */
function recupX8F(i, dt) {
  const rec = E.state[i] === S_RECOVER ? 1 : 0;
  if (rec !== recX8) {
    recX8 = rec;
    XB[7] = rec === 1 ? XB[0] : 1;
    uBoost.value = (ignited ? (phase === 3 ? BOSS.enrage.emissiveBoost : BOSS.phase2.emissiveBoost) : RENDER.emissiveBoost) * XB[7];
    flickerStep = -1; // pièces de phase 2 : réécrites par sync (× XB[7])
    if (rec === 1) {
      recupsX8++;
      XB[2] = 0;
      ARGF[F_X] = E.x[i];
      ARGF[F_Z] = E.z[i];
      ARGF[F_V] = XB[5];
      ARGF[F_T] = XB[6];
      audio.playGainRateF(XB_SON);
    }
  }
  if (rec === 0) return;
  XB[2] -= dt;
  if (XB[2] > 0) return;
  XB[2] = XB[1];
  vapeursX8++;
  for (let q = 0; q < 3; q++) {
    // trois bouffées autour du haut du corps (fx tire déjà dans rand : même flux que les autres effets)
    const a = rand() * TWO_PI;
    const r = XB[4] * (0.4 + 0.6 * rand());
    ARGF[F_X] = E.x[i] + Math.sin(a) * r;
    ARGF[F_V] = XB[3] + 0.6 * rand();
    ARGF[F_Z] = E.z[i] + Math.cos(a) * r;
    fx.spawnVapeurF(XB_VAPEUR);
  }
}
/** § E5.X8 (tests) : récupérations du boss, bouffées de vapeur, récupérations après les obus, × émissifs en cours. */
export function inspectX8(out) {
  out.recups = recupsX8;
  out.vapeurs = vapeursX8;
  out.recupsObus = recupsObusX8;
  out.emissifs = XB[7];
  out.boost = uBoost !== null ? uBoost.value : 0;
  return out;
}
//#endregion e5:X8-lot8

// =====================================================================================================================
// Écriture du rendu (F11)
// =====================================================================================================================

export function sync() {
  const M = BOSS.anim;
  const i = E.bossIndex;
  // Pose du maillage : position, cap, penché vers l'avant, roulis, écrasement — rassemblés dans T (voir T_PX),
  // puis écrits en une fois dans la matrice du maillage.
  let shown = false;
  if (mario || arrival === A_MARIO) {
    // § E6.BOSS : le corps d'OVERCLOCK reste caché (le Marionnettiste a le sien, syncMario)
  } else if (i >= 0 && E.alive[i] === 1) {
    // ----- Boss dans E : position et cap de la simulation, pose procédurale par-dessus
    shown = true;
    const sw = Math.sin(T[T_WALK]);
    const gait = T[T_GAIT];
    const sh = T[T_SHAKE];
    const c = T[T_CLOCK];
    T[T_PX] = E.x[i] + Math.sin(c * 61) * sh;
    T[T_PY] = T[T_LIFT] + (sw < 0 ? -sw : sw) * M.bobAmp * gait;
    T[T_PZ] = E.z[i] + Math.cos(c * 53) * sh;
    T[T_ROT] = E.rot[i];
    T[T_TILT] = T[T_LEAN];
    T[T_ROLL] = sw * M.sway * gait;
    T[T_SQ] = T[T_SQUASH];
    const flash = (E.flash[i] > T[T_FLASH] ? E.flash[i] : T[T_FLASH]) * (CF.reduits ? CF.flashBlanc : 1); // § E5.X5 : flash blanc atténué
    uFx.x = flash;
    uFx.y = E.glow[i];
    const hot = ignited && E.uid[i] === trackedUid;
    overlay.visible = hot;
    if (hot) {
      uFxOverlay.x = flash;
      // Vacillement par paliers (flickerHz par seconde), écrit seulement quand il change : un uniforme { value }
      // de three range son nombre dans un champ étiqueté, chaque écriture d'un flottant y alloue 12 octets
      // (mesuré : 11 octets par image avec une écriture par image).
      const step = Math.floor(c * BOSS.phase2.flickerHz);
      if (step !== flickerStep) {
        flickerStep = step;
        uBoostOverlay.value = (phase === 3 ? BOSS.enrage.emissiveBoost : BOSS.phase2.emissiveBoost) * (1 + (CF.reduits ? 0 : BOSS.phase2.flicker) * Math.sin(step * 2.4)) * XB[7]; // § E5.X5 : Réduits = pas de vacillement ; § E5.X8 : × émissifs en récupération
      }
    }
  } else if (arrival === A_DROP || arrival === A_LAND) {
    // ----- Chute : le maillage tombe sur la marque, tourné vers le joueur
    shown = true;
    T[T_PX] = T[T_AX];
    T[T_PY] = T[T_DROP_Y];
    T[T_PZ] = T[T_AZ];
    T[T_ROT] = Math.atan2(P.x - T[T_AX], P.z - T[T_AZ]);
    T[T_TILT] = 0;
    T[T_ROLL] = 0;
    T[T_SQ] = T[T_SQUASH];
    uFx.x = 0;
    uFx.y = 0;
    overlay.visible = false;
  }
  mesh.visible = shown;
  if (shown) {
    // Matrice = T · Ry(cap) · Rx(penché) · Rz(roulis) · S ; l'écrasement élargit, l'étirement affine.
    const e = mesh.matrix.elements;
    const c = Math.cos(T[T_ROT]);
    const s = Math.sin(T[T_ROT]);
    const ca = Math.cos(T[T_TILT]);
    const sa = Math.sin(T[T_TILT]);
    const cb = Math.cos(T[T_ROLL]);
    const sb = Math.sin(T[T_ROLL]);
    const sx = 1 + T[T_SQ] * 0.5;
    const sy = 1 - T[T_SQ];
    e[0] = (c * cb + s * sa * sb) * sx;
    e[1] = ca * sb * sx;
    e[2] = (c * sa * sb - s * cb) * sx;
    e[3] = 0;
    e[4] = (s * sa * cb - c * sb) * sy;
    e[5] = ca * cb * sy;
    e[6] = (s * sb + c * sa * cb) * sy;
    e[7] = 0;
    e[8] = s * ca * sx;
    e[9] = -sa * sx;
    e[10] = c * ca * sx;
    e[11] = 0;
    e[12] = T[T_PX];
    e[13] = T[T_PY];
    e[14] = T[T_PZ];
    e[15] = 1;
    mesh.matrixWorldNeedsUpdate = true;
  }
  // Corps animé et flammes (pose réécrite depuis T : marche à genoux, gestes), puis obus et invocations (§ Z sexies)
  bossCorps.sync();
  bossAnim.sync();

  // ----- Fenêtre sur le joueur : ouverte dès que le maillage est affiché ; le shader ne retire que ce qui est
  // DEVANT le joueur. Le centre est reculé d'un rayon le long de l'axe de visée : ce qui frôle son dos saute aussi.
  if (shown && P.alive && revealReady && !mario) {
    const back = P.radius;
    uHole.x = P.x + uHoleDir.x * back;
    uHole.y = PLAYER.height * 0.5 + uHoleDir.y * back;
    uHole.z = P.z + uHoleDir.z * back;
    uHole.w = BOSS.reveal.radius;
  } else {
    uHole.w = 0;
  }

  // ----- Zones circulaires : par zone, deux disques au sol (fond, puis disque qui grandit jusqu'à l'impact) et
  // le trait de chacun, par-dessus les robots. Matrices et gains écrits en ligne (§ G.3).
  const Zc = BOSS.zone;
  const y = RENDER.decals.telegraph.y;
  const dm = discMesh.instanceMatrix.array;
  const dc = discMesh.instanceColor.array;
  const rm = ringMesh.instanceMatrix.array;
  const rc = ringMesh.instanceColor.array;
  let n = 0;
  let lane = -1;
  let sweepK = -1;
  let laserK = -1; // § E6.C2b
  const mark = arrival === A_ALARM || arrival === A_DROP;
  for (let k = mark ? -1 : 0; k < zCount; k++) {
    let zx;
    let zz;
    let r;
    let u;
    let under = false; // zone centrée sur le boss : ses traits restent au sol tant qu'ils sont sous son corps
    if (k < 0) {
      // marque d'arrivée : se remplit pendant l'alarme et la chute
      const A = BOSS.arrival;
      zx = T[T_AX];
      zz = T[T_AZ];
      r = A.markRadius;
      u = (arrival === A_ALARM ? T[T_ARR] : A.alarmSeconds + T[T_ARR]) / (A.alarmSeconds + A.dropSeconds);
    } else {
      const kind = zKind[k];
      if (kind === Z_FILB_A || kind === Z_FILB || kind === Z_RAPPEL_A || kind === Z_RAPPEL) continue; // § E6.BOSS : lignes (quadsMario)
      if (kind === Z_CHARGE || kind === Z_LANE) {
        lane = k;
        continue;
      }
      if (kind === Z_SWEEP || kind === Z_BEAM) {
        sweepK = k; // arc du balayage laser : dessiné avec les rectangles du couloir, plus bas
        continue;
      }
      if (kind === Z_LASER_A || kind === Z_LASER) {
        laserK = k; // § E6.C2b : laser qui suit, dessiné avec les rectangles et les rayons, plus bas
        continue;
      }
      zx = zX[k];
      zz = zZ[k];
      r = zR[k];
      u = kind === Z_TROU ? 1 : 1 - zT[k] / zD[k]; // § E6.C2b : sol ouvert = cercle plein
      under = kind === Z_SLAM;
    }
    if (n + DISC_PER_ZONE > DISC_CAP) break;
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    const pulse = CF.reduits ? u : 0.5 - 0.5 * Math.cos(u * u * Zc.blinks * TWO_PI); // clignotement qui accélère vers l'impact (§ E5.X5 Réduits : montée continue)
    for (let layer = 0; layer < DISC_PER_ZONE; layer++) {
      const s = layer === 0 ? r : r * (Zc.fillStart + (1 - Zc.fillStart) * u);
      const g = layer === 0 ? Zc.baseGain * (1 + Zc.blinkDepth * pulse) : Zc.fillGain;
      const o = n * 16;
      dm[o] = s;
      dm[o + 1] = 0;
      dm[o + 2] = 0;
      dm[o + 3] = 0;
      dm[o + 4] = 0;
      dm[o + 5] = 1;
      dm[o + 6] = 0;
      dm[o + 7] = 0;
      dm[o + 8] = 0;
      dm[o + 9] = 0;
      dm[o + 10] = s;
      dm[o + 11] = 0;
      dm[o + 12] = zx;
      dm[o + 13] = y;
      dm[o + 14] = zz;
      dm[o + 15] = 1;
      // le trait : même cercle, par-dessus les robots (sauf sous le corps du boss)
      const low = under && s < BODY_R;
      rm[o] = s;
      rm[o + 1] = 0;
      rm[o + 2] = 0;
      rm[o + 3] = 0;
      rm[o + 4] = 0;
      rm[o + 5] = 1;
      rm[o + 6] = 0;
      rm[o + 7] = 0;
      rm[o + 8] = 0;
      rm[o + 9] = 0;
      rm[o + 10] = s;
      rm[o + 11] = 0;
      rm[o + 12] = low ? zx : zx + CONTOUR_D[0];
      rm[o + 13] = low ? y : CONTOUR_Y;
      rm[o + 14] = low ? zz : zz + CONTOUR_D[1];
      rm[o + 15] = 1;
      const q = n * 3;
      dc[q] = g;
      dc[q + 1] = g;
      dc[q + 2] = g;
      rc[q] = g;
      rc[q + 1] = g;
      rc[q + 2] = g;
      n++;
    }
  }
  render.commit(discMesh, n);
  render.commit(ringMesh, n);

  // ----- Couloir de la ruée : fond et remplissage au sol ; bordures et barres qui défilent vers l'avant
  // par-dessus les robots (au sol sous le corps du boss, dont le couloir part).
  let nq = 0;
  if (lane >= 0) {
    const C = BOSS.attacks.charge;
    const rot = zRot[lane];
    const w = zR[lane] * 2;
    let ox = zX[lane];
    let oz = zZ[lane];
    let len = zLen[lane];
    let u = 1;
    let aiming = false;
    let locked = true;
    if (zKind[lane] === Z_CHARGE) {
      u = 1 - zT[lane] / zD[lane];
      aiming = true;
      locked = zT[lane] <= C.lockSeconds;
    } else if (i >= 0) {
      // pendant la ruée : ce qu'il reste à parcourir, depuis le boss
      ox = E.x[i];
      oz = E.z[i];
      len = E.ai2[i] + w * 0.5;
    }
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    const e = Zc.laneEdge;
    const edgeGain = Zc.edgeBoost * (locked ? 1 : Zc.laneAimGain);
    const side = (w - e) * 0.5;
    const body = len < BODY_R ? len : BODY_R; // longueur du couloir sous le corps
    let p = 0;
    // latéral, départ le long de l'axe, largeur, longueur, gain, niveau (0 = au sol, 1 = contour)
    QD[p++] = 0; QD[p++] = 0; QD[p++] = w; QD[p++] = len; QD[p++] = Zc.baseGain * (locked ? 1 : Zc.laneAimGain); QD[p++] = 0; // fond
    QD[p++] = 0; QD[p++] = 0; QD[p++] = w; QD[p++] = len * u; QD[p++] = Zc.fillGain; QD[p++] = 0; // remplissage
    QD[p++] = side; QD[p++] = 0; QD[p++] = e; QD[p++] = body; QD[p++] = edgeGain; QD[p++] = 0; // bordures, sous le corps
    QD[p++] = -side; QD[p++] = 0; QD[p++] = e; QD[p++] = body; QD[p++] = edgeGain; QD[p++] = 0;
    if (len > body) {
      QD[p++] = side; QD[p++] = body; QD[p++] = e; QD[p++] = len - body; QD[p++] = edgeGain; QD[p++] = 1; // bordures, au-delà
      QD[p++] = -side; QD[p++] = body; QD[p++] = e; QD[p++] = len - body; QD[p++] = edgeGain; QD[p++] = 1;
    }
    QD[p++] = 0; QD[p++] = len - e; QD[p++] = w; QD[p++] = e; QD[p++] = edgeGain; QD[p++] = len - e >= body ? 1 : 0; // bout du couloir
    if (aiming) {
      const bars = Zc.laneBars;
      const spacing = len / bars;
      const shift = (T[T_CLOCK] * Zc.laneBarSpeed) % spacing;
      for (let b = 0; b < bars && p < QD.length; b++) {
        const along = b * spacing + shift;
        if (along + Zc.laneBarLength > len - e) continue;
        QD[p++] = 0; QD[p++] = along; QD[p++] = w * Zc.laneBarWidth; QD[p++] = Zc.laneBarLength; QD[p++] = Zc.laneBarGain; QD[p++] = along >= body ? 1 : 0;
      }
    }
    const qm = quadMesh.instanceMatrix.array;
    const qc = quadMesh.instanceColor.array;
    const cs = Math.cos(rot);
    const sn = Math.sin(rot);
    for (let k = 0; k < p; k += QD_STRIDE) {
      const lat = QD[k];
      const along = QD[k + 1];
      const sx = QD[k + 2];
      const sz = QD[k + 3];
      const g = QD[k + 4];
      const up = QD[k + 5] > 0;
      const o = nq * 16;
      qm[o] = cs * sx;
      qm[o + 1] = 0;
      qm[o + 2] = -sn * sx;
      qm[o + 3] = 0;
      qm[o + 4] = 0;
      qm[o + 5] = 1;
      qm[o + 6] = 0;
      qm[o + 7] = 0;
      qm[o + 8] = sn * sz;
      qm[o + 9] = 0;
      qm[o + 10] = cs * sz;
      qm[o + 11] = 0;
      qm[o + 12] = ox + sn * along + cs * lat + (up ? CONTOUR_D[0] : 0);
      qm[o + 13] = up ? CONTOUR_Y : y;
      qm[o + 14] = oz + cs * along - sn * lat + (up ? CONTOUR_D[1] : 0);
      qm[o + 15] = 1;
      const q = nq * 3;
      qc[q] = g;
      qc[q + 1] = g;
      qc[q + 2] = g;
      nq++;
    }
  }
  // ----- Arc du balayage laser (§ E1.D) : par rayon, le rectangle de départ (largeur du rayon) et des rayons fins
  // répartis sur l'arc, par-dessus les robots. Pendant l'annonce ils s'allument l'un après l'autre dans le sens du
  // balayage ; une fois le rayon parti, ceux qu'il a déjà balayés s'éteignent.
  let nl = 0;
  if (sweepK >= 0 && beams > 0) {
    const W = BOSS.attacks.sweep;
    const firing = zKind[sweepK] === Z_BEAM;
    const u = 1 - zT[sweepK] / zD[sweepK]; // avancement de l'annonce, puis du balayage
    const arc = W.arcDeg * RAD;
    const dir = T[T_SW_DIR];
    const ox = zX[sweepK];
    const oz = zZ[sweepK];
    const len = zLen[sweepK];
    const spokes = Math.floor(W.spokes / beams);
    const qm = quadMesh.instanceMatrix.array;
    const qc = quadMesh.instanceColor.array;
    const pulse = CF.reduits ? u : 0.5 - 0.5 * Math.cos(u * u * Zc.blinks * TWO_PI); // § E5.X5
    for (let b = 0; b < beams; b++) {
      const a0 = T[T_SW_A0] + (b * TWO_PI) / beams;
      for (let j = firing ? 1 : 0; j <= spokes && nq < QUAD_CAP; j++) {
        const f = j / spokes; // part de l'arc
        if (firing && f <= u) continue; // déjà balayé
        const a = a0 + dir * arc * f;
        const sn = Math.sin(a);
        const cs = Math.cos(a);
        const wq = j === 0 ? W.width : W.spokeWidth;
        const g = j === 0 ? W.startGain * (0.65 + 0.35 * pulse) : W.spokeGain * (firing || f <= u ? 1 : 0.3);
        const lq = len - BODY_R;
        const o = nq * 16;
        qm[o] = cs * wq;
        qm[o + 1] = 0;
        qm[o + 2] = -sn * wq;
        qm[o + 3] = 0;
        qm[o + 4] = 0;
        qm[o + 5] = 1;
        qm[o + 6] = 0;
        qm[o + 7] = 0;
        qm[o + 8] = sn * lq;
        qm[o + 9] = 0;
        qm[o + 10] = cs * lq;
        qm[o + 11] = 0;
        qm[o + 12] = ox + sn * BODY_R + CONTOUR_D[0];
        qm[o + 13] = CONTOUR_Y;
        qm[o + 14] = oz + cs * BODY_R + CONTOUR_D[1];
        qm[o + 15] = 1;
        const q = nq * 3;
        qc[q] = g;
        qc[q + 1] = g;
        qc[q + 2] = g;
        nq++;
      }
      // le rayon : de la visière au sol devant lui, puis au ras du sol jusqu'au bout de sa portée
      if (firing && shown && nl + 3 <= LASER_CAP) {
        const a = a0 + dir * arc * u;
        const sn = Math.sin(a);
        const cs = Math.cos(a);
        const flick = W.beamGain * (0.85 + 0.15 * Math.sin(T[T_CLOCK] * 90));
        const sx = ox + sn * BODY_R;
        const sz = oz + cs * BODY_R;
        if (bossCorps.pret()) {
          SEG[0] = bossCorps.visiere[0];
          SEG[1] = bossCorps.visiere[1];
          SEG[2] = bossCorps.visiere[2];
        } else {
          SEG[0] = ox;
          SEG[1] = BOSS.height * 0.86;
          SEG[2] = oz;
        }
        SEG[3] = sx;
        SEG[4] = W.beamHeight;
        SEG[5] = sz;
        SEG[6] = W.beamThickness;
        SEG[7] = flick;
        SEG[8] = W.beamThickness;
        writeSegment(nl++);
        SEG[0] = sx;
        SEG[1] = W.beamHeight;
        SEG[2] = sz;
        SEG[3] = ox + sn * len;
        SEG[4] = W.beamHeight;
        SEG[5] = oz + cs * len;
        SEG[6] = W.width; // ruban à plat : la largeur est celle de la règle de dégâts
        SEG[7] = flick;
        SEG[8] = W.beamThickness;
        writeSegment(nl++);
        SEG[6] = W.width * W.coreWidth; // cœur du rayon, mêmes extrémités
        SEG[7] = W.coreGain;
        SEG[8] = W.beamThickness;
        writeSegment(nl++);
      }
    }
  }
  if (laserK >= 0) nq = laserLigneC2b(laserK, nq); // § E6.C2b : ligne d'annonce du laser qui suit
  nq = syncMario(i, nq); // § E6.BOSS : corps, ombre, câbles et fils du Marionnettiste ; ses lignes au sol
  render.commit(quadMesh, nq);

  // ----- Liens des drones-boucliers (§ E1.D) : un trait fin de chaque drone au torse du boss, tant qu'il le protège.
  if (shown && i >= 0 && E.bossShield > 0) {
    const S = BOSS.shieldDrones;
    const FL = E.flags;
    const AL = E.alive;
    const total = E.count;
    const hover = ENEMIES.types[ENEMY.DRONE].hover || 1;
    const g = S.linkGain * (0.75 + 0.25 * Math.sin(T[T_CLOCK] * 11));
    for (let j = 0; j < total && nl < LASER_CAP; j++) {
      if (AL[j] === 0 || (FL[j] & F_SD) === 0) continue;
      SEG[0] = E.x[j];
      SEG[1] = hover;
      SEG[2] = E.z[j];
      SEG[3] = T[T_PX];
      SEG[4] = S.linkHeight;
      SEG[5] = T[T_PZ];
      SEG[6] = S.linkWidth;
      SEG[7] = g;
      SEG[8] = S.linkWidth;
      writeSegment(nl++);
    }
  }
  if (laserK >= 0 && shown && zKind[laserK] === Z_LASER) nl = laserRayonC2b(laserK, nl); // § E6.C2b : le rayon qui suit
  if (finalB && pilVivants > 0) nl = colonnesC2b(nl); // § E6.C2b : colonnes des piliers qui tombent
  render.commit(laserMesh, nl);
}

/**
 * Écrit l'instance n de laserMesh : une boîte du point (SEG[0..2]) au point (SEG[3..5]), large de SEG[6], épaisse de
 * SEG[8], de gain SEG[7]. Repère de la boîte : Z le long du segment, X horizontal en travers, Y perpendiculaire aux deux.
 */
function writeSegment(n) {
  const dx = SEG[3] - SEG[0];
  const dy = SEG[4] - SEG[1];
  const dz = SEG[5] - SEG[2];
  const w = SEG[6];
  const h = Math.sqrt(dx * dx + dz * dz);
  const l = Math.sqrt(h * h + dy * dy);
  // X : horizontal, perpendiculaire au segment (segment vertical : l'axe x du monde)
  const xx = h > 1e-6 ? dz / h : 1;
  const xz = h > 1e-6 ? -dx / h : 0;
  // Y = Z × X (normé)
  const il = l > 1e-6 ? 1 / l : 0;
  const yx = dy * il * xz;
  const yy = dz * il * xx - dx * il * xz;
  const yz = -dy * il * xx;
  const m = laserMesh.instanceMatrix.array;
  const o = n * 16;
  m[o] = xx * w;
  m[o + 1] = 0;
  m[o + 2] = xz * w;
  m[o + 3] = 0;
  m[o + 4] = yx * SEG[8];
  m[o + 5] = yy * SEG[8];
  m[o + 6] = yz * SEG[8];
  m[o + 7] = 0;
  m[o + 8] = dx;
  m[o + 9] = dy;
  m[o + 10] = dz;
  m[o + 11] = 0;
  m[o + 12] = SEG[0];
  m[o + 13] = SEG[1];
  m[o + 14] = SEG[2];
  m[o + 15] = 1;
  const c = laserMesh.instanceColor.array;
  const q = n * 3;
  c[q] = SEG[7];
  c[q + 1] = SEG[7];
  c[q + 2] = SEG[7];
}

//#region e6:C2b
// =====================================================================================================================
// § E6.C2b — boss de rang 5 (FISSURE) et boss final de la vague 30 (« Cœur de l'AGI » : piliers, laser qui suit, sol qui se
// dérobe, « tout le monde » en phase 3). Réglages : BOSS_C2B (config, région e6:C2b). Chaque attaque est ANNONCÉE au sol
// avant de frapper (cercle qui se remplit, ligne qui clignote) et s'esquive en bougeant. Aucune allocation par image : les
// flottants vivent dans C2B (tableau typé), les compteurs sont des entiers, les zones sont celles du pool commun.
// =====================================================================================================================
const C_P2AT = 0; // part des PV sous laquelle la phase 2 commence (BOSS.phase2At ; 66 % pour le boss final)
const C_PIL_T = 1; // s avant le prochain pilier de la salve
const C2B = new Float64Array(2);
C2B[C_P2AT] = BOSS.phase2At;
let finalB = false; // le boss suivi est le boss final
let rang5B = false; // le boss suivi est le boss de rang 5 (fissure)
let pilAVenir = 0; // piliers de la salve encore à poser
let pilVivants = 0; // cercles de piliers posés, pas encore tombés
let fissVivants = 0; // cercles de la fissure pas encore frappés
let solVivants = 0; // zones du sol pas encore refermées
let tlm = 0; // « tout le monde » : prochain type de la liste
let nFissures = 0;
let nSalvesPiliers = 0;
let nPiliersPoses = 0;
let nPiliersTombes = 0;
let nLasers = 0;
let nLaserHits = 0;
let nSols = 0;
let nSolHits = 0;
let nToutLeMonde = 0;
let tlmTypes = 0; // masque des types sortis par « tout le monde » (tests)

/** applyRank : règles du rang 5 et du boss final (une fois par boss). */
function rangC2b() {
  finalB = finalC2b(bossWave);
  rang5B = !finalB && rang5C2b(bossWave);
  C2B[C_P2AT] = BOSS.phase2At;
  tlm = 0;
  if (rang5B) {
    const ph = BOSS_C2B.rang5.fissure.phases;
    for (let k = 0; k < ph.length; k++) allowed[ATK_FISSURE * 4 + ph[k]] = 1;
    if (BOSS_C2B.rang5.sansObusPhase1) allowed[ATK_MORTAR * 4 + 1] = 0;
  }
  if (finalB) {
    const F = BOSS_C2B.final;
    for (let a = 1; a < NATK; a++) for (let p = 1; p <= 3; p++) allowed[a * 4 + p] = F.attaques[p - 1].indexOf(ATTACK_KEYS[a]) >= 0 ? 1 : 0;
    C2B[C_P2AT] = F.seuils[0];
    MUT[BMUT.ENRAGE_AT] = F.seuils[1];
    MUT[BMUT.DRONES] = F.drones;
    droneCount = F.drones;
    beams = 0;
    summonType = F.invocationPhase2;
    summonCount = F.toutLeMonde.parInvocation;
  }
}

/** Attaques neuves en cours : oubliées (fin de vague, changement de phase, prise en charge, reset). */
function atkC2bReset() {
  pilAVenir = 0;
  pilVivants = 0;
  fissVivants = 0;
  solVivants = 0;
  C2B[C_PIL_T] = 0;
}

/** enterPhase : l'attaque neuve de la phase du boss final se montre vite (BOSS_C2B.final.nouvelleApres). */
function phaseC2b(to) {
  if (!finalB) return;
  const F = BOSS_C2B.final;
  if (to === 2) atkCd[ATK_LASER] = F.nouvelleApres;
  else if (to === 3) atkCd[ATK_SOL] = F.nouvelleApres;
}

function okC2b(a) {
  return allowed[a * 4 + phase] === 1 && atkCd[a] <= 0;
}

/** Choix d'une attaque neuve (après l'invocation et la frappe, avant le balayage, les obus et la ruée). Vrai si lancée. */
function choisirC2b(i, d) {
  if (finalB) {
    // le sol d'abord (signature de la phase 3) : derrière le laser, sa recharge ne finissait jamais avant celle du laser
    if (okC2b(ATK_SOL) && startSol(i)) return true;
    if (okC2b(ATK_LASER) && d <= BOSS_C2B.final.laser.distMax && startLaser(i)) return true;
    if (okC2b(ATK_PILIERS) && startPiliers(i)) return true;
    return false;
  }
  const F = BOSS_C2B.rang5.fissure;
  return rang5B && okC2b(ATK_FISSURE) && d >= F.distMin && d <= F.distMax && startFissure(i);
}

/** Fin d'une attaque neuve dont le boss marche déjà (fissure, piliers, sol) : pause commune, comme les obus. */
function finAtkC2b() {
  curAttack = ATK_NONE;
  const i = E.bossIndex;
  if (i >= 0) E.cd[i] = BOSS.attackGap[phase - 1] * MUT[BMUT.CD_MUL];
}

/** FISSURE (rang 5) : ligne de cercles de ses pieds vers le joueur, visée figée, impacts qui s'éloignent de lui. */
function startFissure(i) {
  const F = BOSS_C2B.rang5.fissure;
  let ux = P.x - E.x[i];
  let uz = P.z - E.z[i];
  const d = Math.sqrt(ux * ux + uz * uz);
  if (d < 1e-3) return false;
  ux /= d;
  uz /= d;
  const lim = WORLD.half - F.rayon * 0.5;
  const dmg = F.degats * E.mul[i];
  let made = 0;
  for (let k = 0; k < F.cercles; k++) {
    const dist = BODY_R + F.rayon + F.pas * k;
    const x = E.x[i] + ux * dist;
    const z = E.z[i] + uz * dist;
    if (x > lim || x < -lim || z > lim || z < -lim) break; // la fissure s'arrête au bord de l'arène
    if (addZone(Z_FISSURE, x, z, F.rayon, F.annonce + k * F.ecart, dmg) >= 0) made++;
  }
  if (made === 0) return false;
  fissVivants = made;
  curAttack = ATK_FISSURE;
  atkCd[ATK_FISSURE] = F.recharge[phase - 1] * MUT[BMUT.CD_MUL];
  E.rot[i] = Math.atan2(ux, uz);
  E.state[i] = S_CAST;
  E.timer[i] = F.castSeconds;
  nFissures++;
  audio.play(SFX.BOSS_TELEGRAPH);
  return true;
}

/** PILIERS (final) : une salve de `nombre` cercles, posés un à un sur le joueur (piliersStep), qui tombent après `annonce` s. */
function startPiliers(i) {
  const Pl = BOSS_C2B.final.piliers;
  pilAVenir = Pl.nombre;
  pilVivants = 0;
  C2B[C_PIL_T] = 0;
  curAttack = ATK_PILIERS;
  atkCd[ATK_PILIERS] = Pl.recharge[phase - 1] * MUT[BMUT.CD_MUL];
  E.state[i] = S_CAST;
  E.timer[i] = Pl.castSeconds;
  nSalvesPiliers++;
  audio.play(SFX.BOSS_ANNONCE_OBUS);
  return true;
}

/** Un pas de la salve de piliers : à l'échéance, un cercle là où est le joueur. */
function piliersStep(i, dt) {
  const Pl = BOSS_C2B.final.piliers;
  C2B[C_PIL_T] -= dt;
  if (C2B[C_PIL_T] > 0) return;
  C2B[C_PIL_T] += Pl.ecart;
  pilAVenir--;
  const lim = WORLD.half - 1;
  const x = P.x > lim ? lim : P.x < -lim ? -lim : P.x;
  const z = P.z > lim ? lim : P.z < -lim ? -lim : P.z;
  if (P.alive && addZone(Z_PILIER, x, z, Pl.rayon, Pl.annonce, Pl.degats * E.mul[i]) >= 0) {
    pilVivants++;
    nPiliersPoses++;
    audio.play(SFX.BOSS_TELEGRAPH);
  }
  if (pilAVenir <= 0 && pilVivants <= 0 && curAttack === ATK_PILIERS) finAtkC2b();
}

/** Impact d'un cercle de fissure ou de pilier (zone déjà retirée). */
function impactC2b(kind, x, z, r, v) {
  const M = BOSS.attacks.mortar;
  nStrikes++;
  damage.explode(x, z, r, 0, v, DMG_SRC.BOSS, DMG.NONE, FXK.BOSS_SLAM, M.trauma, M.punch, 0, -1, kind === Z_FISSURE ? CAUSE.BOSS_FISSURE : CAUSE.BOSS_PILIER);
  audio.play(SFX.BOSS_SLAM, x, z);
  if (kind === Z_FISSURE) {
    if (--fissVivants <= 0 && curAttack === ATK_FISSURE) finAtkC2b();
  } else {
    nPiliersTombes++;
    if (--pilVivants <= 0 && pilAVenir <= 0 && curAttack === ATK_PILIERS) finAtkC2b();
  }
}

/** LASER QUI SUIT (final) : ligne d'annonce pointée sur le joueur, figée ; puis le rayon tourne vers lui, lentement. */
function startLaser(i) {
  const L = BOSS_C2B.final.laser;
  const k = addZone(Z_LASER_A, E.x[i], E.z[i], L.largeur * 0.5, L.annonce, L.degats * E.mul[i]);
  if (k < 0) return false;
  zRot[k] = Math.atan2(P.x - E.x[i], P.z - E.z[i]);
  zLen[k] = L.longueur;
  curAttack = ATK_LASER;
  atkCd[ATK_LASER] = L.recharge[phase - 1] * MUT[BMUT.CD_MUL];
  E.state[i] = S_LASER;
  nLasers++;
  audio.play(SFX.BOSS_ANNONCE_BALAYAGE);
  return true;
}

/**
 * SOL QUI SE DÉROBE (final) : `zones` grands cercles, le 1er sous le joueur, les autres autour de lui hors d'un arc de sortie
 * (sortie : un point où il peut aller, même règle que les obus). Annoncés, puis ouverts `duree` s (Z_TROU).
 */
function startSol(i) {
  const S = BOSS_C2B.final.sol;
  const M = BOSS.attacks.mortar;
  const lim = WORLD.half - 1;
  const px = P.x;
  const pz = P.z;
  const reach = S.rayon + P.radius;
  const exitDist = reach + M.exitMargin;
  let safe = 0;
  let found = false;
  for (let t = 0; t < M.exitTries && !found; t++) {
    safe = rand() * TWO_PI;
    const cx = Math.cos(safe) * exitDist;
    const cz = Math.sin(safe) * exitDist;
    found = standable(px + cx, pz + cz) && standable(px + cx * 0.5, pz + cz * 0.5);
  }
  if (!found) safe = px * px + pz * pz > 1e-6 ? Math.atan2(-pz, -px) : 0;
  const sx = px + Math.cos(safe) * exitDist;
  const sz = pz + Math.sin(safe) * exitDist;
  const keep = reach + M.exitClear;
  const half = (S.sortie * Math.PI) / 360;
  const others = S.zones - 1;
  const dmg = S.degats * E.mul[i];
  let made = 0;
  for (let k = 0; k < S.zones; k++) {
    let x = px > lim ? lim : px < -lim ? -lim : px;
    let z = pz > lim ? lim : pz < -lim ? -lim : pz;
    let ok = true;
    if (k > 0) {
      ok = false;
      for (let t = 0; t < M.shellTries && !ok; t++) {
        const a = safe + half + ((k - 1 + rand()) / others) * (TWO_PI - 2 * half);
        const dist = S.ecartMin + rand() * (S.ecartMax - S.ecartMin);
        x = px + Math.cos(a) * dist;
        z = pz + Math.sin(a) * dist;
        x = x > lim ? lim : x < -lim ? -lim : x;
        z = z > lim ? lim : z < -lim ? -lim : z;
        const ex = x - sx;
        const ez = z - sz;
        ok = ex * ex + ez * ez >= keep * keep;
      }
    }
    if (ok && addZone(Z_SOL, x, z, S.rayon, S.annonce, dmg) >= 0) made++;
  }
  if (made === 0) return false;
  solVivants = made;
  curAttack = ATK_SOL;
  atkCd[ATK_SOL] = S.recharge[phase - 1] * MUT[BMUT.CD_MUL];
  E.state[i] = S_CAST;
  E.timer[i] = S.castSeconds;
  nSols++;
  audio.play(SFX.BOSS_ANNONCE_INVOCATION);
  return true;
}

/** Fin d'annonce : le laser part (Z_LASER_A → Z_LASER), le sol s'ouvre (Z_SOL → Z_TROU). */
function echeanceC2b(k) {
  const F = BOSS_C2B.final;
  zTic[k] = 0;
  if (zKind[k] === Z_LASER_A) {
    zKind[k] = Z_LASER;
    zT[k] = F.laser.duree;
    zD[k] = F.laser.duree;
    audio.play(SFX.BOSS_LASER, zX[k], zZ[k]);
  } else {
    zKind[k] = Z_TROU;
    zT[k] = F.sol.duree;
    zD[k] = F.sol.duree;
    audio.play(SFX.BOSS_SLAM, zX[k], zZ[k]);
    fx.spawnRing(zX[k], zZ[k], zR[k], BOSS.telegraphColor);
  }
}

/** Un pas d'une zone qui blesse par tics : le laser tourne vers le joueur (vitesse bornée), le sol ouvert blesse qui s'y tient. */
function ticC2b(k, dt) {
  const F = BOSS_C2B.final;
  const i = E.bossIndex;
  let left = zT[k] - dt;
  if (left < 0) left = 0;
  zT[k] = left;
  const tic = zTic[k] - dt;
  zTic[k] = tic > 0 ? tic : 0;
  const dx = P.x - zX[k];
  const dz = P.z - zZ[k];
  if (zKind[k] === Z_LASER) {
    if (P.alive) {
      let diff = Math.atan2(dx, dz) - zRot[k];
      diff -= Math.round(diff / TWO_PI) * TWO_PI;
      const mx = F.laser.vitesse * dt;
      zRot[k] += diff > mx ? mx : diff < -mx ? -mx : diff;
      const sn = Math.sin(zRot[k]);
      const cs = Math.cos(zRot[k]);
      const along = dx * sn + dz * cs;
      const lat = dx * cs - dz * sn;
      const reach = zR[k] + P.rayonDegats;
      if (zTic[k] <= 0 && along > 0 && along <= zLen[k] + P.rayonDegats && lat * lat <= reach * reach) {
        if (damage.hitPlayer(zV[k], HURT.BOSS, zX[k], zZ[k], CAUSE.BOSS_LASER) > 0) {
          nLaserHits++;
          zTic[k] = F.laser.tic;
        }
      }
    }
    if (left <= 0) {
      removeZone(k);
      if (i >= 0) endAttack(i, BOSS.attacks.sweep.recover);
      else curAttack = ATK_NONE;
    }
    return;
  }
  // Z_TROU
  if (zTic[k] <= 0 && P.alive && dx * dx + dz * dz < zR[k] * zR[k]) {
    if (damage.hitPlayer(zV[k], HURT.BOSS, zX[k], zZ[k], CAUSE.BOSS_SOL) > 0) {
      nSolHits++;
      zTic[k] = F.sol.tic;
    }
  }
  if (left <= 0) {
    removeZone(k);
    if (--solVivants <= 0 && curAttack === ATK_SOL) finAtkC2b();
  }
}

/** Invocation : type du robot (boss final en phase 3 : « tout le monde », un de chaque type à tour de rôle). */
function typeInvocC2b() {
  if (!finalB || phase !== 3) return summonType;
  const T = BOSS_C2B.final.toutLeMonde.types;
  const t = T[tlm % T.length];
  tlm++;
  nToutLeMonde++;
  tlmTypes |= 1 << t;
  return t;
}

/** Ligne d'annonce du laser qui suit (rectangle par-dessus les robots, qui s'élargit jusqu'au rayon et clignote). */
function laserLigneC2b(k, nq) {
  if (zKind[k] !== Z_LASER_A || nq >= QUAD_CAP) return nq;
  const L = BOSS_C2B.final.laser;
  const W = BOSS.attacks.sweep;
  const Zc = BOSS.zone;
  const u = 1 - zT[k] / zD[k];
  const pulse = CF.reduits ? u : 0.5 - 0.5 * Math.cos(u * u * Zc.blinks * TWO_PI);
  const a = zRot[k];
  const sn = Math.sin(a);
  const cs = Math.cos(a);
  const wq = L.ligne + (L.largeur - L.ligne) * u;
  const lq = zLen[k] - BODY_R;
  const g = W.startGain * (0.65 + 0.35 * pulse);
  const qm = quadMesh.instanceMatrix.array;
  const qc = quadMesh.instanceColor.array;
  const o = nq * 16;
  qm[o] = cs * wq;
  qm[o + 1] = 0;
  qm[o + 2] = -sn * wq;
  qm[o + 3] = 0;
  qm[o + 4] = 0;
  qm[o + 5] = 1;
  qm[o + 6] = 0;
  qm[o + 7] = 0;
  qm[o + 8] = sn * lq;
  qm[o + 9] = 0;
  qm[o + 10] = cs * lq;
  qm[o + 11] = 0;
  qm[o + 12] = zX[k] + sn * BODY_R + CONTOUR_D[0];
  qm[o + 13] = CONTOUR_Y;
  qm[o + 14] = zZ[k] + cs * BODY_R + CONTOUR_D[1];
  qm[o + 15] = 1;
  const q = nq * 3;
  qc[q] = g;
  qc[q + 1] = g;
  qc[q + 2] = g;
  return nq + 1;
}

/** Le rayon du laser qui suit : de la visière au sol devant lui, puis au ras du sol (même dessin que le balayage). */
function laserRayonC2b(k, nl) {
  if (nl + 3 > LASER_CAP) return nl;
  const L = BOSS_C2B.final.laser;
  const W = BOSS.attacks.sweep;
  const a = zRot[k];
  const sn = Math.sin(a);
  const cs = Math.cos(a);
  const ox = zX[k];
  const oz = zZ[k];
  const flick = W.beamGain * (0.85 + 0.15 * Math.sin(T[T_CLOCK] * 90));
  const sx = ox + sn * BODY_R;
  const sz = oz + cs * BODY_R;
  if (bossCorps.pret()) {
    SEG[0] = bossCorps.visiere[0];
    SEG[1] = bossCorps.visiere[1];
    SEG[2] = bossCorps.visiere[2];
  } else {
    SEG[0] = ox;
    SEG[1] = BOSS.height * 0.86;
    SEG[2] = oz;
  }
  SEG[3] = sx;
  SEG[4] = W.beamHeight;
  SEG[5] = sz;
  SEG[6] = W.beamThickness;
  SEG[7] = flick;
  SEG[8] = W.beamThickness;
  writeSegment(nl++);
  SEG[0] = sx;
  SEG[1] = W.beamHeight;
  SEG[2] = sz;
  SEG[3] = ox + sn * zLen[k];
  SEG[4] = W.beamHeight;
  SEG[5] = oz + cs * zLen[k];
  SEG[6] = L.largeur;
  SEG[7] = flick;
  SEG[8] = W.beamThickness;
  writeSegment(nl++);
  SEG[6] = L.largeur * W.coreWidth;
  SEG[7] = W.coreGain;
  writeSegment(nl++);
  return nl;
}

/** Colonnes des piliers pendant leurs `chute` dernières secondes : un trait lumineux qui descend sur le cercle. */
function colonnesC2b(nl) {
  const Pl = BOSS_C2B.final.piliers;
  const W = BOSS.attacks.sweep;
  for (let k = 0; k < zCount && nl < LASER_CAP; k++) {
    if (zKind[k] !== Z_PILIER || zT[k] > Pl.chute) continue;
    const bas = Pl.hauteur * (Pl.chute > 0 ? zT[k] / Pl.chute : 0);
    SEG[0] = zX[k];
    SEG[1] = bas + Pl.hauteur * 0.5;
    SEG[2] = zZ[k];
    SEG[3] = zX[k];
    SEG[4] = bas;
    SEG[5] = zZ[k];
    SEG[6] = Pl.largeur;
    SEG[7] = W.beamGain;
    SEG[8] = Pl.largeur;
    writeSegment(nl++);
  }
  return nl;
}

/** Le boss suivi est-il le boss final ? (nom de la barre, ui.js) */
export function estFinal() {
  return finalB;
}

/** Seuil de la phase 2 du boss suivi, en centièmes des PV : lu par l'interface (repère de la barre). */
export function getPhase2Percent() {
  return Math.round(C2B[C_P2AT] * 100);
}

function inspectC2b() {
  return {
    final: finalB,
    rang5: rang5B,
    phase2At: C2B[C_P2AT],
    piliersAVenir: pilAVenir,
    piliersVivants: pilVivants,
    fissure: fissVivants,
    sol: solVivants,
    parPhase: [1, 2, 3].map((p) => ATTACK_KEYS.filter((key, a) => a > 0 && allowed[a * 4 + p] === 1)),
    toutLeMondeTypes: tlmTypes,
    counts: { fissures: nFissures, salvesPiliers: nSalvesPiliers, piliersPoses: nPiliersPoses, piliersTombes: nPiliersTombes, lasers: nLasers, laserHits: nLaserHits, sols: nSols, solHits: nSolHits, toutLeMonde: nToutLeMonde },
  };
}
//#endregion e6:C2b

//#region e6:BOSS
// =====================================================================================================================
// § E6.BOSS — boss final « LE MARIONNETTISTE » (vague 30, BOSS_MARIO actif). Il remplace, pour ce boss seulement, la marche,
// les attaques et le corps d'OVERCLOCK : il FLOTTE (pieds à BOSS_MARIO.vol.hauteur m, balancé au bout de 4 câbles qui montent
// hors de l'écran), garde ses distances, tient des robots du jeu au bout de fils rouges (PANTINS : EFLAG.PANTIN, placés ici
// à chaque image) et attaque avec ses 6 bras. Gardés de C2b : les 3 phases (seuils BOSS_C2B.final.seuils, enterPhase), les
// zones du pool commun (annonces au sol dessinées par sync), la mort et la Purge. Entrée en scène à lui (A_MARIO).
// Aucune allocation par image : flottants dans MB / PU* (tableaux typés), compteurs entiers, rubans de fils.js écrits en
// place. Lien zone → bras / pantin : zLen (cercles) ou zTic (lignes) portent l'index (les zones de ce boss n'ont ni
// longueur de couloir ni tics).
// =====================================================================================================================
const A_MARIO = 4; // arrivée : entrée en scène du Marionnettiste (descente suspendue)
const ATK_ATTACHER = 10;
const ATK_EVENTAIL = 11;
const ATK_BALAYAGE = 12;
const ATK_LANCER = 13;
const ATK_ATTRAPE = 14;
const ATK_RAPPEL = 15;
const ATK_M_CLES = ['attacher', 'eventail', 'balayage', 'lancer', 'attrape', 'rappel']; // index = ATK_* − ATK_ATTACHER
const Z_ACCROCHE = 14; // point où un fil descend accrocher un robot (zLen = main)
const Z_BRAS = 15; // cercle d'un bras qui frappe (zLen = bras)
const Z_FILB_A = 16; // fil qui balaie, annonce (zRot = angle de départ, zLen = portée)
const Z_FILB = 17; // fil qui balaie, en cours
const Z_LANCER = 18; // cercle où un pantin lancé va tomber (zLen = place du pantin)
const Z_MAIN = 19; // cercle d'une main qui attrape (zLen = bras)
const Z_RAPPEL_A = 20; // ligne d'un pantin tiré vers lui, annonce (zTic = place du pantin)
const Z_RAPPEL = 21; // pantin tiré, en cours (zTic = place ; zV = 0 une fois le héros touché)
const MZ_NOMS = ['accroche', 'bras', 'filAnnonce', 'fil', 'lancer', 'main', 'rappelAnnonce', 'rappel'];
// MB : flottants du Marionnettiste
const MB_HOVER = 0; // hauteur des pieds (m), suit vol.hauteur[phase]
const MB_ENT = 1; // s écoulées dans l'entrée
const MB_ENT_Y = 2; // hauteur des pieds pendant l'entrée
const MB_FILB_DIR = 3; // sens du balayage (+1 / −1)
const MB_FILB_TOUCHE = 4; // 1 : le balayage en cours a touché le héros
const MB_ATT_T = 5; // s avant la prochaine main de la série
const MB_PX = 6; // position du héros à l'image d'avant (coupe des fils)
const MB_PZ = 7;
const MB_CUT_OK = 8; // 1 : MB_PX / MB_PZ valides
const MB_ENT_TOTAL = 9;
const MB_LANCER_MIN = 10; // plus courte annonce vue à l'impact, par attaque (6 cases : ATK_M_CLES)
const MB_VIE = 16; // s depuis son arrivée dans l'arène (escalade)
const MB_EKD = 17; // escalade : × dégâts
const MB_EKR = 18; // escalade : ÷ recharges et pauses
const MB_EKV = 19; // escalade : × vitesse de vol
// pendule (Femz 29/11 : « il fait trop statique ») : il pend de ses câbles — tangage et roulis amortis autour du point
// d'attache, poussés par ses accélérations, les coups reçus et les passages de phase ; jambes en balancier retardé
const MB_TG = 20; // tangage (rad)
const MB_TGV = 21;
const MB_RL = 22; // roulis (rad)
const MB_RLV = 23;
const MB_JB = 24; // cuisses (rad)
const MB_JBV = 25;
const MB_JL = 26; // écart latéral des jambes (rad)
const MB_JLV = 27;
const MB_SPASME = 28; // 1 → 0 : spasme des bras au passage de phase
const MB_HPP = 29; // PV à l'image d'avant (recul aux coups)
const MB_VXP = 30; // vitesse à l'image d'avant (accélération)
const MB_VZP = 31;
const MB = new Float64Array(32);
const SOLEIL = new Float64Array(2); // décalage au sol par m de hauteur (ombres des fils et des câbles)
let ekPlus = 0; // escalade : cercles, mains et pantins en plus
/**
 * Crochet « boss final apparu » (§ E6.BOSS) : fonctions appelées UNE fois, au début de l'entrée du Marionnettiste, avec la
 * vague. main.js y inscrit la victoire (la partie est gagnée à son apparition) ; les futurs paliers de difficulté (façon
 * Tourments) y débloqueront le palier suivant. Inscription hors combat (init), appel une fois par partie : aucune allocation.
 */
export const surBossFinalApparu = [];
let nApparitions = 0;
// bras : cible (x, y, z), poids, et décroissance — écrits par les attaques, lus par la pose (marionnettiste-corps)
const BRAS_T = new Float64Array(6 * 5); // par bras : cible x, y, z, poids, pli du coude (0 tendu … 1 plié)
// pantins
const PCAP = 8;
const pUid = new Uint32Array(PCAP);
const pIdx = new Int32Array(PCAP);
const pMain = new Int8Array(PCAP); // main qui tient le fil (0-5)
const pEtat = new Uint8Array(PCAP); // 0 libre, 1 ronde, 2 lancé, 3 tiré
const pAng = new Float64Array(PCAP); // place sur la ronde (rad, relative)
const pT = new Float64Array(PCAP); // s dans l'état (lancé, tiré)
const pX0 = new Float64Array(PCAP);
const pZ0 = new Float64Array(PCAP);
const pX1 = new Float64Array(PCAP);
const pZ1 = new Float64Array(PCAP);
const pD = new Float64Array(PCAP); // durée de l'état
let nPup = 0; // places occupées (pantins tenus)
let mario = false; // le boss suivi est le Marionnettiste
let marioEntree = false; // l'arrivée en cours est la sienne
let attAVenir = 0; // mains de la série « attrape » encore à poser
let attBras = 0; // prochain bras de la série
let typeSuivant = 0; // prochain type de pantin
let cotePrec = 0; // côté de l'éventail précédent (alterne)
let modeleFinal = false; // assets/modeles/boss-final.glb posé
let matFinal = null; // matériau peint du corps
let lotFils = null; // rubans additifs (fils rouges)
let lotCables = null; // rubans opaques (câbles)
let lotOmbres = null; // rubans d'ombre au sol (fils et câbles)
let nOmb = 0;
let ombreMesh = null; // ombre au sol sous lui
let entreeVue = 0; // images où l'entrée a été dessinée (tests)
// compteurs (tests, inspect)
let mAttaches = 0;
let mCoupes = 0;
let mDetruits = 0;
let mLances = 0;
let mEventails = 0;
let mBalayages = 0;
let mAttrapes = 0;
let mRappels = 0;
let mImpacts = 0;
let mTouches = 0;
let mPasses = 0; // entrées abrégées (Passer)
let mMorts = 0; // Marionnettistes détruits dans la partie (purge.js : l'exploit)
const MP = mCorps.MP;

/** Construit les rubans et l'ombre (boss.init, une fois). */
function initMario() {
  const Fi = BOSS_MARIO.fils;
  lotFils = creerLot(ctx.scene, Fi.cap, { additif: true, couleur: Fi.couleur, nom: 'boss-fils', ordre: RENDER.decals.telegraph.order + 2 });
  lotCables = creerLot(ctx.scene, 4 * BOSS_MARIO.cables.segments, { additif: false, couleur: BOSS_MARIO.cables.couleur, nom: 'boss-cables' });
  // ombres des fils et des câbles (Femz, 29/11) : rubans sombres au sol, projetés le long du soleil peint
  lotOmbres = creerLot(ctx.scene, Fi.cap + 4 * BOSS_MARIO.cables.segments, { additif: false, ombre: true, couleur: 0x000000, nom: 'boss-fils-ombres', ordre: RENDER.decals.telegraph.order - 0.6 });
  const sd = WORLD.light.sunDir;
  SOLEIL[0] = sd[1] > 0.05 ? sd[0] / sd[1] : 0;
  SOLEIL[1] = sd[1] > 0.05 ? sd[2] / sd[1] : 0;
  const O = BOSS_MARIO.ombre;
  const g = new THREE.CircleGeometry(1, 40);
  g.rotateX(-Math.PI / 2);
  const m = new THREE.ShaderMaterial({
    uniforms: { uOp: { value: O.opacite }, uAn: { value: O.anneau }, uAnG: { value: O.anneauGain }, uRouge: { value: new THREE.Color(BOSS.telegraphColor) } },
    vertexShader: 'varying vec2 vP; void main() { vP = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }',
    fragmentShader:
      'uniform float uOp; uniform float uAn; uniform float uAnG; uniform vec3 uRouge; varying vec2 vP;' +
      'void main() { float d = length( vP ); float o = uOp * ( 1.0 - smoothstep( 0.35, 1.0, d ) );' +
      ' float r = uAnG * smoothstep( 1.0 - uAn, 1.0 - uAn * 0.4, d ) * ( 1.0 - smoothstep( 0.96, 1.0, d ) );' +
      ' gl_FragColor = vec4( uRouge * r, max( o, r * 0.8 ) ); }',
    transparent: true,
    depthWrite: false,
  });
  ombreMesh = new THREE.Mesh(g, m);
  ombreMesh.name = 'boss-ombre';
  ombreMesh.renderOrder = RENDER.decals.telegraph.order - 0.5;
  ombreMesh.visible = false;
  ombreMesh.matrixAutoUpdate = false;
  ctx.scene.add(ombreMesh);
}

/**
 * Modèle du Marionnettiste arrivé (main.poserModeles) : corps en pièces, matériau peint du boss (mêmes uniformes : flash,
 * lueur, fenêtre autour du héros) à l'atlas du modèle.
 */
export function setModeleFinal(d) {
  if (!d || modeleFinal) return;
  const type = ENEMIES.types[ENEMY.BOSS];
  matFinal = render.createLitMaterial({ glowColor: type.glowColor, profil: 'boss' });
  addReveal(matFinal);
  appliquerTexturesModele(matFinal, d.textures);
  mCorps.init({ scene: ctx.scene, materiau: matFinal, donnees: d });
  modeleFinal = true;
}

/** applyRank : règles du Marionnettiste (une fois par boss). */
function rangMario() {
  mario = finalB && BOSS_MARIO.actif && modeleFinal; // modèle absent : le boss final de C2b
  if (!mario) return;
  const A = BOSS_MARIO.attaques;
  for (let a = 1; a < NATK; a++) for (let p = 1; p <= 3; p++) allowed[a * 4 + p] = 0;
  for (let k = 0; k < ATK_M_CLES.length; k++) {
    const R = A[ATK_M_CLES[k]].recharge;
    for (let p = 1; p <= 3; p++) allowed[(ATK_ATTACHER + k) * 4 + p] = R[p - 1] > 0 ? 1 : 0;
  }
  MUT[BMUT.DRONES] = BOSS_MARIO.drones;
  droneCount = BOSS_MARIO.drones;
  beams = 0;
}

/** Oubli de tout (reset, prise en charge) ; les pantins encore en vie redeviennent des robots ordinaires. */
function resetMario() {
  for (let s = 0; s < PCAP; s++) {
    if (pEtat[s] === 0) continue;
    const i = idxPantin(s);
    if (i >= 0) {
      E.flags[i] &= ~EFLAG.PANTIN;
      E.leve[i] = 0;
    }
    pEtat[s] = 0;
  }
  nPup = 0;
  attAVenir = 0;
  BRAS_T.fill(0);
  MB[MB_CUT_OK] = 0;
  MB[MB_FILB_TOUCHE] = 0;
}

/** Index dans E du pantin de la place s (−1 s'il n'existe plus). */
function idxPantin(s) {
  let i = pIdx[s];
  if (i >= 0 && i < E.count && E.alive[i] === 1 && E.uid[i] === pUid[s]) return i;
  i = -1;
  for (let j = 0; j < E.count; j++) {
    if (E.alive[j] === 1 && E.uid[j] === pUid[s]) {
      i = j;
      break;
    }
  }
  pIdx[s] = i;
  return i;
}

function mainLibre() {
  let pris = 0;
  for (let s = 0; s < PCAP; s++) if (pEtat[s] !== 0) pris |= 1 << pMain[s];
  for (let z = 0; z < zCount; z++) if (zKind[z] === Z_ACCROCHE) pris |= 1 << (zLen[z] | 0);
  // l'ordre favorise les bras du bas (fils plus courts, mieux visibles)
  const ordre = [2, 5, 1, 4, 0, 3];
  for (let k = 0; k < 6; k++) if ((pris & (1 << ordre[k])) === 0) return ordre[k];
  return -1;
}

// ----- entrée en scène -----------------------------------------------------------------------------------------------
/** boss.spawn : l'arrivée du Marionnettiste (vague 30). La marque d'arrivée est son ombre, qui grandit pendant la descente. */
function spawnMario() {
  const N = BOSS_MARIO.entree;
  marioEntree = true;
  arrival = A_MARIO;
  T[T_ARR] = 0;
  MB[MB_ENT] = 0;
  MB[MB_ENT_TOTAL] = N.alarme + N.descente + N.tension;
  MB[MB_HOVER] = BOSS_MARIO.vol.hauteur[0];
  MB[MB_ENT_Y] = MB[MB_HOVER] + N.depart;
  BRAS_T.fill(0);
  for (let q = MB_TG; q <= MB_VZP; q++) MB[q] = 0;
  nArrivals++;
  nApparitions++;
  audio.play(SFX.BOSS_ALARM);
  for (let k = 0; k < surBossFinalApparu.length; k++) surBossFinalApparu[k](arrWave);
}

/** Un pas de l'entrée : alarme, descente amortie, fils qui se tendent ; « Passer » l'abrège. Puis le boss entre dans E. */
function entreeMario(dt) {
  const N = BOSS_MARIO.entree;
  const total = MB[MB_ENT_TOTAL];
  if (MB[MB_ENT] < total && ctx.input && (ctx.input.pressed(ACTION.SKIP) || ctx.input.pressed(ACTION.CONFIRM))) {
    MB[MB_ENT] = total;
    mPasses++;
  }
  const avant = MB[MB_ENT];
  MB[MB_ENT] += dt;
  const t = MB[MB_ENT];
  const tD = N.alarme;
  const tT = N.alarme + N.descente;
  if (t < tD) MB[MB_ENT_Y] = MB[MB_HOVER] + N.depart;
  else if (t < tT) {
    const u = (t - tD) / N.descente;
    const e = 1 - (1 - u) * (1 - u) * (1 - u);
    MB[MB_ENT_Y] = MB[MB_HOVER] + N.depart * (1 - e);
  } else MB[MB_ENT_Y] = MB[MB_HOVER];
  if (avant < tT && t >= tT) {
    camera.addTrauma(N.trauma, TRAUMA.BOSS); // les câbles se raidissent
    audio.play(SFX.BOSS_PHASE);
  }
  // bras : pendant la tension, les mains se lèvent (les fils descendent au sol)
  const ten = t > tT ? (t - tT) / N.tension : 0;
  for (let k = 0; k < 6; k++) {
    const o = k * 5;
    const a = T[T_ROT] + (k < 3 ? 1 : -1) * (0.9 + (k % 3) * 0.45);
    BRAS_T[o] = T[T_AX] + Math.sin(a) * 9;
    BRAS_T[o + 1] = MB[MB_HOVER] + 14;
    BRAS_T[o + 2] = T[T_AZ] + Math.cos(a) * 9;
    BRAS_T[o + 3] = ten > 1 ? 1 : ten;
    BRAS_T[o + 4] = 0.6;
  }
  // pendule : la descente freine (il se balance), les câbles se raidissent (secousse)
  pendule(dt, 0, 0);
  if (avant < tT && t >= tT) {
    MB[MB_TGV] += 0.9;
    MB[MB_JBV] -= 1.2;
  }
  if (t < total) return;
  // fin de l'entrée : dans E, comme l'arrivée des autres boss
  const i = enemies.spawn(ENEMY.BOSS, T[T_AX], T[T_AZ], bossPvC2(arrWave, run.level) * BOSS_MARIO.pvMul, bossDegatsC2(arrWave));
  if (i < 0) return; // E plein : nouvel essai à l'image suivante
  arrival = A_NONE;
  marioEntree = false;
  E.rot[i] = T[T_ROT];
  adopt(i, arrWave);
  nLandings++;
}

// ----- simulation ----------------------------------------------------------------------------------------------------
/** adopt : il est pris en charge en vol, à sa hauteur, première attaque après BOSS_MARIO.premiereAttaque s. */
function adoptMario(i) {
  resetMario();
  E.radius[i] = BOSS_MARIO.rayon; // emprise de sa taille (cible des armes, robots repoussés de son ombre)
  MB[MB_VIE] = 0;
  MB[MB_HPP] = E.hp[i];
  MB[MB_VXP] = 0;
  MB[MB_VZP] = 0;
  MB[MB_EKD] = 1;
  MB[MB_EKR] = 1;
  MB[MB_EKV] = 1;
  ekPlus = 0;
  MB[MB_HOVER] = BOSS_MARIO.vol.hauteur[0];
  E.cd[i] = BOSS_MARIO.premiereAttaque;
  E.state[i] = S_CHASE;
}

/** enterPhase : attaques en cours abandonnées (les pantins en vol retournent à la ronde) ; l'attaque neuve part vite. */
function phaseMario(to) {
  if (!mario) return;
  MB[MB_SPASME] = 1; // spasme des bras, secousse du pendule
  MB[MB_TGV] -= BOSS_MARIO.anim.phaseCoup;
  MB[MB_RLV] += BOSS_MARIO.anim.phaseCoup * 0.6;
  for (let s = 0; s < PCAP; s++) if (pEtat[s] === 2 || pEtat[s] === 3) pEtat[s] = 1;
  attAVenir = 0;
  const n = BOSS_MARIO.nouvelleApres;
  if (to === 2) {
    atkCd[ATK_BALAYAGE] = n;
    atkCd[ATK_LANCER] = n + 2;
  } else if (to === 3) {
    atkCd[ATK_ATTRAPE] = n;
    atkCd[ATK_RAPPEL] = n + 3;
  }
}

/** clearHazards : rien en cours ; les pantins restent tenus (en ronde). */
function clearMario() {
  for (let s = 0; s < PCAP; s++) if (pEtat[s] === 2 || pEtat[s] === 3) pEtat[s] = 1;
  attAVenir = 0;
  MB[MB_FILB_TOUCHE] = 0;
}

function finAtkMario(i) {
  curAttack = ATK_NONE;
  if (i >= 0) {
    E.cd[i] = BOSS_MARIO.pause[phase - 1] / MB[MB_EKR];
    if (E.state[i] === S_CAST) E.state[i] = S_CHASE;
  }
}

function okMario(a) {
  return allowed[a * 4 + phase] === 1 && atkCd[a] <= 0;
}

function rechargeMario(a) {
  atkCd[a] = BOSS_MARIO.attaques[ATK_M_CLES[a - ATK_ATTACHER]].recharge[phase - 1] / MB[MB_EKR];
}

/** IA du Marionnettiste (à la place de updateBoss) : phases, vol, choix des attaques, pantins, fils coupés. */
function updateMario(i, dt) {
  const V = BOSS_MARIO.vol;
  for (let k = 1; k < NATK; k++) {
    if (atkCd[k] > 0) {
      const c = atkCd[k] - dt;
      atkCd[k] = c > 0 ? c : 0;
    }
  }
  // escalade (aucun plafond) : phases aussi par le temps, puis dégâts, cadence, vitesse, nombre
  const Es = BOSS_MARIO.escalade;
  MB[MB_VIE] += dt;
  const mn = MB[MB_VIE] / 60;
  MB[MB_EKD] = 1 + Es.degatsParMinute * mn;
  MB[MB_EKR] = 1 + Es.cadenceParMinute * mn;
  MB[MB_EKV] = 1 + Es.vitesseParMinute * mn;
  ekPlus = Math.floor(MB[MB_VIE] / Es.plusTous) | 0;
  const en = MUT[BMUT.ENRAGE_AT];
  if (phase < 3 && ((en > 0 && E.hp[i] <= en * E.maxHp[i]) || MB[MB_VIE] >= Es.phasesTemps[1])) enterPhase(i, 3);
  else if (phase === 1 && (E.hp[i] <= C2B[C_P2AT] * E.maxHp[i] || MB[MB_VIE] >= Es.phasesTemps[0])) enterPhase(i, 2);
  // hauteur de vol : la phase 3 le fait descendre
  const hv = V.hauteur[phase - 1];
  const dh = hv - MB[MB_HOVER];
  const pas = V.descente * dt;
  MB[MB_HOVER] += dh > pas ? pas : dh < -pas ? -pas : dh;
  if (attAVenir > 0) attrapeStep(i, dt);

  const x = E.x[i];
  const z = E.z[i];
  const dx = P.x - x;
  const dz = P.z - z;
  const d = Math.sqrt(dx * dx + dz * dz);
  const lim = WORLD.half - BOSS.radius;

  // choix d'une attaque
  if (E.state[i] === S_CHASE && curAttack === ATK_NONE && E.cd[i] <= 0 && P.alive) {
    const O = BOSS_MARIO.ordre;
    for (let k = 0; k < O.length; k++) {
      const a = ATK_ATTACHER + ATK_M_CLES.indexOf(O[k]);
      if (!okMario(a)) continue;
      if (startMario(i, a, d)) break;
    }
  }

  // déplacement : il garde sa distance au héros (sauf pendant un tir), tourné vers lui
  let nx = x;
  let nz = z;
  let rot = E.rot[i];
  if (E.state[i] === S_STUN) {
    const stun = BOSS.phaseChange.stunSeconds;
    const u = stun > 0 ? 1 - E.timer[i] / stun : 1;
    if (flashDue && u >= BOSS.phaseChange.igniteAt) {
      flashDue = false;
      ignited = true;
      T[T_FLASH] = 1;
    }
    if (E.timer[i] <= 0) {
      flashDue = false;
      ignited = true;
      E.state[i] = S_CHASE;
      E.cd[i] = BOSS.phaseChange.resumeDelay;
    }
  } else if (E.state[i] !== S_CAST && d > 0.05) {
    // place voulue : à `distance` m du héros, sur le côté de l'écran où il est (axe gauche-droite de la caméra)
    const v = V.vitesse[phase - 1] * MB[MB_EKV] * E.slow[i];
    let ux = -dx / d;
    let uz = -dz / d;
    const lat = ux * view.rightX + uz * view.rightZ;
    const sg = lat >= 0 ? 1 : -1;
    ux += sg * V.cote * view.rightX;
    uz += sg * V.cote * view.rightZ;
    const ul = Math.sqrt(ux * ux + uz * uz);
    const tx = P.x + (ux / ul) * V.distance[phase - 1];
    const tz = P.z + (uz / ul) * V.distance[phase - 1];
    const ex = tx - x;
    const ez = tz - z;
    const el = Math.sqrt(ex * ex + ez * ez);
    let step = v * dt;
    if (step > el) step = el;
    if (el > 1e-4) {
      nx = x + (ex / el) * step;
      nz = z + (ez / el) * step;
    }
  } else if (E.state[i] === S_CAST && E.timer[i] <= 0 && curAttack === ATK_NONE) E.state[i] = S_CHASE;
  if (d > 0.05) {
    let diff = Math.atan2(dx, dz) - rot;
    diff -= Math.round(diff / TWO_PI) * TWO_PI;
    const mx = V.virage * dt;
    rot += diff > mx ? mx : diff < -mx ? -mx : diff;
  }
  nx = nx > lim ? lim : nx < -lim ? -lim : nx;
  nz = nz > lim ? lim : nz < -lim ? -lim : nz;
  E.x[i] = nx;
  E.z[i] = nz;
  E.vx[i] = (nx - x) / dt;
  E.vz[i] = (nz - z) / dt;
  E.rot[i] = rot;
  E.glow[i] += ((ignited ? (phase === 3 ? BOSS.enrage.glow : BOSS.phase2.glow) : 0) - E.glow[i]) * (1 - Math.exp(-BOSS.anim.glowRate * dt));
  T[T_ROT] = rot;
  // bras : les poids des gestes finis retombent
  for (let k = 0; k < 6; k++) {
    const o = k * 5 + 3;
    if (BRAS_T[o] > 0 && !brasOccupe(k)) BRAS_T[o] = BRAS_T[o] > dt * 2.5 ? BRAS_T[o] - dt * 2.5 : 0;
  }
  // pendule : accélération (repère du boss), recul aux coups reçus
  const ax = (E.vx[i] - MB[MB_VXP]) / dt;
  const az = (E.vz[i] - MB[MB_VZP]) / dt;
  MB[MB_VXP] = E.vx[i];
  MB[MB_VZP] = E.vz[i];
  const sr = Math.sin(rot);
  const cr = Math.cos(rot);
  const perte = MB[MB_HPP] > 0 ? MB[MB_HPP] - E.hp[i] : 0;
  MB[MB_HPP] = E.hp[i];
  if (perte > 0) {
    const im = (perte / E.maxHp[i]) * BOSS_MARIO.anim.recul;
    MB[MB_TGV] -= im > BOSS_MARIO.anim.reculMax ? BOSS_MARIO.anim.reculMax : im;
  }
  pendule(dt, ax * sr + az * cr, ax * cr - az * sr);
  pantinsStep(i, dt);
  coupeFils(i);
}

/** Le bras k sert-il une attaque en cours ? (zone qui le nomme, ou pantin lancé / tiré qu'il tient) */
function brasOccupe(k) {
  for (let z = 0; z < zCount; z++) {
    const kd = zKind[z];
    if ((kd === Z_BRAS || kd === Z_MAIN || kd === Z_ACCROCHE) && (zLen[z] | 0) === k) return true;
    if ((kd === Z_FILB_A || kd === Z_FILB) && (k === 2 || k === 5)) return true;
  }
  for (let s = 0; s < PCAP; s++) if ((pEtat[s] === 2 || pEtat[s] === 3) && pMain[s] === k) return true;
  return false;
}

/**
 * Pendule (temps de jeu, sans à-coups) : tangage et roulis ressorts amortis vers une cible tirée de l'accélération (avant,
 * latérale) ; jambes en balancier qui suivent le corps avec retard ; spasme qui s'éteint.
 */
function pendule(dt, af, al) {
  const A = BOSS_MARIO.anim;
  const h = dt > 0.05 ? 0.05 : dt;
  MB[MB_TGV] += (A.raideur * (af * A.inertie - MB[MB_TG]) - A.amorti * MB[MB_TGV]) * h;
  MB[MB_TG] += MB[MB_TGV] * h;
  MB[MB_RLV] += (A.raideur * (-al * A.inertie - MB[MB_RL]) - A.amorti * MB[MB_RLV]) * h;
  MB[MB_RL] += MB[MB_RLV] * h;
  MB[MB_JBV] += (A.raideurJambes * (-MB[MB_TG] * A.jambes - MB[MB_JB]) - A.amortiJambes * MB[MB_JBV]) * h;
  MB[MB_JB] += MB[MB_JBV] * h;
  MB[MB_JLV] += (A.raideurJambes * (-MB[MB_RL] * A.jambes - MB[MB_JL]) - A.amortiJambes * MB[MB_JLV]) * h;
  MB[MB_JL] += MB[MB_JLV] * h;
  const lim = A.angleMax;
  if (MB[MB_TG] > lim) MB[MB_TG] = lim;
  else if (MB[MB_TG] < -lim) MB[MB_TG] = -lim;
  if (MB[MB_RL] > lim) MB[MB_RL] = lim;
  else if (MB[MB_RL] < -lim) MB[MB_RL] = -lim;
  MB[MB_SPASME] = MB[MB_SPASME] > h * A.spasmeBaisse ? MB[MB_SPASME] - h * A.spasmeBaisse : 0;
}

/** Pli du coude du bras k (0 tendu … 1 plié) pour une zone qui frappe : ARMÉ pendant l'annonce, DÉTENTE juste avant l'impact. */
function plier(k, u) {
  const d = BOSS_MARIO.anim.detente;
  BRAS_T[k * 5 + 4] = u < 1 - d ? 0.35 + 0.65 * (u / (1 - d)) : (1 - u) / d;
}

function viser(k, x, y, z, w) {
  const o = k * 5;
  BRAS_T[o] = x;
  BRAS_T[o + 1] = y;
  BRAS_T[o + 2] = z;
  if (w > BRAS_T[o + 3]) BRAS_T[o + 3] = w;
}

/** Lance l'attaque a si ses conditions tiennent ; vrai si lancée. */
function startMario(i, a, d) {
  const A = BOSS_MARIO.attaques;
  const lim = WORLD.half - 1;
  if (a === ATK_ATTACHER) {
    const Pa = BOSS_MARIO.pantins;
    let libres = Pa.max[phase - 1] + ekPlus - nPup;
    for (let z = 0; z < zCount; z++) if (zKind[z] === Z_ACCROCHE) libres--;
    let n = A.attacher.nombre < libres ? A.attacher.nombre : libres;
    if (n <= 0 || E.aliveCount >= WAVES.maxAlive) return false;
    const a0 = rand() * TWO_PI;
    let made = 0;
    for (let k = 0; k < n; k++) {
      const h = mainLibre();
      if (h < 0) break;
      const ang = a0 + (k / n) * TWO_PI;
      let x = E.x[i] + Math.sin(ang) * Pa.ronde.rayon;
      let z = E.z[i] + Math.cos(ang) * Pa.ronde.rayon;
      x = x > lim ? lim : x < -lim ? -lim : x;
      z = z > lim ? lim : z < -lim ? -lim : z;
      const zk = addZone(Z_ACCROCHE, x, z, A.attacher.rayon, A.attacher.annonce, 0);
      if (zk < 0) break;
      zLen[zk] = h;
      zRot[zk] = ang - T[T_CLOCK] * Pa.ronde.vitesse; // place relative sur la ronde
      made++;
    }
    if (made === 0) return false;
    curAttack = ATK_ATTACHER;
    rechargeMario(a);
    E.state[i] = S_CAST;
    E.timer[i] = A.attacher.annonce;
    audio.play(SFX.BOSS_ANNONCE_INVOCATION);
    return true;
  }
  if (a === ATK_EVENTAIL) {
    const Ev = A.eventail;
    if (d > Ev.distMax * MB[MB_EKV] || d < 1e-3) return false;
    // côté du héros (repère du boss : x = sa gauche) ; à égalité, il alterne
    const lat = (P.x - E.x[i]) * Math.cos(E.rot[i]) - (P.z - E.z[i]) * Math.sin(E.rot[i]);
    const cote = lat > 0.5 ? 0 : lat < -0.5 ? 1 : 1 - cotePrec;
    cotePrec = cote;
    const th = Math.atan2(P.x - E.x[i], P.z - E.z[i]);
    // escalade : la portée grandit avec le temps — au-delà, les cercles tombent SUR le héros (fuir loin ne suffit plus)
    const portee = Ev.distance * MB[MB_EKV];
    let dist = d < portee ? d : portee;
    if (dist < BODY_R + Ev.rayon) dist = BODY_R + Ev.rayon;
    const ann = Ev.annonce[phase - 1];
    const dmg = Ev.degats * E.mul[i] * MB[MB_EKD];
    const nc = Ev.cercles + ekPlus;
    let made = 0;
    for (let k = 0; k < nc; k++) {
      const off = (k - (nc - 1) * 0.5) * Ev.ecartDeg * RAD;
      let x = E.x[i] + Math.sin(th + off) * dist;
      let z = E.z[i] + Math.cos(th + off) * dist;
      x = x > lim ? lim : x < -lim ? -lim : x;
      z = z > lim ? lim : z < -lim ? -lim : z;
      const zk = addZone(Z_BRAS, x, z, Ev.rayon, ann + k * Ev.ecart, dmg);
      if (zk < 0) break;
      zLen[zk] = cote * 3 + (k % 3);
      made++;
    }
    if (made === 0) return false;
    curAttack = ATK_EVENTAIL;
    rechargeMario(a);
    E.state[i] = S_CAST;
    E.timer[i] = ann + nc * Ev.ecart;
    mEventails++;
    audio.play(SFX.BOSS_TELEGRAPH);
    return true;
  }
  if (a === ATK_BALAYAGE) {
    const B = A.balayage;
    if (d > B.distMax * MB[MB_EKV]) return false;
    const zk = addZone(Z_FILB_A, E.x[i], E.z[i], B.largeur * 0.5, B.annonce, B.degats * E.mul[i] * MB[MB_EKD]);
    if (zk < 0) return false;
    const dir = rand() < 0.5 ? 1 : -1;
    MB[MB_FILB_DIR] = dir;
    MB[MB_FILB_TOUCHE] = 0;
    zRot[zk] = Math.atan2(P.x - E.x[i], P.z - E.z[i]) - dir * B.arcDeg * RAD * 0.5;
    zLen[zk] = B.longueur * MB[MB_EKV]; // le fil s'allonge avec l'escalade
    curAttack = ATK_BALAYAGE;
    rechargeMario(a);
    E.state[i] = S_CAST;
    E.timer[i] = B.annonce + B.duree;
    mBalayages++;
    audio.play(SFX.BOSS_ANNONCE_BALAYAGE);
    return true;
  }
  if (a === ATK_LANCER) {
    const L = A.lancer;
    // le pantin en ronde le plus proche du héros
    let best = -1;
    let bd = 1e9;
    for (let s = 0; s < PCAP; s++) {
      if (pEtat[s] !== 1) continue;
      const j = idxPantin(s);
      if (j < 0) continue;
      const qx = E.x[j] - P.x;
      const qz = E.z[j] - P.z;
      const q = qx * qx + qz * qz;
      if (q < bd) {
        bd = q;
        best = s;
      }
    }
    if (best < 0) return false;
    const j = pIdx[best];
    const x = P.x > lim ? lim : P.x < -lim ? -lim : P.x;
    const z = P.z > lim ? lim : P.z < -lim ? -lim : P.z;
    const zk = addZone(Z_LANCER, x, z, L.rayon, L.annonce, L.degats * E.mul[i] * MB[MB_EKD]);
    if (zk < 0) return false;
    zLen[zk] = best;
    pEtat[best] = 2;
    pT[best] = 0;
    pD[best] = L.annonce;
    pX0[best] = E.x[j];
    pZ0[best] = E.z[j];
    pX1[best] = x;
    pZ1[best] = z;
    curAttack = ATK_LANCER;
    rechargeMario(a);
    E.state[i] = S_CAST;
    E.timer[i] = L.montee;
    mLances++;
    audio.play(SFX.BOSS_ANNONCE_OBUS);
    return true;
  }
  if (a === ATK_ATTRAPE) {
    attAVenir = A.attrape.mains + ekPlus;
    MB[MB_ATT_T] = 0;
    curAttack = ATK_ATTRAPE;
    rechargeMario(a);
    E.state[i] = S_CAST;
    E.timer[i] = A.attrape.ecart * attAVenir;
    mAttrapes++;
    audio.play(SFX.BOSS_ANNONCE_RUEE);
    return true;
  }
  if (a === ATK_RAPPEL) {
    const R = A.rappel;
    let made = 0;
    for (let s = 0; s < PCAP; s++) {
      if (pEtat[s] !== 1) continue;
      const j = idxPantin(s);
      if (j < 0) continue;
      const qx = E.x[i] - E.x[j];
      const qz = E.z[i] - E.z[j];
      const q = Math.sqrt(qx * qx + qz * qz);
      if (q < BODY_R + 1) continue;
      const zk = addZone(Z_RAPPEL_A, E.x[j], E.z[j], R.largeur * 0.5, R.annonce, R.degats * E.mul[i] * MB[MB_EKD]);
      if (zk < 0) break;
      zRot[zk] = Math.atan2(qx, qz);
      zLen[zk] = q - BODY_R;
      zTic[zk] = s;
      pEtat[s] = 3;
      pT[s] = 0;
      pD[s] = R.annonce + R.duree;
      pX0[s] = E.x[j];
      pZ0[s] = E.z[j];
      pX1[s] = E.x[j] + (qx / q) * (q - BODY_R);
      pZ1[s] = E.z[j] + (qz / q) * (q - BODY_R);
      made++;
    }
    if (made === 0) return false;
    curAttack = ATK_RAPPEL;
    rechargeMario(a);
    E.state[i] = S_CAST;
    E.timer[i] = R.annonce + R.duree;
    mRappels++;
    audio.play(SFX.BOSS_ANNONCE_RUEE);
    return true;
  }
  return false;
}

/** Série « attrape » : à l'échéance, un cercle là où est le héros, et un bras qui s'y lève. */
function attrapeStep(i, dt) {
  const At = BOSS_MARIO.attaques.attrape;
  MB[MB_ATT_T] -= dt;
  if (MB[MB_ATT_T] > 0) return;
  MB[MB_ATT_T] += At.ecart;
  attAVenir--;
  const lim = WORLD.half - 1;
  const x = P.x > lim ? lim : P.x < -lim ? -lim : P.x;
  const z = P.z > lim ? lim : P.z < -lim ? -lim : P.z;
  // bras du côté du héros, du bas vers le haut
  const lat = (x - E.x[i]) * Math.cos(E.rot[i]) - (z - E.z[i]) * Math.sin(E.rot[i]);
  const k = (lat > 0 ? 0 : 3) + 2 - (attBras++ % 3);
  if (P.alive) {
    const zk = addZone(Z_MAIN, x, z, At.rayon * MB[MB_EKV], At.annonce, At.degats * E.mul[i] * MB[MB_EKD]); // cercles plus larges avec l'escalade
    if (zk >= 0) {
      zLen[zk] = k;
      audio.play(SFX.BOSS_TELEGRAPH);
    }
  }
  if (attAVenir <= 0 && curAttack === ATK_ATTRAPE && !zoneMarioDe(Z_MAIN)) finAtkMario(E.bossIndex);
}

function zoneMarioDe(kind) {
  for (let z = 0; z < zCount; z++) if (zKind[z] === kind) return true;
  return false;
}

/** updateZones : zones du Marionnettiste (vrai si traitée). Parcours descendant : removeZone échange avec la dernière. */
function zoneMario(k, dt) {
  const kind = zKind[k];
  if (kind < Z_ACCROCHE || kind > Z_RAPPEL) return false;
  const i = E.bossIndex;
  const A = BOSS_MARIO.attaques;
  // bras qui suivent leur zone (lever pendant l'annonce, abattu à l'impact)
  if ((kind === Z_BRAS || kind === Z_MAIN || kind === Z_ACCROCHE) && zD[k] > 0) {
    const u = 1 - zT[k] / zD[k];
    const haut = kind === Z_ACCROCHE ? 3 : 8 * (1 - u * u * u);
    viser(zLen[k] | 0, zX[k], haut, zZ[k], 1);
    if (kind === Z_ACCROCHE) BRAS_T[(zLen[k] | 0) * 5 + 4] = 0.2;
    else plier(zLen[k] | 0, u);
  }
  if (kind === Z_FILB) {
    filBalaie(k, dt);
    return true;
  }
  if (kind === Z_RAPPEL) {
    rappelStep(k, dt);
    return true;
  }
  const t = zT[k] - dt;
  if (t > 0) {
    zT[k] = t;
    return true;
  }
  zT[k] = 0;
  if (kind === Z_FILB_A) {
    zKind[k] = Z_FILB;
    zT[k] = A.balayage.duree;
    zD[k] = A.balayage.duree;
    noteAnnonce(ATK_BALAYAGE, A.balayage.annonce);
    audio.play(SFX.BOSS_LASER, zX[k], zZ[k]);
    return true;
  }
  if (kind === Z_RAPPEL_A) {
    zKind[k] = Z_RAPPEL;
    noteAnnonce(ATK_RAPPEL, zD[k]);
    zT[k] = A.rappel.duree;
    zD[k] = A.rappel.duree;
    audio.play(SFX.BOSS_SLAM, zX[k], zZ[k]);
    return true;
  }
  const x = zX[k];
  const z = zZ[k];
  const r = zR[k];
  const v = zV[k];
  const ref = zLen[k] | 0;
  const duree = zD[k];
  const ang = zRot[k];
  removeZone(k);
  if (kind === Z_ACCROCHE) {
    accrocher(x, z, ref, ang);
    if (!zoneMarioDe(Z_ACCROCHE) && curAttack === ATK_ATTACHER) finAtkMario(i);
    return true;
  }
  const M = BOSS.attacks.slam;
  nStrikes++;
  mImpacts++;
  if (kind === Z_BRAS) {
    noteAnnonce(ATK_EVENTAIL, duree);
    damage.explode(x, z, r, 0, v, DMG_SRC.BOSS, DMG.NONE, FXK.BOSS_SLAM, M.trauma * 0.6, M.punch * 0.5, 0, -1, CAUSE.BOSS_BRAS);
    audio.play(SFX.BOSS_SLAM, x, z);
    viser(ref, x, 0, z, 1);
    BRAS_T[ref * 5 + 4] = 0;
    if (!zoneMarioDe(Z_BRAS) && curAttack === ATK_EVENTAIL) finAtkMario(i);
  } else if (kind === Z_MAIN) {
    noteAnnonce(ATK_ATTRAPE, duree);
    damage.explode(x, z, r, 0, v, DMG_SRC.BOSS, DMG.NONE, FXK.BOSS_SLAM, M.trauma * 0.5, M.punch * 0.4, 0, -1, CAUSE.BOSS_MAIN);
    audio.play(SFX.BOSS_SLAM, x, z);
    viser(ref, x, 0, z, 1);
    BRAS_T[ref * 5 + 4] = 0;
    if (attAVenir <= 0 && !zoneMarioDe(Z_MAIN) && curAttack === ATK_ATTRAPE) finAtkMario(i);
  } else if (kind === Z_LANCER) {
    noteAnnonce(ATK_LANCER, duree);
    damage.explode(x, z, r, 0, v, DMG_SRC.BOSS, DMG.NONE, FXK.BOSS_SLAM, M.trauma * 0.6, M.punch * 0.5, 0, -1, CAUSE.BOSS_PANTIN);
    audio.play(SFX.BOSS_SLAM, x, z);
    // le pantin se brise à l'impact
    const s = ref;
    if (pEtat[s] === 2) {
      const j = idxPantin(s);
      if (j >= 0) {
        E.x[j] = x;
        E.z[j] = z;
        E.leve[j] = 0;
        damage.killEnemy(j, DMG.NO_LOOT);
      }
      pEtat[s] = 0;
      nPup--;
    }
    if (curAttack === ATK_LANCER) finAtkMario(i);
  }
  return true;
}

/** Plus courte annonce vue à l'impact, par attaque (tests : « annoncée avant de frapper »). */
function noteAnnonce(a, duree) {
  const o = MB_LANCER_MIN + (a - ATK_ATTACHER);
  if (MB[o] === 0 || duree < MB[o]) MB[o] = duree;
}

/** Un robot du jeu (types de pantins.types, à tour de rôle) au bout du fil de la main h, au point (x, z), place ang sur la ronde. */
function accrocher(x, z, h, ang) {
  const Pa = BOSS_MARIO.pantins;
  if (E.aliveCount >= WAVES.maxAlive) return;
  let s = -1;
  for (let q = 0; q < PCAP; q++) {
    if (pEtat[q] === 0) {
      s = q;
      break;
    }
  }
  if (s < 0) return;
  const w = run.wave > 1 ? run.wave : 1;
  const ty = Pa.types[typeSuivant % Pa.types.length];
  typeSuivant++;
  const j = enemies.spawn(ty, x, z, invocPvC2(w) * Pa.pvMul, invocDegatsC2(w));
  if (j < 0) return;
  E.flags[j] = EFLAG.PANTIN | EFLAG.NO_LOOT;
  E.leve[j] = Pa.leve;
  pUid[s] = E.uid[j];
  pIdx[s] = j;
  pMain[s] = h;
  pEtat[s] = 1;
  pAng[s] = ang;
  nPup++;
  mAttaches++;
  nSummoned++;
  fx.spawnRing(x, z, 1.4, BOSS_MARIO.fils.couleur);
}

/** Fil qui balaie : l'angle avance sur l'arc ; le héros est touché si le fil passe sur lui pendant ce pas (une fois). */
function filBalaie(k, dt) {
  const B = BOSS_MARIO.attaques.balayage;
  const before = zT[k];
  let left = before - dt;
  if (left < 0) left = 0;
  zT[k] = left;
  const arc = B.arcDeg * RAD;
  const dir = MB[MB_FILB_DIR];
  if (P.alive && MB[MB_FILB_TOUCHE] === 0) {
    const dx = P.x - zX[k];
    const dz = P.z - zZ[k];
    const d = Math.sqrt(dx * dx + dz * dz);
    if (d <= zLen[k] + P.rayonDegats && d > BODY_R * 0.5) {
      const o0 = (1 - before / zD[k]) * arc;
      const o1 = (1 - left / zD[k]) * arc;
      const reach = zR[k] + P.rayonDegats;
      const margin = d > reach ? Math.asin(reach / d) : Math.PI;
      let rel = (Math.atan2(dx, dz) - zRot[k]) * dir;
      rel -= Math.round((rel - arc * 0.5) / TWO_PI) * TWO_PI;
      if (rel >= o0 - margin && rel <= o1 + margin && damage.hitPlayer(zV[k], HURT.BOSS, zX[k], zZ[k], CAUSE.BOSS_FIL) > 0) {
        MB[MB_FILB_TOUCHE] = 1;
        mTouches++;
      }
    }
  }
  const a = zRot[k] + dir * arc * (1 - left / zD[k]);
  const ex = zX[k] + Math.sin(a) * zLen[k];
  const ez = zZ[k] + Math.cos(a) * zLen[k];
  viser(2, ex, 0, ez, 1);
  viser(5, ex, 0, ez, 1);
  if (left <= 0) {
    removeZone(k);
    if (curAttack === ATK_BALAYAGE) finAtkMario(E.bossIndex);
  }
}

/** Pantin tiré vers lui : la zone dure le temps du trajet ; le héros sur la ligne parcourue est touché (une fois). */
function rappelStep(k, dt) {
  const s = zTic[k] | 0;
  let left = zT[k] - dt;
  if (left < 0) left = 0;
  zT[k] = left;
  const j = pEtat[s] === 3 ? idxPantin(s) : -1;
  if (j >= 0 && zV[k] > 0 && P.alive) {
    // segment parcouru par le pantin : de sa place à l'image d'avant à sa place maintenant (pantinsStep l'avance)
    const ux = Math.sin(zRot[k]);
    const uz = Math.cos(zRot[k]);
    const dx = P.x - zX[k];
    const dz = P.z - zZ[k];
    const along = dx * ux + dz * uz;
    const lat = dx * uz - dz * ux;
    const u = 1 - left / zD[k];
    const reach = zR[k] + P.rayonDegats;
    if (along > -reach && along <= zLen[k] * u + reach && lat * lat <= reach * reach) {
      if (damage.hitPlayer(zV[k], HURT.BOSS, E.x[j], E.z[j], CAUSE.BOSS_PANTIN) > 0) {
        zV[k] = 0;
        mTouches++;
      }
    }
  }
  if (left <= 0) {
    removeZone(k);
    if (pEtat[s] === 3) pEtat[s] = 1;
    if (!zoneMarioDe(Z_RAPPEL) && !zoneMarioDe(Z_RAPPEL_A) && curAttack === ATK_RAPPEL) finAtkMario(E.bossIndex);
  }
}

/** Les pantins : ronde autour de lui, vol des lancés, trajet des tirés ; un pantin détruit libère sa place. */
function pantinsStep(i, dt) {
  const Pa = BOSS_MARIO.pantins;
  const kf = 1 - Math.exp(-Pa.ronde.suivi * dt);
  const c = T[T_CLOCK];
  for (let s = 0; s < PCAP; s++) {
    if (pEtat[s] === 0) continue;
    const j = idxPantin(s);
    if (j < 0) {
      // détruit par les armes : le fil se rompt
      if (pEtat[s] === 2) {
        for (let z = zCount - 1; z >= 0; z--) if (zKind[z] === Z_LANCER && (zLen[z] | 0) === s) removeZone(z);
        if (curAttack === ATK_LANCER) finAtkMario(i);
      }
      pEtat[s] = 0;
      nPup--;
      mDetruits++;
      continue;
    }
    const x0 = E.x[j];
    const z0 = E.z[j];
    let x = x0;
    let z = z0;
    if (pEtat[s] === 1) {
      const a = pAng[s] + c * Pa.ronde.vitesse;
      x += (E.x[i] + Math.sin(a) * Pa.ronde.rayon - x) * kf;
      z += (E.z[i] + Math.cos(a) * Pa.ronde.rayon - z) * kf;
      E.leve[j] = Pa.leve + Pa.bercement * Math.sin(c * 2.1 + s * 1.7);
    } else if (pEtat[s] === 2) {
      const L = BOSS_MARIO.attaques.lancer;
      pT[s] += dt;
      const t = pT[s];
      if (t < L.montee) {
        E.leve[j] = Pa.leve + (L.hauteur * 0.6) * (t / L.montee);
      } else {
        const u = (t - L.montee) / (pD[s] - L.montee);
        const v = u > 1 ? 1 : u;
        x = pX0[s] + (pX1[s] - pX0[s]) * v;
        z = pZ0[s] + (pZ1[s] - pZ0[s]) * v;
        E.leve[j] = L.hauteur * 0.6 * (1 - v) + 4 * L.hauteur * v * (1 - v) + Pa.leve * (1 - v);
      }
    } else if (pEtat[s] === 3) {
      const R = BOSS_MARIO.attaques.rappel;
      pT[s] += dt;
      const u = (pT[s] - R.annonce) / R.duree;
      if (u > 0) {
        const v = u > 1 ? 1 : u;
        x = pX0[s] + (pX1[s] - pX0[s]) * v * v;
        z = pZ0[s] + (pZ1[s] - pZ0[s]) * v * v;
      }
      E.leve[j] = Pa.leve * 0.5;
      viser(pMain[s], E.x[i] + (E.x[i] - x) * 0.3, MB[MB_HOVER] + 9, E.z[i] + (E.z[i] - z) * 0.3, 1);
    }
    const lim = WORLD.half - 0.5;
    x = x > lim ? lim : x < -lim ? -lim : x;
    z = z > lim ? lim : z < -lim ? -lim : z;
    E.x[j] = x;
    E.z[j] = z;
    E.vx[j] = (x - x0) / dt;
    E.vz[j] = (z - z0) / dt;
    E.rot[j] = Math.atan2(P.x - x, P.z - z);
  }
}

/**
 * Fils coupés : le héros (en dash si pantins.coupe.dashSeul) passe sur la projection au sol d'un fil (du pantin au point sous
 * la main qui le tient) — segment parcouru depuis l'image d'avant, ou à moins de coupe.portee. Le pantin s'effondre (détruit,
 * sans butin) et le Marionnettiste perd coupe.perte de ses PV max (jamais le dernier : ses PV restent ≥ 1).
 */
function coupeFils(i) {
  const C = BOSS_MARIO.pantins.coupe;
  const px = P.x;
  const pz = P.z;
  const ok = MB[MB_CUT_OK] === 1 && P.alive && (!C.dashSeul || P.dashT > 0);
  const qx = MB[MB_PX];
  const qz = MB[MB_PZ];
  MB[MB_PX] = px;
  MB[MB_PZ] = pz;
  MB[MB_CUT_OK] = 1;
  if (!ok || !mCorps.estPret()) return;
  const M = mCorps.MAINS;
  for (let s = 0; s < PCAP; s++) {
    if (pEtat[s] !== 1 && pEtat[s] !== 3) continue;
    const j = idxPantin(s);
    if (j < 0) continue;
    const ax = E.x[j];
    const az = E.z[j];
    const bx = M[pMain[s] * 3];
    const bz = M[pMain[s] * 3 + 2];
    if (!coupe2D(qx, qz, px, pz, ax, az, bx, bz, C.portee + P.radius)) continue;
    mCoupes++;
    fx.spawnRing(ax, az, 1.6, BOSS_MARIO.fils.couleur);
    audio.play(SFX.BOSS_SLAM, ax, az);
    damage.killEnemy(j, DMG.NO_LOOT);
    pEtat[s] = 0;
    nPup--;
    const perte = C.perte * E.maxHp[i];
    E.hp[i] = E.hp[i] - perte > 1 ? E.hp[i] - perte : 1;
    E.flash[i] = 1;
  }
}

const C2D = new Float64Array(8);
/** Le trajet (q → p) du héros croise-t-il le segment (a, b), ou p est-il à moins de r de lui ? (plan du sol) */
function coupe2D(qx, qz, px, pz, ax, az, bx, bz, r) {
  C2D[0] = bx - ax;
  C2D[1] = bz - az;
  const l2 = C2D[0] * C2D[0] + C2D[1] * C2D[1];
  let t = l2 > 1e-9 ? ((px - ax) * C2D[0] + (pz - az) * C2D[1]) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const ex = ax + C2D[0] * t - px;
  const ez = az + C2D[1] * t - pz;
  if (ex * ex + ez * ez <= r * r) return true;
  // intersection de segments
  const rx = px - qx;
  const rz = pz - qz;
  const den = rx * C2D[1] - rz * C2D[0];
  if (den > -1e-9 && den < 1e-9) return false;
  const u = ((ax - qx) * C2D[1] - (az - qz) * C2D[0]) / den;
  const v = ((ax - qx) * rz - (az - qz) * rx) / den;
  return u >= 0 && u <= 1 && v >= 0 && v <= 1;
}

// ----- dessin --------------------------------------------------------------------------------------------------------
const FW = new Float64Array(8); // fil en cours : a (xyz), b (xyz), phase de l'ondulation, amplitude
let nFil = 0;
let nCab = 0;

/** Ombre au sol du segment qui vient d'être écrit dans SF (extrémités projetées le long du soleil), largeur × k. */
function ombreF(k) {
  const O = BOSS_MARIO.ombreFils;
  if (nOmb >= lotOmbres.cap || (SF[1] > O.hautMax && SF[4] > O.hautMax)) return;
  const ay = SF[1];
  const by = SF[4];
  const cw = SF[6];
  const tw = SF[7];
  const g = SF[8];
  SF[0] -= ay * SOLEIL[0];
  SF[2] -= ay * SOLEIL[1];
  SF[1] = 0.04;
  SF[3] -= by * SOLEIL[0];
  SF[5] -= by * SOLEIL[1];
  SF[4] = 0.04;
  SF[6] = cw * k;
  SF[7] = (cw > tw * 0.5 ? cw : tw * 0.5) * k;
  SF[8] = O.opacite;
  segmentF(lotOmbres, nOmb++);
  SF[6] = cw;
  SF[7] = tw;
  SF[8] = g;
}

/** Un fil ondulant de (FW[0..2]) à (FW[3..5]) en `segments` rubans. */
function filF(gain) {
  const Fi = BOSS_MARIO.fils;
  const n = Fi.segments;
  if (nFil + n > lotFils.cap) return;
  const ax = FW[0];
  const ay = FW[1];
  const az = FW[2];
  const dx = FW[3] - ax;
  const dy = FW[4] - ay;
  const dz = FW[5] - az;
  const h = Math.sqrt(dx * dx + dz * dz);
  // ondulation dans le plan horizontal, en travers du fil (ou selon x pour un fil vertical)
  const nx = h > 1e-4 ? -dz / h : 1;
  const nz = h > 1e-4 ? dx / h : 0;
  const w = T[T_CLOCK] * Fi.frequence * TWO_PI + FW[6];
  const amp = FW[7];
  const cw = Fi.coeurPx * 0.5;
  const tw = Fi.halePx * 0.5;
  let px = ax;
  let py = ay;
  let pz = az;
  for (let q = 1; q <= n; q++) {
    const u = q / n;
    const o = amp * Math.sin(Math.PI * u) * Math.sin(w + u * 4.2);
    const x = ax + dx * u + nx * o;
    const y = ay + dy * u - Math.sin(Math.PI * u) * amp * 0.3;
    const z = az + dz * u + nz * o;
    SF[0] = px;
    SF[1] = py;
    SF[2] = pz;
    SF[3] = x;
    SF[4] = y;
    SF[5] = z;
    SF[6] = cw;
    SF[7] = tw;
    SF[8] = gain;
    segmentF(lotFils, nFil++);
    ombreF(BOSS_MARIO.ombreFils.largeur);
    px = x;
    py = y;
    pz = z;
  }
}

/** Hauteur du haut d'un robot (accroche du fil) : survol + hauteur du type + levée. */
function hautRobot(j) {
  const Ty = ENEMIES.types[E.type[j]];
  return (Ty.hover || 0) + Ty.height * 0.95 + E.leve[j];
}

/** boss.sync : pose du corps, ombre, câbles, fils, puis lignes au sol des attaques (renvoie le nombre de rectangles). */
function syncMario(i, nq) {
  const V = BOSS_MARIO.vol;
  const vivant = i >= 0 && E.alive[i] === 1 && mario;
  const entree = arrival === A_MARIO;
  const montre = (vivant || entree) && modeleFinal;
  mCorps.setVisible(montre);
  camera.ZOOM_PLAFOND[0] = montre ? BOSS_MARIO.camera.zoomMax : 0; // léger recul : il tient dans le cadre
  nFil = 0;
  nCab = 0;
  nOmb = 0;
  if (!montre) {
    ombreMesh.visible = false;
    envoyer(lotOmbres, 0, view.widthPx, view.heightPx);
    envoyer(lotFils, 0, view.widthPx, view.heightPx);
    envoyer(lotCables, 0, view.widthPx, view.heightPx);
    return nq;
  }
  const c = T[T_CLOCK];
  const bx = vivant ? E.x[i] : T[T_AX];
  const bz = vivant ? E.z[i] : T[T_AZ];
  const rot = vivant ? E.rot[i] : T[T_ROT];
  const sw = Math.sin((c / V.periode) * TWO_PI);
  const lat = V.balancement * sw;
  // pose
  MP[mCorps.MP_X] = bx + Math.cos(rot) * lat;
  MP[mCorps.MP_Z] = bz - Math.sin(rot) * lat;
  MP[mCorps.MP_Y] = (entree ? MB[MB_ENT_Y] : MB[MB_HOVER]) + 0.12 * Math.sin(c * 1.7);
  MP[mCorps.MP_ROT] = rot;
  MP[mCorps.MP_ROLL] = -V.roulis * sw + MB[MB_RL];
  MP[mCorps.MP_TANGAGE] = MB[MB_TG];
  MP[mCorps.MP_SPASME] = MB[MB_SPASME];
  MP[mCorps.MP_JAMBES_L] = MB[MB_JL];
  MP[mCorps.MP_TEMPS] = c;
  const vf = vivant ? E.vx[i] * Math.sin(rot) + E.vz[i] * Math.cos(rot) : 0;
  MP[mCorps.MP_JAMBES] = MB[MB_JB] - vf * V.jambesVitesse + Math.sin((c / V.jambesPeriode) * TWO_PI) * V.jambesOscille + (entree ? 0.15 : 0);
  let tete = Math.atan2(P.x - bx, P.z - bz) - rot;
  tete -= Math.round(tete / TWO_PI) * TWO_PI;
  MP[mCorps.MP_TETE] = tete > 0.6 ? 0.6 : tete < -0.6 ? -0.6 : tete;
  const fc = E.flash[i] * BOSS_MARIO.flashCoups; // coups reçus atténués ; le flash du changement de phase reste plein
  const flash = vivant ? (fc > T[T_FLASH] ? fc : T[T_FLASH]) * (CF.reduits ? CF.flashBlanc : 1) : 0;
  MP[mCorps.MP_FLASH] = flash;
  MP[mCorps.MP_LUEUR] = vivant ? E.glow[i] * BOSS_MARIO.lueurPhase : 0; // la lueur de phase teintait tout le corps en rouge
  MP[mCorps.MP_TIRE] = 0.22;
  for (let k = 0; k < 30; k++) MP[mCorps.MP_BRAS + k] = BRAS_T[k];
  mCorps.sync();
  // fenêtre autour du héros (matériau partagé avec addReveal)
  if (P.alive && revealReady) {
    const back = P.radius;
    uHole.x = P.x + uHoleDir.x * back;
    uHole.y = PLAYER.height * 0.5 + uHoleDir.y * back;
    uHole.z = P.z + uHoleDir.z * back;
    uHole.w = BOSS.reveal.radius;
  }
  // ombre au sol (pendant l'entrée : elle grandit et fonce à mesure qu'il descend)
  const O = BOSS_MARIO.ombre;
  let rs = O.rayon;
  if (entree) {
    const N = BOSS_MARIO.entree;
    const u = (MB[MB_ENT_Y] - MB[MB_HOVER]) / N.depart;
    rs = O.rayon * (1.6 - 0.6 * (1 - (u > 1 ? 1 : u)));
  }
  const om = ombreMesh.matrix.elements;
  om[0] = rs;
  om[5] = 1;
  om[10] = rs;
  om[12] = MP[mCorps.MP_X];
  om[13] = RENDER.decals.telegraph.y * 0.5;
  om[14] = MP[mCorps.MP_Z];
  ombreMesh.matrixWorldNeedsUpdate = true;
  ombreMesh.visible = true;
  entreeVue += entree ? 1 : 0;
  // câbles : du dos jusqu'au-dessus de l'écran, un peu inclinés vers le haut de l'écran
  const Cb = BOSS_MARIO.cables;
  const CA = mCorps.CABLES;
  for (let k = 0; k < 4; k++) {
    const ax = CA[k * 3];
    const ay = CA[k * 3 + 1];
    const az = CA[k * 3 + 2];
    const tx = ax + view.upX * Cb.haut * 0.25 + (k - 1.5) * 0.8;
    const ty = ay + Cb.haut;
    const tz = az + view.upZ * Cb.haut * 0.25;
    let qx = ax;
    let qy = ay;
    let qz = az;
    for (let q = 1; q <= Cb.segments; q++) {
      const u = q / Cb.segments;
      const o = Cb.ondulation * Math.sin(Math.PI * u) * Math.sin((c / Cb.periode) * TWO_PI + k);
      const x = ax + (tx - ax) * u + o;
      const y = ay + (ty - ay) * u;
      const z = az + (tz - az) * u;
      SF[0] = qx;
      SF[1] = qy;
      SF[2] = qz;
      SF[3] = x;
      SF[4] = y;
      SF[5] = z;
      SF[6] = Cb.largeurPx * 0.5;
      SF[7] = Cb.largeurPx * 0.5;
      SF[8] = 1;
      segmentF(lotCables, nCab++);
      ombreF(BOSS_MARIO.ombreFils.largeur);
      qx = x;
      qy = y;
      qz = z;
    }
  }
  // fils rouges
  const Fi = BOSS_MARIO.fils;
  const M = mCorps.MAINS;
  const g = Fi.gain;
  if (entree) {
    // tension : les fils descendent des mains jusqu'au sol, autour de lui
    const N = BOSS_MARIO.entree;
    const t0 = N.alarme + N.descente * 0.5;
    const u = (MB[MB_ENT] - t0) / (N.descente * 0.5 + N.tension);
    if (u > 0) {
      const v = u > 1 ? 1 : u;
      for (let k = 0; k < 6; k++) {
        FW[0] = M[k * 3];
        FW[1] = M[k * 3 + 1];
        FW[2] = M[k * 3 + 2];
        FW[3] = FW[0];
        FW[4] = FW[1] * (1 - v);
        FW[5] = FW[2];
        FW[6] = k;
        FW[7] = Fi.ondulation * (1 - v);
        filF(g);
      }
    }
  }
  for (let s = 0; s < PCAP; s++) {
    if (pEtat[s] === 0) continue;
    const j = idxPantin(s);
    if (j < 0) continue;
    const h = pMain[s];
    FW[0] = M[h * 3];
    FW[1] = M[h * 3 + 1];
    FW[2] = M[h * 3 + 2];
    FW[3] = E.x[j];
    FW[4] = hautRobot(j);
    FW[5] = E.z[j];
    FW[6] = s * 1.3;
    FW[7] = pEtat[s] === 1 ? Fi.ondulation : Fi.ondulation * 0.25;
    filF(g);
  }
  for (let z = 0; z < zCount; z++) {
    const kd = zKind[z];
    if (kd === Z_ACCROCHE && zD[z] > 0) {
      // le fil descend vers la marque pendant l'annonce
      const u = 1 - zT[z] / zD[z];
      const h = zLen[z] | 0;
      FW[0] = M[h * 3];
      FW[1] = M[h * 3 + 1];
      FW[2] = M[h * 3 + 2];
      FW[3] = FW[0] + (zX[z] - FW[0]) * u;
      FW[4] = FW[1] * (1 - u);
      FW[5] = FW[2] + (zZ[z] - FW[2]) * u;
      FW[6] = z;
      FW[7] = Fi.ondulation;
      filF(g);
    } else if (kd === Z_FILB) {
      // le fil tendu : des deux mains du bas au bout du fil au sol, et le long du sol (la partie qui blesse)
      const B = BOSS_MARIO.attaques.balayage;
      const a = zRot[z] + MB[MB_FILB_DIR] * B.arcDeg * RAD * (1 - zT[z] / zD[z]);
      const ex = zX[z] + Math.sin(a) * zLen[z];
      const ez = zZ[z] + Math.cos(a) * zLen[z];
      const nx = zX[z] + Math.sin(a) * BODY_R;
      const nz = zZ[z] + Math.cos(a) * BODY_R;
      for (let side = 0; side < 2; side++) {
        const h = side === 0 ? 2 : 5;
        FW[0] = M[h * 3];
        FW[1] = M[h * 3 + 1];
        FW[2] = M[h * 3 + 2];
        FW[3] = side === 0 ? ex : nx;
        FW[4] = 0.35;
        FW[5] = side === 0 ? ez : nz;
        FW[6] = side;
        FW[7] = 0.05;
        filF(g);
      }
      FW[0] = nx;
      FW[1] = 0.35;
      FW[2] = nz;
      FW[3] = ex;
      FW[4] = 0.35;
      FW[5] = ez;
      FW[6] = 0;
      FW[7] = 0.04;
      filF(g * 1.3);
    }
  }
  envoyer(lotFils, nFil, view.widthPx, view.heightPx);
  envoyer(lotCables, nCab, view.widthPx, view.heightPx);
  envoyer(lotOmbres, nOmb, view.widthPx, view.heightPx);
  return quadsMario(nq);
}

/** Lignes au sol : arc du fil qui balaie (annonce : rayon de départ et rayons fins sur l'arc), lignes des pantins tirés. */
function quadsMario(nq) {
  const Zc = BOSS.zone;
  const qm = quadMesh.instanceMatrix.array;
  const qc = quadMesh.instanceColor.array;
  for (let z = 0; z < zCount && nq < QUAD_CAP; z++) {
    const kd = zKind[z];
    if (kd === Z_FILB_A || kd === Z_FILB) {
      const B = BOSS_MARIO.attaques.balayage;
      const arc = B.arcDeg * RAD;
      const dir = MB[MB_FILB_DIR];
      const firing = kd === Z_FILB;
      const u = 1 - zT[z] / zD[z];
      const pulse = CF.reduits ? u : 0.5 - 0.5 * Math.cos(u * u * Zc.blinks * TWO_PI);
      const rayons = 8;
      for (let r = firing ? 1 : 0; r <= rayons && nq < QUAD_CAP; r++) {
        const f = r / rayons;
        if (firing && f <= u) continue;
        const a = zRot[z] + dir * arc * f;
        const g = r === 0 ? BOSS.attacks.sweep.startGain * (0.65 + 0.35 * pulse) : BOSS.attacks.sweep.spokeGain * (firing || f <= u ? 1 : 0.35);
        nq = rectSol(qm, qc, nq, zX[z], zZ[z], a, BODY_R, zLen[z] - BODY_R, r === 0 ? zR[z] * 2 : BOSS.attacks.sweep.spokeWidth, g);
      }
    } else if (kd === Z_RAPPEL_A || kd === Z_RAPPEL) {
      const u = kd === Z_RAPPEL_A ? 1 - zT[z] / zD[z] : 1;
      const pulse = CF.reduits ? u : 0.5 - 0.5 * Math.cos(u * u * Zc.blinks * TWO_PI);
      nq = rectSol(qm, qc, nq, zX[z], zZ[z], zRot[z], 0, zLen[z], zR[z] * 2, Zc.baseGain * Zc.edgeBoost * (0.6 + 0.4 * pulse));
    }
  }
  return nq;
}

const RS = new Float64Array(1);
/** Rectangle à plat par-dessus les robots : de (x, z) + départ le long du cap, longueur, largeur, gain. */
function rectSol(qm, qc, nq, x, z, rot, depart, len, larg, gain) {
  if (nq >= QUAD_CAP || len <= 0) return nq;
  const sn = Math.sin(rot);
  const cs = Math.cos(rot);
  const o = nq * 16;
  qm[o] = cs * larg;
  qm[o + 1] = 0;
  qm[o + 2] = -sn * larg;
  qm[o + 3] = 0;
  qm[o + 4] = 0;
  qm[o + 5] = 1;
  qm[o + 6] = 0;
  qm[o + 7] = 0;
  qm[o + 8] = sn * len;
  qm[o + 9] = 0;
  qm[o + 10] = cs * len;
  qm[o + 11] = 0;
  qm[o + 12] = x + sn * depart + CONTOUR_D[0];
  qm[o + 13] = CONTOUR_Y;
  qm[o + 14] = z + cs * depart + CONTOUR_D[1];
  qm[o + 15] = 1;
  RS[0] = gain;
  const q = nq * 3;
  qc[q] = RS[0];
  qc[q + 1] = RS[0];
  qc[q + 2] = RS[0];
  return nq + 1;
}

/** § E6.BOSS : un Marionnettiste a-t-il été détruit dans cette partie ? (purge.js : fin « tuee », l'exploit) */
export function marioDetruit() {
  return mMorts > 0;
}

/** Le boss suivi est-il le Marionnettiste ? (tests, interface) */
export function estMarionnettiste() {
  return mario || marioEntree;
}

function inspectMario() {
  const pantins = [];
  for (let s = 0; s < PCAP; s++) {
    if (pEtat[s] === 0) continue;
    const j = idxPantin(s);
    pantins.push({ place: s, main: pMain[s], etat: ['libre', 'ronde', 'lance', 'tire'][pEtat[s]], uid: pUid[s], index: j, type: j >= 0 ? E.type[j] : -1, x: j >= 0 ? E.x[j] : 0, z: j >= 0 ? E.z[j] : 0, leve: j >= 0 ? E.leve[j] : 0, pantin: j >= 0 && (E.flags[j] & EFLAG.PANTIN) !== 0 });
  }
  const annonces = {};
  for (let k = 0; k < ATK_M_CLES.length; k++) annonces[ATK_M_CLES[k]] = MB[MB_LANCER_MIN + k];
  const mains = [];
  for (let k = 0; k < 18; k++) mains.push(mCorps.MAINS[k]);
  return {
    actif: mario,
    entree: arrival === A_MARIO ? { t: MB[MB_ENT], total: MB[MB_ENT_TOTAL], y: MB[MB_ENT_Y] } : null,
    modele: modeleFinal,
    corpsVisible: mCorps.maillage() !== null && mCorps.maillage().visible,
    hover: MB[MB_HOVER],
    pieds: MP[mCorps.MP_Y],
    pantins,
    nPantins: nPup,
    fils: { ombres: lotOmbres ? lotOmbres.n : 0, segments: lotFils ? lotFils.n : 0, cables: lotCables ? lotCables.n : 0, coeurPx: BOSS_MARIO.fils.coeurPx, halePx: BOSS_MARIO.fils.halePx, echelle: lotFils ? lotFils.echelle.value : 0 },
    ombre: ombreMesh !== null && ombreMesh.visible,
    mains,
    bras: Array.from(BRAS_T),
    parPhase: [1, 2, 3].map((p) => ATK_M_CLES.filter((key, k) => allowed[(ATK_ATTACHER + k) * 4 + p] === 1)),
    annonces,
    entreeVue,
    vie: MB[MB_VIE],
    pendule: { tangage: MB[MB_TG], roulis: MB[MB_RL], jambes: MB[MB_JB], spasme: MB[MB_SPASME] },
    escalade: { degats: MB[MB_EKD], cadence: MB[MB_EKR], vitesse: MB[MB_EKV], plus: ekPlus },
    apparitions: nApparitions,
    counts: { attaches: mAttaches, coupes: mCoupes, detruits: mDetruits, lances: mLances, eventails: mEventails, balayages: mBalayages, attrapes: mAttrapes, rappels: mRappels, impacts: mImpacts, touches: mTouches, passes: mPasses },
  };
}
//#endregion e6:BOSS

// =====================================================================================================================
// Debug
// =====================================================================================================================

/** Part « boss » du snapshot (§ S) : les sept champs du contrat, puis des ajouts pour les tests. */
export function inspect(out) {
  const i = E.bossIndex;
  const mark = arrival === A_ALARM || arrival === A_DROP;
  out.active = isActive();
  out.arriving = arrival !== A_NONE;
  out.phase = getPhase();
  out.hp = i >= 0 ? E.hp[i] : 0;
  out.maxHp = i >= 0 ? E.maxHp[i] : 0;
  out.attack = ATTACK_NAMES[curAttack];
  out.hazards = zCount + (mark ? 1 : 0);
  // ----- ajouts
  out.arrival = ARRIVAL_NAMES[arrival];
  out.dropX = T[T_AX];
  out.dropZ = T[T_AZ];
  out.dropY = arrival === A_ALARM || arrival === A_DROP ? T[T_DROP_Y] : 0;
  out.state = i >= 0 ? STATE_NAMES[E.state[i]] : null;
  out.x = i >= 0 ? E.x[i] : 0;
  out.z = i >= 0 ? E.z[i] : 0;
  out.rot = i >= 0 ? E.rot[i] : 0;
  out.speed = i >= 0 ? Math.sqrt(E.vx[i] * E.vx[i] + E.vz[i] * E.vz[i]) : 0;
  out.glow = i >= 0 ? E.glow[i] : 0;
  out.cd = i >= 0 ? E.cd[i] : 0;
  out.meshVisible = mesh.visible;
  out.meshY = mesh.matrix.elements[13];
  out.phase2Visible = overlay.visible;
  out.modele = modele; // modèle Blender posé (§ Z quinquies)
  out.zoneInstances = discMesh.count + quadMesh.count;
  // ----- étape 1 du plan addictif (§ E1.D) : rang, mutations, drones-boucliers, balayage
  out.rank = rank;
  out.mutations = Array.from(MUT); // index BMUT.*
  out.shieldDrones = E.bossShield;
  out.laserInstances = laserMesh.count;
  out.sweepDir = T[T_SW_DIR];
  out.sweepStart = T[T_SW_A0];
  out.slamLeft = slamLeft;
  out.intro = intro; // § E6.C1
  out.annonces = { slam: teleSlam, charge: teleCharge }; // § E6.C1 : s d'annonce de la frappe et de la ruée
  out.c2b = inspectC2b(); // § E6.C2b
  out.mario = inspectMario(); // § E6.BOSS
  out.permises = ATTACK_KEYS.filter((key, a) => a > 0 && (allowed[a * 4 + 1] | allowed[a * 4 + 2] | allowed[a * 4 + 3]) === 1); // § E6.C1
  out.visiere = bossCorps.pret() ? [bossCorps.visiere[0], bossCorps.visiere[1], bossCorps.visiere[2]] : null;
  const zones = [];
  if (mark) {
    const A = BOSS.arrival;
    const total = A.alarmSeconds + A.dropSeconds;
    const done = arrival === A_ALARM ? T[T_ARR] : A.alarmSeconds + T[T_ARR];
    zones.push({ kind: 'arrival', x: T[T_AX], z: T[T_AZ], r: A.markRadius, left: total - done, duration: total, rot: 0, length: 0 });
  }
  for (let k = 0; k < zCount; k++) {
    zones.push({ kind: ZONE_NAMES[zKind[k]], x: zX[k], z: zZ[k], r: zR[k], left: zT[k], duration: zD[k], rot: zRot[k], length: zLen[k] });
  }
  out.zones = zones;
  out.counts = {
    arrivals: nArrivals,
    landings: nLandings,
    slams: nSlams,
    charges: nCharges,
    mortars: nMortars,
    summons: nSummons,
    strikes: nStrikes,
    summoned: nSummoned,
    chargeHits: nChargeHits,
    phaseChanges: nPhaseChanges,
    deaths: nDeaths,
    sweeps: nSweeps,
    sweepHits: nSweepHits,
    enrages: nEnrages,
    shieldDrones: nShieldDrones,
  };
}

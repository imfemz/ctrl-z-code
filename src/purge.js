// § E6.C2b — LA PURGE (docs/refonte-vs.md G8 ; ARCHITECTURE.md § E6.C2b). Après la victoire de la vague 30 (boss final détruit),
// si elle est débloquée (1re victoire déjà faite ; méta 'tout' des tests) : bannières, puis un POURSUIVANT presque invincible
// (corps de rôdeur grandi et rouge, PV = pvParNiveau × niveau) et une NUÉE continue qui sort au bord de l'écran. Chaque
// minute, poursuivant et nuée vont plus vite, gel et recul faiblissent (PURGE_ETAT[0], lu par enemies.applySlowF /
// applyKnockbackF) jusqu'à l'immunité. Le multiplicateur de Pixelz monte de × 1 à × mulMax en dureeMax s (plafonné). Fin :
// mort du héros, dureeMax atteinte (plafond), ou poursuivant détruit — main.js ouvre alors l'écran de victoire.
// Réglages : PURGE_C2B (config, région e6:C2b). Les vagues sont gelées pendant la Purge (waves.debugHold : rien ne sort,
// le temps total de la partie s'arrête à la victoire). Aucune allocation par image : flottants dans ETAT (tableau typé),
// entiers dans des variables, sortie de la nuée par enemies.spawn (pool fixe de E).
import { CARRY_SCALE, EFLAG, ENEMIES, PLAYER, PURGE_C2B, PURGE_ETAT, SFX, STATE, WORLD, hordeDegatsMul, hordePvMul, purgeMulC2b } from './config.js';
//#region e6:BOSS
// § E6.BOSS : le boss final « le Marionnettiste » EST la Purge (Femz, 29/11 : « ultra dur à battre, comme VS »). demarrerBoss()
// (main.js, à son APPARITION : la partie est déjà gagnée) : pas de poursuivant ni de nuée (ses pantins en tiennent lieu), le
// temps tenu court dès son arrivée, le multiplicateur monte de × 1 à × recompense.mulMax en recompense.secondes s (puis
// plafonné) ; fin : mort du héros (victoire), Marionnettiste détruit (× mulMax × bonusTue : l'exploit), ou plafond de sûreté.
// Les paliers d'une minute (vitesse des robots, gel et recul qui faiblissent) restent.
import { BOSS_MARIO } from './config.js';
let modeBoss = false;
//#endregion e6:BOSS
import { E, P, rand, run } from './state.js';

const TWO_PI = Math.PI * 2;
const T_T = 0; // s écoulées depuis la victoire
const T_NUEE = 1; // s avant la prochaine salve de la nuée
const T_FIN = 2; // s de Purge tenues (depuis l'arrivée du poursuivant) au moment de la fin
const T_ANNEAU = 3; // s avant le prochain anneau sous le poursuivant
const ETAT = new Float64Array(4);
const PT = new Float64Array(2); // point d'apparition (x, z)

export const FIN = Object.freeze({ AUCUNE: 0, MORT: 1, PLAFOND: 2, TUEE: 3 });
const FIN_NOMS = ['', 'mort', 'plafond', 'tuee'];

let ctx = null;
let actif = false;
let arrive = false; // poursuivant et nuée lâchés
let fin = FIN.AUCUNE;
let uid = 0; // E.uid du poursuivant
let minute = 0; // paliers d'une minute appliqués
let nNuee = 0; // robots de la nuée sortis (tests)

export function init(context) {
  ctx = context;
}

/** Nouvelle partie (resetAll) : plus de Purge, gel et recul rendus, vagues dégelées si la Purge les tenait. */
export function reset() {
  if (actif && ctx && ctx.waves) ctx.waves.debugHold(false);
  actif = false;
  modeBoss = false; // § E6.BOSS
  arrive = false;
  fin = FIN.AUCUNE;
  uid = 0;
  minute = 0;
  nNuee = 0;
  ETAT.fill(0);
  PURGE_ETAT[0] = 1;
}

/** Victoire de la vague 30 (main.enterVictoire) : la Purge commence. Les vagues sont gelées (rien ne sort, temps total figé). */
export function demarrer() {
  reset();
  actif = true;
  ctx.waves.debugHold(true);
  const T = PURGE_C2B.textes;
  ctx.ui.queueBanner(T.banniere, PURGE_C2B.annonce, SFX.BOSS_ALARM);
  ctx.ui.queueBanner(T.banniere2, PURGE_C2B.annonce);
}

/** § E6.BOSS : le Marionnettiste est apparu — la partie est gagnée, il est la Purge (bannières de victoire, temps tenu). */
export function demarrerBoss() {
  reset();
  actif = true;
  modeBoss = true;
  arrive = true;
  ctx.waves.debugHold(true);
  const T = BOSS_MARIO.textes;
  ctx.ui.queueBanner(T.victoire, BOSS_MARIO.entree.banniere, SFX.NEW_BEST);
}

/** § E6.BOSS : la Purge est-elle le Marionnettiste ? (textes du HUD et de l'écran) */
export function estBoss() {
  return actif && modeBoss;
}

export function active() {
  return actif;
}

/** La Purge est-elle finie (plafond atteint, poursuivant détruit, ou terminer() appelé) ? */
export function finie() {
  return actif && fin !== FIN.AUCUNE;
}

/** main.js : le héros est mort pendant la Purge (fin = MORT), avant l'écran de victoire. */
export function terminer(raison) {
  if (!actif || fin !== FIN.AUCUNE) return;
  fin = raison;
  ETAT[T_FIN] = tenu();
}

/** s de Purge tenues (depuis l'arrivée du poursuivant), plafonnées à dureeMax. */
function tenu() {
  if (modeBoss) return ETAT[T_T]; // § E6.BOSS : dès son apparition, sans plafond (le multiplicateur, lui, l'est)
  const t = ETAT[T_T] - PURGE_C2B.annonce;
  return t < 0 ? 0 : t > PURGE_C2B.dureeMax ? PURGE_C2B.dureeMax : t;
}

/** Multiplicateur de Pixelz acquis : × mulMax si le poursuivant est détruit, sinon selon le temps tenu. */
export function multiplicateur() {
  if (!actif) return 1;
  if (modeBoss) {
    // § E6.BOSS : × 1 → × mulMax en `secondes` s ; détruit : × mulMax × bonusTue
    const R = BOSS_MARIO.recompense;
    if (fin === FIN.TUEE) return R.mulMax * R.bonusTue;
    const u = (fin !== FIN.AUCUNE ? ETAT[T_FIN] : tenu()) / R.secondes;
    return 1 + (R.mulMax - 1) * (u > 1 ? 1 : u);
  }
  if (fin === FIN.TUEE) return PURGE_C2B.mulMax;
  return purgeMulC2b(fin !== FIN.AUCUNE ? ETAT[T_FIN] : tenu());
}

/** Secondes tenues, entières (HUD : lues à chaque image, jamais un flottant emballé). */
export function secondesTenues() {
  return Math.floor(fin !== FIN.AUCUNE ? ETAT[T_FIN] : tenu()) | 0;
}

/** Multiplicateur en dixièmes (10 à 10 × mulMax), entier : HUD. */
export function dixiemes() {
  return Math.floor(multiplicateur() * 10 + 1e-6) | 0;
}

/** Résumé pour l'écran de fin (hors combat : alloue) ; null sans Purge. */
export function resultat() {
  if (!actif) return null;
  return { secondes: secondesTenues(), mul: Math.round(multiplicateur() * 10) / 10, fin: FIN_NOMS[fin], boss: modeBoss }; // § E6.BOSS : boss
}

/** Point d'apparition à `dist` m du héros, dans l'arène, hors des rochers (8 directions essayées) → PT. */
function pointApparition(dist, rayon) {
  const lim = WORLD.half - rayon - 0.5;
  const a0 = rand() * TWO_PI;
  for (let k = 0; k < 8; k++) {
    const a = a0 + (k * TWO_PI) / 8;
    let x = P.x + Math.cos(a) * dist;
    let z = P.z + Math.sin(a) * dist;
    x = x > lim ? lim : x < -lim ? -lim : x;
    z = z > lim ? lim : z < -lim ? -lim : z;
    PT[0] = x;
    PT[1] = z;
    if (!ctx.world.overlaps(x, z, rayon)) return true;
  }
  return true; // sans place libre : le dernier point (le robot se dégage des rochers en marchant)
}

function lacherPoursuivant() {
  const Q = PURGE_C2B.poursuivant;
  const T = ENEMIES.types[Q.type];
  const sc = CARRY_SCALE[Q.fusion];
  pointApparition(Q.distance, T.radius * sc);
  const lv = run.level > 1 ? run.level : 1;
  const j = ctx.enemies.spawn(Q.type, PT[0], PT[1], (Q.pvParNiveau * lv) / T.hp, hordeDegatsMul(run.wave));
  if (j < 0) return;
  E.merged[j] = Q.fusion; // grandi (anim/allure.js : × CARRY_SCALE[merged]) ; exclu des relances (enemies-e3)
  E.radius[j] = T.radius * sc;
  E.flags[j] = EFLAG.NO_LOOT;
  E.dmg[j] = Q.degatsPartPV * P.maxHp;
  E.speed[j] = Q.vitesse * PLAYER.speed;
  uid = E.uid[j];
  ctx.fx.spawnRing(PT[0], PT[1], T.radius * sc * 2, PURGE_C2B.couleur);
  ctx.audio.play(SFX.BOSS_ALARM);
}

function lacherNuee() {
  const N = PURGE_C2B.nuee;
  const mulV = 1 + PURGE_C2B.parMinute.vitesse * minute;
  const hp = hordePvMul(run.wave);
  const dg = hordeDegatsMul(run.wave);
  for (let k = 0; k < N.parSalve; k++) {
    if (E.aliveCount >= N.vivantsMax) return;
    const t = N.types[(rand() * N.types.length) | 0];
    pointApparition(N.distance, ENEMIES.types[t].radius);
    const j = ctx.enemies.spawn(t, PT[0], PT[1], hp, dg);
    if (j < 0) return;
    if (N.sansButin) E.flags[j] = EFLAG.NO_LOOT;
    E.speed[j] = ENEMIES.types[t].speed * mulV;
    nNuee++;
  }
}

/** Palier d'une minute : vitesse de tous les robots en vie (poursuivant compris), gel et recul affaiblis. */
function palier(m) {
  minute = m;
  const V = PURGE_C2B.parMinute;
  const c = 1 - V.controle * m;
  PURGE_ETAT[0] = c > 0 ? c : 0;
  const mulV = 1 + V.vitesse * m;
  const Q = PURGE_C2B.poursuivant;
  for (let i = 0; i < E.count; i++) {
    if (E.alive[i] === 0) continue;
    E.speed[i] = E.uid[i] === uid ? Q.vitesse * PLAYER.speed * mulV : ENEMIES.types[E.type[i]].speed * mulV;
  }
}

/** S3 ter (main.simulate, après waves.update) : arrivée, nuée, paliers, fin au plafond ou à la mort du poursuivant. */
export function update(dt) {
  if (!actif || fin !== FIN.AUCUNE || ctx.game.state !== STATE.PLAYING) return;
  ETAT[T_T] += dt;
  //#region e6:BOSS
  if (modeBoss) {
    const m = Math.floor(ETAT[T_T] / 60) | 0;
    if (m !== minute) palier(m);
    if (ctx.boss.marioDetruit()) {
      fin = FIN.TUEE; // l'exploit
      ETAT[T_FIN] = tenu();
    } else if (ETAT[T_T] >= BOSS_MARIO.recompense.plafond) {
      fin = FIN.PLAFOND; // sûreté : pas de partie infinie
      ETAT[T_FIN] = ETAT[T_T];
    }
    return;
  }
  //#endregion e6:BOSS
  if (!arrive) {
    if (ETAT[T_T] < PURGE_C2B.annonce) return;
    arrive = true;
    lacherPoursuivant();
    ETAT[T_NUEE] = 0;
  }
  const t = ETAT[T_T] - PURGE_C2B.annonce;
  const m = Math.floor(t / 60) | 0;
  if (m !== minute) palier(m);
  ETAT[T_NUEE] -= dt;
  if (ETAT[T_NUEE] <= 0) {
    ETAT[T_NUEE] += PURGE_C2B.nuee.ecart;
    lacherNuee();
  }
  const q = uid !== 0 ? ctx.enemies.findByUid(uid) : -1;
  if (uid !== 0 && q < 0) {
    fin = FIN.TUEE; // poursuivant détruit (l'exploit de G16)
    ETAT[T_FIN] = tenu();
    return;
  }
  ETAT[T_ANNEAU] -= dt;
  if (q >= 0 && ETAT[T_ANNEAU] <= 0) {
    ETAT[T_ANNEAU] += PURGE_C2B.poursuivant.anneauEcart; // un anneau rouge sous lui : on le suit des yeux dans la nuée
    ctx.fx.spawnRing(E.x[q], E.z[q], E.radius[q] * PURGE_C2B.poursuivant.anneauRayon, PURGE_C2B.couleur);
  }
  if (t >= PURGE_C2B.dureeMax) {
    fin = FIN.PLAFOND; // le poursuivant rattrape le héros : la Purge est plafonnée (pas de partie infinie)
    ETAT[T_FIN] = PURGE_C2B.dureeMax;
  }
}

/** Debug : avance le temps de la Purge de s secondes (tests : plafond, paliers). */
export function debugAvancer(s) {
  if (!actif || !(s > 0)) return false;
  ETAT[T_T] += s;
  return true;
}

export function inspect(out = {}) {
  out.active = actif;
  out.arrive = arrive;
  out.fin = FIN_NOMS[fin];
  out.temps = ETAT[T_T];
  out.tenu = actif ? (fin !== FIN.AUCUNE ? ETAT[T_FIN] : tenu()) : 0;
  out.mul = multiplicateur();
  out.minute = minute;
  out.controle = PURGE_ETAT[0];
  out.poursuivant = uid !== 0 ? ctx.enemies.findByUid(uid) : -1;
  out.nuee = nNuee;
  out.boss = modeBoss; // § E6.BOSS
  return out;
}

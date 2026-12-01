// LOT : progression — XP, niveaux, file de choix, 10 bonus passifs, porte-monnaie (contrat : ARCHITECTURE.md § M).
// XP requise pour passer du niveau n au suivant : xpForLevel (config.js ; § E6.C3 : 40 + 50 × (n − 1)). Chaque niveau gagné
// ajoute un choix en attente ; main présente les écrans un par un (T6 à T9). Un bonus choisi écrit dans « mods »
// (state.js), que lisent player, damage, weapons et pickups : c'est le seul module qui y écrit.
// § E6.C3 (région e6:C3, fin du fichier) : cartes de G2 — armes comprises, sans rareté, 4e carte avec la Chance,
// garanties d'armes, Relancer / Passer / Bannir / Verrouiller à 0 ; « niveau d'arme » = 8 niveaux écrits (§ E6.C4).
import { BONUS_COUNT, PROGRESSION, SHOP, xpForLevel } from './config.js';
import { P, mods, rand, resetMods, run } from './state.js';
import { CHOICES, TEXTES_N } from './config.js'; // § E2.D : relance, passe, bannissement ; § E4.N : « par niveau »
import { BANS } from './state.js';
import { ARGF, F_V } from './state.js'; // § E5.Z : XP des gemmes passée par le registre des flottants
import { FRAG } from './defis.js'; // § E4.A : fragments gagnés dans la partie (succès « Moissonneur »)
import { RARITIES, chestRarity } from './config.js'; // § E2.F : cartes d'objet (rareté tirée comme celle d'un lot de coffre)
import { lignesCarteO } from './config.js'; // § E5.O : soin, synergie, Conversion (une ligne chacun)
import { synergieArmesX7 } from './config.js'; // § E5.X7 (H12) : armes à critiques dans « Utile avec »
import * as journal from './journal.js'; // § E5.X10 (audit I5) : cartes prises, relances, passes (journal des parties)
//#region e6:C3 — imports (§ E6.C3 : armes dans les cartes, cartes sans rareté, 4e carte, garanties, outils à 0)
import { CARTES_C3, armesAttenduesC3, chance4eC3, ITEMS, ITEM_COUNT, FUSION_COUNT, WEAPONS, WEAPON_COUNT, EVOLUTIONS, EVO_DE_ARME, EVO_PARTENAIRE, EVO_DE_OBJET } from './config.js';
import { STAT, STAT_COUNT, WEAPON_KEYS, ligneStatX7, ligneEvoArme } from './config.js';
import * as meta from './meta.js'; // verrous de la méta (WEAPON_OK) et recettes découvertes (evoConnue)
//#endregion e6:C3
//#region e6:U7
// § E6.U7 — rythme B (Femz, 30/11) : XP des gemmes × UI_U7.rythme.xpApres.xpMul après xpApres.secondes de partie (temps du
// HUD, run.tempsU7) ; une carte d'arme nouvelle au plus toutes les rythme.armeNeuveEcart s depuis la dernière arme prise
// (weapons.dernierePriseU7 : carte ou coffre ; l'arme de départ, prise à 0, ne compte pas : la garantie de R1 « 2e arme
// dès la vague 2 » tient). Lu à chaque appel ; U7 éteint : l'avant.
import { UI_U7 } from './config.js';
function xpMulU7() {
  const X = UI_U7.rythme.xpApres;
  return UI_U7.actif && run.tempsU7 >= X.secondes ? X.xpMul : 1;
}
function armeNeuveEcartU7() {
  if (!UI_U7.actif || !ctx.weapons.dernierePriseU7) return true;
  const t = ctx.weapons.dernierePriseU7();
  return t < 0 || run.tempsU7 - t >= UI_U7.rythme.armeNeuveEcart;
}
/** Tests : multiplicateur d'XP du moment et carte d'arme nouvelle permise par l'écart (temps run.tempsU7). */
export function rythmeU7Inspect() {
  return { xpMul: xpMulU7(), armeNeuveOk: armeNeuveEcartU7(), temps: run.tempsU7, dernierePrise: ctx.weapons.dernierePriseU7 ? ctx.weapons.dernierePriseU7() : -1 };
}
//#endregion e6:U7
//#region e6:R1 — imports (§ E6.R1 : armes plus rares dans les cartes)
import { ARMES_R1, plafondArmesR1, garantieC3, niveauMaxArmeR1 } from './config.js';
//#endregion e6:R1
//#region e6:C4 — imports (§ E6.C4 : 8 niveaux écrits par arme)
import { ARMES_C4 } from './config.js';
//#endregion e6:C4
//#region e6:C5 — imports (§ E6.C5 : passifs unifiés, 6 emplacements × 5 niveaux)
import { PASSIFS_C5, ligneBonusC5, pasBonusC5, totalBonusC5 } from './config.js';
//#endregion e6:C5
//#region e6:C11 — imports (§ E6.C11 : boutique permanente)
import { AGENTS, AGENT_COUNT, BOUTIQUE_C11 } from './config.js';
//#endregion e6:C11

let ctx = null;

const stacks = new Uint8Array(BONUS_COUNT);
const REPAIR_ID = -1; // choix de repli quand tous les bonus sont au maximum

// Vue persistante, mise à jour sur place par rollChoices.
const slots = [];
// § E2.F : kind = 'bonus' | 'item' ; pour un objet : rarity, color (rareté du tirage), icon, gain (piles données), now / next
// (valeur affichée avant et après), what (ce que la valeur mesure) ; stacks = piles possédées, maxStacks = 0 (sans limite).
// § E6.C3 : jusqu'à CARTES_C3.cartes + 1 cartes (4e carte de la Chance) ; champs de C3 : nouveau, niveau → niveauApres,
// evoIcon / evoNom (partenaire d'évolution, recette découverte), rangs (rangs d'arme tirés pour une montée d'arme).
const MAX_CARTES = Math.max(PROGRESSION.choicesPerLevel, CARTES_C3.cartes + 1);
for (let k = 0; k < MAX_CARTES; k++) slots.push({ id: 0, key: '', name: '', desc: '', stacks: 0, maxStacks: 0, kind: 'bonus', rarity: 0, rarityName: '', color: '', icon: '', gain: 0, now: '', next: '', what: '', nouveau: false, niveau: 0, niveauApres: 0, evoIcon: '', evoNom: '', rangs: new Uint8Array(STAT_COUNT) });
const view = { level: 1, pending: 0, choices: [], rerolls: 0, skips: 0, banishes: 0, c3: false, locks: 0, garantie: false, outils: 0 }; // compteurs : § E2.D ; c3, locks, garantie, outils : § E6.C3
const pool = new Int8Array(BONUS_COUNT);
const shown = new Int8Array(MAX_CARTES).fill(-1); // bonus du tirage précédent, qu'une relance évite (§ E2.D)
let rolled = 0; // nombre de choix du tirage en cours ; 0 = aucun tirage à valider
// § E2.F : objets déjà proposés par les cartes du tirage en cours (jamais deux fois le même), offre de travail
const takenItems = new Int16Array(MAX_CARTES).fill(-1);
const offer = { id: -1, stacks: 1, name: '', desc: '', icon: '', key: '', rarity: 0, now: '', next: '', what: '', have: -1 }; // have : § E5.L
let itemCards = true; // debug : false = bonus seulement (tests du lot progression, écrits pour les dix bonus)

export function init(context) {
  ctx = context;
}

export function reset() {
  resetMods();
  appliquerBoutiqueC11(); // § E6.C11 : stats permanentes dans mods (avant agents.reset et items.reset)
  stacks.fill(0);
  run.level = PROGRESSION.startLevel;
  run.xp = 0;
  XP_REM[0] = 0; // § E5.Z
  run.xpToNext = xpForLevel(run.level);
  run.pendingChoices = 0;
  run.fragments = SHOP.startFragments;
  rolled = 0;
  // § E2.D : compteurs de la partie (communs au choix de niveau et au choix du lot d'un coffre), bannissements levés
  run.rerolls = CHOICES.rerolls;
  run.skips = CHOICES.skips;
  run.banishes = CHOICES.banishes;
  BANS.bonuses.fill(0);
  BANS.items.fill(0);
  BANS.weapons.fill(0);
  shown.fill(-1);
  resetC3(); // § E6.C3 : compteurs des cartes, verrou
}

// § E5.Z : reste de l'XP des gemmes (fraction pas encore créditée) — tableau typé : 0 octet par image
const XP_REM = new Float64Array(1);

/**
 * § E5.Z — XP d'une ou plusieurs gemmes ramassées (pickups : collecte de l'image, crédit d'office, fin de vague) :
 * × mods.xpGainMul (carte Apprentissage). L'XP ENTIÈRE est créditée, la fraction est reportée à la gemme suivante
 * (une gemme de 1 XP à +10 % vaut 1,1 : sans report l'arrondi la ramènerait toujours à 1) ; run.xp reste entier.
 * L'XP brute est lue dans ARGF[F_V] (registre des arguments flottants, state.js) : appelé à chaque image où quelque
 * chose est ramassé, un flottant passé en argument serait emballé (§ Z nonies).
 */
export function addGemXpF() {
  const v = ARGF[F_V] * mods.xpGainMul * palierXpMul() * xpMulU7() + XP_REM[0]; // § E6.C3 : × 2 pendant un palier (option éteinte) ; § E6.U7 : rythme B
  const whole = Math.floor(v + 1e-9); // 10 × 1,1 vaut 11,000000000000002 ou 10,999… en flottants : 11 dans les deux cas
  XP_REM[0] = v > whole ? v - whole : 0;
  addXp(whole);
}

/** Ajoute de l'XP ; chaque niveau franchi ajoute un choix en attente. Le surplus est reporté. */
export function addXp(amount) {
  if (!(amount > 0)) return;
  run.xp += amount;
  while (run.xp >= run.xpToNext) {
    run.xp -= run.xpToNext;
    run.level++;
    run.xpToNext = xpForLevel(run.level);
    run.pendingChoices++;
  }
}

export function addFragments(n) {
  if (!(n > 0)) return;
  const k = Math.round(n);
  run.fragments += k;
  FRAG[0] += k; // § E4.A
}

/** false, sans rien retirer, si le solde est insuffisant. */
export function spendFragments(n) {
  if (!(n >= 0) || run.fragments < n) return false;
  run.fragments -= n;
  return true;
}

/**
 * Tire au plus PROGRESSION.choicesPerLevel bonus distincts parmi ceux qui ne sont pas à leur plafond, et mémorise
 * le tirage. Renvoie la vue persistante { level, pending, choices } : level = niveau que CE choix récompense,
 * pending = choix qui resteront après celui-ci. Tous les bonus au plafond : un seul choix, « Réparation ».
 */
export function rollChoices() {
  return roll(false);
}

/**
 * Le tirage. avoid (relance, § E2.D) : les bonus du tirage précédent sont écartés tant qu'il reste assez de bonus
 * pour remplir les cartes sans eux. Un bonus banni (BANS.bonuses) n'entre jamais dans le tirage.
 */
function roll(avoid) {
  let n = 0;
  for (let b = 0; b < BONUS_COUNT; b++) {
    if (stacks[b] < PROGRESSION.bonuses[b].maxStacks && BANS.bonuses[b] === 0 && bonusPlace(b)) pool[n++] = b; // § E6.C5 : place de passif
  }
  if (avoid && n - rolled >= PROGRESSION.choicesPerLevel) {
    let m = 0;
    for (let k = 0; k < n; k++) {
      const b = pool[k];
      let seen = false;
      for (let j = 0; j < shown.length; j++) if (shown[j] === b) seen = true;
      if (!seen) pool[m++] = b;
    }
    n = m;
  }
  view.level = run.level - run.pendingChoices + 1;
  view.pending = run.pendingChoices > 0 ? run.pendingChoices - 1 : 0;
  view.rerolls = run.rerolls;
  view.skips = run.skips;
  view.banishes = run.banishes;
  shown.fill(-1);
  takenItems.fill(-1);
  const items = itemCards && ctx.items ? ctx.items : null;
  view.c3 = false;
  view.garantie = false;
  if (items !== null && CARTES_C3.actif) return rollC3(avoid, items); // § E6.C3 : composition de G2
  // view.choices est réécrit sur place (jamais vidé puis rempli par push : règle 5 du § T) ; sa longueur n'est
  // touchée que si le nombre de choix change.
  if (items !== null) {
    // § E2.F : chaque carte est un objet avec la probabilité CHOICES.itemShare, sinon un bonus ; au moins une carte de
    // bonus tant qu'il en reste ; plus de bonus : des objets ; plus rien : « Réparation ».
    const cards = PROGRESSION.choicesPerLevel;
    let made = 0;
    let bonusCards = 0;
    let left = n; // bonus encore tirables (sans remise : les tirés sont rangés en tête du pool)
    for (let k = 0; k < cards; k++) {
      const forceBonus = k === cards - 1 && bonusCards === 0 && left > 0;
      const wantItem = !forceBonus && rand() < CHOICES.itemShare;
      if (wantItem && drawItemCard(made, items)) {
        made++;
        continue;
      }
      if (left > 0) {
        const pick = bonusCards + Math.floor(rand() * left);
        const b = pool[pick];
        pool[pick] = pool[bonusCards];
        pool[bonusCards] = b;
        drawCard(made, b);
        bonusCards++;
        left--;
        made++;
      } else if (!wantItem && drawItemCard(made, items)) made++;
    }
    if (made > 0) {
      rolled = made;
      if (view.choices.length !== rolled) view.choices.length = rolled;
      return view;
    }
    n = 0; // ni bonus ni objet : « Réparation »
  }
  if (n === 0) {
    const s = slots[0];
    s.id = REPAIR_ID;
    s.key = 'repair';
    s.name = 'Réparation';
    s.desc = 'Soigne ' + Math.round(PROGRESSION.fallbackHealFraction * 100) + ' % des PV max';
    s.stacks = 0;
    s.maxStacks = 0;
    s.kind = 'bonus';
    s.icon = 'sr-b-default';
    view.choices[0] = s;
    rolled = 1;
    if (view.choices.length !== rolled) view.choices.length = rolled;
    return view;
  }
  const want = n < PROGRESSION.choicesPerLevel ? n : PROGRESSION.choicesPerLevel;
  for (let k = 0; k < want; k++) {
    // tirage sans remise : échange avec la fin du pool
    const pick = k + Math.floor(rand() * (n - k));
    const b = pool[pick];
    pool[pick] = pool[k];
    pool[k] = b;
    drawCard(k, b);
  }
  rolled = want;
  if (view.choices.length !== rolled) view.choices.length = rolled;
  return view;
}

/**
 * Remplit la carte n° k du tirage avec le bonus b (§ E2.D : fonction à part — le chantier F y ajoutera les cartes
 * d'objet, tirées avec CHOICES.itemShare).
 */
function drawCard(k, b) {
  const B = PROGRESSION.bonuses[b];
  const s = slots[k];
  s.id = B.id;
  s.key = B.key;
  s.name = B.name;
  s.desc = B.effet ? B.effet + '\n' + B.desc + TEXTES_N.parNiveauBonus : B.desc; // 16/11 (13b) : phrase d'effet, puis le chiffre
  if (pasBonusC5(B) !== null) s.desc = B.effet + '\n' + ligneBonusC5(B, stacks[b], stacks[b] + 1); // § E6.C5 : total a → b, comme une arme
  //#region e5:O-noms-guide
  // § E5.O : soin du Blindage, synergie (« Utile avec : … ») et gain réel de Conversion, chacun sur sa ligne (ouverture du choix)
  s.desc += lignesCarteO(b, run.agent, mods.damageTakenMul, facteurBonusC5(b));
  //#endregion e5:O-noms-guide
  // § E5.X7 (H12) : la ligne « Utile avec » de la carte Viseur cite aussi Katana et Fumigènes quand l'arme est possédée
  if (ctx.weapons && ctx.weapons.owned) s.desc += synergieArmesX7(b, ctx.weapons.owned);
  s.stacks = stacks[b];
  s.maxStacks = B.maxStacks;
  s.kind = 'bonus';
  s.icon = 'sr-b-' + B.key;
  view.choices[k] = s;
  shown[k] = b;
}

/**
 * § E2.F — carte d'objet n° k : un objet proposable par items.rollOffer (nouveau si la rangée a de la place, possédé
 * sinon ; jamais banni ; jamais deux fois dans le même tirage), à la rareté tirée comme celle d'un lot de coffre de la
 * vague en cours. false si aucun objet n'est proposable à cette rareté (la carte devient un bonus).
 */
function drawItemCard(k, items) {
  const r = chestRarity(run.wave > 0 ? run.wave : 1, rand(), 0);
  offer.id = -1;
  if (!items.rollOffer(r, offer, rand, takenItems) || offer.id < 0) return false;
  const s = slots[k];
  s.id = offer.id;
  s.key = offer.key;
  s.name = offer.name;
  s.desc = offer.desc;
  s.stacks = offer.have >= 0 ? offer.have : items.getStacks(offer.id); // § E5.L : un objet fusionné compte les exemplaires de son 1er ingrédient
  s.maxStacks = 0;
  s.kind = 'item';
  s.rarity = r;
  s.rarityName = RARITIES[r].name;
  s.color = '#' + RARITIES[r].color.toString(16).padStart(6, '0');
  s.icon = offer.icon;
  s.gain = offer.stacks;
  s.now = offer.now;
  s.next = offer.next;
  s.what = offer.what;
  s.fuseMate = items.fusionMate ? items.fusionMate(offer.id) : false; // § E3.F : indice « ? » (fusionne avec un objet possédé)
  s.fuseHint = items.fusionHint ? items.fusionHint(offer.id) : '';
  view.choices[k] = s;
  takenItems[k] = offer.id;
  return true;
}

/** Debug : cartes d'objet au choix de niveau (true par défaut) ; false = bonus seulement, comme avant le chantier F. */
export function debugItemCards(on) {
  itemCards = !!on;
  return itemCards;
}

/**
 * Relance (§ E2.D) : retire de nouveau les cartes du choix en cours. false, sans rien consommer : aucun tirage en
 * cours, ou plus de relance. Renvoie sinon la vue du nouveau tirage.
 */
export function rerollChoices() {
  if (rolled <= 0 || run.pendingChoices <= 0) return false;
  if (view.c3) {
    if (OUT[O_RELANCER] <= 0) return false; // § E6.C3 : compteur propre aux cartes (0 au départ)
    OUT[O_RELANCER]--;
  } else {
    if (run.rerolls <= 0) return false;
    run.rerolls--;
  }
  journal.relance(); // § E5.X10 : stats.relances
  return roll(true);
}

/**
 * Passe (§ E2.D) : ne rien prendre. Compensation : CHOICES.skipFragmentsPerWave fragments × numéro de la vague
 * (vague 1 au moins). Le choix en attente est consommé. false, sans rien consommer : aucun tirage, plus de passe.
 */
export function skipChoice() {
  if (rolled <= 0 || run.pendingChoices <= 0) return false;
  if (view.c3) {
    // § E6.C3 (G2) : Passer rend de l'XP (passerXp × l'XP du niveau en cours), plus de fragments
    if (OUT[O_PASSER] <= 0) return false;
    OUT[O_PASSER]--;
    journal.passe();
    run.pendingChoices--;
    rolled = 0;
    addXp(Math.round(CARTES_C3.outils.passerXp * run.xpToNext));
    return true;
  }
  if (run.skips <= 0) return false;
  run.skips--;
  journal.passe(); // § E5.X10
  addFragments(CHOICES.skipFragmentsPerWave * (run.wave > 1 ? run.wave : 1));
  run.pendingChoices--;
  rolled = 0;
  return true;
}

/**
 * Bannissement (§ E2.D) : le bonus de la carte n° index ne sort plus de la partie ; les cartes sont retirées aussitôt
 * (sans coûter de relance). false, sans rien consommer : index hors tirage, « Réparation », plus de bannissement.
 * Renvoie sinon la vue du nouveau tirage.
 */
export function banishChoice(index) {
  if (run.pendingChoices <= 0 || banishesLeft() <= 0) return false;
  if (!Number.isInteger(index) || index < 0 || index >= rolled) return false;
  const c = view.choices[index];
  if (!c || c.id === REPAIR_ID) return false;
  if (c.kind === 'item') BANS.items[c.id] = 1; // § E2.F : un objet banni ne sort plus, ni ici ni des coffres
  else if (c.kind === 'weapon') BANS.weapons[c.id] = 1; // § E6.C3 : une arme bannie ne sort plus (cartes et coffres)
  else BANS.bonuses[c.id] = 1;
  if (view.c3) OUT[O_BANNIR]--;
  else run.banishes--;
  return roll(false);
}

/** Bannissements restants au choix de niveau (§ E6.C3 : compteur des cartes en mode C3, celui des coffres sinon). */
export function banishesLeft() {
  return view.c3 ? OUT[O_BANNIR] : run.banishes;
}

//#region e6:COFFRE2
/**
 * § E6.COFFRE2 (Femz, 01/12 : Bannir façon VS) : une charge de Bannir est consommée par le coffre v2 — LE MÊME compteur que
 * les cartes de niveau (en mode C3 : outils de CARTES_C3 + utilisations achetées en boutique, OUTILS_C11), aucun doublon.
 * false (rien consommé) s'il n'en reste pas.
 */
export function consommerBannissement() {
  if (banishesLeft() <= 0) return false;
  if (view.c3) OUT[O_BANNIR]--;
  else run.banishes--;
  view.banishes = banishesLeft();
  return true;
}
//#endregion e6:COFFRE2

/** Le bonus est banni pour cette partie (§ E2.D). */
export function isBanished(bonusId) {
  return bonusId >= 0 && bonusId < BONUS_COUNT && BANS.bonuses[bonusId] === 1;
}

/**
 * Applique le bonus n° index du tirage courant : empilement, effet réel dans mods (op 'add' → +=, op 'mul' → ×=),
 * run.pendingChoices--, puis weapons.markDirty() (stats effectives à recalculer) et player.onModsChanged() (PV max).
 * Un tirage ne sert qu'une fois : sans nouveau rollChoices(), un second appel est refusé. Refusé aussi, sans rien
 * consommer : tout index qui n'est pas un entier de 0 à (nombre de cartes − 1).
 */
export function applyChoice(index) {
  if (run.pendingChoices <= 0) return false;
  // Un index est un entier du tirage en cours, rien d'autre : null, true, '', [] ou 1,7 seraient convertis en 0 ou 1
  // par une comparaison numérique et prendraient une carte en silence (un clic hors carte, par exemple).
  if (!Number.isInteger(index) || index < 0 || index >= rolled) return false;
  const c = view.choices[index];
  if (!c) return false;
  let heal = 0;
  if (c.kind === 'item') {
    // § E2.F : carte d'objet — les piles affichées sont posées (items.add recalcule armes et PV max)
    if (!ctx.items || !ctx.items.add(c.id, c.gain)) return false;
  } else if (c.kind === 'weapon') {
    // § E6.C3 : arme nouvelle (niveau 1) ou montée d'arme (les rangs tirés à l'ouverture, affichés sur la carte)
    if (c.nouveau ? !ctx.weapons.unlock(c.id) : appliquerMonteeArme(c.id, c) <= 0) return false;
  } else if (c.id === REPAIR_ID) {
    heal = PROGRESSION.fallbackHealFraction * P.maxHp;
  } else {
    heal = poserNiveauBonus(c.id); // § E6.C6 : même pose qu'un lot de coffre (monterBonus)
    if (heal < 0) return false;
  }
  run.pendingChoices--;
  rolled = 0; // ce tirage est consommé : il faut un nouveau rollChoices() avant le choix suivant
  if (ctx.agents) ctx.agents.onModsChanged(); // § E2.D : « Conversion » suit mods.damageTakenMul, avant le recalcul des armes
  if (ctx.items) ctx.items.onModsChanged(); // § E2.F : la borne de PV max de l'Overclock suit les bonus
  ctx.weapons.markDirty();
  ctx.player.onModsChanged();
  if (heal > 0) ctx.player.heal(heal); // après onModsChanged : le soin est borné aux NOUVEAUX PV max
  journal.carte(c.name, journal.SORTE.NIVEAU); // § E5.X10 : nom déjà fait (bonus, objet, « Réparation ») : rien d'alloué
  return true;
}

/**
 * Un niveau de plus au bonus b (carte de niveau, lot de coffre § E6.C6). Rend le soin qui l'accompagne (B.heal, 0 sinon),
 * ou −1 sans rien changer : bonus au niveau max, ou nouveau alors que la rangée des passifs est pleine (§ E6.C5).
 */
function poserNiveauBonus(b) {
  const B = PROGRESSION.bonuses[b];
  if (stacks[b] >= B.maxStacks) return -1;
  if (stacks[b] === 0 && ctx.items && ctx.items.poserBonus && !ctx.items.poserBonus(b)) return -1; // § E6.C5 : rangée pleine
  stacks[b]++;
  const P5 = pasBonusC5(B);
  if (P5 !== null) {
    // § E6.C5 (G4) : 'plus' → + gain ; 'moins' → le multiplicateur du bonus passe de 1 − g × (n − 1) à 1 − g × n
    // (rapport appliqué à mods : la part de l'agent et des objets reste)
    if (P5.regle === 'moins') mods[B.mod] *= totalBonusC5(B, stacks[b]) / totalBonusC5(B, stacks[b] - 1);
    else mods[B.mod] += P5.gain;
  } else if (B.op === 'mul') mods[B.mod] *= B.value;
  else mods[B.mod] += B.value;
  return B.heal > 0 ? B.heal : 0;
}

export function getStacks(bonusId) {
  return bonusId >= 0 && bonusId < BONUS_COUNT ? stacks[bonusId] : 0;
}

/** F3 : +n niveaux, autant de choix en attente. */
export function debugAddLevels(n) {
  const k = Math.max(0, Math.round(n));
  run.level += k;
  run.xpToNext = xpForLevel(run.level);
  if (run.xp >= run.xpToNext) run.xp = run.xpToNext - 1;
  run.pendingChoices += k;
}

/**
 * Part du snapshot : { level, xp, xpToNext, pendingChoices, fragments, kills, bonuses } (contrat), plus le tirage
 * en cours pour les tests : roll = { level, pending, choices: [{ id, key, name, stacks, maxStacks }] }, ou null
 * quand aucun tirage n'attend de choix.
 */
export function inspect(out) {
  out.level = run.level;
  out.xp = run.xp;
  out.xpToNext = run.xpToNext;
  out.pendingChoices = run.pendingChoices;
  out.fragments = run.fragments;
  out.kills = run.kills;
  const bonuses = {};
  for (let b = 0; b < BONUS_COUNT; b++) bonuses[PROGRESSION.bonuses[b].key] = stacks[b];
  out.bonuses = bonuses;
  if (rolled > 0) {
    const choices = [];
    for (let k = 0; k < rolled; k++) {
      const c = view.choices[k];
      choices.push({ id: c.id, key: c.key, name: c.name, stacks: c.stacks, maxStacks: c.maxStacks, kind: c.kind, gain: c.kind === 'item' ? c.gain : 0, rarity: c.kind === 'item' ? c.rarity : 0, nouveau: c.nouveau, niveau: c.niveau, niveauApres: c.niveauApres, evoIcon: c.evoIcon }); // § E6.C3 : nouveau, niveaux, partenaire
    }
    out.roll = { level: view.level, pending: view.pending, choices, c3: view.c3, garantie: view.garantie };
  } else {
    out.roll = null;
  }
  // § E2.D
  out.rerolls = run.rerolls;
  out.skips = run.skips;
  out.banishes = run.banishes;
  const banned = [];
  for (let b = 0; b < BONUS_COUNT; b++) if (BANS.bonuses[b] === 1) banned.push(PROGRESSION.bonuses[b].key);
  out.banned = banned;
  out.itemCards = itemCards; // § E2.F
  // § E6.C3 : compteurs propres aux cartes (relancer, passer, bannir, verrouiller), verrou en attente, armes attendues
  out.c3 = { actif: CARTES_C3.actif, outils: Array.from(OUT), verrou: lockK, armesTenues: armesTenues(), armesAttendues: armesAttenduesC3(run.wave > 0 ? run.wave : 1) };
}

//#region e6:C3
// =====================================================================================================================
// § E6.C3 — cartes de niveau de la refonte (docs/refonte-vs.md G2 ; réglages : CARTES_C3, config.js région e6:C3).
// Une carte = monter une arme ou un passif possédé, OU une nouveauté (arme de l'arsenal de l'agent tant qu'un
// emplacement est libre, sinon passif). Sans rareté. Hors combat (écran de choix) : chaînes construites ici, comme avant.
// =====================================================================================================================

// ----- Niveau d'une arme vu par les cartes (§ E6.C4 : 8 niveaux écrits, G3 ; tables ARMES_C4, config.js région e6:C4) ---
// Une carte de montée = +1 niveau écrit : les rangs qui manquent au niveau suivant (en général 3, 1 à 5). Le niveau écrit
// se lit dans les rangs (weapons.getNiveauEcrit) ; les recharges (§ E4.G) suivent toujours le niveau des rangs (1 à 21).
/** Niveau écrit (1 à 8) de l'arme possédée w. */
function niveauArme(w) {
  return ctx.weapons.getNiveauEcrit(w);
}
/** L'arme w (possédée) peut-elle encore monter (niveau écrit < 8) ? */
function armeMontable(w) {
  return ctx.weapons.owned[w] === 1 && niveauArme(w) < niveauMaxArmeR1(run.wave > 0 ? run.wave : 1); // § E6.R1 : niveau max de la vague
}
/**
 * Prépare la montée de l'arme w sur la carte s : les rangs du niveau suivant (s.rangs), s.niveau → s.niveauApres, et
 * rend les lignes gagnées, une stat par ligne (« Dégâts : 10 → 15 » ; arme à recharge dont la stat est cachée : sa
 * ligne de salve).
 */
function preparerMonteeArme(w, s) {
  const Wp = ctx.weapons;
  s.niveau = niveauArme(w);
  const n = Wp.rangsVersNiveau(w, s.niveau + 1, s.rangs);
  s.niveauApres = Wp.niveauEcritSi(w, s.rangs);
  const r0 = Wp.getWeaponLevel(w); // niveau des rangs (1 à 21) : recharges et salves
  let lignes = '';
  const CD = ctx.cooldowns;
  const R = CD && RECH_W ? RECH_W[WEAPON_KEYS[w]] : null;
  const cache = R && R.hideStat >= 0 && CD.isCooldown(0, w) ? R.hideStat : -1;
  for (let st = 0; st < STAT_COUNT; st++) {
    const k = s.rangs[st];
    if (k <= 0) continue;
    if (st === cache) {
      lignes += '\n' + CD.salvesTexte(0, w, r0, r0 + n);
      continue;
    }
    const lv = Wp.getLevel(w, st);
    const base = Wp.getStatAt(w, st, lv);
    const cur = Wp.getStat(w, st);
    const next = base !== 0 ? (cur / base) * Wp.getStatAt(w, st, lv + k) : Wp.getStatAt(w, st, lv + k);
    lignes += '\n' + ligneStatX7(w, st, cur, next);
  }
  return lignes;
}
/** Pose la montée préparée sur la carte s ; rend le nombre de rangs posés. */
function appliquerMonteeArme(w, s) {
  return ctx.weapons.applyLevels(w, s.rangs);
}
// ---------------------------------------------------------------------------------------------------------------------

import { RECHARGES } from './config.js';
const RECH_W = RECHARGES && RECHARGES.weapons ? RECHARGES.weapons : null;

// Compteurs propres aux cartes (§ E6.C3 ; G2, G14) : relancer, passer, bannir, verrouiller — 0 au départ (C11/C12)
const O_RELANCER = 0;
const O_PASSER = 1;
const O_BANNIR = 2;
const O_VERROU = 3;
const OUT = new Int32Array(4);
// Verrou : la carte n° lockK (−1 : aucune) revient au tirage suivant, même sorte et même identifiant
let lockK = -1;
let lockKind = '';
let lockId = -1;

function resetC3() {
  const O = CARTES_C3.outils;
  OUT[O_RELANCER] = O.relancer;
  OUT[O_PASSER] = O.passer;
  OUT[O_BANNIR] = O.bannir;
  OUT[O_VERROU] = O.verrouiller;
  for (let k = 0; k < 4; k++) OUT[k] += meta.OUTILS_C11[k]; // § E6.C11 : utilisations achetées en boutique
  lockK = -1;
  lockKind = '';
  lockId = -1;
}

/** § E6.C3 : × XP des gemmes pendant un niveau-palier (option VS, CARTES_C3.xp.palier ; 1 si éteinte). */
function palierXpMul() {
  const Pl = CARTES_C3.xp.palier;
  return CARTES_C3.actif && Pl.actif && Pl.niveaux.indexOf(run.level) >= 0 ? Pl.xpMul : 1;
}

/** Armes tenues (emplacements occupés). */
function armesTenues() {
  return ctx && ctx.weapons ? ctx.weapons.getSlotCount() : 0;
}

// ----- Candidats d'un tirage (tableaux fixes : aucun tableau créé par tirage) -----------------------------------------
const K_ARME = 0;
const K_BONUS = 1;
const K_OBJET = 2;
const MAXC = WEAPON_COUNT + BONUS_COUNT + ITEM_COUNT + FUSION_COUNT;
const cSorte = new Int8Array(MAXC);
const cId = new Int16Array(MAXC);
const cNeuf = new Uint8Array(MAXC);
const cPoids = new Float64Array(MAXC);
// Cartes déjà faites dans ce tirage (jamais deux fois la même chose), et cartes du tirage précédent (relance)
const prisSorte = new Int8Array(MAX_CARTES).fill(-1);
const prisId = new Int16Array(MAX_CARTES).fill(-1);
const avantSorte = new Int8Array(MAX_CARTES).fill(-1);
const avantId = new Int16Array(MAX_CARTES).fill(-1);
let nPris = 0;
let eviter = false;

// Filtres
const F_POSSEDE = 0; // monter une arme ou un passif possédé
const F_TOUT = 1; // tout ce qui est proposable
const F_ARME_NEUVE = 2; // arme nouvelle de l'arsenal
const F_PASSIF_NEUF = 3; // bonus ou objet nouveau

function dejaPris(sorte, id) {
  for (let k = 0; k < nPris; k++) if (prisSorte[k] === sorte && prisId[k] === id) return true;
  if (eviter) for (let k = 0; k < avantSorte.length; k++) if (avantSorte[k] === sorte && avantId[k] === id) return true;
  return false;
}

/** L'arme w peut-elle arriver par une carte (arsenal de l'agent, emplacement libre, ni bannie, ni absorbée, ni verrouillée) ? */
function armeNeuveTirable(w) {
  const Wp = ctx.weapons;
  if (Wp.owned[w] === 1 || Wp.getSlotCount() >= Wp.SLOT_CAP) return false;
  if (ARMES_R1.actif && Wp.getSlotCount() >= plafondArmesR1(run.wave > 0 ? run.wave : 1)) return false; // § E6.R1 : plafond d'armes de la vague
  if (!armeNeuveEcartU7()) return false; // § E6.U7 (rythme B) : une arme nouvelle au plus toutes les 90 s
  if (WEAPONS[w].lootable === false || BANS.weapons[w] === 1 || meta.WEAPON_OK[w] === 0) return false;
  if (Wp.absorbed && Wp.absorbed[w] === 1) return false;
  return !ctx.agents || ctx.agents.inArsenalOf(w); // jamais une arme hors de l'arsenal de l'agent (G2)
}

/** Poids × catalyseurMul : l'objet i fait évoluer une arme tenue (pas encore évoluée). */
function poidsObjet(i) {
  if (i >= ITEM_COUNT) return 1; // objet né d'une fusion
  const t = ITEMS[i].tier;
  const P0 = CARTES_C3.poidsRang;
  let p = P0[t < P0.length ? t : P0.length - 1];
  const e = EVO_DE_OBJET[i];
  if (e >= 0 && tientPourEvolution(e)) p *= CARTES_C3.catalyseurMul;
  return p;
}
/** Poids d'une arme nouvelle : × catalyseurMul si elle est l'arme partenaire d'une évolution d'une arme tenue. */
function poidsArmeNeuve(w) {
  const e = EVO_PARTENAIRE[w];
  return e >= 0 && tientPourEvolution(e) ? CARTES_C3.catalyseurMul : 1;
}
function tientPourEvolution(e) {
  const w = WEAPON_KEYS.indexOf(EVOLUTIONS[e].weapon);
  return w >= 0 && ctx.weapons.owned[w] === 1 && !(ctx.weapons.evolved && ctx.weapons.evolved[w] === 1);
}

/** Remplit les candidats du filtre f ; rend leur nombre. */
function candidats(f, items) {
  let n = 0;
  const armes = f !== F_PASSIF_NEUF;
  const passifs = f !== F_ARME_NEUVE;
  if (armes) {
    for (let w = 0; w < WEAPON_COUNT; w++) {
      if (dejaPris(K_ARME, w)) continue;
      if (f !== F_ARME_NEUVE && armeMontable(w)) {
        cSorte[n] = K_ARME;
        cId[n] = w;
        cNeuf[n] = 0;
        cPoids[n++] = 1;
      } else if (f !== F_POSSEDE && armeNeuveTirable(w)) {
        cSorte[n] = K_ARME;
        cId[n] = w;
        cNeuf[n] = 1;
        cPoids[n++] = poidsArmeNeuve(w);
      }
    }
  }
  if (passifs) {
    for (let b = 0; b < BONUS_COUNT; b++) {
      if (BANS.bonuses[b] === 1 || stacks[b] >= PROGRESSION.bonuses[b].maxStacks || dejaPris(K_BONUS, b) || !bonusPlace(b)) continue; // § E6.C5 : place
      const neuf = stacks[b] === 0;
      if ((f === F_POSSEDE && neuf) || (f === F_PASSIF_NEUF && !neuf)) continue;
      cSorte[n] = K_BONUS;
      cId[n] = b;
      cNeuf[n] = neuf ? 1 : 0;
      cPoids[n++] = 1;
    }
    for (let i = 0; i < ITEM_COUNT + FUSION_COUNT; i++) {
      const e = items.etatCarte(i);
      if (e === 0 || dejaPris(K_OBJET, i)) continue;
      if ((f === F_POSSEDE && e !== 2) || (f === F_PASSIF_NEUF && e !== 1)) continue;
      cSorte[n] = K_OBJET;
      cId[n] = i;
      cNeuf[n] = e === 1 ? 1 : 0;
      cPoids[n++] = poidsObjet(i);
    }
  }
  return n;
}

/** Tirage pondéré parmi les n candidats ; rend l'indice. */
function tirer(n) {
  let tot = 0;
  for (let k = 0; k < n; k++) tot += cPoids[k];
  let r = rand() * tot;
  for (let k = 0; k < n; k++) {
    r -= cPoids[k];
    if (r < 0) return k;
  }
  return n - 1;
}

/** Fait la carte n° k selon le filtre f, avec repli (arme neuve → passif neuf → tout ; possédé → tout). false si rien. */
function faireCarte(k, f, items) {
  let n = candidats(f, items);
  if (n === 0 && f === F_ARME_NEUVE) {
    f = F_PASSIF_NEUF;
    n = candidats(f, items);
  }
  if (n === 0 && f !== F_TOUT) n = candidats(F_TOUT, items);
  if (n === 0) return false;
  const j = tirer(n);
  remplirCarte(k, cSorte[j], cId[j], cNeuf[j] === 1, items);
  return true;
}

const offreC3 = { id: -1, stacks: 1, name: '', desc: '', icon: '', key: '', rarity: 0, now: '', next: '', what: '', have: -1 };

/** Écrit la carte n° k : sorte (K_*), identifiant, nouveauté. */
function remplirCarte(k, sorte, id, neuf, items) {
  const s = slots[k];
  s.nouveau = neuf;
  s.evoIcon = '';
  s.evoNom = '';
  s.rarity = 0;
  s.rarityName = '';
  s.color = '';
  s.gain = 1;
  s.rangs.fill(0);
  if (sorte === K_BONUS) {
    drawCard(k, id); // texte des bonus inchangé (phrase, chiffre « par carte », soin, synergies)
    s.niveau = stacks[id];
    s.niveauApres = stacks[id] + 1;
  } else if (sorte === K_OBJET) {
    // carte SANS rareté : un exemplaire (describe au rang de l'objet = 1 exemplaire), ligne « a → b » de l'objet
    items.describe(id, id < ITEM_COUNT ? ITEMS[id].tier : 0, offreC3);
    s.id = id;
    s.key = offreC3.key;
    s.name = offreC3.name;
    s.desc = offreC3.desc;
    s.icon = offreC3.icon;
    s.kind = 'item';
    s.stacks = offreC3.have >= 0 ? offreC3.have : items.getStacks(id);
    s.maxStacks = 0;
    s.gain = offreC3.stacks;
    s.now = offreC3.now;
    s.next = offreC3.next;
    s.what = offreC3.what;
    s.niveau = s.stacks;
    s.niveauApres = s.stacks + s.gain;
    s.fuseMate = items.fusionMate ? items.fusionMate(id) : false;
    s.fuseHint = items.fusionHint ? items.fusionHint(id) : '';
    const e = id < ITEM_COUNT ? EVO_DE_OBJET[id] : -1;
    if (e >= 0 && meta.evoConnue(e)) {
      const w = WEAPON_KEYS.indexOf(EVOLUTIONS[e].weapon);
      if (w >= 0) {
        s.evoIcon = 'sr-w' + w;
        s.evoNom = WEAPONS[w].name;
      }
    }
  } else {
    const W = WEAPONS[id];
    s.id = id;
    s.key = WEAPON_KEYS[id];
    s.name = W.name;
    s.kind = 'weapon';
    s.icon = 'sr-w' + id;
    s.maxStacks = 0;
    s.fuseMate = false;
    s.fuseHint = '';
    if (neuf) {
      s.niveau = 0;
      s.niveauApres = 1;
      s.stacks = 0;
      // l'arme à son arrivée : la phrase, puis ses dégâts (un chiffre)
      s.desc = W.desc + '\n' + ligneStatX7(id, STAT.DAMAGE, -1, ctx.weapons.getStatAt(id, STAT.DAMAGE, 1) * mods.damageMul);
    } else {
      s.desc = W.desc + preparerMonteeArme(id, s);
      s.stacks = s.niveau;
    }
    const evo = ligneEvoArme(id, meta.evoConnue);
    if (evo) s.desc += '\n' + evo;
    // icône du partenaire d'évolution, seulement si la recette est découverte (G2)
    const e = EVO_DE_ARME[id];
    if (e >= 0 && meta.evoConnue(e)) {
      const E = EVOLUTIONS[e];
      if (E.item) {
        const i = ITEMS.findIndex((I) => I.key === E.item);
        if (i >= 0) {
          s.evoIcon = 'sr-m-' + E.item;
          s.evoNom = ITEMS[i].name;
        }
      } else if (E.partner) {
        const p = WEAPON_KEYS.indexOf(E.partner);
        if (p >= 0) {
          s.evoIcon = 'sr-w' + p;
          s.evoNom = WEAPONS[p].name;
        }
      }
    }
  }
  view.choices[k] = s;
  prisSorte[nPris] = sorte;
  prisId[nPris++] = id;
}

/** La chose (sorte, id) est-elle encore proposable (verrou) ? Rend 0 (non), 1 (nouveau), 2 (possédé). */
function encoreProposable(sorte, id, items) {
  if (sorte === K_ARME) return armeMontable(id) ? 2 : armeNeuveTirable(id) ? 1 : 0;
  if (sorte === K_BONUS) return BANS.bonuses[id] === 1 || stacks[id] >= PROGRESSION.bonuses[id].maxStacks || !bonusPlace(id) ? 0 : stacks[id] === 0 ? 1 : 2; // § E6.C5
  return items.etatCarte(id);
}
const SORTE_DE = { weapon: K_ARME, bonus: K_BONUS, item: K_OBJET };

/**
 * § E6.C3 — le tirage de G2. avoid : relance (les cartes du tirage précédent sont évitées tant que possible).
 * Carte k < possede.length : possédé avec la probabilité possede[k], sinon tout ; carte possede.length : nouveauté ;
 * 4e carte (Chance) : tout. Garantie (niveaux 2 et 4, retard sur le calendrier) : les cartesArme cartes qui finissent
 * à la nouveauté sont des armes nouvelles.
 */
function rollC3(avoid, items) {
  const C3 = CARTES_C3;
  view.c3 = true;
  view.rerolls = OUT[O_RELANCER];
  view.skips = OUT[O_PASSER];
  view.banishes = OUT[O_BANNIR];
  view.locks = OUT[O_VERROU];
  const D = C3.outils.debloques;
  const OK11 = meta.OUTILS_OK_C11; // § E6.C11 : outil débloqué par son succès (C12) → bouton affiché
  view.outils = (D.relancer || OK11[0] ? 1 : 0) | (D.passer || OK11[1] ? 2 : 0) | (D.bannir || OK11[2] ? 4 : 0) | (D.verrouiller || OK11[3] ? 8 : 0);
  // cartes du tirage précédent (relance)
  eviter = !!avoid;
  for (let k = 0; k < MAX_CARTES; k++) {
    avantSorte[k] = avoid && k < rolled ? SORTE_DE[view.choices[k].kind] : -1;
    avantId[k] = avoid && k < rolled ? view.choices[k].id : -1;
  }
  nPris = 0;
  shown.fill(-1);
  takenItems.fill(-1);
  const p4 = chance4eC3(mods.luck);
  const nCartes = C3.cartes + (p4 > 0 && rand() < p4 ? 1 : 0);
  const iNeuf = C3.possede.length; // la carte « nouveauté »
  const GA = garantieC3(); // § E6.R1 : garanties de R1 quand ARMES_R1.actif
  const garantie = GA.niveaux.indexOf(view.level) >= 0 || armesTenues() < armesAttenduesC3(run.wave > 0 ? run.wave : 1);
  view.garantie = garantie;
  const g0 = iNeuf - GA.cartesArme + 1; // 1re carte garantie
  // verrou : la carte gardée est réservée d'abord (aucune autre carte ne la prend), puis posée à sa place
  let lockE = 0;
  const lockS = lockK >= 0 && !avoid ? SORTE_DE[lockKind] : -1;
  if (lockS >= 0) {
    lockE = encoreProposable(lockS, lockId, items);
    if (lockE > 0) {
      prisSorte[nPris] = lockS;
      prisId[nPris++] = lockId;
    } else lockK = -1;
  }
  let made = 0;
  for (let k = 0; k < nCartes; k++) {
    if (lockK === k && lockS >= 0) {
      lockK = -1;
      remplirCarte(made, lockS, lockId, lockE === 1, items);
      made++;
      continue;
    }
    let f;
    if (garantie && k >= g0 && k <= iNeuf) f = F_ARME_NEUVE;
    else if (k < iNeuf) f = rand() < C3.possede[k] ? F_POSSEDE : F_TOUT;
    else if (k === iNeuf) f = !ARMES_R1.actif || rand() < ARMES_R1.nouveauteArme ? F_ARME_NEUVE : F_PASSIF_NEUF; // repli dans faireCarte : passif nouveau quand plus d'emplacement ni d'arme ; § E6.R1 : la nouveauté n'est une arme qu'avec la probabilité nouveauteArme
    else f = F_TOUT;
    if (faireCarte(made, f, items)) made++;
  }
  if (lockS >= 0) lockK = -1; // verrou consommé (posé, ou carte au-delà du tirage)
  eviter = false;
  if (made > 0) {
    rolled = made;
    if (view.choices.length !== rolled) view.choices.length = rolled;
    return view;
  }
  // plus rien à proposer : « Réparation »
  const s = slots[0];
  s.id = REPAIR_ID;
  s.key = 'repair';
  s.name = 'Réparation';
  s.desc = 'Soigne ' + Math.round(PROGRESSION.fallbackHealFraction * 100) + ' % des PV max';
  s.stacks = 0;
  s.maxStacks = 0;
  s.kind = 'bonus';
  s.icon = 'sr-b-default';
  s.nouveau = false;
  s.niveau = 0;
  s.niveauApres = 0;
  s.evoIcon = '';
  view.choices[0] = s;
  rolled = 1;
  if (view.choices.length !== rolled) view.choices.length = rolled;
  return view;
}

/**
 * § E6.C3 — Verrouiller (socle, sans bouton tant que C12 ne l'a pas débloqué) : la carte n° index revient, à sa place,
 * au tirage suivant. Consomme un verrou. false sans rien consommer : pas de tirage C3, index hors tirage, plus de verrou.
 */
export function lockChoice(index) {
  if (!view.c3 || rolled <= 0 || run.pendingChoices <= 0 || OUT[O_VERROU] <= 0) return false;
  if (!Number.isInteger(index) || index < 0 || index >= rolled) return false;
  const c = view.choices[index];
  if (!c || c.id === REPAIR_ID) return false;
  OUT[O_VERROU]--;
  view.locks = OUT[O_VERROU];
  lockK = index;
  lockKind = c.kind;
  lockId = c.id;
  return true;
}

/** Debug et futurs déblocages (C11/C12) : compteurs des cartes ; une valeur < 0 laisse le compteur tel quel. */
export function setOutilsCartes(relancer, passer, bannir, verrouiller) {
  const v = [relancer, passer, bannir, verrouiller];
  for (let k = 0; k < 4; k++) if (Number.isInteger(v[k]) && v[k] >= 0) OUT[k] = v[k];
  view.rerolls = OUT[O_RELANCER];
  view.skips = OUT[O_PASSER];
  view.banishes = OUT[O_BANNIR];
  view.locks = OUT[O_VERROU];
  return Array.from(OUT);
}
//#endregion e6:C3

//#region e6:C5
// =====================================================================================================================
// § E6.C5 — les 10 bonus sont des passifs à emplacement (docs/refonte-vs.md G4 ; réglages : PASSIFS_C5, config.js).
// Un bonus NOUVEAU demande une place libre dans la rangée des passifs (items.js, 6 places partagées avec les objets) ;
// un bonus déjà pris monte sans place de plus. Valeurs : colonne « Proposé » de G4 (pasBonusC5, totalBonusC5).
// =====================================================================================================================
/** Le bonus b peut-il entrer (déjà pris, ou une place de passif libre) ? C5 éteint : toujours. */
function bonusPlace(b) {
  if (!PASSIFS_C5.actif || stacks[b] > 0) return true;
  return !ctx || !ctx.items || !ctx.items.placePassifLibre || ctx.items.placePassifLibre();
}
/** § E6.C5 : facteur que la prochaine carte du bonus b applique à son mod ('moins' : rapport ; sinon undefined). */
function facteurBonusC5(b) {
  const B = PROGRESSION.bonuses[b];
  const P5 = pasBonusC5(B);
  if (P5 === null || P5.regle !== 'moins') return undefined;
  return totalBonusC5(B, stacks[b] + 1) / totalBonusC5(B, stacks[b]);
}
//#endregion e6:C5

//#region e6:C6
// =====================================================================================================================
// § E6.C6 — un lot de coffre « niveaux d'un passif » qui est un BONUS (docs/refonte-vs.md G6) : n niveaux d'un coup, sans
// dépasser le niveau max. Même pose que la carte (poserNiveauBonus), puis les mêmes recalculs ; le soin éventuel est
// rendu une fois par niveau posé. Hors combat (coffre ouvert).
// =====================================================================================================================
/** +n niveaux au bonus b (lot de coffre) ; rend les niveaux réellement posés. */
export function monterBonus(b, n) {
  if (!(b >= 0 && b < BONUS_COUNT)) return 0;
  let poses = 0;
  let heal = 0;
  for (let k = 0; k < n; k++) {
    const h = poserNiveauBonus(b);
    if (h < 0) break;
    heal += h;
    poses++;
  }
  if (poses === 0) return 0;
  if (ctx.agents) ctx.agents.onModsChanged();
  if (ctx.items) ctx.items.onModsChanged();
  ctx.weapons.markDirty();
  ctx.player.onModsChanged();
  if (heal > 0) ctx.player.heal(heal);
  return poses;
}
/**
 * Le niveau suivant de l'arme possédée w, comme sur la carte (marchand, § E6.C6 G12 : « la même ligne que la carte ») :
 * écrit out.niveau, out.niveauApres, out.rangs (Uint8Array(5)) et rend les lignes gagnées (« \nDégâts : 18 → 22 »…).
 */
export function preparerNiveauArme(w, out) {
  return preparerMonteeArme(w, out);
}
//#endregion e6:C6

//#region e6:C11
// § E6.C11 (G14) : les stats de la boutique permanente, posées dans mods juste après resetMods (progression.reset) —
// AVANT agents.reset (profil de l'agent, × sur la vitesse et les dégâts reçus) et items.reset (part des objets, par
// différence) : les cartes et les objets s'y ajoutent comme à un départ normal. Effets lus dans meta.BOUTIQUE_F (figés
// par meta.applyToRun en début de partie). Chance : items.refresh (mods.luck) ; Puissance des objets : items.majPuissance ;
// Résurrection : items.onPlayerHitF ; Pixelz : meta.finishRun ; outils des cartes : resetC3.
const BF = meta.BOUTIQUE_F;
const BI = meta.BOUTIQUE_IDX;
const I_PUI = BI.puissance;
const I_PV = BI.pv;
const I_REC = BI.recuperation;
const I_COL = BI.collecte;
const I_ZON = BI.zone;
const I_VIT = BI.vitesse;
const I_BLI = BI.blindage;
const I_CAD = BI.cadence;
const I_APP = BI.apprentissage;
function appliquerBoutiqueC11() {
  if (!BOUTIQUE_C11.actif) return;
  const a = run.agent >= 0 && run.agent < AGENT_COUNT ? run.agent : 0;
  mods.damageMul += BF[I_PUI];
  mods.maxHpAdd += AGENTS[a].stats.maxHp * BF[I_PV]; // % des PV de l'agent (Bastion compris)
  mods.regenPerSec += BF[I_REC];
  mods.pickupRadiusMul += BF[I_COL];
  mods.areaMul += BF[I_ZON];
  mods.moveSpeedMul += BF[I_VIT];
  mods.damageTakenMul *= 1 - BF[I_BLI];
  mods.fireRateMul += BF[I_CAD];
  mods.xpGainMul += BF[I_APP];
}
//#endregion e6:C11

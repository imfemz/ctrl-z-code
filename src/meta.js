// Méta-progression (ARCHITECTURE.md § E3.0.3, étendue au § E4.A.1) : ce qui survit d'une partie à l'autre. Lue une fois
// à init, écrite seulement hors combat (écran de coffre ou de fusion, début de WAVE_CLEAR, fin de partie, hub,
// pagehide). localStorage en try/catch : stockage absent, illisible ou refusé → méta vierge, le jeu marche quand même.
// Étape 4 (§ E4.A) : format v2 dans la MÊME clé (STORAGE.metaKey) — déblocages, Cycles, succès, Collection, statistiques.
// Aucune stat permanente : un déblocage fait seulement entrer un élément dans le tirage.
import {
  AGENTS, AGENT_COUNT, DEFIS, DEFI_COND, DEFI_COUNT, DEFI_RECOMP, ENEMY_COUNT, ITEM_COUNT, ITEM_KEYS, META, META_BUY,
  SKIN_BASE, STORAGE, UTIL_COUNT, UTILITIES, WEAPON_COUNT, WEAPON_KEYS, cyclesDetail, skinsDe,
} from './config.js';
import { CAUSE_COUNT } from './config.js'; // § E5.Q (Femz, 21/11) : morts par cause, d'une partie à l'autre
import { EVOLUTIONS } from './config.js'; // § E5.X7 (H2) : recette connue
import { ITEMS } from './config.js'; // § E5.AL : objet retiré (ITEMS[id].retire) — jamais dans le tirage
//#region e5:X10-journal
import { JOURNAL } from './config.js';
import * as journal from './journal.js'; // § E5.X10 (audit I5) : journal des parties pour le playtest
//#endregion e5:X10-journal
//#region e6:C11
import { BOUTIQUE_C11, ameliorationC11, prixC11, effetC11 } from './config.js'; // § E6.C11 : boutique permanente
//#endregion e6:C11

function statsVierges() {
  return {
    parties: 0, kills: 0, killsByType: new Array(ENEMY_COUNT).fill(0), boss: 0, elites: 0, coffres: 0, relances: 0,
    meilleureVagueAgent: new Array(AGENT_COUNT).fill(0), evolutionsFaites: 0, fusionsFaites: 0, fragments: 0,
    tempsJeu: 0, // § E4.I.7 : secondes de jeu, toutes parties (comptées à la fin de chaque partie depuis le chantier I)
    cyclesSucces: 0, // § E4.I.7 : monnaie gagnée par les succès
    vagues: 0, // § E4.I.2 : vagues terminées, toutes parties
    mortsParCause: new Array(CAUSE_COUNT).fill(0), // § E5.Q : parties perdues, par cause du coup mortel (CAUSE.*)
    terminaux: 0, // § E6.C12 : terminaux utilisés, toutes parties (succès « Client régulier »)
  };
}

// Une seule structure, créée à l'import, jamais remplacée (les lecteurs gardent la référence).
const data = {
  v: 2,
  evolutions: [], // v1 : ids découverts (entiers)
  fusions: [], // v1 : ids découverts (entiers)
  cycles: 0, // solde de la monnaie méta (MONNAIE.nom ; clé gardée pour la compatibilité)
  cyclesTotal: 0, // monnaie gagnée en jouant depuis le début (meta.credit(n, 'jeu'))
  cyclesAchetes: 0, // § E4.I.3 : monnaie achetée (meta.credit(n, 'achat') ; aucun paiement dans ce code)
  unlocked: [], // clés débloquées ('arme:rail', 'agent:bastion'…)
  revealed: [], // recettes révélées par un succès ('evo:canon-chiffre', 'fusion:malware')
  succes: [], // clés des succès réussis
  succesDates: {}, // clé → date de réussite (ms), lue par le hub
  vu: [], // Collection : 'arme:<clé>', 'objet:<clé>', 'robot:<n>' déjà obtenus / rencontrés
  skins: {}, // skin choisi par agent : { [agentKey]: skinKey } (tâche skins)
  consignes: [], // § E5.L : consignes déjà montrées ('deplacer', 'dash', 'terminal') — une fois par profil
  stats: statsVierges(),
  lastRun: null, // résumé de la dernière partie (bilan), réécrit à chaque finishRun
  journal: [], // § E5.X10 : les JOURNAL.max dernières parties (journal.entree), de la plus ancienne à la plus récente
};

// Tableaux typés lus par les filtres du tirage (§ E4.A.5) sans appel de fonction ; figés au départ d'une partie
// (applyToRun) : un déblocage gagné en partie compte à la partie suivante.
export const WEAPON_OK = new Uint8Array(WEAPON_COUNT).fill(1);
export const ITEM_OK = new Uint8Array(ITEM_COUNT).fill(1);
export const UTIL_OK = new Uint8Array(UTIL_COUNT).fill(1);
export const AGENT_OK = new Uint8Array(AGENT_COUNT).fill(1);

const UTIL_KEYS = UTILITIES.list.map((u) => u.key);
const AGENT_KEYS = AGENTS.map((a) => a.key);
const KINDS = { arme: WEAPON_KEYS, objet: ITEM_KEYS, util: UTIL_KEYS, agent: AGENT_KEYS };
const LOCKED = new Set();
for (const kind in META.verrous) for (const k of META.verrous[kind]) LOCKED.add(kind + ':' + k);

let mode = 'stockage'; // 'stockage' | 'tout' | 'vierge' | 'depart' (?debug, en mémoire : rien n'est écrit)
let erreurs = 0; // lectures ou écritures refusées (inspect)
const runState = { counted: false, gained: 0, succesRun: [] }; // partie en cours (hors combat seulement)

function reinit() {
  data.v = 2;
  data.evolutions.length = 0;
  data.fusions.length = 0;
  data.cycles = 0;
  data.cyclesTotal = 0;
  data.cyclesAchetes = 0;
  data.unlocked.length = 0;
  data.revealed.length = 0;
  data.succes.length = 0;
  for (const k in data.succesDates) delete data.succesDates[k];
  data.vu.length = 0;
  data.consignes.length = 0; // § E5.L
  for (const k in data.skins) delete data.skins[k];
  data.stats = statsVierges();
  data.lastRun = null;
  data.journal.length = 0; // § E5.X10
  reinitBoutique(); // § E6.C11
  reinitC12(); // § E6.C12
}

function objetLisible(x) {
  return x !== null && typeof x === 'object' && !Array.isArray(x);
}

/** § E5.X2 : état de la sauvegarde au dernier load() — abîmée, copie gardée, précédente reprise. */
const sauvegarde = { abimee: false, copie: false, reprise: false };
export function etatSauvegarde() {
  return sauvegarde;
}

function ints(a) {
  return Array.isArray(a) ? a.filter((n) => Number.isInteger(n)) : [];
}
function strs(a) {
  return Array.isArray(a) ? [...new Set(a.filter((s) => typeof s === 'string'))] : [];
}
function nat(x) {
  return Number.isFinite(x) && x > 0 ? Math.floor(x) : 0;
}

/** Lit la méta (une fois, à init). preset : null sans ?debug ; sinon META.urlParam de l'URL (défaut 'tout'). */
export function load(preset = null) {
  reinit();
  mode = preset === null || preset === undefined ? 'stockage' : String(preset);
  if (mode !== 'stockage' && mode !== 'tout' && mode !== 'vierge' && mode !== 'depart') mode = META.debugDefaut;
  if (mode !== 'stockage') {
    // 'tout' : tout est débloqué ET tous les succès sont réussis — les tests des étapes 1 à 3 (?debug sans meta=)
    // ne voient ni verrou, ni notification, ni son de succès (§ E4.0.6). 'vierge' et 'depart' : méta vierge.
    if (mode === 'tout') for (const D of DEFIS.list) data.succes.push(D.key);
    applyToRun();
    return;
  }
  let o = null;
  let raw = null;
  try {
    raw = localStorage.getItem(STORAGE.metaKey);
    if (raw) o = JSON.parse(raw);
  } catch (e) {
    erreurs++; // stockage absent ou illisible : méta vierge
    o = null;
  }
  // § E5.X2 (audit I2) : une méta illisible n'est plus perdue. Lue → recopiée comme « précédente » (l'état au début de
  // cette session). Illisible → gardée telle quelle (1re copie abîmée jamais écrasée), puis la précédente est reprise.
  sauvegarde.abimee = false;
  sauvegarde.copie = false;
  sauvegarde.reprise = false;
  if (raw) {
    if (objetLisible(o)) {
      try {
        localStorage.setItem(STORAGE.metaPrecedenteKey, raw);
      } catch (e) {
        erreurs++;
      }
    } else {
      sauvegarde.abimee = true;
      try {
        if (localStorage.getItem(STORAGE.metaAbimeeKey) === null) localStorage.setItem(STORAGE.metaAbimeeKey, raw);
        sauvegarde.copie = localStorage.getItem(STORAGE.metaAbimeeKey) !== null;
      } catch (e) {
        erreurs++;
      }
      let p = null;
      try {
        const rp = localStorage.getItem(STORAGE.metaPrecedenteKey);
        if (rp) p = JSON.parse(rp);
      } catch (e) {
        erreurs++;
        p = null;
      }
      if (objetLisible(p)) {
        o = p;
        sauvegarde.reprise = true;
      } else o = null;
    }
  }
  if (!objetLisible(o)) o = {};
  const v1 = !(o.v >= 2);
  data.evolutions.push(...ints(o.evolutions));
  data.fusions.push(...ints(o.fusions));
  for (const k in o) if (!(k in data)) data[k] = o[k]; // champs d'une étape suivante : gardés tels quels
  lireBoutique(o.boutique); // § E6.C11 : rangs, dépense, migration faite (absent ou illisible : boutique vierge)
  lireC12(o); // § E6.C12 : version de migration, déblocages déjà présentés (fenêtres)
  if (!v1) {
    data.cycles = nat(o.cycles);
    data.cyclesAchetes = nat(o.cyclesAchetes);
    data.cyclesTotal = Math.max(nat(o.cyclesTotal), data.cycles - data.cyclesAchetes - data.boutique.contenuRendu); // § E6.C11 : Pixelz rendus ≠ gagnés
    data.unlocked.push(...strs(o.unlocked));
    data.revealed.push(...strs(o.revealed));
    data.succes.push(...strs(o.succes).filter((k) => DEFIS.list.some((d) => d.key === k)));
    if (o.succesDates && typeof o.succesDates === 'object') for (const k in o.succesDates) if (Number.isFinite(o.succesDates[k])) data.succesDates[k] = o.succesDates[k];
    data.vu.push(...strs(o.vu));
    data.consignes.push(...strs(o.consignes)); // § E5.L
    if (o.skins && typeof o.skins === 'object' && !Array.isArray(o.skins)) for (const k in o.skins) if (typeof o.skins[k] === 'string') data.skins[k] = o.skins[k];
    const s = o.stats && typeof o.stats === 'object' ? o.stats : {};
    const S = data.stats;
    for (const k of ['parties', 'kills', 'boss', 'elites', 'coffres', 'relances', 'evolutionsFaites', 'fusionsFaites', 'fragments', 'tempsJeu', 'cyclesSucces', 'vagues', 'terminaux']) S[k] = nat(s[k]); // terminaux : § E6.C12
    if (Array.isArray(s.killsByType)) for (let t = 0; t < ENEMY_COUNT; t++) S.killsByType[t] = nat(s.killsByType[t]);
    if (Array.isArray(s.meilleureVagueAgent)) for (let a = 0; a < AGENT_COUNT; a++) S.meilleureVagueAgent[a] = nat(s.meilleureVagueAgent[a]);
    if (Array.isArray(s.mortsParCause)) for (let c = 0; c < CAUSE_COUNT; c++) S.mortsParCause[c] = nat(s.mortsParCause[c]); // § E5.Q
    data.lastRun = o.lastRun && typeof o.lastRun === 'object' ? o.lastRun : null;
    data.journal.push(...journal.lisible(o.journal)); // § E5.X10 : illisible = journal vide, jamais une erreur
  } else {
    // Migration v1 → v2 (§ E4.A.1) + rattrapage du record : les succès de vague que le record prouve sont accordés,
    // sans Cycles (Femz et ses testeurs ont déjà joué). Écrit tout de suite (hors combat : init).
    let best = 0;
    try {
      const b = JSON.parse(localStorage.getItem(STORAGE.bestKey) || 'null');
      if (b && Number.isFinite(b.wave)) best = Math.floor(b.wave);
    } catch (e) {
      erreurs++;
    }
    for (let s = 0; s < DEFI_COUNT; s++) {
      const D = DEFIS.list[s];
      if (D.cond === DEFI_COND.VAGUE && best >= D.n) grant(s, false);
    }
    data.v = 2;
    write();
  }
  if (sauvegarde.reprise) write(); // § E5.X2 : la sauvegarde reprise remplace tout de suite la chaîne abîmée
  if (migrerBoutique()) write(); // § E6.C11 : migration d'une sauvegarde d'avant la boutique (jamais un Pixel perdu)
  if (migrerC12()) write(); // § E6.C12 : succès de G15 (jamais un déblocage retiré ; boss1 → Shinobi ; « en vente » gardé)
  applyToRun();
}

/** Mode de la méta : 'stockage' (normal) ou un préréglage de ?debug (en mémoire). */
export function getMode() {
  return mode;
}

/** kind : 'arme' | 'objet' | 'util' | 'agent'. Vrai si de départ (pas dans META.verrous) ou débloqué. */
export function isUnlocked(kind, key) {
  if (mode === 'tout') return true;
  const k = kind + ':' + key;
  return !LOCKED.has(k) || data.unlocked.indexOf(k) >= 0 || contenuOffertC11(k); // § E6.C11 : contenu passé aux succès
}

/** Agent d'indice a verrouillé ? Le premier (l'Éclaireur) ne l'est jamais ; les autres suivent META.verrous.agent. */
export function agentVerrouille(a) {
  return a !== 0 && !isUnlocked('agent', AGENT_KEYS[a]);
}

//#region skins
/** Skin `skinKey` de l'agent débloqué ? `base` toujours ; mode 'tout' : tout ; sinon `skin:<agent>:<skin>` dans unlocked. */
export function skinDebloque(agentKey, skinKey) {
  if (skinKey === SKIN_BASE || mode === 'tout') return true;
  return data.unlocked.indexOf('skin:' + agentKey + ':' + skinKey) >= 0;
}

/**
 * Skin EFFECTIF d'un agent : le choix gardé s'il est connu ET débloqué, sinon 'base' (sauvegarde trafiquée, ancienne
 * version, progression réinitialisée). SEUL endroit qui en décide : le modèle, le portrait et les effets passent par là.
 */
export function skinEffectif(agentKey) {
  const k = Object.prototype.hasOwnProperty.call(data.skins, agentKey) ? data.skins[agentKey] : SKIN_BASE;
  return skinsDe(agentKey).includes(k) && skinDebloque(agentKey, k) ? k : SKIN_BASE;
}

/** Skin à porter (nom historique de skinEffectif). */
export function skinChoisi(agentKey) {
  return skinEffectif(agentKey);
}

/** Choisit le skin d'un agent. Faux (rien ne change) si inconnu ou verrouillé ; vrai : gardé et écrit (hors combat). */
export function choisirSkin(agentKey, skinKey) {
  if (!skinsDe(agentKey).includes(skinKey) || !skinDebloque(agentKey, skinKey)) return false;
  data.skins[agentKey] = skinKey;
  write();
  return true;
}
//#endregion skins

/** Remplit WEAPON_OK, ITEM_OK, UTIL_OK, AGENT_OK (main.resetAll, hors combat). */
export function applyToRun() {
  for (let w = 0; w < WEAPON_COUNT; w++) WEAPON_OK[w] = isUnlocked('arme', WEAPON_KEYS[w]) ? 1 : 0;
  for (let i = 0; i < ITEM_COUNT; i++) ITEM_OK[i] = isUnlocked('objet', ITEM_KEYS[i]) ? 1 : 0;
  //#region e5:AL-retrait-cryogel
  for (let i = 0; i < ITEM_COUNT; i++) if (ITEMS[i].retire === true) ITEM_OK[i] = 0; // retiré (Cryogel) : jamais tiré, quel que soit le mode
  //#endregion e5:AL-retrait-cryogel
  for (let u = 0; u < UTIL_COUNT; u++) UTIL_OK[u] = isUnlocked('util', UTIL_KEYS[u]) ? 1 : 0;
  for (let a = 0; a < AGENT_COUNT; a++) AGENT_OK[a] = isUnlocked('agent', AGENT_KEYS[a]) ? 1 : 0;
  AGENT_OK[0] = 1; // l'Éclaireur est toujours jouable
  appliquerBoutique(); // § E6.C11 : effets de la boutique figés pour la partie
  appliquerC12(); // § E6.C12 : mécaniques révélées (terminal, Survoltage)
}

export function isDiscovered(kind, id) {
  const list = data[kind];
  return Array.isArray(list) && list.indexOf(id) >= 0;
}

/** kind : 'evolutions' | 'fusions'. Renvoie true si c'est une première découverte. Hors combat seulement. */
export function discover(kind, id) {
  const list = data[kind];
  if (!Array.isArray(list) || list.indexOf(id) >= 0) return false;
  list.push(id);
  write();
  return true;
}

/** Nombre d'évolutions découvertes (succès « Bibliothécaire » ; lu en combat : un entier, aucune allocation). */
export function evolutionCount() {
  return data.evolutions.length;
}

/** Recette révélée par un succès ('evo:<clé>' ou 'fusion:<clé>'). */
export function isRevealed(key) {
  return data.revealed.indexOf(key) >= 0;
}

/**
 * § E5.X7 (H2) : recette d'évolution e CONNUE du joueur — découverte (le coffre l'a donnée) ou révélée par un succès ;
 * la règle de la Collection (ui-hub.js). Hors combat (cartes, fenêtre d'infos).
 */
export function evoConnue(e) {
  const E = EVOLUTIONS[e];
  return !!E && (isDiscovered('evolutions', E.id) || isRevealed('evo:' + E.key));
}

export function hasSucces(s) {
  return s >= 0 && s < DEFI_COUNT && data.succes.indexOf(DEFIS.list[s].key) >= 0;
}

/** Élément en vente (prix connu, pas encore débloqué, en vente dès le départ ou mis en vente par un succès réussi). */
export function isForSale(key) {
  if (!contenuVenduC11()) return false; // § E6.C11 : contenu passé aux succès (BOUTIQUE_C11.contenuEnVente faux)
  if (!(key in META.prix) || data.unlocked.indexOf(key) >= 0) return false;
  if (META.enVenteDepart.indexOf(key) >= 0) return true;
  for (let s = 0; s < DEFI_COUNT; s++) {
    const D = DEFIS.list[s];
    if (D.reward === key && D.sorte === DEFI_RECOMP.VENTE && data.succes.indexOf(D.key) >= 0) return true;
  }
  return false;
}

function grant(s, countCycles) {
  const D = DEFIS.list[s];
  if (data.succes.indexOf(D.key) >= 0) return false;
  data.succes.push(D.key);
  data.succesDates[D.key] = Date.now();
  if (D.sorte === DEFI_RECOMP.DEBLOQUE) {
    if (data.unlocked.indexOf(D.reward) < 0) data.unlocked.push(D.reward);
  } else if (D.sorte === DEFI_RECOMP.REVELE) {
    if (data.revealed.indexOf(D.reward) < 0) data.revealed.push(D.reward);
  } // VENTE : isForSale le lit dans data.succes
  if (countCycles) runState.succesRun.push(s);
  return true;
}

/** Succès s réussi (defis.flush, hors combat) : récompense appliquée (effective à la partie suivante), Cycles à la partie. */
export function grantSucces(s) {
  if (!(s >= 0 && s < DEFI_COUNT)) return false;
  return grant(s, true);
}

/** Collection : un élément vu ('arme:blaster', 'objet:tesla', 'robot:3'). En mémoire ; écrit par flush(). */
export function see(key) {
  if (data.vu.indexOf(key) >= 0) return false;
  data.vu.push(key);
  return true;
}

export function isSeen(key) {
  return data.vu.indexOf(key) >= 0;
}

function write() {
  if (mode !== 'stockage') return false;
  try {
    localStorage.setItem(STORAGE.metaKey, JSON.stringify(data));
    return true;
  } catch (e) {
    erreurs++; // écriture refusée : la méta vaut pour cette session
    return false;
  }
}

//#region e5:L-textes-guide
/** § E5.L : la consigne `key` a-t-elle déjà été montrée à ce profil ? */
export function consigneVue(key) {
  return data.consignes.indexOf(key) >= 0;
}

/** § E5.L : consigne montrée (en mémoire ; écrite au prochain moment hors combat, comme les « vu »). Rend true la 1re fois. */
export function marquerConsigne(key) {
  if (data.consignes.indexOf(key) >= 0) return false;
  data.consignes.push(key);
  return true;
}

/** § E5.L (A4) : 1er lancement — méta du stockage, aucune partie jouée, aucune consigne vue. */
export function premierLancement() {
  return mode === 'stockage' && data.stats.parties === 0 && data.consignes.length === 0;
}
//#endregion e5:L-textes-guide

/** Écrit les succès et les « vu » de la vague (début de WAVE_CLEAR, pagehide). */
export function flush() {
  return write();
}

/** Nouvelle partie : rien n'est encore compté (defis.reset). */
export function beginRun() {
  runState.counted = false;
  runState.gained = 0;
  runState.succesRun.length = 0;
  journal.debut(); // § E5.X10
}

/**
 * Monnaie d'une partie (§ E4.I.2, remplace le § E4.A.3) : vagues TERMINÉES, k-ième boss, k-ième élite, succès de la
 * partie — chiffres dans META.bareme, calcul dans config.cyclesDetail. Rend le total.
 */
export function cyclesFor(vagues, boss, elites, succes) {
  return cyclesDetail(nat(vagues), nat(boss), nat(elites), nat(succes), {}).total;
}

/**
 * Crédite n unités de la monnaie méta (hors combat). source : 'jeu' (fin de partie) ou 'achat' (réservé à l'étape
 * Steam : AUCUN paiement n'est codé ici). Un solde unique ; deux totaux séparés. Rend le nouveau solde.
 */
export function credit(n, source) {
  const k = nat(n);
  data.cycles += k;
  if (source === 'achat') data.cyclesAchetes += k;
  else data.cyclesTotal += k;
  write();
  return data.cycles;
}

/**
 * Fin de partie (une fois : enterGameOver, ou quitToTitle / restart depuis la pause). summary : compteurs de defis
 * ({ killsByType, boss, elites, coffres, fragments, agent }). Calcule et crédite les Cycles, met à jour les
 * statistiques et lastRun, écrit. Rend lastRun (null si la partie est déjà comptée).
 */
export function finishRun(run, summary) {
  if (runState.counted) return null;
  runState.counted = true;
  const wave = nat(run.wave);
  const vagues = nat(summary.vagues); // § E4.I.2 : vagues TERMINÉES (la vague où l'on meurt ou que l'on quitte ne paie pas)
  if (wave === 0 && runState.succesRun.length === 0) return null; // quittée pendant le premier compte à rebours : pas une partie
  // § E4.I.1 : « Recommencer » pendant la vague 1 reste une partie (robots détruits comptés) mais ne rapporte rien
  const S = data.stats;
  const nSucces = runState.succesRun.length;
  const det = cyclesDetail(vagues, nat(summary.boss), nat(summary.elites), nSucces, {});
  majorerPixelzC11(det); // § E6.C11 : amélioration « Pixelz » (chaque ligne du barème × 1 + effet, arrondie)
  majorerPurgeC2b(det, summary.purgeMul); // § E6.C2b : Purge tenue (chaque ligne × multiplicateur, arrondie)
  const gain = det.total;
  data.cycles += gain;
  data.cyclesTotal += gain;
  runState.gained = gain;
  S.parties++;
  S.vagues += vagues;
  S.tempsJeu += Number.isFinite(run.time) && run.time > 0 ? Math.round(run.time) : 0;
  S.cyclesSucces += det.succes;
  S.kills += nat(run.kills);
  for (let t = 0; t < ENEMY_COUNT; t++) S.killsByType[t] += nat(summary.killsByType[t]);
  S.boss += nat(summary.boss);
  S.elites += nat(summary.elites);
  S.coffres += nat(summary.coffres);
  S.fragments += nat(summary.fragments);
  S.evolutionsFaites += nat(run.evolved);
  S.fusionsFaites += nat(run.fusions);
  S.terminaux += nat(summary.terminaux); // § E6.C12
  // § E5.Q (Femz, 21/11) : la cause du coup mortel (0 : partie quittée, ou mort sans coup du debug — rien de compté)
  const mc = nat(summary.mortCause);
  if (mc > 0 && mc < CAUSE_COUNT) S.mortsParCause[mc]++;
  const a = run.agent >= 0 && run.agent < AGENT_COUNT ? run.agent : 0;
  if (wave > S.meilleureVagueAgent[a]) S.meilleureVagueAgent[a] = wave;
  //#region e5:X10-journal
  // § E5.X10 (audit I5) : relances de cartes de la partie (stats.relances, déclaré au § E4.A.1, jamais rempli avant), et
  // l'entrée du journal — écrite avec le reste, une fois par partie (garde runState.counted)
  S.relances += journal.relancesPartie();
  data.journal.push(journal.entree(run, summary, Date.now()));
  if (data.journal.length > JOURNAL.max) data.journal.splice(0, data.journal.length - JOURNAL.max);
  //#endregion e5:X10-journal
  data.lastRun = {
    date: Date.now(),
    agent: a,
    wave,
    kills: nat(run.kills),
    boss: nat(summary.boss),
    elites: nat(summary.elites),
    succes: runState.succesRun.map((s) => DEFIS.list[s].key),
    vagues,
    cycles: { vagues, vague: det.vague, boss: det.boss, elites: det.elites, succes: det.succes, total: gain },
    solde: data.cycles,
  };
  write();
  return data.lastRun;
}

export function isRunCounted() {
  return runState.counted;
}

/** Achat d'un élément en vente (onglet Déblocages, hors combat). */
export function buy(key) {
  if (typeof key === 'string' && key.startsWith(CLE_BOUTIQUE)) return acheterAmelioration(key.slice(CLE_BOUTIQUE.length)); // § E6.C11
  if (data.unlocked.indexOf(key) >= 0 || (LOCKED.has(key) && mode === 'tout')) return META_BUY.ALREADY;
  if (!isForSale(key)) return META_BUY.NOT_FOR_SALE;
  const p = META.prix[key];
  if (data.cycles < p) return META_BUY.TOO_POOR;
  data.cycles -= p;
  data.unlocked.push(key);
  write();
  return META_BUY.OK;
}

/** Clés en vente pour l'onglet Déblocages : { key, prix, etat: 'vente' | 'debloque' | 'attente', succes } (hors combat). */
export function forSale(out) {
  out.length = 0;
  for (const key in META.prix) {
    let succes = -1;
    for (let s = 0; s < DEFI_COUNT; s++) if (DEFIS.list[s].reward === key && DEFIS.list[s].sorte === DEFI_RECOMP.VENTE) succes = s;
    const etat = data.unlocked.indexOf(key) >= 0 || mode === 'tout' ? 'debloque' : isForSale(key) ? 'vente' : 'attente';
    out.push({ key, prix: META.prix[key], etat, succes });
  }
  return out;
}

export function getCycles() {
  return data.cycles;
}

export function getStats() {
  return data.stats;
}

export function getLastRun() {
  return data.lastRun;
}

//#region e5:X10-journal
/** § E5.X10 : les parties du journal (de la plus ancienne à la plus récente ; lecture seule). */
export function getJournal() {
  return data.journal;
}

/** § E5.X10 : le texte de « Copier mes stats » (hors combat : pause, Noyau). */
export function journalTexte() {
  return journal.texte(data.journal);
}
//#endregion e5:X10-journal

/** Progression remise à zéro (bouton du hub, avec confirmation) : le record et les réglages ne sont pas touchés. */
export function reset() {
  reinit();
  write();
  applyToRun();
}

/** ?debug et tests : 'vierge' | 'depart' | 'tout' (en mémoire, jamais écrit) ou 'stockage' (relit le stockage). */
export function debugPreset(name) {
  if (name === 'stockage') {
    load(null);
    return mode;
  }
  load(name);
  return mode;
}

/** Tests et ?debug seulement (v1 : vide les découvertes). */
export function debugClear() {
  data.evolutions.length = 0;
  data.fusions.length = 0;
}

/** Tests : Cycles posés (en mémoire ; écrits au prochain moment hors combat). */
export function debugSetCycles(n) {
  data.cycles = nat(n);
  return data.cycles;
}

/** Copie de la méta (tests, hub) : hors combat. */
export function inspect(out = {}) {
  out.mode = mode;
  out.erreurs = erreurs;
  out.data = JSON.parse(JSON.stringify(data));
  out.WEAPON_OK = Array.from(WEAPON_OK);
  out.ITEM_OK = Array.from(ITEM_OK);
  out.UTIL_OK = Array.from(UTIL_OK);
  out.AGENT_OK = Array.from(AGENT_OK);
  out.run = { counted: runState.counted, gained: runState.gained, succes: runState.succesRun.slice() };
  return out;
}

//#region e6:C11
// =====================================================================================================================
// § E6.C11 (docs/refonte-vs.md G14) : boutique permanente. data.boutique = { version, rangs: { clé: rang }, off: [clés
// désactivées], depense (Pixelz payés depuis le dernier remboursement : un remboursement les rend TOUS), contenuMigre,
// contenuRendu }. Tout s'écrit hors combat (hub, chargement). Les effets d'une partie sont figés par applyToRun dans
// BOUTIQUE_F (un flottant par amélioration, ordre de BOUTIQUE_C11.ameliorations) et OUTILS_C11 / OUTILS_OK_C11 :
// progression.js, items.js et finishRun ne lisent que ces tableaux typés (aucune allocation, aucune recherche par clé).
// =====================================================================================================================
const B11 = BOUTIQUE_C11;
const CLE_BOUTIQUE = 'boutique:'; // meta.buy('boutique:<clé>') : l'achat d'un rang passe par le même chemin que le contenu
const N_AMEL = B11.ameliorations.length;
/** Indice de chaque amélioration dans BOUTIQUE_F (lu une fois à l'import par les modules qui appliquent les effets). */
export const BOUTIQUE_IDX = {};
for (let i = 0; i < N_AMEL; i++) BOUTIQUE_IDX[B11.ameliorations[i].key] = i;
/** Effet total ACTIF de chaque amélioration pour la partie (0 : pas de rang, désactivée, ou boutique éteinte). */
export const BOUTIQUE_F = new Float64Array(N_AMEL);
const OUTIL_KEYS = ['relancer', 'passer', 'bannir', 'verrouiller']; // ordre des compteurs des cartes (progression.OUT)
/** Relancer, Passer, Bannir, Verrouiller : utilisations par partie données par la boutique (rangs actifs). */
export const OUTILS_C11 = new Int32Array(4);
/** Outil débloqué par son succès (bouton affiché sous les cartes de niveau, ligne achetable en boutique). */
export const OUTILS_OK_C11 = new Uint8Array(4);

function boutiqueVierge(b) {
  b.version = 0;
  b.rangs = {};
  b.off = [];
  b.depense = 0;
  b.contenuMigre = false;
  b.contenuRendu = 0;
  return b;
}
function reinitBoutique() {
  data.boutique = boutiqueVierge({});
}
reinitBoutique();

/** Lit data.boutique d'une sauvegarde ; tout ce qui est illisible est ignoré (jamais d'erreur), rangs bornés à la table. */
function lireBoutique(o) {
  const b = data.boutique;
  if (!objetLisible(o)) return;
  b.version = nat(o.version);
  if (objetLisible(o.rangs)) {
    for (const k in o.rangs) {
      const A = ameliorationC11(k);
      if (A && !A.parVictoire && nat(o.rangs[k]) > 0) b.rangs[k] = Math.min(A.rangs, nat(o.rangs[k])); // rangs en trop : leur prix reste dans depense
    }
  }
  b.off.push(...strs(o.off).filter((k) => ameliorationC11(k) !== null));
  b.depense = nat(o.depense);
  b.contenuMigre = o.contenuMigre === true;
  b.contenuRendu = nat(o.contenuRendu);
}

/**
 * Migration d'une sauvegarde (load, mode 'stockage') : version notée une fois ; quand le contenu quitte la boutique
 * (contenuEnVente faux), ce qui a été acheté RESTE débloqué et, si migration.rembourserContenu, son prix actuel est rendu
 * — une seule fois par profil (contenuMigre). Jamais un Pixel retiré. Rend vrai s'il faut écrire.
 */
function migrerBoutique() {
  if (!B11.actif) return false;
  const b = data.boutique;
  let ecrire = false;
  if (b.version < B11.migration.version) {
    b.version = B11.migration.version;
    ecrire = true;
  }
  if (!B11.contenuEnVente && !b.contenuMigre) {
    let rendu = 0;
    if (B11.migration.rembourserContenu) for (const k in META.prix) if (data.unlocked.indexOf(k) >= 0) rendu += META.prix[k];
    data.cycles += rendu;
    b.contenuRendu += rendu;
    b.contenuMigre = true;
    ecrire = true;
  }
  return ecrire;
}

/** Le contenu de META.prix est-il encore en vente ? (vrai sans la boutique de C11, ou avec contenuEnVente). */
function contenuVenduC11() {
  return !B11.actif || B11.contenuEnVente;
}
export { contenuVenduC11 as contenuEnVente };

/**
 * Contenu passé aux succès (contenuEnVente faux) : débloqué d'office s'il était en vente dès le départ, ou si le succès
 * qui le « mettait en vente » est réussi (C12 remplacera ces succès par ceux de G15). Hors combat.
 */
function contenuOffertC11(k) {
  if (C12.actif) return false; // § E6.C12 : les succès de G15 donnent le contenu (et la migration de C12 ce qui était acquis)
  if (contenuVenduC11() || !(k in META.prix)) return false;
  if (META.enVenteDepart.indexOf(k) >= 0) return true;
  for (let s = 0; s < DEFI_COUNT; s++) {
    const D = DEFIS.list[s];
    if (D.reward === k && D.sorte === DEFI_RECOMP.VENTE && data.succes.indexOf(D.key) >= 0) return true;
  }
  return false;
}

/** Outil (relancer, passer, bannir, verrouiller) débloqué par son succès : clé 'outil:<clé>' dans data.unlocked. */
export function outilDebloque(key) {
  return data.unlocked.indexOf('outil:' + key) >= 0;
}

/** C12 et tests : débloque l'outil (ou toute amélioration « après succès ») ; écrit (hors combat). */
export function debloquerOutil(key) {
  const A = ameliorationC11(key);
  if (!A || !A.apresSucces || outilDebloque(key)) return false;
  data.unlocked.push('outil:' + key);
  write();
  applyToRun();
  return true;
}

/** Clé de la 1re victoire (vague 30) dans data.unlocked : elle donne les améliorations parVictoire (Résurrection). */
const CLE_VICTOIRE = 'victoire:partie';

/** La 1re victoire (partie complète, pas l'Initiation) a-t-elle été remportée ? */
export function victoireFaite() {
  return data.unlocked.indexOf(CLE_VICTOIRE) >= 0;
}

/** Écran de victoire de C2 (partie complète) : note la 1re victoire et donne Résurrection. Hors combat. Vrai si nouveau. */
export function marquerVictoire() {
  if (victoireFaite()) return false;
  data.unlocked.push(CLE_VICTOIRE);
  write();
  applyToRun();
  return true;
}

/** Rang de l'amélioration (0 à A.rangs) : acheté, ou donné par la 1re victoire (parVictoire, jamais stocké). */
export function rangAmelioration(key) {
  const A = ameliorationC11(key);
  if (A !== null && A.parVictoire) return victoireFaite() ? A.rangs : 0;
  const r = data.boutique.rangs[key];
  return r > 0 ? r : 0;
}

/** Rangs achetés en tout (N de la formule de prix ; les rangs donnés par la victoire n'y sont pas). */
export function rangsAchetes() {
  let n = 0;
  for (const k in data.boutique.rangs) {
    const A = ameliorationC11(k);
    if (A === null || !A.parVictoire) n += data.boutique.rangs[k];
  }
  return n;
}

/** Amélioration visible : boutique allumée, succès fait si elle en demande un, 1re victoire si elle en vient. */
export function ameliorationOuverte(key) {
  const A = ameliorationC11(key);
  return B11.actif && A !== null && (!A.apresSucces || outilDebloque(key)) && (!A.parVictoire || victoireFaite());
}

/** Prix du prochain rang (−1 : au maximum ou inconnue). */
export function prixAmelioration(key) {
  const A = ameliorationC11(key);
  if (!A || A.parVictoire) return -1; // donnée par la victoire : aucun prix
  const r = rangAmelioration(key);
  return r >= A.rangs ? -1 : prixC11(A.base, r, rangsAchetes());
}

/** Amélioration active en partie (achetée et pas désactivée). */
export function ameliorationActive(key) {
  return rangAmelioration(key) > 0 && data.boutique.off.indexOf(key) < 0;
}

/** Achat d'un rang (meta.buy('boutique:<clé>'), hub). Rend META_BUY.*. Hors combat. */
export function acheterAmelioration(key) {
  const A = ameliorationC11(key);
  if (!ameliorationOuverte(key) || A.parVictoire) return META_BUY.NOT_FOR_SALE; // donnée par la victoire, jamais vendue
  const p = prixAmelioration(key);
  if (p < 0) return META_BUY.ALREADY;
  if (data.cycles < p) return META_BUY.TOO_POOR;
  data.cycles -= p;
  data.boutique.rangs[key] = rangAmelioration(key) + 1;
  data.boutique.depense += p;
  write();
  applyToRun();
  return META_BUY.OK;
}

/** Désactive / réactive une amélioration achetée (rien n'est rendu). Rend le nouvel état actif, ou null (pas de rang). */
export function basculerAmelioration(key) {
  if (!B11.actif || rangAmelioration(key) === 0) return null;
  const off = data.boutique.off;
  const i = off.indexOf(key);
  if (i >= 0) off.splice(i, 1);
  else off.push(key);
  write();
  applyToRun();
  return i >= 0;
}

/** Pixelz qu'un remboursement total rendrait. */
export function remboursable() {
  return data.boutique.depense;
}

/** Remboursement total (G14, comme VS) : tous les Pixelz payés reviennent, tous les rangs repartent à 0 (N aussi). */
export function rembourserBoutique() {
  if (!B11.actif) return 0;
  const b = data.boutique;
  const n = b.depense;
  data.cycles += n;
  b.rangs = {};
  b.off.length = 0;
  b.depense = 0;
  write();
  applyToRun();
  return n;
}

/** applyToRun : effets actifs (BOUTIQUE_F), compteurs et déblocages des outils des cartes. */
function appliquerBoutique() {
  for (let i = 0; i < N_AMEL; i++) {
    const A = B11.ameliorations[i];
    BOUTIQUE_F[i] = B11.actif && ameliorationActive(A.key) && (!A.apresSucces || outilDebloque(A.key)) ? effetC11(A, rangAmelioration(A.key)) : 0;
  }
  for (let k = 0; k < 4; k++) {
    OUTILS_OK_C11[k] = B11.actif && outilDebloque(OUTIL_KEYS[k]) ? 1 : 0;
    OUTILS_C11[k] = OUTILS_OK_C11[k] === 1 ? Math.round(BOUTIQUE_F[BOUTIQUE_IDX[OUTIL_KEYS[k]]]) : 0;
  }
}

/** finishRun : chaque ligne du barème × (1 + Pixelz), arrondie — le bilan reste une somme juste (⚑ ligne à part, C2). */
function majorerPixelzC11(det) {
  const e = BOUTIQUE_F[BOUTIQUE_IDX.pixelz];
  if (!(e > 0)) return;
  det.vague = Math.round(det.vague * (1 + e));
  det.boss = Math.round(det.boss * (1 + e));
  det.elites = Math.round(det.elites * (1 + e));
  det.succes = Math.round(det.succes * (1 + e));
  det.total = det.vague + det.boss + det.elites + det.succes;
}
//#endregion e6:C11

export { KINDS };

//#region e6:C2
// § E6.C2 (G1, Initiation) : AJOUT ISOLÉ au chantier C2 (C11 travaille sur ce fichier en même temps). L'Initiation gagnée
// est une clé de `unlocked` (PARTIE_C2.initiation.cle) : écrite avec le reste (write), lue par main.js au départ d'une
// partie. 'tout' (défaut de ?debug) : faite ; 'vierge' / 'depart' : à faire (marquée en mémoire seulement).
import { PARTIE_C2 } from './config.js';
/** L'Initiation (1re partie, 10 vagues) est-elle gagnée sur ce profil ? */
export function initiationFaite() {
  return mode === 'tout' || data.unlocked.indexOf(PARTIE_C2.initiation.cle) >= 0;
}
/** Victoire de l'Initiation (hors combat : écran de fin) : débloque la partie complète et l'écrit. Rend true si c'est neuf. */
export function marquerInitiation() {
  const k = PARTIE_C2.initiation.cle;
  if (data.unlocked.indexOf(k) >= 0) return false;
  data.unlocked.push(k);
  write();
  return true;
}
//#endregion e6:C2

//#region e6:C12
// =====================================================================================================================
// § E6.C12 (docs/refonte-vs.md G15, G18) : clés débloquées par les succès (cleDebloquee : Ascension, outils, mécaniques),
// mécaniques révélées pour la partie (REVELE_C12 : terminal dès la 2e partie, Survoltage après son succès), fenêtres
// d'une ligne à montrer (data.revele = déblocages déjà présentés) et migration d'une sauvegarde d'avant C12 (une fois :
// data.c12.version). Tout est hors combat (chargement, départ de partie, écran de fin).
// =====================================================================================================================
import { R12_SURVOLTAGE, R12_TERMINAL, REVELE_C12, SUCCES_C12 as C12 } from './config.js';

function reinitC12() {
  data.c12 = { version: C12.migration.version }; // profil vierge ou remis à zéro : rien à migrer
  data.revele = [];
}
reinitC12();

/** Relit data.c12 et data.revele (load). Absent : version 0 (sauvegarde d'avant C12, migrée ensuite). */
function lireC12(o) {
  const c = objetLisible(o.c12) ? o.c12 : null;
  data.c12.version = c !== null ? nat(c.version) : 0;
  data.revele.length = 0;
  data.revele.push(...strs(o.revele));
}

/** Vrai si la clé (« ascension:bastion », « outil:relancer », « mecanique:survoltage »…) est dans data.unlocked. */
export function cleDebloquee(cle) {
  return data.unlocked.indexOf(cle) >= 0;
}

function pousser(liste, k) {
  if (liste.indexOf(k) < 0) liste.push(k);
}

/**
 * Migration (load, mode 'stockage', une fois par version) d'une sauvegarde d'avant C12. Jamais un déblocage retiré :
 *  1. ce que C12 verrouille en plus (SUCCES_C12.verrous) était jouable : il reste débloqué ;
 *  2. chaque succès réussi donne sa récompense de G15 (rejouée : boss1 → Shinobi, vague3 → Relancer…), et son ANCIENNE
 *     récompense si elle débloquait ou mettait EN VENTE (DEFIS.avantC10, DEFIS.avantC12) : « en vente » devient
 *     « débloqué » (le contenu n'est plus vendu) — la Sauvegarde mise en vente par boss1 (avant C10b) ou kills2000
 *     (C10b) reste à vous ;
 *  3. ce qui était déjà débloqué ne fait pas de fenêtre (déjà connu).
 * Rend vrai s'il faut écrire.
 */
function migrerC12() {
  if (!C12.actif) return false;
  const c = data.c12;
  if (c.version >= C12.migration.version) return false;
  const ancien = data.stats.parties > 0 || data.succes.length > 0 || data.unlocked.length > 0;
  const avant = data.unlocked.slice();
  if (ancien) {
    for (const kind in C12.verrous) for (const k of C12.verrous[kind]) {
      pousser(data.unlocked, kind + ':' + k);
      avant.push(kind + ':' + k);
    }
    for (let s = 0; s < DEFI_COUNT; s++) {
      const D = DEFIS.list[s];
      if (data.succes.indexOf(D.key) < 0) continue;
      if (D.sorte === DEFI_RECOMP.DEBLOQUE) pousser(data.unlocked, D.reward);
      else if (D.sorte === DEFI_RECOMP.REVELE) pousser(data.revealed, D.reward);
      const anciens = [DEFIS.avantC10 ? DEFIS.avantC10[D.key] : null, DEFIS.avantC12 ? DEFIS.avantC12[D.key] : null];
      for (const A of anciens) if (A && A.sorte !== DEFI_RECOMP.REVELE && A.reward !== D.reward) pousser(data.unlocked, A.reward);
    }
    // un record d'avant C2 qui vaut Initiation faite (PARTIE_C2.initiation.recordSuffit) : le succès « Initiation réussie »
    // ne se jouera jamais — accordé sans Pixelz (comme la migration v1 → v2), avec la partie complète
    let best = 0;
    try {
      const b = JSON.parse(localStorage.getItem(STORAGE.bestKey) || 'null');
      if (b && Number.isFinite(b.wave)) best = Math.floor(b.wave);
    } catch (e) {
      erreurs++;
    }
    const I = PARTIE_C2.initiation;
    const sI = DEFIS.list.findIndex((D) => D.key === 'initiation');
    if (I.recordSuffit > 0 && best >= I.recordSuffit && sI >= 0) {
      grant(sI, false);
      pousser(data.unlocked, I.cle);
      avant.push(I.cle);
    }
  }
  for (const k of avant) pousser(data.revele, k);
  c.version = C12.migration.version;
  return true;
}

/** applyToRun : mécaniques révélées pour la partie (lues par les accesseurs de config, jamais par image). */
function appliquerC12() {
  REVELE_C12[R12_TERMINAL] = !C12.actif || mode === 'tout' || data.stats.parties >= C12.terminalDesPartie ? 1 : 0;
  REVELE_C12[R12_SURVOLTAGE] = C12.actif && (mode === 'tout' || cleDebloquee('mecanique:survoltage')) ? 1 : 0;
}

const RANG_FENETRE = ['outil', 'mecanique', 'ascension', 'partie', 'victoire', 'agent', 'util', 'arme', 'objet', 'skin'];
function rangFenetre(k) {
  const r = RANG_FENETRE.indexOf(k.slice(0, k.indexOf(':')));
  return r < 0 ? RANG_FENETRE.length : r;
}

/**
 * Déblocages à présenter (fenêtres d'une ligne, G18) : récompenses DEBLOQUE des succès réussis, pas encore présentées,
 * mécaniques d'abord (outils, mécaniques, Ascension…), puis agents et contenu. out : tableau réutilisé. Hors combat.
 */
export function aPresenterC12(out) {
  out.length = 0;
  if (!C12.actif || mode === 'tout') return out;
  for (let s = 0; s < DEFI_COUNT; s++) {
    const D = DEFIS.list[s];
    if (D.sorte !== DEFI_RECOMP.DEBLOQUE || data.succes.indexOf(D.key) < 0) continue;
    if (data.revele.indexOf(D.reward) >= 0 || out.indexOf(D.reward) >= 0) continue;
    out.push(D.reward);
  }
  out.sort((a, b) => rangFenetre(a) - rangFenetre(b));
  return out;
}

/** La fenêtre du déblocage `key` a été montrée (en mémoire ; écrite au prochain moment hors combat). */
export function marquerRevele(key) {
  if (data.revele.indexOf(key) >= 0) return false;
  data.revele.push(key);
  return true;
}
//#endregion e6:C12

//#region e6:C2b
// § E6.C2b (G8, Purge) : AJOUT ISOLÉ (C12 travaille sur ce fichier). La Purge est débloquée par la 1re victoire d'une partie
// complète (clé « victoire:partie » de C11b, lue AVANT d'être écrite pour cette victoire) ; méta 'tout' (tests, joueur-robot) : oui.
/** La Purge suit-elle une victoire de ce profil ? (lu par main.js au moment de la victoire, avant marquerVictoire) */
export function purgeDebloquee() {
  return mode === 'tout' || victoireFaite();
}
/** finishRun : chaque ligne du barème × multiplicateur de la Purge (1 à PURGE_C2B.mulMax), arrondie — le bilan reste une somme juste. */
function majorerPurgeC2b(det, mul) {
  if (!(mul > 1)) return;
  det.vague = Math.round(det.vague * mul);
  det.boss = Math.round(det.boss * mul);
  det.elites = Math.round(det.elites * mul);
  det.succes = Math.round(det.succes * mul);
  det.total = det.vague + det.boss + det.elites + det.succes;
}
//#endregion e6:C2b

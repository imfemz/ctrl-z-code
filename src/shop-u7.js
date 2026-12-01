// LOT : marchand, § E6.U7 (ARCHITECTURE.md ; décision de Femz du 30/11, maquette docs/refonte/propositions/u7-marchand.png).
// Le Décryptage vend aussi des PASSIFS (un niveau d'un passif tenu, ou un passif nouveau s'il reste une place) et de la
// RÉPARATION (« Réparation » : +UI_U7.marchand.reparation.pv PV ; « Réparation complète » : tous les PV qui manquent). Plus de
// soin gratuit à l'arrivée (shop.open lit UI_U7.marchand.soinArrivee). Réglages : UI_U7.marchand (config.js, région e6:U7).
// Hors combat (écran du Décryptage, jeu figé) : les chaînes des lignes sont construites ici ; les objets de la vue sont
// créés une fois (init) et réécrits sur place.
//
// Offres (shop.buy) : au-delà des offres d'arme (w × 8 + k < WEAPON_COUNT × 8) —
//   BASE + k        (k < 6)  : un niveau du passif de la case k de la rangée des passifs (items.idCase(k)) ;
//   BASE + 8 + j    (j < 4)  : le passif nouveau n° j tiré à l'ouverture ;
//   BASE + 16 / BASE + 17    : Réparation / Réparation complète.
import { BANS, P, rand, run } from './state.js';
import { BONUS_COUNT, BUY, ITEMS, ITEM_COUNT, PROGRESSION, UI_U7, WEAPON_COUNT, WEAPONS, ligneBonusC5, rareteNiveauArme } from './config.js';
import { EVOLUTIONS } from './config.js'; // § E6.U7 (Décryptage C) : nom d'une arme évoluée

export const OFFRE_U7 = WEAPON_COUNT * 8;
const CASES = 6;
const NEUFS_MAX = 4;
const O_CASE = OFFRE_U7;
const O_NEUF = OFFRE_U7 + 8;
const O_REPARER = OFFRE_U7 + 16;
const O_TOUT = OFFRE_U7 + 17;
export const O_RELANCE = OFFRE_U7 + 18; // § E6.U7 (Décryptage C) : « Autres offres » (nouveau tirage des cartes)
export const OFFRE_U7_FIN = OFFRE_U7 + 19;
// offres d'arme du marchand (shop.js) : w × 8 + k
const K_NIVEAU = 6;
const K_SURVOLTAGE = 7;

let ctx = null;
const descr = {}; // sortie de items.describe (réécrite)
// passifs nouveaux tirés à l'ouverture : sorte (0 bonus, 1 objet), identifiant ; −1 : aucun
const neufSorte = new Int8Array(NEUFS_MAX).fill(-1);
const neufId = new Int16Array(NEUFS_MAX).fill(-1);
let nNeufs = 0;
// niveaux déjà pris pendant la visite (par case de la rangée, et par passif nouveau)
const prisCase = new Uint8Array(CASES);
const prisNeuf = new Uint8Array(NEUFS_MAX);
// candidats du tirage (tableaux fixes)
const candSorte = new Int8Array(BONUS_COUNT + ITEM_COUNT);
const candId = new Int16Array(BONUS_COUNT + ITEM_COUNT);
const achats = new Int32Array(3); // passifs, réparations, PV réparés (tests)

function ligneVide() {
  return { offre: -1, sorte: '', id: -1, nom: '', icone: '', niveau: 0, niveauApres: 0, neuf: false, ligne: '', prix: 0, abordable: false };
}
/** La vue du marchand U7 (persistante, dans shop.getView().u7). */
export const vue = {
  actif: false,
  passifs: [],
  nPassifs: 0,
  places: 0,
  placesMax: CASES,
  reparer: { offre: O_REPARER, pv: 0, prix: 0, abordable: false, dispo: false },
  tout: { offre: O_TOUT, pv: 0, prix: 0, abordable: false, dispo: false },
  pv: 0,
  pvMax: 0,
};
for (let k = 0; k < CASES + NEUFS_MAX; k++) vue.passifs.push(ligneVide());

export function init(context) {
  ctx = context;
}

//#region Décryptage C (§ E6.U7, UI_U7.decryptage)
// Quatre offres tirées à l'ouverture parmi ce qui s'achète, une par candidat (aucune répétition), au poids de leur sorte ;
// « Autres offres » retire (une fois par visite) en évitant les offres montrées si possible. Une carte achetée est
// « prise » (une fois par visite). Le marchand (shop.js) dit ce qu'une arme possédée propose : dispoArme(w) = 0 rien,
// 1 un niveau, 2 le survoltage. Tableaux fixes : rien n'est alloué au tirage.
const CARTES = 8;
const cartesOffre = new Int32Array(CARTES).fill(-1);
const cartesPrise = new Uint8Array(CARTES);
let nCartes = 0;
let relancesC = 0;
let dispoArme = null;
const candC = new Int32Array(WEAPON_COUNT + CASES + NEUFS_MAX);
const poidsC = new Float64Array(WEAPON_COUNT + CASES + NEUFS_MAX);
/** shop.js : ce que propose l'arme w (0 rien, 1 un niveau, 2 le survoltage). */
export function lier(fn) {
  dispoArme = fn;
}
export function cActif() {
  return UI_U7.actif && UI_U7.decryptage.actif;
}
function montreeC(o) {
  for (let i = 0; i < nCartes; i++) if (cartesOffre[i] === o) return true;
  return false;
}
/** Candidats du tirage (offre, poids) ; eviter : écarte les offres montrées. Rend leur nombre. */
function candidatsC(eviter) {
  const P = UI_U7.decryptage.poids;
  let n = 0;
  const pousser = (o, w) => {
    if (w > 0 && !(eviter && montreeC(o))) {
      candC[n] = o;
      poidsC[n++] = w;
    }
  };
  const W = ctx.weapons;
  for (let w = 0; w < WEAPON_COUNT; w++) {
    if (W.owned[w] !== 1 || dispoArme === null) continue;
    const d = dispoArme(w);
    if (d === 1) pousser(w * 8 + K_NIVEAU, P.arme);
    else if (d === 2) pousser(w * 8 + K_SURVOLTAGE, P.survoltage);
  }
  const I = ctx.items;
  if (I) {
    const nc = I.getSlotCount();
    for (let k = 0; k < nc && k < CASES; k++) {
      const id = I.idCase(k);
      if (id < 0 || I.niveauCase(k) >= I.maxCase(k) || (id >= ITEM_COUNT && id < I.PB_C6)) continue;
      pousser(O_CASE + k, P.passifMonte);
    }
    if (I.placePassifLibre()) {
      for (let j = 0; j < nNeufs; j++) {
        const ok = neufSorte[j] === 0 ? bonusNeufOk(neufId[j]) : I.etatCarte(neufId[j]) === 1;
        if (ok) pousser(O_NEUF + j, P.passifNeuf);
      }
    }
  }
  return n;
}
/** Tire les cartes de la visite (eviter : autres que celles montrées, s'il y en a assez). */
function tirerC(eviter) {
  const voulu = Math.min(UI_U7.decryptage.offres, CARTES);
  let n = candidatsC(eviter);
  if (eviter && n < voulu) n = candidatsC(false); // pas assez de nouvelles offres : on reprend tout
  nCartes = 0;
  cartesPrise.fill(0);
  for (let i = 0; i < CARTES; i++) {
    vue.cartes[i].nom = ''; // cartes à blanc : rien de figé d'un tirage à l'autre
    vue.cartes[i].prise = false;
    vue.cartes[i].offre = -1;
  }
  while (nCartes < voulu && n > 0) {
    let somme = 0;
    for (let k = 0; k < n; k++) somme += poidsC[k];
    let r = rand() * somme;
    let k = 0;
    while (k < n - 1 && r >= poidsC[k]) r -= poidsC[k++];
    cartesOffre[nCartes++] = candC[k];
    candC[k] = candC[n - 1];
    poidsC[k] = poidsC[n - 1];
    n--;
  }
  for (let i = nCartes; i < CARTES; i++) cartesOffre[i] = -1;
}
/** « Autres offres » : un nouveau tirage s'il en reste ; false sinon. */
function relancerC() {
  if (relancesC <= 0) return false;
  relancesC--;
  tirerC(true);
  return true;
}
/** Une offre achetée : sa carte est prise pour la visite. */
export function marquerPrise(o) {
  for (let i = 0; i < nCartes; i++) if (cartesOffre[i] === o) cartesPrise[i] = 1;
}
function carteVide() {
  return { offre: -1, sorte: '', nom: '', icone: '', tag: '', gain: '', prix: 0, abordable: false, prise: false, rarete: 0, manque: 0 };
}
vue.cartes = [];
for (let i = 0; i < CARTES; i++) vue.cartes.push(carteVide());
vue.nCartes = 0;
vue.relances = 0;
vue.relancesMax = 0;
vue.relance = O_RELANCE;
/**
 * Remplit vue.cartes à partir de la vue du marchand (shop.getView : armes, niveaux, survoltage) et des passifs déjà
 * décrits par remplir(). Hors combat.
 */
export function remplirCartes(view, money) {
  vue.nCartes = 0;
  vue.relances = relancesC;
  vue.relancesMax = UI_U7.decryptage.relances;
  if (!cActif()) return;
  const T = UI_U7.decryptage.textes;
  // une carte garde SA place (indice i) ; une carte prise garde ce qu'elle montrait à l'achat (le passif nouveau acheté
  // n'est plus « nouveau », l'arme a déjà monté)
  for (let i = 0; i < nCartes; i++) {
    const o = cartesOffre[i];
    const c = vue.cartes[i];
    const prise = cartesPrise[i] === 1;
    if (prise && c.offre === o && c.prise) continue;
    c.offre = o;
    c.prise = prise;
    if (prise && c.nom) {
      c.prise = true; // achetée à l'instant : on fige la carte telle qu'elle était
      continue;
    }
    if (o < OFFRE_U7) {
      const w = o >> 3;
      const v = view.weapons[w];
      const evo = ctx.weapons.evolved ? ctx.weapons.evolved[w] : 0;
      c.nom = evo > 0 && EVOLUTIONS[evo - 1] ? EVOLUTIONS[evo - 1].name : WEAPONS[w].name;
      c.icone = evo > 0 && EVOLUTIONS[evo - 1] ? 'sr-e' + (evo - 1) : 'sr-w' + w;
      if ((o & 7) === K_SURVOLTAGE) {
        const oc = v.overcharge;
        c.sorte = 'survoltage';
        c.tag = T.survoltage;
        c.gain = T.survoltageGain.replace('{a}', String(oc.percent)).replace('{b}', String(oc.nextPercent));
        c.prix = oc.cost;
        c.abordable = oc.available && oc.affordable;
        c.rarete = rareteNiveauArme(v.niveau);
      } else {
        const m = v.montee;
        c.sorte = 'arme';
        c.tag = T.niveau.replace('{a}', String(m.from)).replace('{b}', String(m.to));
        const g = (m.lignes || '').replace(/^\n/, '');
        const nl = g.indexOf('\n');
        c.gain = nl >= 0 ? g.slice(0, nl) : g;
        c.prix = m.cost;
        c.abordable = m.available && m.affordable;
        c.rarete = rareteNiveauArme(m.available ? m.to : v.niveau);
      }
    } else {
      let L = null;
      for (let k = 0; k < vue.nPassifs; k++) if (vue.passifs[k].offre === o) L = vue.passifs[k];
      if (L === null) {
        c.offre = -1; // plus achetable (rangée pleine entre-temps) : la carte disparaît
        continue;
      }
      {
        c.sorte = L.neuf ? 'passifNeuf' : 'passif';
        c.nom = L.nom;
        c.icone = L.icone;
        c.tag = L.neuf ? T.nouveau : T.niveau.replace('{a}', String(L.niveau)).replace('{b}', String(L.niveauApres));
        c.gain = L.ligne;
        c.prix = L.prix;
        c.abordable = L.abordable;
        c.rarete = rareteNiveauArme(L.niveauApres);
      }
    }
    c.manque = c.prix - money > 0 ? Math.ceil(c.prix - money) : 0;
  }
  vue.nCartes = nCartes;
  for (let k = nCartes; k < CARTES; k++) vue.cartes[k].offre = -1;
}
//#endregion Décryptage C

export function actif() {
  return UI_U7.actif;
}

/** Soin gratuit à l'arrivée (part des PV max) : celui d'U7 (0 : aucun) au lieu de SHOP.repairOnArrival. */
export function soinArrivee(avant) {
  return UI_U7.actif ? UI_U7.marchand.soinArrivee : avant;
}

/** Le bonus b peut-il arriver (ni banni, ni au max, une place libre) ? */
function bonusNeufOk(b) {
  const B = PROGRESSION.bonuses[b];
  return BANS.bonuses[b] !== 1 && ctx.progression.getStacks(b) === 0 && B.maxStacks > 0 && ctx.items.placePassifLibre();
}

/** Ouverture du Décryptage : tire les passifs nouveaux de la visite, remet les achats de la visite à zéro. */
export function ouvrir() {
  prisCase.fill(0);
  prisNeuf.fill(0);
  nNeufs = 0;
  neufSorte.fill(-1);
  neufId.fill(-1);
  relancesC = UI_U7.decryptage.relances; // § E6.U7 (Décryptage C)
  if (!UI_U7.actif || !ctx.items || !ctx.items.placePassifLibre()) {
    if (cActif()) tirerC(false);
    return;
  }
  let n = 0;
  for (let b = 0; b < BONUS_COUNT; b++) {
    if (!bonusNeufOk(b)) continue;
    candSorte[n] = 0;
    candId[n++] = b;
  }
  for (let i = 0; i < ITEM_COUNT; i++) {
    if (ctx.items.etatCarte(i) !== 1) continue;
    candSorte[n] = 1;
    candId[n++] = i;
  }
  const voulu = Math.min(UI_U7.marchand.passifs.neufs, NEUFS_MAX);
  while (nNeufs < voulu && n > 0) {
    let k = Math.floor(rand() * n);
    if (k >= n) k = n - 1;
    neufSorte[nNeufs] = candSorte[k];
    neufId[nNeufs++] = candId[k];
    candSorte[k] = candSorte[n - 1];
    candId[k] = candId[n - 1];
    n--;
  }
  if (cActif()) tirerC(false); // § E6.U7 (Décryptage C) : les quatre offres de la visite
}

function prixMonter(niveau) {
  const T = UI_U7.marchand.passifs.monter;
  return T[niveau - 1 < T.length ? (niveau >= 1 ? niveau - 1 : 0) : T.length - 1];
}

function prixTout(manque) {
  const C = UI_U7.marchand.complete;
  const p = Math.ceil(manque * C.prixParPv);
  return p > C.min ? p : C.min;
}

/** Remplit la vue (hors combat) ; money = fragments. */
export function remplir(money) {
  vue.actif = UI_U7.actif;
  vue.nPassifs = 0;
  if (!UI_U7.actif || !ctx.items) return vue;
  const I = ctx.items;
  const M = UI_U7.marchand;
  vue.places = I.getSlotCount();
  // 1. un niveau de plus pour chaque passif tenu (cases de la rangée)
  for (let k = 0; k < vue.places && k < CASES; k++) {
    const id = I.idCase(k);
    const a = I.niveauCase(k);
    if (id < 0 || a >= I.maxCase(k) || id >= ITEM_COUNT && id < I.PB_C6) continue; // objet né d'une fusion : niveaux au coffre seulement
    const L = vue.passifs[vue.nPassifs++];
    L.offre = O_CASE + k;
    L.neuf = false;
    L.niveau = a;
    L.niveauApres = a + 1;
    decrire(L, id, a, a + 1);
    L.prix = prixMonter(a);
    L.abordable = prisCase[k] < M.passifs.parVisite && money >= L.prix;
  }
  // 2. les passifs nouveaux de la visite (s'il reste une place)
  const place = I.placePassifLibre();
  for (let j = 0; j < nNeufs; j++) {
    if (prisNeuf[j] > 0) continue;
    const id = neufSorte[j] === 0 ? I.PB_C6 + neufId[j] : neufId[j];
    const ok = neufSorte[j] === 0 ? bonusNeufOk(neufId[j]) : I.etatCarte(neufId[j]) === 1;
    if (!ok || !place) continue;
    const L = vue.passifs[vue.nPassifs++];
    L.offre = O_NEUF + j;
    L.neuf = true;
    L.niveau = 0;
    L.niveauApres = 1;
    decrire(L, id, 0, 1);
    L.prix = M.passifs.neuf;
    L.abordable = money >= L.prix;
  }
  for (let k = vue.nPassifs; k < vue.passifs.length; k++) vue.passifs[k].offre = -1;
  // 3. réparation
  vue.pv = Math.round(P.hp);
  vue.pvMax = Math.round(P.maxHp);
  const manque = P.maxHp - P.hp;
  const R = vue.reparer;
  R.pv = Math.max(0, Math.min(M.reparation.pv, Math.round(manque)));
  R.prix = M.reparation.prix;
  R.dispo = manque >= 1;
  R.abordable = R.dispo && money >= R.prix;
  const T = vue.tout;
  T.pv = Math.max(0, Math.round(manque));
  T.prix = prixTout(manque);
  T.dispo = manque >= 1;
  T.abordable = T.dispo && money >= T.prix;
  return vue;
}

/** Nom, icône et ligne d'un passif (identifiant de la rangée : objet < ITEM_COUNT, bonus ≥ PB_C6) du niveau a au niveau b. */
function decrire(L, id, a, b) {
  const I = ctx.items;
  if (id >= I.PB_C6) {
    const B = PROGRESSION.bonuses[id - I.PB_C6];
    L.sorte = 'bonus';
    L.id = id - I.PB_C6;
    L.nom = B.name;
    L.icone = 'sr-b-' + B.key;
    L.ligne = ligneBonusC5(B, a, b);
    return;
  }
  I.describe(id, ITEMS[id].tier, descr, b - a);
  L.sorte = 'objet';
  L.id = id;
  L.nom = descr.name;
  L.icone = descr.icon || 'sr-b-default';
  const parts = descr.desc.split('\n');
  L.ligne = parts.length > 1 ? parts[1] : parts[0]; // la ligne chiffrée (« Chance : 0 → 5 % ») ; la phrase seulement à défaut
}

/** Achat d'une offre U7 (offerId ≥ OFFRE_U7) : BUY.*. */
export function acheter(offerId) {
  if (!UI_U7.actif) return BUY.INVALID;
  if (offerId === O_RELANCE) return cActif() && relancerC() ? BUY.OK : BUY.MAXED; // § E6.U7 : « Autres offres »
  const I = ctx.items;
  const M = UI_U7.marchand;
  const money = run.fragments;
  remplir(money);
  if (offerId === O_REPARER || offerId === O_TOUT) {
    const R = offerId === O_REPARER ? vue.reparer : vue.tout;
    if (!R.dispo) return BUY.MAXED;
    if (!ctx.progression.spendFragments(R.prix)) return BUY.TOO_EXPENSIVE;
    const rendu = ctx.player.heal(offerId === O_REPARER ? R.pv : P.maxHp - P.hp);
    achats[1]++;
    achats[2] += Math.round(rendu > 0 ? rendu : 0);
    return BUY.OK;
  }
  let L = null;
  for (let k = 0; k < vue.nPassifs; k++) if (vue.passifs[k].offre === offerId) L = vue.passifs[k];
  if (L === null) return BUY.INVALID;
  if (!L.neuf && prisCase[offerId - O_CASE] >= M.passifs.parVisite) return BUY.MAXED;
  if (!ctx.progression.spendFragments(L.prix)) return BUY.TOO_EXPENSIVE;
  let ok;
  if (L.sorte === 'bonus') ok = ctx.progression.monterBonus(L.id, 1) > 0;
  else ok = I.add(L.id, 1);
  if (!ok) {
    ctx.progression.addFragments(L.prix); // rien posé (rangée pleine entre-temps) : rien n'est dépensé
    return BUY.INVALID;
  }
  if (L.neuf) prisNeuf[offerId - O_NEUF] = 1;
  else prisCase[offerId - O_CASE]++;
  achats[0]++;
  return BUY.OK;
}

/** Tests. */
export function inspect(out = {}) {
  out.neufs = [];
  for (let j = 0; j < nNeufs; j++) out.neufs.push((neufSorte[j] === 0 ? 'bonus:' + PROGRESSION.bonuses[neufId[j]].key : ITEMS[neufId[j]].key) + (prisNeuf[j] ? ' (pris)' : ''));
  out.achatsPassifs = achats[0];
  out.reparations = achats[1];
  out.cartes = Array.from(cartesOffre.subarray(0, nCartes)); // § E6.U7 (Décryptage C)
  out.prises = Array.from(cartesPrise.subarray(0, nCartes));
  out.relances = relancesC;
  out.pvRepares = achats[2];
  return out;
}
/** Nouvelle partie. */
export function reset() {
  achats.fill(0);
  prisCase.fill(0);
  prisNeuf.fill(0);
  nNeufs = 0;
}

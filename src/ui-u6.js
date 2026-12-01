// REFONTE D'APRÈS VS, CHANTIER U6 (ARCHITECTURE.md § E6.U6) — l'interface refaite d'après les maquettes choisies par Femz
// le 29/11 : rareté A (« échelle de lumière », le même signe partout), coffre C (« surenchère »), cartes de niveau B
// (modules reliés à l'agent), Décryptage A (étal en liste), écran de fin A (rapport), et le HUD qui glisse hors de l'écran
// quand une UI plein écran s'ouvre. Réglages : UI_U6 (config.js, région e6:U6). Styles : src/ui-u6.css.
//
// Règles (comme ui-bilan.js) : DOM construit UNE fois (init de ui.js), rempli hors combat (écrans en pause) ; les seules
// mises à jour par image (chronologie du coffre) n'écrivent que des classes et des attributs déjà prêts, sans allocation.
import { CARRIER_RARITY, RARITIES, RARITY_COUNT, UI_U6, chronoCoffreU6, couleurRareteU6 } from './config.js';
import { UI_U7 } from './config.js'; // § E6.U7 : le HUD sort aussi pendant la pause
import { DESIGN } from './config.js'; // § E6.DESIGN : halos de la rareté DÉCLARÉS décoratifs (garde de design)
import { COFFRE2 } from './config.js'; // § E6.COFFRE2 : coffre centré sur son cercle et sur l'axe de l'écran

// § E6.DESIGN : couches du signe de rareté qui débordent la case par dessin (rayons, anneau irisé, coins à cheval sur les
// angles, reflet, étincelles, triangles du Divin) et sa lueur (::after) — déclarées décoratives
const DECO = ' ' + DESIGN.deco.element;
const DECO_TUILE = ' ' + DESIGN.deco.apres;

let D = null; // { el, icon } passés par ui.js

/** Appelé une fois par ui.init : couleurs et réglages de l'échelle de lumière en variables CSS (:root). */
export function init(deps) {
  D = deps;
  const rs = document.documentElement.style;
  const R = UI_U6.rarete;
  for (let r = 0; r < RARITY_COUNT; r++) {
    rs.setProperty('--u6-r' + r, couleurRareteU6(r));
    rs.setProperty('--u6-cadre-' + r, R.cadre[r] + 'rem');
    rs.setProperty('--u6-lueur-' + r, R.lueur[r] + 'rem');
    rs.setProperty('--u6-fond-' + r, Math.round(R.fond[r] * 100) + '%');
  }
  rs.setProperty('--u6-respire', R.respire + 's');
  rs.setProperty('--u6-reflet', R.reflet + 's');
  rs.setProperty('--u6-rayons', R.rayons + 's');
  rs.setProperty('--u6-etincelles', R.etincelles + 's');
  for (let k = 0; k < R.divin.length; k++) rs.setProperty('--u6-divin-' + k, R.divin[k]); // Divin : teintes de l'irisation
  rs.setProperty('--u6-divin-tour', R.divinTour + 's');
  rs.setProperty('--u6-retourne', UI_U6.coffre.retourneDuree + 's');
  const H = UI_U6.hud;
  rs.setProperty('--u6-hud-sortie', H.sortie + 's');
  rs.setProperty('--u6-hud-retour', H.retour + 's');
  rs.setProperty('--u6-hud-courbe-sortie', H.courbeSortie);
  rs.setProperty('--u6-hud-courbe-retour', H.courbeRetour);
  rs.setProperty('--u6-hud-marge', H.marge + 'rem');
  rs.setProperty('--u6-fin-lignes', String(UI_U6.fin.lignes));
  document.documentElement.classList.toggle('u6-actif', UI_U6.actif);
}

/** Écran e ('coffre' | 'cartes' | 'decryptage' | 'fin' | 'hudGlisse') refait par U6 ? */
export function ecran(e) {
  return UI_U6.actif && UI_U6.ecrans[e] === true;
}

/**
 * Le signe de rareté : une case carrée (cadre, lueur, mouvement selon la rareté) autour d'une icône du sprite. Rend
 * { racine, use, poser(r) } ; r = −1 : case neutre (sans couleur de rareté : cartes de niveau, G2).
 */
export function tuile(iconId, cls) {
  const racine = D.el('span', 'u6-tuile' + DECO_TUILE + (cls ? ' ' + cls : ''));
  racine.dataset.r = '-1';
  const rayons = D.el('i', 'u6-rayons' + DECO);
  const irise = D.el('i', 'u6-irise' + DECO); // Divin : le cadre irisé dont les reflets tournent
  const ic = D.icon(iconId);
  const reflet = D.el('i', 'u6-reflet' + DECO);
  const coins = D.el('i', 'u6-coins' + DECO);
  const etinc = D.el('i', 'u6-etincelles' + DECO);
  racine.append(rayons, irise, ic, reflet, coins, etinc, losanges());
  return {
    racine,
    use: ic.firstChild,
    poser(r) {
      const s = r >= 0 && r < RARITY_COUNT ? RAR_STR[r] : '-1';
      if (racine.dataset.r !== s) racine.dataset.r = s;
    },
  };
}
const RAR_STR = RARITIES.map((_, r) => String(r));
const VAR_R = RARITIES.map((_, r) => 'var(--u6-r' + r + ')'); // couleur de la rareté r (variable CSS), chaîne faite une fois

/**
 * Le même signe, posé PAR-DESSUS une case qui a déjà son icône et son fond (inventaire) : cadre, lueur et mouvement de la
 * rareté, sans icône ni fond. r = −1 : rien. Rend { racine, poser(r) }.
 */
export function signe() {
  const racine = D.el('span', 'u6-tuile u6-signe' + DECO_TUILE);
  racine.dataset.r = '-1';
  racine.append(D.el('i', 'u6-rayons' + DECO), D.el('i', 'u6-irise' + DECO), D.el('i', 'u6-reflet' + DECO), D.el('i', 'u6-coins' + DECO), D.el('i', 'u6-etincelles' + DECO), losanges());
  return {
    racine,
    poser(r) {
      const v = r >= 0 && r < RARITY_COUNT ? RAR_STR[r] : '-1';
      if (racine.dataset.r !== v) racine.dataset.r = v;
    },
  };
}

/** Divin : quatre triangles irisés sur les angles du cadre octogonal, pointés vers le centre (masqués ailleurs). */
function losanges() {
  const l = D.el('i', 'u6-losanges' + DECO);
  for (let k = 0; k < 4; k++) l.appendChild(D.el('b'));
  return l;
}

/** Rareté affichée d'une arme : évoluée → Légendaire ; au dernier niveau (si niveauMax) → Légendaire ; sinon −1 (neutre). */
export function rareteArme(evoluee, niveau, niveauMax) {
  if (evoluee) return UI_U6.rarete.evolution;
  if (niveauMax > 0 && niveau >= niveauMax) return UI_U6.rarete.niveauMax;
  return -1;
}

// =====================================================================================================================
// 2. COFFRE C — « surenchère ». La rareté du coffre MONTE sous les yeux du joueur, palier par palier (sons rarity-0 à
// rarity-k, un ton plus haut chaque fois), hésite entre les deux derniers paliers sur un gros coffre, éclate au palier
// rare (flash, rayons, gros lot), puis les lots se retournent, la meilleure carte en dernier. Petit coffre : court et
// sobre. Chronologie : chronoCoffreU6 (config.js), la même que la garde de main.js (chests.revealSeconds).
// =====================================================================================================================
const CO = UI_U6.coffre;
const NOMS_MAJ = RARITIES.map((R) => R.name.toUpperCase()); // hors combat (une fois)
const TITRES = NOMS_MAJ.map((n, r) => CARRIER_RARITY.labels[r] || n); // « CACHE BRUTE » … « CACHE DIVINE »
const TITRES_RARES = TITRES.map((t) => CO.textes.titreRare.replace('{t}', t));
// état de l'ouverture en cours (l'écran est en pause : rien en combat)
const CF = { vue: null, chrono: null, palier: -1, tics: 0, eclat: false, retournes: 0, pret: false, phase: '', hesiteSur: -1, sons: 0, pluie: 0, finPluie: -1 };
let cfDeps = null; // { box, titre, lead, lots, bouton, audio, SFX, JP, eclat(vue), pret() }
let cfScene = null; // la scène : jauge, coffre, rayons, flash
let cfJauge = []; // une ligne par rareté
let cfImg = null;
let cfRayons = null;
let cfFlash = null;
let cfAnneau = null;
let cfCentre = null;
const cfLots = []; // { dos, tu }
// § E6.COFFRE2 : décalage de l'image (left / top en % de sa boîte) par taille de coffre, préparé à l'import
const CF_DECALAGE = {};
const CF_SANS_DECALAGE = ['0%', '0%']; // centrage.actif = false : le jeu d'avant
for (const t of Object.keys(COFFRE2.centrage.decalage)) {
  const [dx, dy] = COFFRE2.centrage.decalage[t];
  CF_DECALAGE[t] = [dx * 100 + '%', dy * 100 + '%'];
}

/** Construit la scène du coffre C dans l'écran du coffre (ui.buildChest). lots = lotCards de ui.js. */
export function coffreBuild(deps) {
  cfDeps = deps;
  cfScene = D.el('div', 'u6-coffre');
  const jauge = D.el('ol', 'u6-jauge');
  cfJauge = [];
  for (let r = 0; r < RARITY_COUNT; r++) {
    const li = D.el('li', 'u6-jauge-l');
    li.style.setProperty('--rc', VAR_R[r]);
    li.append(D.el('i', 'u6-jauge-case'), D.el('span', r === RARITY_COUNT - 1 ? 'u6-jauge-nom u6-arc' : 'u6-jauge-nom', NOMS_MAJ[r])); // Divin : nom multicolore
    jauge.appendChild(li);
    cfJauge.push(li);
  }
  const centre = D.el('div', 'u6-coffre-centre');
  cfCentre = centre;
  cfRayons = D.el('i', 'u6-coffre-rayons' + DECO); // § E6.DESIGN : décor déclaré (grand disque de rayons, sous la jauge)
  cfAnneau = D.el('i', 'u6-coffre-anneau');
  cfImg = D.el('img', 'u6-coffre-img');
  cfImg.alt = '';
  cfImg.draggable = false;
  centre.append(cfRayons, cfAnneau, cfImg);
  cfFlash = D.el('i', 'u6-coffre-flash');
  cfScene.append(cfFlash, jauge, centre);
  deps.box.insertBefore(cfScene, deps.box.firstChild);
  for (const c of deps.lots) {
    const dos = D.el('span', 'u6-dos');
    dos.append(D.el('span', 'u6-dos-motif'));
    const tu = tuile('sr-b-default', 'u6-lot-tuile');
    c.card.append(dos);
    c.card.insertBefore(tu.racine, c.name);
    // le texte du lot (phrase, niveau, lignes chiffrées) dans UNE boîte qui défile si elle est trop longue
    const corps = D.el('div', 'u6-lot-corps');
    c.card.insertBefore(corps, c.desc);
    corps.append(c.desc, c.desc.nextSibling && c.desc.nextSibling.classList.contains('sr-lot-lines') ? c.desc.nextSibling : c.lines[0].parentNode);
    cfLots.push({ dos, tu });
  }
  // préchargement des images du coffre (3 tailles × 6 raretés × 2 états, petites WebP) : la 1re ouverture ne clignote pas
  for (const t of [1, 3, 5]) for (let r = 0; r < RARITY_COUNT; r++) for (const e of ['ferme', 'ouvert']) new Image().src = imgCoffre(t, r, e);
}

function tailleCoffre(taille) {
  return taille >= 5 ? 5 : taille >= 3 ? 3 : 1;
}

function imgCoffre(taille, r, etat) {
  return 'assets/ui/coffre-u6/coffre-' + tailleCoffre(taille) + '-' + r + '-' + etat + '.webp';
}

function poserImg(src) {
  if (cfImg.getAttribute('src') !== src) cfImg.setAttribute('src', src);
}

function phase(p) {
  if (CF.phase === p) return;
  CF.phase = p;
  const b = cfDeps.box.classList;
  b.toggle('u6-phase-monte', p === 'monte');
  b.toggle('u6-phase-lots', p === 'lots');
}

function lotRarete(v, k) {
  return v.lots[k].rarity;
}

/** Nouveau coffre (nouveau tirage) ou même tirage : textes des lots, chronologie, tout repart du début. */
export function coffreFill(v, nouveau) {
  const n = v.count;
  for (let k = 0; k < cfLots.length; k++) {
    const L = cfLots[k];
    if (k >= n) continue;
    const d = v.lots[k];
    const r = d.rarity;
    L.tu.use.setAttribute('href', '#' + d.icon);
    L.tu.poser(r);
    L.dos.style.setProperty('--rc', VAR_R[r]);
    const c = cfDeps.lots[k];
    c.card.style.setProperty('--c', VAR_R[r]);
    c.card.style.setProperty('--rc', VAR_R[r]);
    const niv = cfDeps.niveauxLot(r);
    c.tag.classList.toggle('u6-arc', r === RARITY_COUNT - 1); // Divin : nom multicolore
    c.tag.textContent = d.kindKey === 'evolution' ? CO.textes.evolution : niv > 0 && d.kindKey !== 'fragments' ? CO.textes.niveaux.replace('{r}', NOMS_MAJ[r]).replace('{n}', String(niv)) : NOMS_MAJ[r];
  }
  if (!nouveau) return;
  const rar = [];
  let evo = false;
  for (let k = 0; k < n; k++) {
    rar.push(lotRarete(v, k));
    if (v.lots[k].kindKey === 'evolution') evo = true;
  }
  CF.vue = v;
  CF.chrono = chronoCoffreU6(rar, n, v.size);
  CF.palier = -1;
  CF.tics = 0;
  CF.eclat = false;
  CF.retournes = 0;
  CF.pret = false;
  CF.hesiteSur = -1;
  CF.pluie = 0;
  CF.finPluie = -1;
  CF.phase = '';
  cfDeps.box.classList.toggle('u6-gros', CF.chrono.gros);
  cfDeps.box.classList.remove('u6-rare', 'u6-pret', 'u6-eclat-a', 'u6-eclat-b');
  phase('monte');
  for (let k = 0; k < n; k++) cfDeps.lots[k].card.classList.remove('u6-retourne');
  for (let r = 0; r < cfJauge.length; r++) {
    cfJauge[r].className = 'u6-jauge-l';
    // la jauge montre les paliers jusqu'à Légendaire ; Divin seulement s'il est atteint
    cfJauge[r].style.display = r < RARITY_COUNT - 1 || CF.chrono.haut === r ? '' : 'none';
  }
  poserImg(imgCoffre(v.size, 0, 'ferme'));
  // § E6.COFFRE2 : le coffre fermé au centre de sa boîte (donc du cercle et de l'axe de l'écran), une fois par tirage ;
  // le coffre ouvert garde ce décalage (même corps, seul le couvercle s'ouvre)
  const dec = COFFRE2.centrage.actif ? CF_DECALAGE[tailleCoffre(v.size)] : CF_SANS_DECALAGE;
  cfCentre.style.setProperty('--u6-coffre-dx', dec[0]);
  cfCentre.style.setProperty('--u6-coffre-dy', dec[1]);
  cfScene.style.setProperty('--rc', VAR_R[0]);
  cfDeps.box.style.setProperty('--rc-titre', VAR_R[0]);
  cfDeps.titre.textContent = TITRES[0];
  cfDeps.titre.classList.remove('u6-arc');
  cfDeps.lead.textContent = CO.textes.monte;
  cfDeps.bouton.lastChild.textContent = n > 1 ? CO.textes.toutPrendre : CO.textes.prendre;
  cfDeps.leadLots = (n > 1 ? CO.textes.lotsN.replace('{n}', String(n)) : CO.textes.lots1) + (evo ? CO.textes.dontEvo : '');
}

function allumer(p, haut) {
  CF.palier = p;
  for (let r = 0; r < cfJauge.length; r++) cfJauge[r].className = r < p ? 'u6-jauge-l u6-on' : r === p ? 'u6-jauge-l u6-on u6-ici' : 'u6-jauge-l';
  cfScene.style.setProperty('--rc', VAR_R[p]);
  cfDeps.box.style.setProperty('--rc-titre', VAR_R[p]);
  poserImg(imgCoffre(CF.vue.size, p, 'ferme'));
  cfDeps.titre.textContent = p === haut && p >= CO.rare ? TITRES_RARES[p] : TITRES[p];
  cfDeps.titre.classList.toggle('u6-arc', p === RARITY_COUNT - 1);
  // le coffre sursaute à chaque palier (classe alternée : l'animation repart)
  cfScene.classList.toggle('u6-saut-a', p % 2 === 0);
  cfScene.classList.toggle('u6-saut-b', p % 2 === 1);
}

/** Une image de l'ouverture (état CHEST, hors combat) ; t = secondes depuis l'ouverture. */
export function coffreUpdate(t) {
  const v = CF.vue;
  const ch = CF.chrono;
  if (v === null || ch === null || CF.pret) {
    pluieUpdate(t);
    return;
  }
  const A = cfDeps.audio;
  const S = cfDeps.SFX;
  // paliers : un son par palier franchi, même si une image longue en a sauté un
  while (CF.palier < ch.haut && t >= ch.paliers[CF.palier + 1]) {
    allumer(CF.palier + 1, ch.haut);
    A.play(S.RARITY_0 + CF.palier);
  }
  // hésitation (gros coffre) : la jauge clignote entre les deux derniers paliers, de plus en plus vite
  if (ch.hesite !== null && CF.palier === ch.haut - 1 && t >= ch.hesite[0] && t < ch.hesite[1]) {
    const u = (t - ch.hesite[0]) / (ch.hesite[1] - ch.hesite[0]);
    const k = Math.floor(Math.sqrt(u) * CO.hesite.tics); // tics de plus en plus serrés
    if (k > CF.tics) {
      CF.tics = k;
      A.play(S.ROULETTE_TICK);
      const sur = k % 2 === 1 ? ch.haut : ch.haut - 1;
      for (let r = 0; r < cfJauge.length; r++) cfJauge[r].classList.toggle('u6-hesite', r === sur && sur === ch.haut);
    }
  }
  // éclat : le plus haut palier est atteint
  if (!CF.eclat && CF.palier === ch.haut && t >= ch.eclat) {
    CF.eclat = true;
    for (let r = 0; r < cfJauge.length; r++) cfJauge[r].classList.remove('u6-hesite');
    poserImg(imgCoffre(v.size, ch.haut, 'ouvert'));
    if (ch.haut >= CO.rare) cfDeps.box.classList.add('u6-rare');
    cfDeps.box.classList.add(CF.sons % 2 === 0 ? 'u6-eclat-a' : 'u6-eclat-b');
    CF.sons++;
    cfDeps.eclat(v, ch.gros, ch.haut >= CO.rare);
    if (ch.gros) {
      CF.pluie = 0;
      CF.finPluie = t;
    }
  }
  pluieUpdate(t);
  // les cartes : face cachée, puis retournées une à une, la meilleure en dernier
  if (CF.eclat && t >= ch.retourne[0]) {
    phase('lots');
    cfDeps.lead.textContent = cfDeps.leadLots;
  }
  while (CF.retournes < v.count && t >= ch.retourne[CF.retournes]) {
    const j = CF.retournes++;
    const k = ch.ordre[j];
    cfDeps.lots[k].card.classList.add('u6-retourne');
    A.play(S.UI_CLICK);
    if (v.lots[k].kindKey === 'evolution') A.play(S.EVOLVE);
    else A.playPitch(S.RARITY_0 + v.lots[k].rarity, j * cfDeps.JP.semitone);
  }
  if (t >= ch.fin && CF.retournes >= v.count) finir();
}

// pluie de fragments du gros coffre : FRAG_RAIN rejoué en série, de plus en plus haut (comme le gros lot de § E3.A)
function pluieUpdate(t) {
  const JP = cfDeps.JP;
  if (CF.finPluie < 0 || CF.pluie >= JP.fragSounds) return;
  const due = Math.floor((t - CF.finPluie) / JP.fragEvery) + 1;
  while (CF.pluie < due && CF.pluie < JP.fragSounds) {
    cfDeps.audio.playPitch(cfDeps.SFX.FRAG_RAIN, CF.pluie * JP.fragStep);
    CF.pluie++;
  }
}

function finir() {
  CF.pret = true;
  phase('lots');
  cfDeps.lead.textContent = cfDeps.leadLots;
  cfDeps.box.classList.add('u6-pret');
  cfDeps.pret();
}

/** Entrée pendant l'ouverture : tout saute à la fin ; seul le son du plus haut palier est joué (et l'éclat). */
export function coffreSauter() {
  const v = CF.vue;
  const ch = CF.chrono;
  if (v === null || ch === null || CF.pret) return;
  allumer(ch.haut, ch.haut);
  cfDeps.audio.play(cfDeps.SFX.RARITY_0 + ch.haut);
  if (!CF.eclat) {
    CF.eclat = true;
    poserImg(imgCoffre(v.size, ch.haut, 'ouvert'));
    if (ch.haut >= CO.rare) cfDeps.box.classList.add('u6-rare');
    cfDeps.eclat(v, ch.gros, ch.haut >= CO.rare);
  }
  CF.finPluie = -1;
  for (let k = 0; k < v.count; k++) cfDeps.lots[k].card.classList.add('u6-retourne');
  CF.retournes = v.count;
  finir();
}

/** Tests : où en est l'ouverture. */
export function coffreInspect() {
  const ch = CF.chrono;
  return { phase: CF.phase, palier: CF.palier, haut: ch ? ch.haut : -1, gros: ch ? ch.gros : false, retournes: CF.retournes, pret: CF.pret, fin: ch ? ch.fin : 0, ordre: ch ? ch.ordre.slice() : [], titre: cfDeps ? cfDeps.titre.textContent : '' };
}

// =====================================================================================================================
// 3. CARTES DE NIVEAU B — chaque choix est un module en forme de puce, relié à l'agent (au centre de l'écran) par une
// piste de circuit ; la boîte de détail, sous l'agent, décrit le module visé (survol ; le premier par défaut). Les
// boutons restent ceux de ui.js (.sr-card : clic = choisir, touches 1 à 4) ; ici, leur place, leur puce et le détail.
// Cartes sans rareté (G2) : la puce prend la couleur de l'arme ou le vert des passifs ; seul le DERNIER niveau d'une
// arme prend le signe Légendaire (rareté A).
// =====================================================================================================================
const CA = UI_U6.cartes;
const SVG_NS = 'http://www.w3.org/2000/svg';
let caDeps = null; // { box, cards, colorer, niveauMaxArme }
let caSvg = null;
const caPistes = []; // <path> par carte
const caPuces = []; // { puce, tu, niv }
let caDetail = null;
let caDetailTitre = null;
let caDetailTag = null;
let caDetailDesc = null;
const caData = []; // la dernière carte affichée à chaque place (pour le détail)
let caVisee = 0;
let caN = 0;

export function cartesBuild(deps) {
  caDeps = deps;
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'u6-pistes');
  svg.setAttribute('viewBox', '-40 -22.5 80 45');
  svg.setAttribute('aria-hidden', 'true');
  const socle = document.createElementNS(SVG_NS, 'circle');
  socle.setAttribute('class', 'u6-socle');
  socle.setAttribute('r', String(CA.socle));
  for (let i = 0; i < deps.cards.length; i++) {
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('class', 'u6-piste');
    svg.appendChild(p);
    caPistes.push(p);
  }
  svg.appendChild(socle);
  caSvg = svg;
  deps.box.insertBefore(svg, deps.box.firstChild);
  for (let i = 0; i < deps.cards.length; i++) {
    const c = deps.cards[i];
    const puce = D.el('span', 'u6-puce');
    const tu = tuile('sr-b-default', 'u6-puce-tuile');
    puce.appendChild(tu.racine);
    c.card.insertBefore(puce, c.card.firstChild);
    const niv = D.el('span', 'u6-module-niv', '');
    c.card.appendChild(niv);
    c.card.addEventListener('pointerenter', () => carteVisee(i));
    c.card.addEventListener('focus', () => carteVisee(i));
    caPuces.push({ puce, tu, niv });
    caData.push(null);
  }
  caDetail = D.el('div', 'u6-detail');
  caDetailTag = D.el('p', 'u6-detail-tag', '');
  caDetailTitre = D.el('p', 'u6-detail-titre', '');
  caDetailDesc = D.el('div', 'u6-detail-desc');
  caDetail.append(caDetailTag, caDetailTitre, caDetailDesc);
  deps.box.appendChild(caDetail);
}

function piste(i, x, y) {
  // de la puce vers le socle de l'agent (0, 0) : une branche horizontale puis verticale (côtés), ou verticale puis
  // horizontale puis verticale (modules du haut) ; décalage par place pour que les pistes ne se recouvrent pas
  const h = CA.module / 2 + 0.6;
  const off = (i - (caN - 1) / 2) * 0.9;
  const finY = y < 0 ? -CA.socle : CA.socle;
  let d;
  if (Math.abs(x) > CA.module + 2) {
    const sx = x < 0 ? x + h : x - h;
    d = 'M' + sx + ' ' + y + 'H' + off + 'V' + finY;
  } else {
    const sy = y < 0 ? y + h : y - h;
    const my = (sy + finY) / 2;
    d = 'M' + x + ' ' + sy + 'V' + my + 'H' + off + 'V' + finY;
  }
  caPistes[i].setAttribute('d', d);
}

/** Place les n modules (tirage affiché), remplit leur puce et leur niveau ; d = la carte (data.choices[i]). Hors combat. */
export function cartesFill(data, couleurs) {
  let n = 0;
  for (let i = 0; i < caDeps.cards.length; i++) if (data.choices[i]) n = i + 1;
  caN = n;
  const pl = CA.places[n] || CA.places[4];
  for (let i = 0; i < caDeps.cards.length; i++) {
    const c = caDeps.cards[i];
    const d = data.choices[i];
    caData[i] = d || null;
    caPistes[i].style.display = d ? '' : 'none';
    if (!d) continue;
    const [x, y] = pl[i] || pl[pl.length - 1];
    c.card.style.left = 'calc(50% + ' + x + 'rem)';
    c.card.style.top = 'calc(50% + ' + y + 'rem)';
    piste(i, x, y);
    const P = caPuces[i];
    const href = c.use.getAttribute('href');
    if (href) P.tu.use.setAttribute('href', href);
    const isW = d.kind === 'weapon';
    const dernier = isW && !d.nouveau && d.niveauApres >= caDeps.niveauMaxArme;
    P.tu.poser(dernier ? UI_U6.rarete.niveauMax : -1);
    c.card.style.setProperty('--mc', dernier ? 'var(--u6-r' + UI_U6.rarete.niveauMax + ')' : couleurs[i]);
    caPistes[i].style.setProperty('--mc', dernier ? 'var(--u6-r' + UI_U6.rarete.niveauMax + ')' : couleurs[i]);
    P.niv.textContent = d.nouveau ? caDeps.textes.nouveau : dernier ? CA.textes.max.replace('{a}', String(d.niveau)).replace('{b}', String(d.niveauApres)) : String(d.niveau) + ' → ' + String(d.niveauApres);
    P.niv.classList.toggle('u6-neuf', !!d.nouveau);
    P.niv.classList.toggle('u6-max', dernier);
  }
  if (caVisee >= n) caVisee = 0;
  carteVisee(caVisee, true);
}

/** Module visé (survol, focus) : sa place s'allume (le seul jaune), le détail le décrit. */
export function carteVisee(i, force) {
  if (!force && i === caVisee) return;
  const d = caData[i];
  if (!d) return;
  caVisee = i;
  for (let k = 0; k < caDeps.cards.length; k++) {
    caDeps.cards[k].card.classList.toggle('u6-vise', k === i);
    caPistes[k].classList.toggle('u6-vise', k === i);
  }
  const T = caDeps.textes;
  caDetailTag.textContent = d.kind === 'weapon' ? T.arme : T.passif;
  const dernier = d.kind === 'weapon' && !d.nouveau && d.niveauApres >= caDeps.niveauMaxArme;
  caDetailTitre.textContent = d.nouveau ? d.name + ' · ' + T.nouveau : dernier ? CA.textes.dernier.replace('{n}', d.name).replace('{b}', String(d.niveauApres)) : d.name + ' · ' + T.niveau.replace('{a}', String(d.niveau)).replace('{b}', String(d.niveauApres)).toLowerCase();
  caDeps.colorer(caDetailDesc, d.desc);
  caDetailDesc.scrollTop = 0;
}

/** Tests : places, module visé, détail. */
export function cartesInspect() {
  return { n: caN, visee: caVisee, titre: caDetailTitre ? caDetailTitre.textContent : '', tag: caDetailTag ? caDetailTag.textContent : '' };
}

// =====================================================================================================================
// 6. LE HUD GLISSE (Femz, 29/11) : une UI plein écran s'ouvre → chaque bloc du HUD sort par son bord le plus proche
// (haut, bas, gauche, droite) avec un léger fondu, puis revient en glissant (léger dépassement) à la fermeture. UN SEUL
// état, posé sur <html> : data-sr-plein-ecran (ui.setScreen → pleinEcran). Styles : ui-u6.css § 6 (translate + opacity).
// =====================================================================================================================
const ECRANS_PLEINS = new Set(UI_U7.actif ? UI_U6.hud.ecrans.concat(UI_U7.hudEcrans) : UI_U6.hud.ecrans);
let pleinVu = '';

/**
 * Pose le bord de sortie de chaque bloc du HUD (enfants directs de hud) selon UI_U6.hud.ancres, en ATTRIBUT
 * data-ancre (plusieurs blocs réécrivent leur className à chaque état : une classe posée ici serait perdue). Un bloc
 * peut aussi porter la classe sr-ancre-<bord> lui-même (HUD7) : ui-u6.css lit les deux. Une fois (ui.init).
 */
export function ancrerHud(hud) {
  const A = UI_U6.hud.ancres;
  for (const b of hud.children) {
    if (b.dataset.ancre) continue;
    for (const k in A) {
      if (b.classList.contains(k)) {
        b.dataset.ancre = A[k];
        break;
      }
    }
  }
}

/** ui.setScreen : l'écran id couvre-t-il le jeu ? L'état data-sr-plein-ecran suit (une écriture au changement). */
export function pleinEcran(id) {
  const v = ecran('hudGlisse') && ECRANS_PLEINS.has(id) ? id : '';
  if (v === pleinVu) return;
  pleinVu = v;
  if (v) document.documentElement.dataset.srPleinEcran = v;
  else delete document.documentElement.dataset.srPleinEcran;
}

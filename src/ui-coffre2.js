// COFFRE V2 (ARCHITECTURE.md § E6.COFFRE2, Femz 01/12 : variante A, traitement 3 « Rareté et matière », kit UI pixel
// § E6.KIT). L'écran du coffre refait : arsenal à gauche (armes, passifs ; places pas encore débloquées sous cadenas),
// fenêtre du coffre au centre (le coffre centré sur l'axe ; Ouvrir ; montée palier par palier avec 1/2/3/5/7/9
// faisceaux ; roulette ; révélation ; rareté, nom, UNE ligne ; Bannir / Prendre ; repère de sélection animé), stats à
// droite. Un lot à la fois ; main.js prend ou bannit (chests.prendreLotV2 / bannirLotV2).
//
// Règles (comme ui-u6.js) : DOM construit UNE fois (buildChest de ui.js) ; animations en CSS (keyframes écrites une fois
// à la construction, depuis COFFRE2) ; par image, update() ne fait que comparer le temps à la prochaine échéance et poser
// des classes ou des attributs PRÉPARÉS : aucune allocation. Le temps est réel (comme la roulette d'avant : l'écran est
// hors combat). Polices : seulement les variables du thème (--sr-display, --sr-text) ; ombres des textes et halo des
// fenêtres : seulement les classes du kit (.kp-ombre-*, .kp-fenetre ; règle des ombres, analyse-rea.md § 7).
import { COFFRE2, RARITIES, RARITY_COUNT, ARMES_R1, CHESTS, ITEM_RULES, FICHE_STATS } from './config.js';
import { couleurRareteU6, plafondArmesR1, rareteNiveauArme } from './config.js';
import { run } from './state.js';

const V2 = COFFRE2.v2;
const M = V2.mise;
const TX = V2.textes;
const PA = COFFRE2.paliers;
const RV = COFFRE2.revelation;
const RO = COFFRE2.roulette;
const NMAX_TRAITS = Math.max(...PA.traits);
const NOMS = RARITIES.map((R) => R.name.toUpperCase());
const COUL = RARITIES.map((_, r) => couleurRareteU6(r));
const STR_R = RARITIES.map((_, r) => String(r));
const STR_P = ['-1'].concat(RARITIES.map((_, r) => String(r))); // data-p : palier atteint (−1 : aucun)
const NIV_STR = [];
for (let n = 0; n <= 40; n++) NIV_STR.push(TX.niv.replace('{n}', String(n)));
const VAGUE_STR = {};
for (const [v] of ARMES_R1.plafond) VAGUE_STR[v] = TX.vague.replace('{n}', String(v));
const LOTS_STR = [];
for (let n = 0; n <= CHESTS.lots + 8; n++) LOTS_STR.push(n === 1 ? TX.lots1 : TX.lotsN.replace('{n}', String(n)));
export const FOCUS_OUVRIR = 0;
export const FOCUS_BANNIR = 1;
export const FOCUS_PRENDRE = 2;
const KP = ['repos', 'survol', 'presse', 'inactif'];
const AB = ['a', 'b'];

let D = null; // dépendances (ui.js) : el, svg, chests, weapons, items, hrefArme, itemHref, statsValeurs, statTexte, actions
let racine = null; // .sr-chest (l'écran)
let R = null; // .c2
const S = {}; // éléments
const CASES_A = []; // { c, ic, use, niv, img, vague }
const CASES_P = [];
const STATS = []; // { v } (valeur de chaque ligne de FICHE_STATS)
const STAT_TOT = new Float64Array(FICHE_STATS.lignes.length);
const HREF = Object.create(null); // icône → « #icône » (préparé au premier usage, hors combat)
let poolRoule = []; // hrefs de la roulette (icônes d'armes et d'objets)

// ----- état de l'ouverture en cours (aucune allocation par image) -----
const C = {
  vue: null, serial: -1, t: 0, phase: 0, // phase : 0 attente (coffre fermé), 1 montée / révélation d'un lot, 2 sortie, 3 fini
  bouton: false, verrou: true, clic: -1, lot: -1, r: 0, taille: 1,
  ev: new Float64Array(2 * (RARITY_COUNT + 6)), nEv: 0, iEv: 0, // échéances du lot en cours (paliers, roulette, révélation, textes, boutons)
  palier: -1, roule0: 0, roule1: 0, revele: 0, textes: 0, boutons: 0, iRoule: -1, choix: false, finSortie: 0,
  focus: FOCUS_OUVRIR, focusAvant: FOCUS_OUVRIR, tFocus: -1, flip: 0,
};
// types d'échéance (dans C.ev, par paires [instant, type] : ev[2i], ev[2i+1])
const E_COUVERCLE = 0;
const E_PALIER = 1;
const E_ROULE = 2;
const E_REVELE = 3;
const E_TEXTES = 4;
const E_BOUTONS = 5;

/** Coffre v2 en service pour ce coffre ? (réglage COFFRE2.v2.actif ; lu à chaque coffre : les tests peuvent le couper) */
export function actif() {
  return V2.actif && racine !== null && racine.classList.contains('c2-actif');
}

// =====================================================================================================================
// Construction
// =====================================================================================================================
function el(tag, cls, txt) {
  return D.el(tag, cls, txt);
}
function icone(cls) {
  const ic = D.icon('sr-b-default');
  ic.setAttribute('class', 'sr-ic ' + cls);
  return { racine: ic, use: ic.firstChild };
}
function href(id) {
  let h = HREF[id];
  if (h === undefined) HREF[id] = h = '#' + id;
  return h;
}
function panneau(cls, titre) {
  const p = el('section', 'c2-panneau kp-panneau kp-fenetre ' + cls); // fenêtre : halo noir doux, aucune ombre portée
  if (titre) {
    const b = el('header', 'c2-bande kp-entete');
    b.append(el('h3', 'c2-bande-t kp-ombre-titre', titre));
    p.append(b);
  }
  return p;
}
function caseInv(liste) {
  const c = el('div', 'c2-case kp-case kp-case-rarete'); // traitement 3 : la case prend la couleur de rareté de son niveau
  c.dataset.kp = 'vide';
  const ic = icone('c2-case-ic');
  const niv = el('span', 'c2-case-niv kp-ombre-valeur', '');
  const img = el('img', 'c2-cadenas');
  img.alt = '';
  img.draggable = false;
  const vague = el('span', 'c2-case-vague kp-ombre-valeur', '');
  c.append(ic.racine, niv, img, vague);
  liste.push({ c, ic: ic.racine, use: ic.use, niv, img, vague });
  return c;
}
function section(titre, liste, n) {
  const sec = el('div', 'c2-section');
  sec.append(el('h4', 'c2-section-t kp-ombre-valeur', titre));
  const g = el('div', 'c2-grille');
  for (let k = 0; k < n; k++) g.append(caseInv(liste));
  sec.append(g);
  return sec;
}
function bouton(cls, txt, action) {
  const b = el('button', 'c2-bouton kp-bouton ' + cls);
  b.type = 'button';
  b.tabIndex = -1;
  b.addEventListener('mousedown', (e) => e.preventDefault()); // le focus ne quitte jamais body (Entrée ne « re-clique » pas)
  b.dataset.kp = 'repos';
  b.append(el('span', 'c2-bouton-txt kp-ombre-bouton', txt));
  b.addEventListener('click', action);
  return b;
}

/** Construit l'écran dans la racine du coffre (ui.buildChest). deps : voir D plus haut. */
export function build(deps) {
  D = deps;
  racine = deps.racine;
  poolRoule = deps.poolRoule;
  ecrireAnimations();
  R = el('div', 'c2');
  S.voile = el('div', 'c2-voile');
  // arsenal
  const g = panneau('c2-g', TX.arsenal);
  const corpsG = el('div', 'c2-corps');
  corpsG.append(section(TX.armes, CASES_A, CHESTS.weaponSlots), el('i', 'kp-sep c2-sep'), section(TX.passifs, CASES_P, ITEM_RULES.slots));
  g.append(corpsG);
  // stats (FICHE_STATS : les mêmes lignes et groupes que la fiche de la pause)
  const d = panneau('c2-d', TX.stats);
  const corpsD = el('div', 'c2-corps c2-stats');
  let grp = null;
  for (const L of FICHE_STATS.lignes) {
    if (grp === null || L.groupe) {
      if (grp !== null) corpsD.append(el('i', 'kp-sep c2-sep'));
      grp = el('div', 'c2-groupe');
      corpsD.append(grp);
    }
    const r = el('div', 'c2-stat');
    const v = el('span', 'c2-stat-v kp-ombre-valeur', '');
    r.append(el('span', 'c2-stat-l kp-ombre-texte', L.nom), v);
    grp.append(r);
    STATS.push({ v });
  }
  d.append(corpsD);
  // fenêtre du coffre
  const c = panneau('c2-c', null);
  S.c = c;
  const tete = el('header', 'c2-tete kp-entete');
  S.tete = tete;
  S.pips = [];
  const pips = el('div', 'c2-pips');
  for (let k = 0; k < CHESTS.lots + 3; k++) {
    const p = el('i', 'c2-pip');
    pips.append(p);
    S.pips.push(p);
  }
  S.kicker = el('div', 'c2-kicker kp-ombre-valeur', '');
  S.titre = el('h2', 'c2-titre kp-ombre-titre', '');
  S.ligne = el('div', 'c2-ligne kp-ombre-valeur', '');
  tete.append(pips, S.kicker, S.titre, S.ligne);
  const scene = el('div', 'c2-scene');
  S.scene = scene;
  const monde = el('div', 'c2-monde');
  S.monde = monde;
  S.halo = el('i', 'c2-halo sr-deco');
  S.coffre = el('img', 'c2-coffre');
  S.coffre.alt = '';
  S.coffre.draggable = false;
  S.traits = el('div', 'c2-traits');
  S.traits.append(el('i', 'c2-mobile sr-deco'), el('i', 'c2-bouche sr-deco'));
  for (let k = 0; k < NMAX_TRAITS; k++) S.traits.append(el('i', 'c2-trait sr-deco'));
  S.frags = el('div', 'c2-frags');
  for (let k = 0; k < COFFRE2.fragments.n; k++) {
    const f = icone('c2-frag sr-deco');
    f.use.setAttribute('href', '#sr-i-frag');
    S.frags.append(f.racine);
  }
  S.gerbe = el('div', 'c2-gerbe');
  for (let k = 0; k < PA.gerbe; k++) S.gerbe.append(el('i', 'c2-carre sr-deco'));
  S.aura = el('i', 'c2-aura sr-deco');
  S.roul = el('div', 'c2-objet c2-roul');
  const ro = icone('c2-objet-ic');
  S.roulUse = ro.use;
  S.roulIc = ro.racine;
  S.roul.append(ro.racine);
  S.objet = el('div', 'c2-objet c2-obj');
  const ob = icone('c2-objet-ic');
  S.objUse = ob.use;
  S.objIc = ob.racine;
  S.objet.append(ob.racine);
  S.final = el('div', 'c2-final');
  for (let k = 0; k < RV.eclats; k++) S.final.append(el('i', 'c2-eclat sr-deco'));
  for (let k = 0; k < RV.anneaux; k++) S.final.append(el('i', 'c2-anneau sr-deco'));
  monde.append(S.halo, S.coffre, S.traits, S.frags, S.gerbe, S.aura, S.roul, S.objet, S.final);
  scene.append(monde);
  const pied = el('footer', 'c2-pied kp-pied');
  S.pied = pied;
  S.bOuvrir = bouton('kp-jaune c2-ouvrir', TX.ouvrir, () => D.actions.coffreOuvrir());
  S.bBannir = bouton('kp-rouge c2-bannir', TX.bannir, () => D.actions.coffreBannir());
  S.bPrendre = bouton('kp-jaune c2-prendre', TX.prendre, () => D.actions.coffrePrendre());
  S.bOuvrir.addEventListener('mouseenter', () => poserFocus(FOCUS_OUVRIR));
  S.bBannir.addEventListener('mouseenter', () => poserFocus(FOCUS_BANNIR));
  S.bPrendre.addEventListener('mouseenter', () => poserFocus(FOCUS_PRENDRE));
  S.sel = el('div', 'kp-selection c2-sel');
  for (const k of ['hg', 'hd', 'bg', 'bd']) {
    const w = el('div', 'kp-sel-coin kp-sel-' + k + ' sr-deco');
    w.append(el('i', 'sr-deco'));
    S.sel.append(w);
  }
  pied.append(S.bOuvrir, S.bBannir, S.bPrendre, S.sel);
  c.append(tete, scene, pied);
  R.append(S.voile, g, c, d);
  racine.append(R);
}

/**
 * Animations écrites UNE fois, depuis COFFRE2 (pas de nombre en dur dans la feuille) : faisceaux par palier, rebond,
 * coups de zoom, gerbes, arrivée, attente, clic, grossissement de l'objet, fragments, couleurs des paliers.
 */
function ecrireAnimations() {
  const fr = (n) => Math.round(n * 1000) / 1000;
  const q = [];
  const box = M.boite;
  const cy = M.sceneH * M.yFrac;
  const pivot = cy - M.bouche * box;
  const lMax = pivot;
  const rs = document.documentElement.style;
  rs.setProperty('--c2-scene-h', M.sceneH + 'rem');
  rs.setProperty('--c2-boite', box + 'rem');
  rs.setProperty('--c2-cy', cy + 'rem');
  rs.setProperty('--c2-pivot', pivot + 'rem');
  rs.setProperty('--c2-objet-y', fr(M.sceneH * M.objetYFrac) + 'rem');
  rs.setProperty('--c2-objet', M.objetRem + 'rem');
  rs.setProperty('--c2-roule-echelle', String(M.rouleEchelle));
  rs.setProperty('--c2-alpha', Math.round(PA.alpha * 100) + '%');
  rs.setProperty('--c2-ouverture', COFFRE2.fenetre.ouverture + 's');
  rs.setProperty('--c2-echelle0', String(COFFRE2.fenetre.echelle0));
  rs.setProperty('--c2-pas', PA.pas + 's');
  rs.setProperty('--c2-gerbe-vie', PA.gerbeVie + 's');
  rs.setProperty('--c2-eclat', RV.duree + 's');
  rs.setProperty('--c2-anneau', RV.anneauVie + 's');
  rs.setProperty('--c2-rayons-tour', fr(360 / RV.rayonsDegS) + 's');
  rs.setProperty('--c2-texte', RV.texte.duree + 's');
  rs.setProperty('--c2-texte-decale', RV.texte.decale + 's');
  rs.setProperty('--c2-texte-echelle0', String(RV.texte.echelle0));
  rs.setProperty('--c2-sortie', V2.sortie + 's');
  rs.setProperty('--c2-frag-periode', COFFRE2.fragments.periode + 's');
  rs.setProperty('--kp-pouls-duree', V2.pouls + 's');
  rs.setProperty('--c2-or', RV.couleur);
  for (let r = 0; r < RARITY_COUNT; r++) q.push(`.c2-case[data-r='${r}']{--c2-rc:${COUL[r]}}.c2-objet-ic[data-r='${r}']{--rc:${COUL[r]}}`);
  rs.setProperty('--kp-glisse', V2.glisse + 's');
  // décalage du coffre dans sa boîte (§ E6.COFFRE2 centrage), par taille
  const b = COFFRE2.centrage.boites;
  for (const t of Object.keys(COFFRE2.centrage.decalage)) {
    const [dx, dy] = COFFRE2.centrage.decalage[t];
    q.push(`.c2[data-taille='${t}'] .c2-coffre{left:calc(50% - ${box / 2}rem + ${fr(dx * box)}rem);top:${fr(cy - box / 2 + dy * box)}rem;transform-origin:${fr(50 - dx * 100)}% ${fr((b[t][3] / COFFRE2.centrage.image) * 100)}%}`);
  }
  // faisceaux : nombre, angle, longueur, largeur et couleur par palier ; Divin multicolore
  for (let p = 0; p < RARITY_COUNT; p++) {
    const n = PA.traits[p];
    const dem = PA.demiAngle[p];
    const L = PA.longueur[p] * lMax;
    const coulP = COUL[p === RARITY_COUNT - 1 ? 4 : p];
    q.push(`.c2-scene[data-p='${p}']{--fc:${coulP}}`);
    q.push(`.c2-scene[data-p='${p}'] .c2-mobile{width:${fr(PA.mobile[p] * M.mobileRem)}rem;height:${fr(L * 0.92)}rem;opacity:1}`);
    q.push(`.c2-scene[data-p='${p}'] .c2-bouche{opacity:1}`);
    for (let k = 0; k < n; k++) {
      const j = k === 0 ? 0 : Math.ceil(k / 2) * (k % 2 ? -1 : 1);
      const a = n === 1 ? 0 : (j / Math.floor(n / 2)) * dem;
      const l = L * (1 - (0.12 * Math.abs(a)) / Math.max(1, dem));
      const w = PA.largeur[p] * (k === 0 ? 1.15 : 1);
      const coul = p === RARITY_COUNT - 1 ? COUL[k % (RARITY_COUNT - 1)] : COUL[p];
      q.push(`.c2-scene[data-p='${p}'] .c2-trait:nth-of-type(${k + 1}){opacity:1;--fc:${coul};width:${fr(w)}rem;margin-left:${fr(-w / 2)}rem;height:${fr(l)}rem;--a:${fr(a)}deg}`);
    }
  }
  // rebond du coffre à chaque palier (échelle Y, volume à peu près conservé), en images franches
  const kf = (nom, cles, f) => {
    const fin = cles[cles.length - 1][0];
    q.push(`@keyframes ${nom}{` + cles.map(([t, v]) => `${fr((t / fin) * 100)}%{transform:${f(v)}}`).join('') + '}');
    return fin;
  };
  const ech = (v) => `scale(${fr(1 + (1 - v) * 0.5)},${fr(v)})`;
  const dRebond = kf('c2-rebond-a', PA.rebond, ech);
  kf('c2-rebond-b', PA.rebond, ech);
  const dClic = kf('c2-clic', COFFRE2.ouvrir.echelleY, ech);
  const dArr = kf('c2-arrive', COFFRE2.arrivee.echelle, (v) => `scale(${fr(v)})`);
  const img = COFFRE2.images;
  q.push(`.c2-coffre.c2-ar{animation:c2-arrive ${dArr}s steps(${Math.max(1, Math.round(dArr * img))}) both, c2-attente ${COFFRE2.attente.boucle}s ${dArr}s steps(${Math.round(COFFRE2.attente.boucle * img)}) infinite}`);
  // attente : ±deg une image sur deux pendant [debut, fin] de chaque boucle, puis repos
  const W = COFFRE2.attente;
  const pas = 1 / img;
  let att = '@keyframes c2-attente{0%{transform:none}';
  let n = 0;
  for (let t = W.debut; t < W.fin; t += pas, n++) att += `${fr((t / W.boucle) * 100)}%{transform:rotate(${n % 2 === 0 ? W.deg : -W.deg}deg)}`;
  att += `${fr((W.fin / W.boucle) * 100)}%{transform:none}100%{transform:none}}`;
  q.push(att);
  q.push(`.c2-coffre.c2-cl{animation:c2-clic ${dClic}s steps(${Math.max(1, Math.round(dClic * img))}) both}`);
  q.push(`.c2-coffre.c2-ra{animation:c2-rebond-a ${dRebond}s steps(${Math.max(1, Math.round(dRebond * img))}) both}`);
  q.push(`.c2-coffre.c2-rb{animation:c2-rebond-b ${dRebond}s steps(${Math.max(1, Math.round(dRebond * img))}) both}`);
  // coups de zoom (creux, puis retour)
  const Z = COFFRE2.zoom;
  for (const [nom, Q] of [['p', Z.palier], ['r', Z.revelation]]) {
    const d = Z.creux + Q.retour;
    for (const v of AB) q.push(`@keyframes c2-zoom-${nom}-${v}{0%{transform:scale(1)}${fr((Z.creux / d) * 100)}%{transform:scale(${1 + Q.echelle})}${fr(((Z.creux + Q.retour * 0.35) / d) * 100)}%{transform:scale(${fr(1 + Q.echelle * 0.25)})}100%{transform:scale(1)}}`);
    q.push(`.c2-monde.c2-z${nom}a{animation:c2-zoom-${nom}-a ${fr(d)}s linear}.c2-monde.c2-z${nom}b{animation:c2-zoom-${nom}-b ${fr(d)}s linear}`);
  }
  // gerbe de pixels d'un palier : chaque carré a sa direction et sa distance (variables posées ici, une fois)
  for (let k = 0; k < PA.gerbe; k++) {
    const a = -Math.PI / 2 + ((k / (PA.gerbe - 1)) * 2 - 1) * 1.1;
    const d = PA.gerbeRem[0] + ((PA.gerbeRem[1] - PA.gerbeRem[0]) * ((k * 5) % 7)) / 6;
    q.push(`.c2-carre:nth-child(${k + 1}){--gx:${fr(Math.cos(a) * d)}rem;--gy:${fr(Math.sin(a) * d)}rem}`);
  }
  // gerbe finale : éclats en cône
  for (let k = 0; k < RV.eclats; k++) {
    const a = -Math.PI / 2 + ((k / (RV.eclats - 1)) * 2 - 1) * 1.2;
    const d = 2 + 7 * (0.6 + (0.4 * ((k * 3) % 5)) / 4);
    q.push(`.c2-eclat:nth-child(${k + 1}){--gx:${fr(Math.cos(a) * d)}rem;--gy:${fr(Math.sin(a) * d)}rem;--ga:${fr((a * 180) / Math.PI + 90)}deg}`);
  }
  // grossissement de l'objet (× grossit, puis retour exponentiel au taux de sa rareté)
  for (let r = 0; r < RARITY_COUNT; r++) {
    const d = 3 / RV.retour[r];
    let s = `@keyframes c2-grossit-${r}{`;
    for (let i = 0; i <= 10; i++) {
      const u = i / 10;
      s += `${i * 10}%{transform:translateY(var(--c2-objet-y)) scale(${fr(1 + (RV.grossit - 1) * Math.exp(-3 * u))})}`;
    }
    q.push(s + '}');
    q.push(`.c2-obj.c2-on[data-r='${r}']{animation:c2-grossit-${r} ${fr(d)}s ${RV.attente}s linear both}`);
  }
  // fragments : trajectoires (parabole) sur 6 points, chacun avec sa direction, sa hauteur et son retard
  const F = COFFRE2.fragments;
  let fk = '@keyframes c2-frag{';
  for (let i = 0; i <= 6; i++) {
    const u = i / 6;
    fk += `${fr(u * 100)}%{transform:translate(calc(var(--vx) * ${fr(u)}), calc(var(--vy) * ${fr(-u)} + ${fr(F.gravite * u * u)}rem)) rotate(calc(var(--vr) * ${fr(u)}));opacity:${u < 0.1 ? fr(u / 0.1) : u > 0.75 ? fr((1 - u) / 0.25) : 1}}`;
  }
  q.push(fk + '}');
  for (let k = 0; k < F.n; k++) {
    const h = ((k * 37) % 100) / 100;
    q.push(`.c2-frag:nth-child(${k + 1}){--vx:${fr((h * 2 - 1) * F.ecart)}rem;--vy:${fr(F.hauteur * (0.7 + (0.3 * ((k * 13) % 100)) / 100))}rem;--vr:${fr((h - 0.5) * 120 + 90)}deg;animation-delay:${fr((k / F.n) * F.periode)}s}`);
  }
  const st = document.createElement('style');
  st.id = 'c2-animations';
  st.textContent = q.join('\n');
  document.head.appendChild(st);
}

// =====================================================================================================================
// Remplissage (hors combat : à l'ouverture d'un coffre, après chaque choix)
// =====================================================================================================================
function remplirInventaire() {
  const W = D.weapons;
  const plafond = plafondArmesR1(run.wave > 0 ? run.wave : 1);
  for (let k = 0; k < CASES_A.length; k++) {
    const x = CASES_A[k];
    const w = k < W.slots.length ? W.slots[k] : -1;
    if (w >= 0) {
      const n = W.getNiveauEcrit(w);
      x.c.dataset.kp = 'pleine';
      x.c.dataset.r = STR_R[rareteNiveauArme(n)];
      x.use.setAttribute('href', D.hrefArme(w));
      x.niv.textContent = NIV_STR[n < NIV_STR.length ? n : NIV_STR.length - 1];
      x.vague.textContent = '';
    } else if (k >= plafond) {
      // place pas encore débloquée (R1) : cadenas et la vague qui l'ouvre
      let v = 0;
      for (const [vv, nn] of ARMES_R1.plafond) if (nn >= k + 1 && v === 0) v = vv;
      x.c.dataset.kp = 'verrou';
      delete x.c.dataset.r;
      x.use.removeAttribute('href');
      x.niv.textContent = '';
      x.vague.textContent = VAGUE_STR[v] || '';
    } else {
      x.c.dataset.kp = 'vide';
      delete x.c.dataset.r;
      x.use.removeAttribute('href');
      x.niv.textContent = '';
      x.vague.textContent = '';
    }
  }
  const I = D.items;
  for (let k = 0; k < CASES_P.length; k++) {
    const x = CASES_P[k];
    const id = I ? I.slots[k] : -1;
    if (id >= 0) {
      const n = I.slotStacks(k);
      x.c.dataset.kp = 'pleine';
      x.c.dataset.r = STR_R[rareteNiveauArme(n)];
      x.use.setAttribute('href', D.itemHref(id));
      x.niv.textContent = NIV_STR[n < NIV_STR.length ? n : NIV_STR.length - 1];
    } else {
      x.c.dataset.kp = 'vide';
      delete x.c.dataset.r;
      x.use.removeAttribute('href');
      x.niv.textContent = '';
    }
    x.vague.textContent = '';
  }
  D.statsValeurs(STAT_TOT);
  for (let k = 0; k < STATS.length; k++) STATS[k].v.textContent = D.statTexte(FICHE_STATS.lignes[k].fmt, STAT_TOT[k]);
}

/** Nouveau coffre (nouveau tirage) ou même coffre rafraîchi. */
export function remplir(v, nouveau) {
  racine.classList.add('c2-actif');
  if (!nouveau && v.serial === C.serial) return;
  C.vue = v;
  C.serial = v.serial;
  C.t = 0;
  C.phase = 0;
  C.bouton = false;
  C.verrou = true;
  C.clic = -1;
  C.lot = -1;
  C.choix = false;
  C.nEv = 0;
  C.iEv = 0;
  C.taille = v.size >= 5 ? 5 : v.size >= 3 ? 3 : 1;
  R.dataset.taille = String(C.taille);
  R.dataset.p = '-1';
  S.scene.dataset.p = '-1';
  S.cadenas = D.cadenas;
  for (const x of CASES_A) x.img.src = D.cadenas;
  poserCoffre(0, false);
  S.coffre.className = 'c2-coffre';
  void S.coffre.offsetWidth; // l'animation d'arrivée repart (hors combat)
  S.coffre.className = 'c2-coffre c2-ar';
  R.classList.remove('c2-ouvre');
  void R.offsetWidth;
  R.classList.add('c2-ouvre');
  S.scene.classList.remove('c2-eteint', 'c2-rev');
  S.frags.classList.remove('c2-on');
  S.roul.classList.remove('c2-on');
  S.objet.classList.remove('c2-on', 'c2-sortie');
  S.aura.classList.remove('c2-on');
  S.tete.classList.remove('c2-txt-a', 'c2-txt-b');
  S.c.classList.remove('c2-banni');
  S.kicker.textContent = LOTS_STR[v.count < LOTS_STR.length ? v.count : LOTS_STR.length - 1];
  S.kicker.style.color = '';
  S.titre.textContent = TX.titreFerme;
  S.ligne.textContent = TX.ligneFerme;
  S.ligne.dataset.phrase = '1';
  for (let k = 0; k < S.pips.length; k++) {
    S.pips[k].style.display = k < v.count ? '' : 'none';
    S.pips[k].dataset.etat = 'avenir';
    if (k < v.count) S.pips[k].style.setProperty('--rc', COUL[v.lots[k].rarity]);
  }
  S.bOuvrir.style.display = 'none';
  S.bBannir.style.display = 'none';
  S.bPrendre.style.display = 'none';
  S.bOuvrir.dataset.kp = 'inactif';
  S.sel.classList.remove('c2-sel-on');
  C.focus = FOCUS_OUVRIR;
  remplirInventaire();
}

function poserCoffre(r, ouvert) {
  const src = D.imgCoffre(C.taille, r, ouvert);
  if (S.coffre.getAttribute('src') !== src) S.coffre.setAttribute('src', src);
}

// =====================================================================================================================
// Chronologie d'un lot
// =====================================================================================================================
function ajouterEv(t, type) {
  C.ev[C.nEv * 2] = t;
  C.ev[C.nEv * 2 + 1] = type;
  C.nEv++;
}
function lancerLot(k, t0) {
  const lot = C.vue.lots[k];
  C.lot = k;
  C.r = lot.rarity;
  C.palier = -1;
  C.nEv = 0;
  C.iEv = 0;
  C.choix = false;
  C.iRoule = -1;
  for (let p = 0; p <= C.r; p++) ajouterEv(t0 + p * PA.pas, E_PALIER);
  C.roule0 = t0 + (C.r + 1) * PA.pas;
  C.roule1 = C.roule0 + RO.duree[C.r];
  C.revele = C.roule1;
  C.textes = C.revele + RV.attente;
  C.boutons = C.revele + RV.fin;
  ajouterEv(C.roule0, E_ROULE);
  ajouterEv(C.revele, E_REVELE);
  ajouterEv(C.textes, E_TEXTES);
  ajouterEv(C.boutons, E_BOUTONS);
  C.phase = 1;
  S.pips[k].dataset.etat = 'ici';
  S.scene.dataset.p = '-1';
  R.dataset.p = '-1';
  S.scene.classList.remove('c2-eteint', 'c2-rev');
  S.objet.classList.remove('c2-on', 'c2-sortie');
  S.aura.classList.remove('c2-on');
  S.c.classList.remove('c2-banni');
  S.kicker.textContent = TX.monte;
  S.kicker.style.color = '';
  S.titre.textContent = '';
  S.ligne.textContent = '';
  S.ligne.dataset.phrase = '0';
  S.tete.classList.remove('c2-txt-a', 'c2-txt-b');
  S.bBannir.style.display = 'none';
  S.bPrendre.style.display = 'none';
  S.sel.classList.remove('c2-sel-on');
  S.frags.classList.add('c2-on');
}

function evenement(type) {
  C.flip ^= 1;
  if (type === E_PALIER) {
    C.palier++;
    const p = STR_P[C.palier + 1];
    S.scene.dataset.p = p;
    R.dataset.p = p;
    poserCoffre(C.palier, true);
    S.coffre.className = C.flip ? 'c2-coffre c2-ra' : 'c2-coffre c2-rb';
    S.monde.className = C.flip ? 'c2-monde c2-zpa' : 'c2-monde c2-zpb';
    S.gerbe.className = C.flip ? 'c2-gerbe c2-ga' : 'c2-gerbe c2-gb';
    S.traits.className = C.flip ? 'c2-traits c2-na' : 'c2-traits c2-nb';
    D.audio.play(D.SFX.RARITY_0 + C.palier);
  } else if (type === E_ROULE) {
    S.roul.classList.add('c2-on');
    S.roulIc.dataset.r = STR_R[C.r];
    S.aura.classList.add('c2-on');
  } else if (type === E_REVELE) {
    const lot = C.vue.lots[C.lot];
    S.roul.classList.remove('c2-on');
    S.objUse.setAttribute('href', href(lot.icon));
    S.objIc.dataset.r = STR_R[C.r];
    S.objet.dataset.r = STR_R[C.r];
    S.objet.classList.add('c2-on');
    S.scene.classList.add('c2-eteint');
    S.final.className = C.flip ? 'c2-final c2-fa' : 'c2-final c2-fb';
    S.monde.className = C.flip ? 'c2-monde c2-zra' : 'c2-monde c2-zrb';
    S.frags.classList.remove('c2-on');
    D.audio.play(D.SFX.RARITY_0 + C.r);
  } else if (type === E_TEXTES) {
    const lot = C.vue.lots[C.lot];
    S.kicker.textContent = NOMS[C.r];
    S.kicker.style.color = COUL[C.r];
    S.titre.textContent = lot.name;
    S.ligne.textContent = lot.lines.length > 0 ? lot.lines[0] : '';
    S.ligne.dataset.phrase = '0';
    S.tete.classList.remove('c2-txt-a', 'c2-txt-b');
    S.tete.classList.add(C.flip ? 'c2-txt-a' : 'c2-txt-b');
  } else if (type === E_BOUTONS) {
    C.choix = true;
    S.bBannir.style.display = '';
    S.bPrendre.style.display = '';
    const ban = D.chests.bannissableV2(C.lot);
    S.bBannir.dataset.kp = ban ? 'repos' : 'inactif';
    S.bBannir.disabled = !ban;
    S.bPrendre.dataset.kp = 'repos';
    C.focus = -1;
    poserFocus(V2.focusDefaut === 'bannir' && ban ? FOCUS_BANNIR : FOCUS_PRENDRE);
  }
}

/** Une image (état CHEST, hors combat). realDt : s réelles. Aucune allocation. */
export function update(realDt) {
  if (C.vue === null || C.phase === 3) return;
  if (realDt > 0) C.t += realDt;
  const t = C.t;
  if (C.phase === 0) {
    if (!C.bouton && t >= COFFRE2.fenetre.bouton) {
      C.bouton = true;
      S.bOuvrir.style.display = '';
      S.bOuvrir.dataset.kp = 'inactif';
    }
    if (C.verrou && t >= COFFRE2.fenetre.verrou) {
      C.verrou = false;
      S.bOuvrir.dataset.kp = 'repos';
      C.focus = -1;
      poserFocus(FOCUS_OUVRIR);
    }
    return;
  }
  if (C.phase === 1) {
    if (C.clic >= 0 && t >= C.clic + COFFRE2.ouvrir.couvercle && C.palier < 0) poserCoffre(0, true);
    while (C.iEv < C.nEv && t >= C.ev[C.iEv * 2]) {
      const type = C.ev[C.iEv * 2 + 1];
      C.iEv++;
      evenement(type);
    }
    // roulette : une icône de la même rareté toutes les RO.pas s
    if (t >= C.roule0 && t < C.roule1) {
      const i = Math.floor((t - C.roule0) / RO.pas);
      if (i !== C.iRoule) {
        C.iRoule = i;
        S.roulUse.setAttribute('href', poolRoule[(i * 7 + C.lot * 3) % poolRoule.length]);
      }
    }
    return;
  }
  if (C.phase === 2 && t >= C.finSortie) {
    // lot suivant à choisir
    let k = -1;
    for (let j = 0; j < C.vue.count && k < 0; j++) if (D.chests.lotEtatV2(j) === 0) k = j;
    if (k < 0) {
      C.phase = 3;
      return;
    }
    lancerLot(k, t);
  }
}

// =====================================================================================================================
// Gestes (main.js)
// =====================================================================================================================
/** Ouvrir : seulement coffre fermé, après le verrou de saisie. */
export function ouvrir() {
  if (C.vue === null || C.phase !== 0 || C.verrou) return false;
  C.clic = C.t;
  S.bOuvrir.dataset.kp = 'presse';
  S.bOuvrir.style.display = 'none';
  S.sel.classList.remove('c2-sel-on');
  S.coffre.className = 'c2-coffre c2-cl';
  lancerLot(0, C.t + COFFRE2.ouvrir.premierPalier);
  return true;
}

/** Le lot en cours est révélé et ses boutons sont là. */
export function enChoix() {
  return C.vue !== null && C.phase === 1 && C.choix;
}

export function lotCourant() {
  return C.lot;
}

/** Après Prendre (banni = false) ou Bannir : l'objet s'efface, la case de l'arsenal est remise à jour, lot suivant. */
export function apresChoix(k, banni) {
  C.choix = false;
  C.phase = 2;
  C.finSortie = C.t + V2.sortie + V2.lotSuivant;
  S.pips[k].dataset.etat = banni ? 'banni' : 'fait';
  S.objet.classList.add('c2-sortie');
  S.c.classList.toggle('c2-banni', banni);
  if (banni) {
    S.kicker.textContent = TX.banni;
    S.kicker.style.color = '';
  }
  S.bBannir.style.display = 'none';
  S.bPrendre.style.display = 'none';
  S.sel.classList.remove('c2-sel-on');
  remplirInventaire();
}

function boutonDe(f) {
  return f === FOCUS_OUVRIR ? S.bOuvrir : f === FOCUS_BANNIR ? S.bBannir : S.bPrendre;
}

/** Le bouton qui a le focus (FOCUS_*). */
export function focusCle() {
  return C.focus;
}

function poserFocus(f) {
  const b = boutonDe(f);
  if (b.style.display === 'none' || b.dataset.kp === 'inactif' || f === C.focus) return;
  const avant = C.focus >= 0 ? boutonDe(C.focus) : null;
  if (avant !== null && avant.dataset.kp === 'survol') avant.dataset.kp = 'repos';
  C.focus = f;
  b.dataset.kp = 'survol';
  // repère de sélection : les bords du bouton dans le pied (événement, pas une image)
  S.sel.style.setProperty('--sel-g', b.offsetLeft + 'px');
  S.sel.style.setProperty('--sel-h', b.offsetTop + 'px');
  S.sel.style.setProperty('--sel-d', b.offsetLeft + b.offsetWidth + 'px');
  S.sel.style.setProperty('--sel-b', b.offsetTop + b.offsetHeight + 'px');
  S.sel.classList.add('c2-sel-on');
}

/** Flèches : focus sur le bouton à gauche (−1) ou à droite (+1) parmi ceux qui sont là et actifs. */
export function focus(dir) {
  if (C.phase === 0) return;
  if (!C.choix) return;
  poserFocus(dir < 0 ? FOCUS_BANNIR : FOCUS_PRENDRE);
}

/** Tests : où en est l'ouverture. */
export function inspect() {
  let verrouillees = 0;
  for (const x of CASES_A) if (x.c.dataset.kp === 'verrou') verrouillees++;
  return {
    actif: actif(), phase: C.phase, t: C.t, lot: C.lot, rarete: C.r, palier: C.palier, choix: C.choix, focus: C.focus,
    bouton: C.bouton, verrou: C.verrou, revele: C.revele, boutons: C.boutons, roule0: C.roule0, roule1: C.roule1,
    verrouillees, titre: S.titre ? S.titre.textContent : '', bannirActif: S.bBannir ? S.bBannir.dataset.kp !== 'inactif' : false,
  };
}

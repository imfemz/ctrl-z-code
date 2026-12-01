// REFONTE, CHANTIER C10 : ui-ascension.js — jauge d'Ascension du HUD et notifications de C10 (ARCHITECTURE.md
// § E6.C10). N'importe que config.js et state.js (contrat du lot ui) : l'état est lu dans ASC (écrit par ascension.js).
//
// La jauge : sous la rangée d'armes, au centre. Trois lignes, un chiffre par ligne au plus :
//   « ASCENSION · SURRÉGIME »          « 5 / 8 »   (forme : « 24 s »)
//   [barre]                                         (se remplit ; pendant la forme, elle se vide)
//   « Dashs sans être touché »                      (forme : « Cadence × 2 ») — § E6.C10b : la forme part seule à la
//                                                   jauge pleine (plus de « F : … »)
// Construite une fois (ui.buildHud) ; en combat, update() n'écrit que ce qui change, avec des chaînes préparées (aucune
// allocation : les seules chaînes créées le sont à un changement d'agent, hors combat). Animations CSS sur transform et opacity seulement (ui.css § E6.C10).
import { AGENTS, AGENTS_C10, ASCENSION_C10, TOAST_C10, ascensionDe, objectifAscensionC10 } from './config.js';
import { ASC, ASC_AGENT, ASC_COMPTE, ASC_E, ASC_ETAT, ASC_JAUGE, ASC_PALIER, ASC_RESTE } from './state.js';

const T = ASCENSION_C10.textes;
const PAS = 200; // crans de la barre
const ECHELLES = [];
for (let k = 0; k <= PAS; k++) ECHELLES.push('scaleX(' + (k / PAS).toFixed(3) + ')');
const CLS = ['sr-asc', 'sr-asc sr-asc-remplit', 'sr-asc sr-asc-prete', 'sr-asc sr-asc-forme'];

let ctx = null;
let root = null;
let titre = null;
let nombre = null;
let rempli = null;
let ligne = null;
// dernières valeurs écrites : [0] agent, [1] état, [2] compte, [3] secondes, [4] cran de la barre
const DER = new Int32Array(5).fill(-1);
let comptes = []; // « 0 / 8 » … « 8 / 8 »
let secondes = []; // « 0 s » … « 35 s »
let titres = ['', '', '', ''];
let lignes = ['', '', '', ''];

function hex(c) {
  return '#' + c.toString(16).padStart(6, '0');
}

/** ui.buildHud : construit la jauge dans le HUD. el(tag, classe, texte) : la fabrique de ui.js. */
export function build(hud, el, context) {
  ctx = context;
  root = el('div', CLS[0]);
  root.setAttribute('aria-hidden', 'true');
  const tete = el('div', 'sr-asc-tete');
  titre = el('span', 'sr-asc-titre', '');
  nombre = el('span', 'sr-asc-n sr-num', '');
  tete.append(titre, nombre);
  const barre = el('div', 'sr-asc-barre');
  rempli = el('div', 'sr-asc-rempli');
  barre.appendChild(rempli);
  ligne = el('div', 'sr-asc-ligne', '');
  root.append(tete, barre, ligne);
  hud.appendChild(root);
  DER.fill(-1);
}

/** Textes de l'agent a (hors combat : un changement d'agent ne se fait qu'entre deux parties). */
function preparer(a) {
  const F = ascensionDe(a);
  const o = objectifAscensionC10(a);
  comptes = [];
  for (let k = 0; k <= o; k++) comptes.push(k + ' / ' + o);
  secondes = [];
  for (let k = 0; k <= Math.ceil(F.duree); k++) secondes.push(k + T.secondes);
  const nom = F.nom.toUpperCase();
  titres = ['', T.titre + ' · ' + nom, T.titre + ' · ' + nom, nom];
  lignes = ['', T.objectif[a], T.effet[a], T.effet[a]];
  root.style.setProperty('--asc-c', hex(AGENTS[a].accent));
  //#region e6:HUD7
  if (v7 !== null) {
    // § E6.HUD7 : « ASCENSION » / nom court / « 0 / 8 dashs » (forme : « 24 s »)
    const H = HUD_V7.ascension;
    for (let k = 0; k <= o; k++) comptes[k] += H.unite[a] || '';
    v7.nom.textContent = H.nomCourt[a] || nom;
    titres = ['', T.titre, T.titre, T.titre];
  }
  //#endregion e6:HUD7
}

/** ui.update (chaque image) : écrit ce qui a changé. */
export function update() {
  if (root === null) return;
  const a = ASC[ASC_AGENT] | 0;
  const e = ASC[ASC_ETAT] | 0;
  if (a !== DER[0]) {
    DER[0] = a;
    DER[1] = -1;
    preparer(a);
  }
  if (e !== DER[1]) {
    DER[1] = e;
    DER[2] = -1;
    DER[3] = -1;
    root.className = CLS[e];
    titre.textContent = titres[e];
    ligne.textContent = lignes[e];
  }
  if (e === ASC_E.ETEINTE) return;
  if (e === ASC_E.FORME) {
    const s = Math.ceil(ASC[ASC_RESTE]) | 0;
    if (s !== DER[3]) {
      DER[3] = s;
      nombre.textContent = secondes[s < secondes.length ? (s > 0 ? s : 0) : secondes.length - 1];
    }
  } else {
    const c = ASC[ASC_COMPTE] | 0;
    if (c !== DER[2]) {
      DER[2] = c;
      nombre.textContent = comptes[c < comptes.length ? c : comptes.length - 1];
    }
  }
  let k = Math.round(ASC[ASC_JAUGE] * PAS);
  if (k < 0) k = 0;
  else if (k > PAS) k = PAS;
  if (k !== DER[4]) {
    DER[4] = k;
    rempli.style.transform = ECHELLES[k];
  }
}

/**
 * ui.showToast : textes d'une notification de C10 (palier du passif, jauge pleine). Rend false si s n'en est pas une.
 * Hors combat au sens des allocations : une notification toutes les 5 niveaux au plus, ou à une jauge pleine.
 */
export function toast(s, kicker, nom, effet) {
  const a = ASC[ASC_AGENT] | 0;
  if (s === TOAST_C10.PALIER) {
    const k = ASC[ASC_PALIER] | 0;
    const tx = AGENTS_C10.textes;
    const g = a === 1 ? AGENTS_C10.bastion.blindage : a === 2 ? AGENTS_C10.shinobi.critPres : AGENTS_C10.eclaireur.cadence;
    kicker.textContent = tx.kicker;
    nom.textContent = AGENTS[a].passive.name + tx.palier + k;
    effet.textContent = tx.effet[a].replace('{v}', String(Math.round(g * k * 100)));
    return true;
  }
  if (s === TOAST_C10.PLEIN) {
    // § E6.C10b : la forme part aussitôt — « ASCENSION », son nom, son effet (un chiffre par ligne)
    kicker.textContent = T.kicker;
    nom.textContent = ascensionDe(a).nom;
    effet.textContent = T.effet[a];
    return true;
  }
  return false;
}

//#region e6:HUD7
// § E6.HUD7 — bloc d'Ascension de la barre d'action (maquette hud6.html v=7) : trois lignes, la barre de la jauge cachée
// (le compte dit déjà l'avancée). Appelé une fois par ui.buildHudV7, avant la première image.
import { HUD_V7 } from './config.js';
let v7 = null;
export function v7Mode(el) {
  if (root === null || v7 !== null) return;
  v7 = { nom: el('span', 'sr-asc-nom', '') };
  // ordre : titre, nom, nombre (la tête garde ses deux nœuds ; le nom s'intercale)
  titre.after(v7.nom);
  DER.fill(-1);
}
//#endregion e6:HUD7

/** Tests : textes et état affichés. */
export function inspect(out = {}) {
  out.construite = root !== null;
  if (root === null) return out;
  out.classe = root.className;
  out.titre = titre.textContent;
  out.nombre = nombre.textContent;
  out.ligne = ligne.textContent;
  out.echelle = rempli.style.transform;
  const r = root.getBoundingClientRect();
  out.rect = { x: r.x, y: r.y, w: r.width, h: r.height };
  out.visible = r.width > 0 && getComputedStyle(root).visibility !== 'hidden' && getComputedStyle(root).opacity !== '0';
  return out;
}

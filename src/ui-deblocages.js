//#region e6:C12
// § E6.C12 (docs/refonte-vs.md G18) — « une fenêtre d'une ligne par déblocage, qui dit ce que ça fait ». Sous-module de
// ui.js (comme ui-ascension.js) : au début de la partie qui SUIT un succès (le déblocage y prend effet), une petite
// fenêtre par chose débloquée, en haut à gauche à côté de la rangée des passifs : « DÉBLOQUÉ », puis « Nom : ce que ça
// fait » sur une ligne. Au plus SUCCES_C12.fenetres.max à la fois, parPartie par partie (les suivantes attendent la
// partie d'après), chacune `secondes` s de temps réel compté seulement en jeu (cachées sous les écrans de choix, la
// pause, le marchand). Une fois par chose et par profil (meta.marquerRevele, écrit au prochain moment hors combat).
// Jamais en ?debug sans demande (forcer), comme les consignes (§ E5.L).
// Allocation : la file est remplie au départ de la partie (hors combat) ; le texte d'une fenêtre est posé à son
// apparition (une fois par chose et par profil) ; update ne lit que des tableaux typés et des entiers.
import { STATE, SUCCES_C12 } from './config.js';

const F = SUCCES_C12.fenetres;
const MAX = F.max;
let ctx = null;
let col = null;
const boites = []; // { el, nom, txt }
const T = new Float64Array(MAX); // s restantes de chaque fenêtre (0 : libre) ; < 0 : fondu de sortie (s restantes en négatif)
const ATTENTE = new Float64Array(1); // s avant la prochaine entrée (écart entre deux fenêtres)
const file = []; // clés à montrer dans cette partie (remplie par reset, hors combat)
let tete = 0;
let forcee = false;
let cache = false;
const montrees = []; // clés montrées depuis le chargement (tests)
const CLS = ['sr-debloc', 'sr-debloc sr-on', 'sr-debloc sr-on sr-sort'];

/** Construit la colonne (une fois, dans le HUD, par ui.js). */
export function build(parent, el, context) {
  ctx = context;
  col = el('div', 'sr-deblocages');
  col.setAttribute('role', 'status');
  col.setAttribute('aria-live', 'polite');
  col.style.setProperty('--sr-debloc-fondu', F.fonduS + 's');
  for (let k = 0; k < MAX; k++) {
    const b = el('div', CLS[0]);
    const kick = el('span', 'sr-debloc-kicker', F.kicker);
    const ligne = el('span', 'sr-debloc-ligne');
    const nom = el('b', 'sr-debloc-nom', '');
    const txt = el('span', 'sr-debloc-txt', '');
    ligne.append(nom, txt);
    b.append(kick, ligne);
    col.appendChild(b);
    boites.push({ el: b, nom, txt });
  }
  parent.appendChild(col);
  return col;
}

function actives() {
  if (col === null || ctx === null || !ctx.meta || !SUCCES_C12.actif || !F.actif) return false;
  return forcee || !(ctx.game && ctx.game.debug);
}

/** Debug et tests : fenêtres actives en ?debug (true) ou non. Rend l'état. */
export function forcer(on) {
  forcee = !!on;
  return forcee;
}

/** Nouvelle partie (ui.reset, hors combat) : fenêtres retirées, file relue dans la méta (au plus parPartie). */
export function reset() {
  T.fill(0);
  ATTENTE[0] = 0;
  cache = false;
  if (col !== null) col.className = 'sr-deblocages'; // la classe suit `cache` (cachée au titre : sinon elle le restait)
  tete = 0;
  file.length = 0;
  for (const b of boites) b.el.className = CLS[0];
  if (!actives() || typeof ctx.meta.aPresenterC12 !== 'function') return;
  ctx.meta.aPresenterC12(file);
  if (file.length > F.parPartie) file.length = F.parPartie;
}

function montrer(k, key) {
  const b = boites[k];
  const ligne = F.lignes[key] || '';
  b.nom.textContent = ctx.defis.rewardName(key);
  b.txt.textContent = ligne ? ' : ' + ligne : '';
  b.el.className = CLS[1];
  T[k] = F.secondes;
  ctx.meta.marquerRevele(key);
  montrees.push(key);
}

/** Chaque image (ui.update, temps réel). */
export function update(realDt) {
  if (col === null) return;
  const s = ctx !== null && ctx.game ? ctx.game.state : -1;
  const enJeu = s === STATE.PLAYING || s === STATE.COUNTDOWN || s === STATE.WAVE_CLEAR;
  const cacher = !enJeu;
  if (cacher !== cache) {
    cache = cacher;
    col.className = cacher ? 'sr-deblocages sr-cache' : 'sr-deblocages';
  }
  if (cacher || !(realDt > 0)) return;
  for (let k = 0; k < MAX; k++) {
    const t = T[k];
    if (t > 0) {
      const r = t - realDt;
      if (r > 0) T[k] = r;
      else {
        T[k] = -F.fonduS;
        boites[k].el.className = CLS[2];
      }
    } else if (t < 0) {
      const r = t + realDt;
      if (r < 0) T[k] = r;
      else {
        T[k] = 0;
        boites[k].el.className = CLS[0];
      }
    }
  }
  if (tete >= file.length) return;
  if (ATTENTE[0] > 0) {
    ATTENTE[0] -= realDt;
    return;
  }
  for (let k = 0; k < MAX; k++) {
    if (T[k] === 0) {
      montrer(k, file[tete++]);
      ATTENTE[0] = F.ecartS;
      return;
    }
  }
}

/** Tests : fenêtres affichées (textes), file, montrées depuis le chargement. */
export function inspect(out = {}) {
  out.actives = actives();
  out.cache = cache;
  out.visibles = boites.filter((b) => b.el.className !== CLS[0]).map((b) => b.el.textContent);
  out.file = file.slice();
  out.reste = file.slice(tete);
  out.montrees = montrees.slice();
  out.lignes = boites.map((b) => b.el.className);
  return out;
}
//#endregion e6:C12

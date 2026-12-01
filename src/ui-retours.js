// REFONTE, § E6.RB : ui-retours.js — retours B de KiroSwich (30/11), variante 2 choisie par Femz (ARCHITECTURE.md
// § E6.RB ; maquettes docs/refonte/propositions/b-bonus-2.png et b-evenement-2.png).
//   1. Bonus au sol ramassé : BANDEAU au centre bas, au-dessus de la barre d'action (icône · NOM · ce qu'il donne, un
//      chiffre par élément, barre de durée sans chiffre) pendant RETOURS_B.bandeau.secondes ; la pilule du bonus, en
//      haut, s'allume en même temps (elle garde les secondes). Un 2e ramassage remplace le bandeau.
//   2. Anomalie : FICHE d'alerte à gauche (nom, une ligne d'action, barre de durée sans chiffre) tant qu'elle dure, et
//      son nom parmi les pilules du haut.
// N'importe que config.js (contrat du lot ui) : les ramassages arrivent par les compteurs de src/ramassage.js (RAM_N,
// RAM_I), l'anomalie par events.ETAT_UI (entiers), la durée des bonus par utilities.PCT (ctx). Construit une fois ;
// en combat, rien n'est alloué : nœuds préparés (un bandeau par bonus, une fiche et un rappel par anomalie), chaînes
// préparées à l'import, écritures au DOM seulement quand la valeur affichée change. Jamais de pause (multi). Animations
// CSS sur opacity et transform seulement.
import { EVENTS, RECAP_T, RETOURS_B, UTILITIES, UTIL_COUNT } from './config.js';

const R = RETOURS_B;
const NE = EVENTS.types.length;
// chaînes préparées : crans de barre, « PV +N »
const CRANS = [];
for (let k = 0; k <= R.barreCrans; k++) CRANS.push('scaleX(' + (k / R.barreCrans).toFixed(3) + ')');
const PV = [];
for (let n = 0; n <= R.bandeau.pvMax; n++) PV.push(R.bandeau.pv.replace('{n}', String(n)));

let ctx = null;
const bandeaux = []; // par UTIL : { el, fill, pv } (fill : barre de durée, ou null ; pv : nœud texte « PV +N », ou null)
const fiches = []; // par événement : { el, fill }
const rappels = []; // par événement : { el }
let puces = []; // par UTIL : pilule du haut (élément), ou null
let RAM_N = null;
let RAM_I = null;
const vuN = new Int32Array(UTIL_COUNT); // RAM_N vus
const vuI = new Int32Array(UTIL_COUNT); // RAM_I vus
// [0] bonus du bandeau (−1 aucun), [1] bandeau visible, [2] (libre), [3] cran écrit, [4] fiche (−1),
// [5] fiche visible, [6] (libre), [7] cran écrit, [8] écran ouvert, [9] PV écrits, [10] bandeaux montrés,
// [11] fiches montrées
const D = new Int32Array(12);
const T = new Float64Array(2); // [0] s restantes du bandeau, [1] dt du moment

function hex(n) {
  return '#' + (n >>> 0).toString(16).padStart(6, '0');
}

/**
 * ui.buildHud (après le HUD v7) : construit bandeaux, fiches et rappels. el(tag, classe, texte), icon(id) : fabriques
 * de ui.js ; effets : la rangée des pilules du haut ; pucesParId : pilule de chaque bonus à durée (null sinon).
 */
export function build(hud, el, icon, context, effets, pucesParId) {
  ctx = context;
  if (!R.actif) return;
  puces = pucesParId;
  if (ctx.ramassage) {
    RAM_N = ctx.ramassage.RAM_N;
    RAM_I = ctx.ramassage.RAM_I;
  }
  const essai = document.createTextNode(''); // chaque chaîne passe une fois par un nœud texte (conversion faite ici)
  for (const t of [CRANS, PV]) for (let i = 0; i < t.length; i++) essai.data = t[i];
  // bandeau : icône · NOM · élément · élément, puis la barre de durée (bonus à durée)
  for (let id = 0; id < UTIL_COUNT; id++) {
    const u = UTILITIES.list[id];
    const B = R.bonus[u.key];
    const b = el('div', 'sr-rb-bandeau');
    b.style.setProperty('--rb-c', hex(u.color));
    b.setAttribute('aria-hidden', 'true');
    const rang = el('div', 'sr-rb-rang');
    rang.append(icon('sr-u-' + u.key), el('span', 'sr-rb-titre', u.name));
    let pv = null;
    for (const l of B.elements) {
      rang.appendChild(el('span', 'sr-rb-sep', R.bandeau.separateur));
      const d = el('span', 'sr-rb-el');
      if (l === '{pv}') {
        pv = document.createTextNode(PV[0]);
        d.appendChild(pv);
      } else d.textContent = l;
      rang.appendChild(d);
    }
    b.appendChild(rang);
    let fill = null;
    if (B.duree) {
      const barre = el('div', 'sr-rb-barre');
      fill = el('i', 'sr-rb-rempli');
      barre.appendChild(fill);
      b.appendChild(barre);
    }
    hud.appendChild(b);
    bandeaux.push({ el: b, fill, pv });
  }
  // fiche : NOM, une ligne d'action, barre de durée sans chiffre ; rappel du haut : le nom seul
  const F = R.fiche;
  for (let k = 0; k < NE; k++) {
    const t = EVENTS.types[k];
    const X = R.evenements[t.key];
    const c = t.ally ? F.couleurAllie : F.couleur;
    const f = el('div', 'sr-rb-fiche');
    f.style.setProperty('--rb-c', c);
    f.setAttribute('role', 'status');
    const haut = el('div', 'sr-rb-haut');
    haut.append(el('div', 'sr-rb-picto'), el('div', 'sr-rb-titre', t.label));
    f.append(haut, el('div', 'sr-rb-action', X.action));
    let fill = null;
    if (X.duree > 0) {
      const barre = el('div', 'sr-rb-barre');
      fill = el('i', 'sr-rb-rempli');
      barre.appendChild(fill);
      f.appendChild(barre);
    }
    hud.appendChild(f);
    fiches.push({ el: f, fill });
    const r = el('div', 'sr-effect sr-rb-rappel');
    r.style.setProperty('--sr-ef', c);
    r.style.display = 'none';
    r.append(el('span', 'sr-rb-rond'), el('span', 'sr-effect-name', t.label));
    if (effets) effets.appendChild(r);
    rappels.push({ el: r });
  }
  reset();
}

/** Nouvelle partie : rien d'affiché, compteurs relus (les ramassages d'avant ne font pas de bandeau). */
export function reset() {
  for (const b of bandeaux) b.el.classList.remove('sr-rb-on');
  for (const f of fiches) f.el.classList.remove('sr-rb-on');
  for (const r of rappels) r.el.style.display = 'none';
  for (let id = 0; id < puces.length; id++) if (puces[id]) puces[id].classList.remove('sr-rb-allume');
  D.fill(-1);
  D[1] = 0;
  D[5] = 0;
  D[8] = 0;
  D[10] = 0;
  D[11] = 0;
  T[0] = 0;
  if (RAM_N !== null) for (let id = 0; id < UTIL_COUNT; id++) {
    vuN[id] = RAM_N[RECAP_T.UTIL0 + id];
    vuI[id] = RAM_I[RECAP_T.UTIL0 + id];
  }
}

function montrerBandeau(id, on) {
  const b = bandeaux[id];
  if (b.el.classList.contains('sr-rb-on') !== on) b.el.classList.toggle('sr-rb-on', on);
  const p = puces[id];
  if (p && p.classList.contains('sr-rb-allume') !== on) p.classList.toggle('sr-rb-allume', on);
}

/**
 * ui.update (HUD visible) : ouvert = un écran de choix est ouvert (bandeau et fiche cachés, minuterie du bandeau
 * arrêtée, rien d'oublié). realDt : s de l'image.
 */
export function update(realDt, ouvert) {
  if (!R.actif || bandeaux.length === 0) return;
  T[1] = realDt > 0 ? realDt : 0;
  const o = ouvert ? 1 : 0;
  const change = o !== D[8];
  D[8] = o;
  // 1. ramassages : le dernier bonus ramassé prend le bandeau
  if (RAM_N !== null) {
    for (let id = 0; id < UTIL_COUNT; id++) {
      const n = RAM_N[RECAP_T.UTIL0 + id];
      if (n === vuN[id]) continue;
      const pv = RAM_I[RECAP_T.UTIL0 + id] - vuI[id];
      vuN[id] = n;
      vuI[id] = RAM_I[RECAP_T.UTIL0 + id];
      if (D[0] >= 0 && D[0] !== id) montrerBandeau(D[0], false);
      D[0] = id;
      D[1] = 0;
      D[2] = -1;
      D[3] = -1;
      D[10]++;
      T[0] = R.bandeau.secondes;
      const b = bandeaux[id];
      if (b.pv !== null) {
        const k = pv < 0 ? 0 : pv > R.bandeau.pvMax ? R.bandeau.pvMax : pv;
        if (k !== D[9]) {
          D[9] = k;
          b.pv.data = PV[k];
        }
      }
    }
  }
  // 2. bandeau : visible tant qu'il lui reste du temps et qu'aucun écran n'est ouvert
  const id = D[0];
  if (id >= 0) {
    if (o === 0) T[0] -= T[1];
    if (T[0] <= 0) {
      montrerBandeau(id, false);
      D[0] = -1;
      D[1] = 0;
    } else {
      const vu = o === 0 ? 1 : 0;
      if (vu !== D[1] || change) {
        D[1] = vu;
        montrerBandeau(id, vu === 1);
      }
      const b = bandeaux[id];
      if (b.fill !== null && ctx.utilities) {
        const c = ctx.utilities.PCT[id];
        if (c !== D[3]) {
          D[3] = c;
          b.fill.style.transform = CRANS[c < 0 ? 0 : c > R.barreCrans ? R.barreCrans : c];
        }
      }
    }
  }
  // 3. anomalie : fiche et rappel tant qu'elle dure
  const EU = ctx.events ? ctx.events.ETAT_UI : null;
  const k = EU !== null ? EU[0] : -1;
  if (k !== D[4]) {
    if (D[4] >= 0) {
      fiches[D[4]].el.classList.remove('sr-rb-on');
      rappels[D[4]].el.style.display = 'none';
    }
    D[4] = k;
    D[5] = 0;
    D[6] = -1;
    D[7] = -1;
    if (k >= 0) {
      D[11]++;
      rappels[k].el.style.display = '';
    }
  }
  if (k >= 0) {
    const vu = o === 0 ? 1 : 0;
    if (vu !== D[5]) {
      D[5] = vu;
      fiches[k].el.classList.toggle('sr-rb-on', vu === 1);
    }
    const f = fiches[k];
    const c = EU[1];
    if (f.fill !== null && c >= 0 && c !== D[7]) {
      D[7] = c;
      f.fill.style.transform = CRANS[c > R.barreCrans ? R.barreCrans : c];
    }
  }
}

/** Tests : ce qui est affiché. */
export function inspect(out = {}) {
  out.actif = R.actif;
  out.bandeau = D[0] >= 0 && D[1] === 1 ? UTILITIES.list[D[0]].key : null;
  out.bandeauReste = T[0];
  out.fiche = D[4] >= 0 && D[5] === 1 ? EVENTS.types[D[4]].key : null;
  out.rappel = D[4] >= 0 ? EVENTS.types[D[4]].key : null;
  out.bandeauxMontres = D[10] < 0 ? 0 : D[10];
  out.fichesMontrees = D[11] < 0 ? 0 : D[11];
  return out;
}

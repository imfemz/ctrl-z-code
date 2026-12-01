// LOT : ui, § E6.U7 (ARCHITECTURE.md ; maquette docs/refonte/propositions/u7-marchand.png, validée par Femz le 30/11).
// Au Décryptage, sous l'arsenal : « RÉPARATION » (Réparation, Réparation complète) puis « PASSIFS · n / 6 » (un niveau de
// plus pour un passif tenu, ou un passif nouveau) ; la liste défile dans la colonne si elle est longue. Une ligne = icône, nom (« Niv. a → b » ou « nouveau »), UNE ligne de
// gain, prix. Achat au clic (actions.buy, comme les lignes d'arme : son d'achat ou de refus, prix qui tremble au refus).
// Les lignes sont créées une fois (build) ; fill réécrit leurs textes hors combat. Styles : src/ui-u6.css, bloc § E6.U7.
import { UI_U7 } from './config.js';

// une espace avant une unité (%, s, m, PV) devient insécable : l'unité reste collée à son chiffre quand la ligne se coupe
const INSECABLE = / (%|s|m|PV)(?=$|[ ,.)])/g;
let D = null; // { el, icon, pressable, setText, intStr, achat(offre, noeudPrix) }
let racine = null;
let titrePassifs = null;
let comptePassifs = null;
let videPassifs = null;
const lignes = []; // { b, use, nom, niv, tag, gain, prix, prixN }
let reparer = null;
let tout = null;
let pvTexte = null;

function ligne(cls) {
  const { el, icon, pressable } = D;
  const b = pressable(el('button', 'u7-etal-ligne ' + cls), () => {
    if (R.offre >= 0) D.achat(R.offre, R.prix);
  });
  const ic = icon('sr-b-default');
  ic.classList.add('u7-etal-ic');
  const txt = el('span', 'u7-etal-txt');
  const tete = el('span', 'u7-etal-tete');
  const nom = el('span', 'u7-etal-nom', '');
  const niv = el('span', 'u7-etal-niv sr-num', '');
  const tag = el('span', 'u7-etal-tag', UI_U7.marchand.textes.neuf);
  tete.append(nom, niv, tag);
  const gain = el('span', 'u7-etal-gain', '');
  txt.append(tete, gain);
  const prix = el('span', 'u7-etal-prix');
  const prixN = el('span', 'sr-num', '');
  prix.append(icon('sr-i-frag'), prixN);
  b.append(ic, txt, prix);
  const R = { b, use: ic.firstChild, nom, niv, tag, gain, prix, prixN, offre: -1 };
  return R;
}

/** Construit le bloc dans le conteneur `hote` (colonne gauche du Décryptage). deps : voir D. Une fois. */
export function build(hote, deps) {
  D = deps;
  const { el } = D;
  const T = UI_U7.marchand.textes;
  racine = el('div', 'u7-etal');
  titrePassifs = el('p', 'sr-shop-etiq u7-etal-etiq', T.passifs);
  comptePassifs = el('span', 'sr-num', '');
  titrePassifs.appendChild(comptePassifs);
  const liste = el('div', 'u7-etal-liste');
  for (let k = 0; k < 10; k++) {
    const R = ligne('u7-etal-passif');
    R.b.style.display = 'none';
    liste.appendChild(R.b);
    lignes.push(R);
  }
  videPassifs = el('p', 'u7-etal-vide', T.aucun);
  const titreRep = el('p', 'sr-shop-etiq u7-etal-etiq', T.reparation);
  pvTexte = el('span', 'u7-etal-pv sr-num', '');
  titreRep.appendChild(pvTexte);
  reparer = ligne('u7-etal-rep');
  tout = ligne('u7-etal-rep');
  for (const R of [reparer, tout]) {
    R.use.setAttribute('href', '#sr-u-battery');
    R.tag.style.display = 'none';
    R.niv.style.display = 'none';
  }
  D.setText(reparer.nom, T.reparer);
  D.setText(tout.nom, T.reparerTout);
  racine.append(titreRep, reparer.b, tout.b, titrePassifs, liste, videPassifs); // la réparation d'abord : courte, et urgente quand les PV sont bas
  hote.appendChild(racine);
  return racine;
}

/** Remplit le bloc avec shop.getView().u7 (hors combat). */
export function fill(v) {
  if (!racine) return;
  const on = !!v && v.actif;
  racine.style.display = on ? '' : 'none';
  if (!on) return;
  const T = UI_U7.marchand.textes;
  const { setText, intStr } = D;
  setText(comptePassifs, intStr(v.places) + ' / ' + intStr(v.placesMax));
  for (let k = 0; k < lignes.length; k++) {
    const R = lignes[k];
    const L = k < v.nPassifs ? v.passifs[k] : null;
    if (L === null || L.offre < 0) {
      R.b.style.display = 'none';
      R.offre = -1;
      continue;
    }
    R.b.style.display = '';
    R.offre = L.offre;
    R.use.setAttribute('href', '#' + L.icone);
    setText(R.nom, L.nom);
    setText(R.niv, L.neuf ? '' : T.niv + intStr(L.niveau) + ' → ' + intStr(L.niveauApres));
    R.niv.style.display = L.neuf ? 'none' : '';
    R.tag.style.display = L.neuf ? '' : 'none';
    setText(R.gain, L.ligne.replace(INSECABLE, '\u00a0$1')); // « +24 % » : l'unité ne part jamais seule à la ligne
    setText(R.prixN, intStr(L.prix));
    R.b.classList.toggle('sr-disabled', !L.abordable);
  }
  videPassifs.style.display = v.nPassifs === 0 ? '' : 'none';
  setText(pvTexte, ' · ' + intStr(v.pv) + ' / ' + intStr(v.pvMax) + ' PV');
  remplirRep(reparer, v.reparer, v.pv);
  remplirRep(tout, v.tout, v.pv);
}

function remplirRep(R, r, pv) {
  const { setText, intStr } = D;
  R.offre = r.offre;
  setText(R.gain, r.dispo ? UI_U7.marchand.textes.pv + intStr(pv) + ' → ' + intStr(pv + r.pv) : UI_U7.marchand.textes.pvPlein);
  setText(R.prixN, intStr(r.prix));
  R.b.classList.toggle('sr-disabled', !r.abordable);
}

/** Tests : ce que montre le bloc. */
export function inspect() {
  if (!racine) return null;
  const vu = (e) => e.style.display !== 'none';
  return {
    visible: vu(racine),
    passifs: lignes.filter((R) => vu(R.b)).map((R) => ({ nom: R.nom.textContent, niv: R.niv.textContent, neuf: vu(R.tag), gain: R.gain.textContent, prix: R.prixN.textContent, offre: R.offre, grise: R.b.classList.contains('sr-disabled') })),
    reparer: { gain: reparer.gain.textContent, prix: reparer.prixN.textContent, offre: reparer.offre, grise: reparer.b.classList.contains('sr-disabled') },
    tout: { gain: tout.gain.textContent, prix: tout.prixN.textContent, offre: tout.offre, grise: tout.b.classList.contains('sr-disabled') },
  };
}

// =====================================================================================================================
// § E6.U7 — DÉCRYPTAGE « C » (choix de Femz du 01/12 ; UI_U7.decryptage). Un écran qui se lit en deux secondes : le titre
// et le solde en haut ; QUATRE cartes d'offre (case d'icône au cadre de la rareté du niveau, nom, statut « NIV. a → b » /
// « NOUVEAU » / « SURVOLTAGE », UNE ligne de gain, prix) ; dessous « Réparation + » (vert, liseré de rareté) et « Autres
// offres · 1 FOIS » ; en bas l'inventaire (armes et passifs avec leur niveau), les PV et « J'ai fini ». Achat au clic sur
// la carte : elle s'enfonce (la seule), puis devient « PRIS ». Un état ne change jamais la géométrie (couleurs et ombres
// internes seulement) ; panneaux opaques. Nœuds créés une fois (construireC) ; remplirC réécrit les textes hors combat.
// =====================================================================================================================
import { ITEMS, ITEM_COUNT, PROGRESSION, RARITIES, UI_U7 as U7C } from './config.js';

const DC = U7C.decryptage;
const hexR = (r) => '#' + (RARITIES[r >= 0 && r < RARITIES.length ? r : 0].color >>> 0).toString(16).padStart(6, '0');
let C = null; // { racine, solde, cartes: [], rep, autres, armes: [], passifs: [], pvTxt, pvBarre, fini, focus, choisie }
let CD = null; // dépendances de ui.js : { el, icon, pressable, setText, intStr, achat(offre, noeudPrix), fini(), items }

function caseIcone(cls) {
  const c = CD.el('span', 'u7d-case ' + (cls || ''));
  const ic = CD.icon('sr-b-default');
  ic.classList.add('u7d-ic');
  c.appendChild(ic);
  return { c, use: ic.firstChild };
}
function prixNoeud() {
  const p = CD.el('span', 'u7d-prix');
  const n = CD.el('span', 'sr-num', '');
  p.append(CD.icon('sr-i-frag'), n);
  return { p, n };
}

/** Construit l'écran C dans l'écran du marchand (une fois). deps : voir CD. */
export function construireC(ecran, deps) {
  CD = deps;
  const { el, pressable } = CD;
  const T = DC.textes;
  const racine = el('div', 'u7d');
  const tete = el('div', 'u7d-tete');
  const solde = el('div', 'u7d-solde');
  const soldeN = el('span', 'sr-num', '');
  solde.append(CD.icon('sr-i-frag'), soldeN);
  tete.append(el('h2', 'u7d-titre', T.titre), solde);
  // les cartes
  const rang = el('div', 'u7d-cartes');
  rang.style.setProperty('--u7d-n', String(DC.offres));
  const cartes = [];
  for (let i = 0; i < DC.offres; i++) {
    const R = { offre: -1, prise: false };
    const b = pressable(el('button', 'u7d-carte'), () => {
      if (R.offre < 0 || R.prise) return;
      choisir(i);
      CD.achat(R.offre, R.prix.p);
    });
    const contenu = el('span', 'u7d-contenu');
    const ca = caseIcone('u7d-case-g');
    R.nom = el('span', 'u7d-nom', '');
    R.tag = el('span', 'u7d-tag', '');
    R.gain = el('span', 'u7d-gain', '');
    R.prix = prixNoeud();
    R.manque = el('span', 'u7d-manque', '');
    const bas = el('span', 'u7d-bas-carte');
    bas.append(R.prix.p, R.manque);
    contenu.append(ca.c, R.nom, R.tag, R.gain, bas);
    b.appendChild(contenu);
    R.b = b;
    R.caseEl = ca.c;
    R.use = ca.use;
    rang.appendChild(b);
    cartes.push(R);
  }
  // réparation + et autres offres : deux lignes de même taille
  const basPanneau = el('div', 'u7d-bas');
  const ligne = (cls, onClick) => {
    const R = { offre: -1 };
    const b = pressable(el('button', 'u7d-ligne ' + cls), () => onClick(R));
    const ca = caseIcone();
    const txt = el('span', 'u7d-txt');
    R.nom = el('span', 'u7d-nom', '');
    R.tag = el('span', 'u7d-tag', '');
    R.gain = el('span', 'u7d-gain', '');
    const tete2 = el('span', 'u7d-tete-l');
    tete2.append(R.nom, R.tag);
    txt.append(tete2, R.gain);
    const val = el('span', 'u7d-val');
    R.prix = prixNoeud();
    val.appendChild(R.prix.p);
    b.append(ca.c, txt, val);
    R.b = b;
    R.use = ca.use;
    return R;
  };
  const rep = ligne('u7d-rep', (R) => {
    if (R.offre >= 0) CD.achat(R.offre, R.prix.p);
  });
  rep.use.setAttribute('href', '#sr-u-battery');
  rep.b.style.setProperty('--u7d-lisere', hexR(DC.reparation.rarete));
  CD.setText(rep.nom, T.reparation);
  const autres = ligne('u7d-autres', (R) => {
    if (R.offre >= 0) CD.achat(R.offre, R.prix.p);
  });
  autres.use.setAttribute('href', '#sr-i-cache');
  CD.setText(autres.nom, T.autres);
  autres.prix.p.style.visibility = 'hidden';
  basPanneau.append(rep.b, autres.b);
  // pied : inventaire, PV, « J'ai fini »
  const pied = el('div', 'u7d-pied');
  const inv = el('div', 'u7d-inv');
  const groupe = (titre, n) => {
    const g = el('div', 'u7d-inv-g');
    g.appendChild(el('p', 'u7d-etiq', titre));
    const r = el('div', 'u7d-inv-r');
    const L = [];
    for (let k = 0; k < n; k++) {
      const m = el('span', 'u7d-mini');
      const ca = caseIcone();
      const nv = el('b', 'u7d-mini-n sr-num', '');
      m.append(ca.c, nv);
      r.appendChild(m);
      L.push({ m, use: ca.use, caseEl: ca.c, nv });
    }
    g.appendChild(r);
    inv.appendChild(g);
    return L;
  };
  const armes = groupe(T.armes, 6);
  const passifs = groupe(T.passifs, 6);
  const pv = el('div', 'u7d-pv');
  const pvTxt = el('p', 'u7d-etiq', '');
  const pvBarre = el('span', 'u7d-pv-barre');
  const pvRempli = el('i', 'u7d-pv-rempli');
  pvBarre.appendChild(pvRempli);
  pv.append(pvTxt, pvBarre);
  const fini = pressable(el('button', 'u7d-fini'), () => CD.fini());
  fini.appendChild(el('span', 'u7d-fini-txt', T.fini));
  pied.append(inv, pv, fini);
  racine.append(tete, rang, basPanneau, pied);
  ecran.appendChild(racine);
  C = { racine, soldeN, cartes, rep, autres, armes, passifs, pvTxt, pvRempli, fini, focus: -1, choisie: -1, cle: '' };
  return racine;
}

/** La carte i est la carte choisie (la seule enfoncée). */
function choisir(i) {
  C.choisie = i;
  for (let k = 0; k < C.cartes.length; k++) C.cartes[k].b.classList.toggle('u7d-choisie', k === i);
}

/** Remplit l'écran C (data = shop.getView()). Hors combat. */
export function remplirC(data) {
  if (!C) return;
  const on = U7C.actif && DC.actif && !!data.u7;
  C.racine.style.display = on ? '' : 'none';
  if (!on) return;
  const { setText, intStr } = CD;
  const T = DC.textes;
  const v = data.u7;
  setText(C.soldeN, intStr(Math.floor(data.fragments)));
  // nouvelles offres (ouverture, « Autres offres ») : plus aucune carte choisie
  let cle = '';
  for (let i = 0; i < v.nCartes; i++) cle += v.cartes[i].offre + ',';
  if (cle !== C.cle) {
    C.cle = cle;
    choisir(-1);
  }
  for (let i = 0; i < C.cartes.length; i++) {
    const R = C.cartes[i];
    const c = i < v.nCartes ? v.cartes[i] : null;
    if (c === null || c.offre < 0) {
      R.b.style.visibility = 'hidden';
      R.offre = -1;
      continue;
    }
    R.b.style.visibility = '';
    R.offre = c.offre;
    R.prise = c.prise;
    R.use.setAttribute('href', '#' + c.icone);
    R.caseEl.style.setProperty('--rc', hexR(c.rarete));
    setText(R.nom, c.nom);
    setText(R.tag, c.prise ? T.pris : c.tag);
    R.tag.classList.toggle('u7d-tag-neuf', !c.prise && c.sorte === 'passifNeuf');
    R.tag.classList.toggle('u7d-tag-pris', c.prise);
    setText(R.gain, c.gain.replace(INSECABLE, ' $1').replace(/ → /g, ' → '));
    setText(R.prix.n, intStr(c.prix));
    R.prix.p.style.visibility = c.prise ? 'hidden' : '';
    setText(R.manque, !c.prise && !c.abordable && c.manque > 0 ? T.manque.replace('{n}', intStr(c.manque)) : '');
    R.b.classList.toggle('u7d-grise', !c.prise && !c.abordable);
    R.b.classList.toggle('u7d-pris', c.prise);
  }
  // réparation +
  const r = v.reparer;
  C.rep.offre = r.offre;
  setText(C.rep.tag, T.reparationTag.replace('{n}', intStr(r.pv)));
  setText(C.rep.gain, r.dispo ? T.pv.replace('{a}', intStr(v.pv)).replace('{b}', intStr(v.pv + r.pv)) : T.pvPlein);
  setText(C.rep.prix.n, intStr(r.prix));
  C.rep.b.classList.toggle('u7d-grise', !r.abordable);
  // autres offres
  C.autres.offre = v.relances > 0 ? v.relance : -1;
  setText(C.autres.tag, T.autresTag.replace('{n}', intStr(v.relances)));
  setText(C.autres.gain, v.relances > 0 ? T.autresGain.replace('{n}', intStr(DC.offres)) : T.autresFini);
  C.autres.b.classList.toggle('u7d-grise', v.relances <= 0);
  // inventaire : armes (emplacements, niveau écrit), passifs (rangée, niveau)
  for (let k = 0; k < C.armes.length; k++) {
    const A = C.armes[k];
    const w = k < data.slots.length ? data.slots[k] : -1;
    A.m.style.visibility = w >= 0 ? '' : 'hidden';
    if (w < 0) continue;
    const n = data.weapons[w].niveau;
    A.use.setAttribute('href', '#sr-w' + w);
    A.caseEl.style.setProperty('--rc', hexR(rareteDe(n)));
    setText(A.nv, intStr(n));
  }
  const I = CD.items;
  const np = I ? I.getSlotCount() : 0;
  for (let k = 0; k < C.passifs.length; k++) {
    const A = C.passifs[k];
    const id = k < np ? I.idCase(k) : -1;
    A.m.style.visibility = id >= 0 ? '' : 'hidden';
    if (id < 0) continue;
    const ic = id >= I.PB_C6 ? 'sr-b-' + PROGRESSION.bonuses[id - I.PB_C6].key : id < ITEM_COUNT ? 'sr-m-' + ITEMS[id].key : 'sr-b-default';
    A.use.setAttribute('href', '#' + ic);
    A.caseEl.style.setProperty('--rc', hexR(0));
    setText(A.nv, intStr(I.niveauCase(k)));
  }
  setText(C.pvTxt, T.pvLabel.replace('{a}', intStr(v.pv)).replace('{b}', intStr(v.pvMax)));
  C.pvRempli.style.transform = 'scaleX(' + (v.pvMax > 0 ? Math.max(0, Math.min(1, v.pv / v.pvMax)) : 0) + ')';
  peindreFocus();
}
let rareteDe = (n) => 0;
/** ui.js : la rareté de la couleur d'un niveau écrit (UI_U7.niveauRarete). */
export function lierRarete(fn) {
  rareteDe = fn;
}

// ----- clavier (flèches : cartes ↔ réparation / autres ↔ « J'ai fini » ; Entrée : achète ; Échap : retire le focus) -----
function focusables() {
  const L = [];
  for (const R of C.cartes) if (R.offre >= 0) L.push(R.b);
  L.push(C.rep.b, C.autres.b, C.fini);
  return L;
}
function rangee(b) {
  return b === C.fini ? 2 : b === C.rep.b || b === C.autres.b ? 1 : 0;
}
function peindreFocus() {
  const L = focusables();
  for (const b of [...C.cartes.map((R) => R.b), C.rep.b, C.autres.b, C.fini]) b.classList.toggle('u7d-focus', C.focus >= 0 && L[C.focus] === b);
}
export function cActif() {
  return !!C && U7C.actif && DC.actif && C.racine.style.display !== 'none';
}
export function cMove(dx, dy) {
  const L = focusables();
  if (C.focus < 0) C.focus = 0;
  else if (dx !== 0) C.focus = Math.max(0, Math.min(L.length - 1, C.focus + dx));
  else if (dy !== 0) {
    const r = rangee(L[C.focus]) + (dy > 0 ? 1 : -1);
    const k = L.findIndex((b) => rangee(b) === r);
    if (k >= 0) C.focus = k;
  }
  peindreFocus();
}
/** Entrée : achète l'offre au focus ; false si « J'ai fini » est au focus (ou rien) : main.js finit les achats. */
export function cConfirm() {
  const L = focusables();
  if (C.focus < 0) return false;
  const b = L[Math.min(C.focus, L.length - 1)];
  if (!b || b === C.fini) return false;
  b.click();
  return true;
}
export function cBack() {
  if (C.focus < 0) return false;
  C.focus = -1;
  peindreFocus();
  return true;
}
/** Tests : ce que montre l'écran C. */
export function inspectC() {
  if (!C) return null;
  return {
    visible: cActif(),
    solde: C.soldeN.textContent,
    cartes: C.cartes.filter((R) => R.b.style.visibility !== 'hidden').map((R) => ({ offre: R.offre, nom: R.nom.textContent, tag: R.tag.textContent, gain: R.gain.textContent, prix: R.prix.n.textContent, manque: R.manque.textContent, prise: R.prise, grise: R.b.classList.contains('u7d-grise'), choisie: R.b.classList.contains('u7d-choisie') })),
    rep: { nom: C.rep.nom.textContent, tag: C.rep.tag.textContent, gain: C.rep.gain.textContent, prix: C.rep.prix.n.textContent, grise: C.rep.b.classList.contains('u7d-grise') },
    autres: { tag: C.autres.tag.textContent, gain: C.autres.gain.textContent, grise: C.autres.b.classList.contains('u7d-grise') },
    focus: C.focus,
  };
}

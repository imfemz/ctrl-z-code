// § E6.U5 — L'ÉCRAN AGENTS EN UNE PAGE (Femz, 29/11/2026 : « comme img1, avec des cartes de perso, tout en une seule page
// réactive, des infos claires avec des icônes, un scroll dans la carte d'infos, “archetype selection” devient “Skins” »).
// Remplace la grille (tâche 5) puis la fiche (tâche 6) et l'étirement entre les deux (§ E6.U4) :
//   gauche : « Agents », les agents en COLONNE de cases carrées biseautées à portrait pixel (Femz 30/11, variante C : la
//            vignette de l'agent dans son skin choisi, ou sa silhouette s'il est verrouillé), nom à côté, ▶ devant l'agent
//            montré ; cliquer une case change l'agent montré, sans changer de page ;
//   centre : l'agent en 3D (vitrine de src/pause-agent.js, cadre « fiche », toile plein écran : l'agent tombe au centre de
//            la page) ; silhouette + cadenas si l'agent ou le skin visé est verrouillé ; « Chargement » tant que son
//            modèle n'est pas lu (§ E5.K) ;
//   droite : la CARTE D'INFOS, qui défile à l'intérieur (jamais la page) : rôle, nom, une ligne d'histoire, l'arme de
//            départ (icône, rareté Root, une phrase), les infos principales avec leur icône (vie, vitesse, blindage,
//            recharge du dash : barre + valeur, un chiffre par ligne), le passif (+ sa croissance, § E6.C10), le dash,
//            l'Ascension une fois débloquée ;
//   bas    : la rangée « Skins » (une vignette par skin existant : choisi coché, verrouillé en silhouette + cadenas), puis
//            le skin visé (choisi : son nom et une ligne ; verrouillé : la condition de son succès) ;
//   pied   : (construit par ui.js) « Retour », « Jouer · <agent> » + « en skin <porté> » ; agent verrouillé : sa
//            condition et sa progression à la place de « Jouer ».
// ui.js garde le focus (un seul élément jaune), les flèches, Entrée et le pied ; ce module construit et remplit la page.
// N'importe que config.js ; fabriques et modules passés par ui.js (D). Aucune allocation par image : rien ici ne tourne à
// chaque image (construction une fois, remplissage à l'ouverture et à chaque choix).
import { AGENTS, AGENT_PAGE, AGENT_SCREEN, HUB, PLAYER, RARITIES, RARITY, SKIN_BASE, SUCCES_RECOMPENSE, UI, VITRINE, WEAPONS, agentBarPips, agentSignature, skinNom, skinsDe } from './config.js';
import { UI_U7 } from './config.js'; // § E6.U7 : l'arme de départ est Brut (étiquette, cadre)
import { AGENTS_C10, ASCENSION_C10, ascensionDe } from './config.js'; // § E6.C10 : passif qui grandit, ligne « Ascension »

const SVG_NS = 'http://www.w3.org/2000/svg';
const F = AGENT_SCREEN.fiche;
const P = AGENT_PAGE;
const N = AGENTS.length;
// vignettes construites une fois : autant que le plus grand nombre de skins d'un agent (les autres sont cachées)
const MAX_SKINS = AGENTS.reduce((m, A) => Math.max(m, skinsDe(A.key).length), 1);

let D = null; // { el, icon, pressable, setText, hex, formatValue, meta, hub, onCarte(a), onVignette(k) }
let page = null; // l'écran (div.sr-agents-ecran) : classes d'état (attente)
let fond = null;
let toile = null;
let cadenasAgent = null;
const cartes = []; // { node, img, cadenas, role, nom }
let vignettesBox = null;
let skinsCompte = null;
const vignettes = []; // { node, img, cadenas, nom, statut, coche }
let detailBox = null;
let detailKicker = null;
let detailKickerTxt = null;
let detailCadenas = null;
let detailNom = null;
let detailTexte = null;
let infos = null; // la carte d'infos (cadre)
let defil = null; // son contenu qui défile
let roleNode = null;
let roleCadenas = null;
let roleTxt = null;
let nomNode = null;
let ligneNode = null;
let armeIcone = null; // <svg> de l'arme : son <use> change d'agent en agent
let armeNom = null;
let armeDesc = null;
const stats = []; // { pips: [nœuds], val }
let passifNom = null;
let passifTexte = null;
let passifCroissance = null; // § E6.C10
let dashNom = null;
let dashTexte = null;
let ascBloc = null;
let ascNom = null;
let ascTexte = null;
let indice = null; // sous « Jouer »
let piedCond = null;
let piedCondTexte = null;
let piedCondProg = null;
// état montré : agent, verrou, skin visé, focus (carte, skin, carte d'infos), attente du modèle
const V = { agent: -1, verrouAgent: false, skinVise: SKIN_BASE, vitrineSkin: SKIN_BASE, attente: false, focusCarte: -1, focusSkin: -1, focusInfos: false };
let cles = [SKIN_BASE];

/** Coche du skin choisi (trait vert). */
function coche() {
  const s = document.createElementNS(SVG_NS, 'svg');
  s.setAttribute('class', 'sr-ae-coche');
  s.setAttribute('viewBox', '0 0 12 12');
  s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(SVG_NS, 'path');
  p.setAttribute('d', 'M1 6 L4.5 9.5 L11 2.5');
  s.appendChild(p);
  return s;
}

/**
 * Texte d'une phrase de config : « 1 s », « +25 % » portent une espace insécable (U+00A0) que Mister Pixel 16 n'a pas
 * (rendue sans largeur) : chaque groupe « X Y » passe dans un span insécable, avec une espace normale (§ E6.U3). Ne
 * reconstruit le nœud que si le texte change (remplissage à l'ouverture et au changement d'agent, jamais par image).
 */
function phrase(node, txt) {
  if (node.dataset.src === txt) return;
  node.dataset.src = txt;
  node.textContent = '';
  for (const morceau of txt.split(/(\S+ \S+)/)) {
    if (!morceau) continue;
    if (morceau.includes(' ')) node.appendChild(D.el('span', 'sr-ae-insec', morceau.replace(' ', ' ')));
    else node.appendChild(document.createTextNode(morceau));
  }
}

/** Construit la page (une fois) DANS l'écran scr ; ui.js y ajoute ensuite le pied. deps : voir D. */
export function build(scr, deps) {
  D = deps;
  const { el, icon, pressable } = D;
  page = scr;
  scr.classList.add('sr-ae-page');
  scr.style.setProperty('--ae-root', D.hex(RARITIES[UI_U7.actif ? UI_U7.depart : RARITY.ROOT].color)); // § E6.U7 : Brut
  // fond : le décor 3D des menus (§ E6.U1) rendu dessous par main.js ; sans lui, le fond peint de la fiche
  fond = el('div', 'sr-ae-fond');
  if (!VITRINE.decor3d.actif) fond.style.backgroundImage = "url('" + VITRINE.fonds.agents + "')";
  const voile = el('div', 'sr-ae-voile');
  toile = el('canvas', 'sr-ae-toile');
  toile.width = 8;
  toile.height = 8;
  cadenasAgent = el('span', 'sr-ae-agent-cadenas');
  cadenasAgent.appendChild(icon('sr-i-lock'));
  const attente = el('div', 'sr-ae-attente', F.chargement);
  // ----- gauche : « Agents » et la COLONNE de cases (Femz 30/11, variante C : case carrée biseautée, portrait pixel, nom à
  // côté, ▶ devant l'agent montré) -----
  const gauche = el('section', 'sr-ae-gauche');
  const cartesBox = el('div', 'sr-ae-cartes');
  for (let a = 0; a < N; a++) {
    const node = pressable(el('button', 'sr-ae-carte'), () => D.onCarte(a));
    node.dataset.agent = String(a);
    const boite = el('div', 'sr-ae-carte-img');
    const portrait = el('canvas', 'sr-ae-portrait');
    portrait.width = P.portrait.px;
    portrait.height = P.portrait.px;
    const cadenas = el('span', 'sr-ae-cadenas');
    cadenas.appendChild(icon('sr-i-lock'));
    boite.append(portrait, cadenas);
    const bas = el('div', 'sr-ae-carte-bas');
    const role = el('div', 'sr-ae-role', '');
    const nom = el('div', 'sr-ae-nom', AGENTS[a].name);
    // retour de Femz (30/11) : la condition de déblocage d'un agent verrouillé, sous son nom, au SURVOL de sa case (focus :
    // souris, clavier, manette — la classe sr-focus) ; cachée sinon (ui-pile.css). Textes posés par fill (jamais par image).
    const cond = el('div', 'sr-ae-carte-cond');
    const condKicker = el('div', 'sr-ae-carte-cond-kicker');
    condKicker.append(icon('sr-i-lock'), el('span', null, P.textes.debloquer));
    const condTexte = el('div', 'sr-ae-carte-cond-texte', '');
    const condProg = el('div', 'sr-ae-carte-cond-prog', '');
    cond.append(condKicker, condTexte, condProg);
    bas.append(role, nom, cond);
    node.append(boite, bas);
    cartesBox.appendChild(node);
    cartes.push({ node, portrait, cadenas, role, nom, condTexte, condProg });
  }
  gauche.append(el('h2', 'sr-ae-titre', AGENT_SCREEN.title), cartesBox);
  // ----- bas, au centre : la rangée « Skins » et le skin visé -----
  const skins = el('section', 'sr-ae-skins');
  const tete = el('div', 'sr-ae-skins-tete');
  skinsCompte = el('span', 'sr-ae-skins-compte', '');
  tete.append(el('span', 'sr-ae-skins-titre', F.skins), skinsCompte);
  vignettesBox = el('div', 'sr-ae-vignettes');
  for (let k = 0; k < MAX_SKINS; k++) {
    const node = pressable(el('button', 'sr-ae-vignette'), () => D.onVignette(k));
    node.dataset.k = String(k);
    const scene = el('div', 'sr-ae-vignette-img');
    const img = el('img');
    img.alt = '';
    img.draggable = false;
    img.decoding = 'async';
    const cadenas = el('span', 'sr-ae-vignette-cadenas');
    cadenas.appendChild(icon('sr-i-lock'));
    scene.append(img, cadenas);
    const bande = el('div', 'sr-ae-vignette-bande');
    const nom = el('div', 'sr-ae-vignette-nom', '');
    const statut = el('div', 'sr-ae-vignette-statut', '');
    const ok = coche();
    bande.append(nom, statut);
    node.append(scene, bande, ok);
    vignettesBox.appendChild(node);
    vignettes.push({ node, img, cadenas, nom, statut, coche: ok });
  }
  const detail = el('div', 'sr-ae-detail');
  detailBox = detail;
  detailKicker = el('span', 'sr-ae-detail-kicker');
  detailCadenas = icon('sr-i-lock');
  detailKickerTxt = el('span', null, '');
  detailKicker.append(detailCadenas, detailKickerTxt);
  detailNom = el('span', 'sr-ae-detail-nom', '');
  detailTexte = el('div', 'sr-ae-detail-texte', '');
  const detailTete = el('div', 'sr-ae-detail-tete');
  detailTete.append(detailKicker, detailNom);
  detail.append(detailTete, detailTexte);
  skins.append(tete, vignettesBox, detail);
  // ----- droite : la carte d'infos (cadre fixe, contenu qui défile) -----
  infos = el('aside', 'sr-ae-infos');
  defil = el('div', 'sr-ae-infos-defil');
  defil.tabIndex = -1; // la molette et la barre la font défiler ; le clavier passe par ui.js (focus « infos »)
  const tetePerso = el('div', 'sr-ae-infos-tete');
  roleNode = el('div', 'sr-ae-infos-role');
  roleCadenas = icon('sr-i-lock');
  roleTxt = el('span', null, '');
  roleNode.append(roleCadenas, roleTxt);
  nomNode = el('div', 'sr-ae-infos-nom', '');
  ligneNode = el('div', 'sr-ae-infos-ligne', '');
  tetePerso.append(roleNode, nomNode, ligneNode);
  // arme de départ : emblème (icône, cadre rouge Root), « Arme de départ », nom + « ROOT », une phrase
  const arme = el('div', 'sr-ae-arme-bloc');
  const embleme = el('div', 'sr-ae-embleme');
  armeIcone = icon('sr-w0');
  embleme.appendChild(armeIcone);
  const armeTxt = el('div', 'sr-ae-arme-txt');
  armeNom = el('span', 'sr-ae-arme-nom', '');
  const root = el('span', 'sr-ae-root', AGENT_SCREEN.rootTag);
  root.title = AGENT_SCREEN.rootBulle;
  const ligne = el('div', 'sr-ae-arme-ligne');
  ligne.append(armeNom, root);
  armeTxt.append(el('div', 'sr-ae-arme-kicker', F.armeDepart), ligne);
  arme.append(embleme, armeTxt);
  armeDesc = el('div', 'sr-ae-bloc-texte sr-ae-arme-desc', '');
  // infos principales : icône, libellé, valeur, barre de crans (une par AGENT_SCREEN.bars)
  const blocStats = el('div', 'sr-ae-stats');
  for (let b = 0; b < AGENT_SCREEN.bars.length; b++) {
    const S = P.stats[b];
    const row = el('div', 'sr-ae-stat');
    row.dataset.stat = AGENT_SCREEN.bars[b].stat;
    const ic = el('span', 'sr-ae-stat-ic');
    ic.appendChild(icon(S.icone));
    const lab = el('span', 'sr-ae-stat-lab', S.label);
    const val = el('span', 'sr-ae-stat-val', '');
    const pipsBox = el('span', 'sr-ae-pips');
    const pips = [];
    for (let i = 0; i < AGENT_SCREEN.pips; i++) {
      const p = el('i', 'sr-ae-pip');
      pips.push(p);
      pipsBox.appendChild(p);
    }
    row.append(ic, lab, val, pipsBox);
    blocStats.appendChild(row);
    stats.push({ pips, val });
  }
  // passif (+ croissance § E6.C10), dash, Ascension : une étiquette (Determination, vert) + une phrase
  const passif = el('div', 'sr-ae-bloc');
  passifNom = el('div', 'sr-ae-bloc-lab', '');
  passifTexte = el('div', 'sr-ae-bloc-texte', '');
  passifCroissance = el('div', 'sr-ae-bloc-texte sr-ae-croissance', '');
  passif.append(passifNom, passifTexte, passifCroissance);
  const dash = el('div', 'sr-ae-bloc');
  dashNom = el('div', 'sr-ae-bloc-lab', '');
  dashTexte = el('div', 'sr-ae-bloc-texte', '');
  dash.append(dashNom, dashTexte);
  ascBloc = el('div', 'sr-ae-bloc sr-ae-ascension');
  ascNom = el('div', 'sr-ae-bloc-lab', '');
  ascTexte = el('div', 'sr-ae-bloc-texte sr-ae-asc-texte', '');
  ascBloc.append(ascNom, ascTexte);
  defil.append(tetePerso, arme, armeDesc, blocStats, passif, dash, ascBloc);
  infos.appendChild(defil);
  // la grille de la page (cartes | centre | carte d'infos) ; ui.js ajoute le pied après elle
  const corps = el('div', 'sr-ae-corps');
  corps.append(gauche, skins, infos);
  scr.append(fond, voile, toile, cadenasAgent, attente, corps);
}

/**
 * Pied (construit par ui.js) : « en skin <skin porté> » sous « Jouer » (hors du bouton : son libellé reste « Jouer ·
 * <agent> »), et le bloc de condition d'un agent verrouillé à la place de « Jouer ».
 */
export function construirePied(pied) {
  const { el, icon } = D;
  indice = el('span', 'sr-ae-indice', '');
  pied.appendChild(indice);
  piedCond = el('div', 'sr-ae-pied-cond');
  const kicker = el('div', 'sr-ae-pied-cond-kicker');
  kicker.append(icon('sr-i-lock'), el('span', null, AGENT_SCREEN.textes.verrou));
  piedCondTexte = el('div', 'sr-ae-pied-cond-texte', '');
  piedCondProg = el('div', 'sr-ae-pied-cond-prog', '');
  piedCond.append(kicker, piedCondTexte, piedCondProg);
  pied.appendChild(piedCond);
}

/** Valeur d'une info principale (un chiffre) : PV, vitesse en %, blindage en dégâts reçus en moins, recharge du dash. */
function statTexte(a, b) {
  const S = AGENTS[a].stats;
  const stat = AGENT_SCREEN.bars[b].stat;
  if (stat === 'maxHp') return String(S.maxHp);
  if (stat === 'speedMul') return Math.round(S.speedMul * 100) + ' %';
  if (stat === 'damageTakenMul') return S.damageTakenMul < 1 ? P.textes.blindage(Math.round((1 - S.damageTakenMul) * 100)) : P.textes.blindageAucun;
  return D.formatValue(PLAYER.dash.cooldown * S.dashCdMul) + ' s';
}

/** Ligne d'un skin : Standard = la tenue d'origine ; les autres, la phrase de leur récompense de succès. */
function skinLigne(a, sk) {
  const A = AGENTS[a];
  if (sk === SKIN_BASE) return F.tenueBase(A.name);
  return SUCCES_RECOMPENSE.courtes['skin:' + A.key + ':' + sk] || '';
}

/**
 * Remplit la page pour l'agent v.agent (vue agentView de main.js : { agent, skinVise, best }). Hors image.
 * Rend vrai si l'agent montré est verrouillé (ui.js cache « Jouer »).
 */
export function fill(v) {
  const { setText } = D;
  const a = v.agent;
  const A = AGENTS[a];
  const meta = D.meta;
  const k = A.key;
  cles = skinsDe(k);
  const choisi = meta ? meta.skinChoisi(k) : SKIN_BASE;
  const vise = cles.includes(v.skinVise) ? v.skinVise : choisi;
  const verrouAgent = !!meta && meta.agentVerrouille(a);
  const debloque = (sk) => !meta || meta.skinDebloque(k, sk);
  V.agent = a;
  V.verrouAgent = verrouAgent;
  V.skinVise = vise;
  V.vitrineSkin = vise;
  if (page.dataset.agent !== String(a)) {
    page.dataset.agent = String(a);
    page.style.setProperty('--ae-accent', D.hex(A.accent)); // crans des barres à l'accent de l'agent
    defil.scrollTop = 0; // autre agent : sa carte d'infos repart du haut (écriture seule)
  }
  // ----- cartes des agents (gauche) -----
  for (let i = 0; i < N; i++) {
    const c = cartes[i];
    const Ai = AGENTS[i];
    const vi = !!meta && meta.agentVerrouille(i);
    const src = VITRINE.vignettes(Ai.key, meta ? meta.skinChoisi(Ai.key) : SKIN_BASE, { verrou: vi });
    if (c.portrait.dataset.src !== src) portraitPixel(c.portrait, src);
    c.node.classList.toggle('sr-verrou', vi);
    c.node.classList.toggle('sr-vise', i === a);
    c.node.setAttribute('aria-pressed', i === a ? 'true' : 'false');
    setText(c.role, vi ? AGENT_SCREEN.textes.verrou : Ai.role);
    setText(c.nom, vi ? '' : Ai.name); // verrouillé : le nom n'est dit qu'une fois l'agent montré (carte d'infos)
    c.nom.style.display = vi ? 'none' : '';
    c.cadenas.style.display = vi ? '' : 'none';
    const ci = vi ? D.hub.agentCondition(i, v.best ? v.best.wave : 0, true) : null;
    setText(c.condTexte, ci ? ci.texte : '');
    setText(c.condProg, ci ? ci.prog : '');
  }
  // ----- skins (bas) -----
  let n = 0;
  for (let i = 0; i < cles.length; i++) if (debloque(cles[i])) n++;
  setText(skinsCompte, (verrouAgent ? 0 : n) + ' / ' + cles.length);
  for (let i = 0; i < vignettes.length; i++) {
    const t = vignettes[i];
    const sk = cles[i];
    t.node.style.display = sk === undefined ? 'none' : '';
    if (sk === undefined) continue;
    const verrou = verrouAgent || !debloque(sk);
    const estChoisi = !verrouAgent && sk === choisi;
    const src = VITRINE.vignettes(k, sk, { verrou });
    if (t.img.getAttribute('src') !== src) t.img.src = src;
    setText(t.nom, skinNom(k, sk));
    setText(t.statut, verrou ? P.textes.skinVerrou : estChoisi ? F.choisi : HUB.textes.debloque);
    t.node.classList.toggle('sr-choisi', estChoisi);
    t.node.classList.toggle('sr-verrou', verrou);
    t.node.classList.toggle('sr-vise', sk === vise);
    t.cadenas.style.display = verrou ? '' : 'none';
    t.coche.style.display = estChoisi ? '' : 'none';
  }
  // skin visé : choisi (nom + ligne), débloqué non porté, ou verrouillé (sa condition) ; agent verrouillé : « Verrouillé »
  const viseVerrou = !debloque(vise);
  detailCadenas.style.display = viseVerrou || verrouAgent ? '' : 'none';
  detailKicker.classList.toggle('sr-verrou', viseVerrou || verrouAgent);
  detailBox.classList.toggle('sr-verrou', viseVerrou || verrouAgent);
  setText(detailKickerTxt, viseVerrou || verrouAgent ? AGENT_SCREEN.textes.verrou : vise === choisi ? F.skinChoisi : HUB.textes.debloque);
  setText(detailNom, skinNom(k, vise));
  setText(detailTexte, viseVerrou ? D.hub.skinCondition(k, vise, true).texte : skinLigne(a, vise));
  // ----- centre : cadenas sur la silhouette (agent ou skin visé verrouillé) -----
  cadenasAgent.style.display = verrouAgent || viseVerrou ? '' : 'none';
  // ----- carte d'infos (droite) -----
  roleNode.classList.toggle('sr-verrou', verrouAgent);
  roleCadenas.style.display = verrouAgent ? '' : 'none';
  setText(roleTxt, verrouAgent ? P.textes.verrouAgent : A.role);
  setText(nomNode, A.name);
  // nom en grand ramené à la largeur de la carte pour un nom long (« Éclaireur ») : chasse de la police, sans lecture de la mise en page
  const taille = Math.min(P.nomRem, P.nomLargeurRem / (A.name.length * F.nomChasse));
  nomNode.style.fontSize = taille.toFixed(3) + 'rem';
  setText(ligneNode, A.lines && A.lines[0] ? A.lines[0] : '');
  const w = agentSignature(a);
  const use = armeIcone.firstChild;
  if (use.getAttribute('href') !== '#sr-w' + w) use.setAttribute('href', '#sr-w' + w);
  setText(armeNom, WEAPONS[w] ? WEAPONS[w].name : A.signatureName);
  phrase(armeDesc, A.signatureCourt || '');
  for (let b = 0; b < stats.length; b++) {
    const on = agentBarPips(a, b);
    const r = stats[b];
    for (let i = 0; i < r.pips.length; i++) r.pips[i].classList.toggle('sr-on', i < on);
    setText(r.val, statTexte(a, b));
  }
  setText(passifNom, AGENT_SCREEN.textes.passif + A.passive.name);
  phrase(passifTexte, A.passive.court || A.passive.desc);
  setText(passifCroissance, AGENTS_C10.actif ? AGENTS_C10.textes.croissance[a] : ''); // § E6.C10
  passifCroissance.style.display = passifCroissance.textContent ? '' : 'none';
  setText(dashNom, AGENT_SCREEN.textes.dash + (A.dash ? A.dash.nom : ''));
  phrase(dashTexte, A.dash ? A.dash.desc : '');
  const asc = ascensionVisible(a);
  ascBloc.style.display = asc ? '' : 'none';
  setText(ascNom, asc ? ASCENSION_C10.textes.fiche + ascensionDe(a).nom : '');
  setText(ascTexte, asc ? ASCENSION_C10.textes.ficheTexte[a] : '');
  // ----- pied : « en skin Standard » quand le skin visé n'est pas celui qui part ; agent verrouillé : condition -----
  setText(indice, !verrouAgent && vise !== choisi ? F.enSkin + skinNom(k, choisi) : '');
  indice.style.display = indice.textContent ? '' : 'none';
  const cond = verrouAgent ? D.hub.agentCondition(a, v.best ? v.best.wave : 0, true) : null;
  setText(piedCondTexte, cond ? cond.texte : '');
  setText(piedCondProg, cond ? cond.prog : '');
  piedCond.style.display = verrouAgent ? '' : 'none';
  return verrouAgent;
}

/**
 * Portrait pixel d'une case (Femz 30/11, variante C) : la vignette src (nos rendus, fond transparent) recadrée sur la tête
 * et le buste d'après la boîte de ses pixels opaques (AGENT_PAGE.portrait), réduite dans la toile de la case
 * (portrait.px × portrait.px), affichée agrandie en pixels nets (ui-pile.css). À l'ouverture et quand le skin choisi ou un
 * verrou change, jamais par image ; la boîte de chaque image est gardée (une lecture de pixels par image source).
 */
const BOITES = new Map(); // src → [x0, y0, x1, y1]
let lecteur = null; // toile de lecture des pixels (une, réutilisée)
function portraitPixel(cv, src) {
  cv.dataset.src = src;
  const im = new Image();
  im.decoding = 'async';
  im.onload = () => {
    if (cv.dataset.src !== src) return; // un autre portrait a été demandé entre-temps
    let b = BOITES.get(src);
    if (!b) {
      if (lecteur === null) lecteur = document.createElement('canvas');
      lecteur.width = im.width;
      lecteur.height = im.height;
      const gl = lecteur.getContext('2d', { willReadFrequently: true });
      gl.clearRect(0, 0, im.width, im.height);
      gl.drawImage(im, 0, 0);
      const d = gl.getImageData(0, 0, im.width, im.height).data;
      let x0 = im.width, y0 = im.height, x1 = 0, y1 = 0;
      for (let y = 0; y < im.height; y++) {
        for (let x = 0; x < im.width; x++) {
          if (d[(y * im.width + x) * 4 + 3] > 128) {
            if (x < x0) x0 = x;
            if (x > x1) x1 = x;
            if (y < y0) y0 = y;
            if (y > y1) y1 = y;
          }
        }
      }
      b = x1 >= x0 ? [x0, y0, x1, y1] : [0, 0, im.width, im.height];
      BOITES.set(src, b);
    }
    const R = P.portrait;
    const cote = Math.max((b[3] - b[1]) * R.hauteur, (b[2] - b[0]) * R.largeur);
    const g = cv.getContext('2d');
    g.clearRect(0, 0, cv.width, cv.height);
    g.imageSmoothingEnabled = true;
    g.drawImage(im, (b[0] + b[2]) / 2 - cote / 2, b[1] - cote * R.haut, cote, cote, 0, 0, cv.width, cv.height);
  };
  im.src = src;
}

/** § E6.C10 : la ligne « Ascension » de l'agent a se montre-t-elle ? (réglage, ou clé de la méta posée par un succès, C12) */
function ascensionVisible(a) {
  if (!ASCENSION_C10.actif) return false;
  if (ASCENSION_C10.debloquee) return true;
  const m = D && D.meta;
  if (m && m.getMode && m.getMode() === 'tout') return true;
  return !!(m && typeof m.cleDebloquee === 'function' && m.cleDebloquee(ASCENSION_C10.cle + AGENTS[a].key));
}

/**
 * Focus (le SEUL élément jaune) : carte c (-1 : aucune), vignette k (-1 : aucune), carte d'infos (vrai / faux). La carte
 * de l'agent montré reste repérée (sr-vise, blanc), et le skin visé aussi.
 */
export function peindreFocus(c, k, surInfos) {
  V.focusCarte = c;
  V.focusSkin = k;
  V.focusInfos = !!surInfos;
  for (let i = 0; i < N; i++) cartes[i].node.classList.toggle('sr-focus', i === c);
  for (let i = 0; i < vignettes.length; i++) vignettes[i].node.classList.toggle('sr-focus', i === k);
  infos.classList.toggle('sr-focus', V.focusInfos);
}

/**
 * Clavier / manette, focus sur la carte d'infos : ↑ (sens −1) / ↓ (+1) la font défiler de AGENT_PAGE.defilRem. Taille du
 * rem recalculée comme celle posée à l'init (UI.scale), sans lire la mise en page.
 */
export function defiler(sens) {
  const sc = UI.scale;
  const r = Math.min((window.innerHeight * sc.remPx) / sc.designHeightPx, (window.innerWidth * sc.remPx) / sc.designWidthPx);
  const rem = r < sc.minRemPx ? sc.minRemPx : r > sc.maxRemPx ? sc.maxRemPx : r;
  defil.scrollBy({ top: sens * P.defilRem * rem, behavior: 'smooth' });
}

/** Nombre de vignettes (skins de l'agent montré), clé du skin k, indice du skin visé. */
export function nbSkins() {
  return cles.length;
}
export function cle(k) {
  return cles[k];
}
export function indiceVise() {
  const i = cles.indexOf(V.skinVise);
  return i < 0 ? 0 : i;
}

/** La toile plein écran de la vitrine (src/pause-agent.js y recopie l'agent). */
export function getToile() {
  return toile;
}

/** Vitrine en attente du modèle de l'agent (vrai) : « Chargement », toile cachée ; faux : la toile apparaît en fondu. */
export function setAttente(on) {
  V.attente = !!on;
  page.classList.toggle('sr-attente', V.attente);
}

/** Tests (snapshot().ui.agentScreen.fiche). */
export function inspect() {
  return {
    agent: V.agent,
    agentVerrou: V.verrouAgent,
    skinVise: V.skinVise,
    vitrineSkin: V.vitrineSkin,
    skins: cles.slice(),
    focus: V.focusSkin,
    focusCarte: V.focusCarte,
    focusInfos: V.focusInfos,
    attente: V.attente,
  };
}

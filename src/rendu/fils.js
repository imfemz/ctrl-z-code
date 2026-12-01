// FILS ET CÂBLES EN ÉPAISSEUR D'ÉCRAN — § E6.BOSS (boss final « le Marionnettiste »). Femz, 29/11 : « il faudra des fils
// vraiment visibles » (vus de la caméra du jeu, de dessus, à tous les zooms). Une boîte de 1 cm vue de 30 m fait 0,5 px :
// ici chaque segment (A, B) est un RUBAN tourné vers la caméra, dont la largeur est donnée en PIXELS d'écran (pour une
// fenêtre de 1080 px de haut, mise à l'échelle de la vraie fenêtre) : la même épaisseur du zoom le plus proche au recul
// maximum, en caméra orthographique comme en perspective.
//   • lot ADDITIF (fils rouges lumineux) : cœur net + halo qui s'éteint vers le bord, couleur × gain au-dessus du seuil du
//     bloom (src/rendu/bloom.js) — le halo rouge s'étend encore autour ;
//   • lot OPAQUE (câbles sombres) : ruban ombré comme un cylindre (bord plus sombre), écrit la profondeur.
// Un lot = un InstancedMesh (un appel de dessin) ; ses attributs d'instance (A, B, largeurs, gain) sont des tableaux typés
// écrits en place par le module qui dessine (boss.js, segmentF), puis `envoyer(lot, n)` : aucune allocation par image.
import * as THREE from 'three';

const VERT = /* glsl */ `
attribute vec2 coin; // x : 0 = A, 1 = B ; y : −1 / +1 = bord du ruban
attribute vec3 aA;
attribute vec3 aB;
attribute vec2 aW; // x : demi-largeur du cœur (px à 1080), y : demi-largeur totale (px à 1080)
attribute float aG;
uniform vec2 uRes;
uniform float uEchelle;
varying float vCote;
varying float vCoeur;
varying float vG;
void main() {
  vec4 ca = projectionMatrix * modelViewMatrix * vec4( aA, 1.0 );
  vec4 cb = projectionMatrix * modelViewMatrix * vec4( aB, 1.0 );
  // une extrémité derrière la caméra (perspective) : ramenée juste devant, le ruban reste droit
  if ( ca.w < 1e-3 ) ca = mix( cb, ca, ( cb.w - 1e-3 ) / max( cb.w - ca.w, 1e-6 ) );
  if ( cb.w < 1e-3 ) cb = mix( ca, cb, ( ca.w - 1e-3 ) / max( ca.w - cb.w, 1e-6 ) );
  vec2 na = ca.xy / ca.w;
  vec2 nb = cb.xy / cb.w;
  vec2 d = ( nb - na ) * uRes;
  float l = length( d );
  vec2 dir = l > 1e-4 ? d / l : vec2( 1.0, 0.0 );
  vec2 n = vec2( -dir.y, dir.x );
  float w = aW.y * uEchelle;
  vec4 c = mix( ca, cb, coin.x );
  vec2 dec = n * coin.y * w + dir * ( coin.x * 2.0 - 1.0 ) * w * 0.5; // bouts prolongés d'une demi-largeur (jointures)
  c.xy += dec / uRes * 2.0 * c.w;
  gl_Position = c;
  vCote = coin.y;
  vCoeur = aW.x / max( aW.y, 1e-3 );
  vG = aG;
}`;

const FRAG_ADDITIF = /* glsl */ `
uniform vec3 uCouleur;
varying float vCote;
varying float vCoeur;
varying float vG;
void main() {
  float a = abs( vCote );
  float coeur = 1.0 - smoothstep( vCoeur * 0.6, vCoeur, a );
  float h = 1.0 - a;
  float halo = h * h * 0.55;
  gl_FragColor = vec4( uCouleur * vG * ( coeur + halo ) + vec3( 0.35 ) * coeur * vG * 0.25, 1.0 );
}`;

const FRAG_OPAQUE = /* glsl */ `
uniform vec3 uCouleur;
varying float vCote;
varying float vCoeur;
varying float vG;
void main() {
  float a = abs( vCote );
  float rond = sqrt( max( 1.0 - a * a, 0.0 ) );
  vec3 c = uCouleur * ( 0.45 + 0.75 * rond ) * vG;
  // liseré clair d'un côté : le câble se lit sur le sol sombre comme sur le sable
  c += vec3( 0.10, 0.11, 0.12 ) * smoothstep( 0.35, 0.0, abs( vCote + 0.45 ) );
  gl_FragColor = vec4( c, 1.0 );
}`;

// OMBRE (Femz, 29/11 : « ses fils n'ont pas d'ombres ») : ruban posé AU SOL (extrémités projetées le long du soleil par
// boss.js), sombre et doux sur les bords, transparent : on lit la hauteur et le trajet des fils et des câbles.
const FRAG_OMBRE = /* glsl */ `
uniform vec3 uCouleur;
varying float vCote;
varying float vCoeur;
varying float vG;
void main() {
  float a = abs( vCote );
  float o = ( 1.0 - smoothstep( vCoeur * 0.4, 1.0, a ) ) * vG;
  gl_FragColor = vec4( uCouleur, o );
}`;

/**
 * Lot de rubans : { mesh, A, B, W, G, cap, n } — A, B : extrémités (3 flottants par segment, repère du monde), W : demi-largeurs
 * (cœur, totale) en px pour 1080 px de haut, G : gain. additif : fils lumineux ; sinon câbles opaques.
 */
export function creerLot(scene, cap, { additif = true, couleur = 0xff2a2a, nom = 'fils', ordre = 0, ombre = false } = {}) {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('coin', new THREE.BufferAttribute(new Float32Array([0, -1, 1, -1, 1, 1, 0, 1]), 2));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const A = new Float32Array(cap * 3);
  const B = new Float32Array(cap * 3);
  const W = new Float32Array(cap * 2);
  const G = new Float32Array(cap);
  const aA = new THREE.InstancedBufferAttribute(A, 3);
  const aB = new THREE.InstancedBufferAttribute(B, 3);
  const aW = new THREE.InstancedBufferAttribute(W, 2);
  const aG = new THREE.InstancedBufferAttribute(G, 1);
  for (const a of [aA, aB, aW, aG]) a.setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('aA', aA);
  g.setAttribute('aB', aB);
  g.setAttribute('aW', aW);
  g.setAttribute('aG', aG);
  g.instanceCount = 0;
  const m = new THREE.ShaderMaterial({
    uniforms: { uRes: { value: new THREE.Vector2(1920, 1080) }, uEchelle: { value: 1 }, uCouleur: { value: new THREE.Color(couleur) } },
    vertexShader: VERT,
    fragmentShader: ombre ? FRAG_OMBRE : additif ? FRAG_ADDITIF : FRAG_OPAQUE,
    transparent: additif || ombre,
    blending: additif ? THREE.AdditiveBlending : THREE.NormalBlending,
    depthWrite: !additif && !ombre,
    depthTest: !additif, // fils lumineux : toujours visibles, même derrière son corps (12 m) ; câbles et ombres : cachés normalement
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(g, m);
  mesh.name = nom;
  mesh.frustumCulled = false;
  mesh.renderOrder = ordre;
  mesh.visible = false;
  scene.add(mesh);
  return { mesh, A, B, W, G, cap, n: 0, attrs: [aA, aB, aW, aG], res: m.uniforms.uRes.value, echelle: m.uniforms.uEchelle, hauteur: 0 };
}

/**
 * Fin d'écriture : n segments à dessiner. largeurPx, hauteurPx : taille du tampon de dessin (px réels) — l'échelle des
 * largeurs (hauteurPx / 1080) n'est réécrite que si elle change (un uniforme { value } écrit alloue, § V).
 */
export function envoyer(lot, n, largeurPx, hauteurPx) {
  lot.n = n;
  lot.mesh.geometry.instanceCount = n;
  lot.mesh.visible = n > 0;
  if (n <= 0) return;
  for (let k = 0; k < 4; k++) {
    const a = lot.attrs[k];
    a.clearUpdateRanges();
    a.addUpdateRange(0, n * a.itemSize);
    a.needsUpdate = true;
  }
  if (hauteurPx !== lot.hauteur && hauteurPx > 0) {
    lot.hauteur = hauteurPx;
    lot.res.set(largeurPx, hauteurPx);
    lot.echelle.value = hauteurPx / 1080;
  }
}

/** Segment à écrire (§ V : aucun flottant en argument) : ax, ay, az, bx, by, bz, demi-largeur du cœur, demi-largeur totale (px à
 * 1080 px de haut), gain. */
export const SF = new Float64Array(9);

/** Écrit le segment k du lot depuis SF. */
export function segmentF(lot, k) {
  const o = k * 3;
  lot.A[o] = SF[0];
  lot.A[o + 1] = SF[1];
  lot.A[o + 2] = SF[2];
  lot.B[o] = SF[3];
  lot.B[o + 1] = SF[4];
  lot.B[o + 2] = SF[5];
  lot.W[k * 2] = SF[6];
  lot.W[k * 2 + 1] = SF[7];
  lot.G[k] = SF[8];
}

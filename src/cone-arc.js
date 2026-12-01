//#region e6:R1
// § E6.R1 point 5 (Femz, 29/11 : « l'adapter au mode Vue fixe et l'y afficher de façon subtile ; rien en Caméra libre ») —
// ARC DU CÔNE DE TIR au sol, en Vue fixe seulement : un arc fin au rayon CONE_TIR_R1.arc.rayon, sur l'angle du cône,
// centré sur son axe (curseur en Vue fixe, src/cone-tir.js), et deux courtes amorces de bord vers le héros. Couleur de
// l'agent, opacité faible, aucun remplissage ; dessiné sous les zones annoncées des robots, caché par les robots.
// Un maillage créé à l'init (dans la scène dès le prewarm), uniformes écrits à chaque image : aucune allocation.
import * as THREE from 'three';
import { AGENTS, CONE_TIR_R1 } from './config.js';
import { P, run } from './state.js';
import { CT } from './cone-tir.js';

const A = CONE_TIR_R1.arc;
let input = null;
let mesh = null;
const uC = { value: new THREE.Vector4(0, 0, 0, -1) }; // centre x, z ; axe x, z
const uG = { value: new THREE.Vector4(A.rayon, A.epaisseur, A.bord, 0.5) }; // rayon, épaisseur, amorce, cos demi-angle
const uCol = { value: new THREE.Color(1, 1, 1) };
const uA = { value: A.alpha };
const ST = new Float64Array([-1]); // agent dont la couleur est posée
/** Relevés (tests) : [0] visible, [1] x, [2] z, [3] axe x, [4] axe z, [5] rayon, [6] alpha. */
export const MES = new Float64Array(7);

/** Une fois (visee.init, au chargement). */
export function init(ctx) {
  input = ctx.input;
  const g = new THREE.PlaneGeometry(2, 2);
  g.rotateX(-Math.PI / 2);
  const mat = new THREE.ShaderMaterial({
    uniforms: { uC, uG, uCol, uA, uY: { value: A.y }, uPx: { value: A.pixel } },
    vertexShader: /* glsl */ `
uniform vec4 uC;
uniform vec4 uG;
uniform float uY;
varying vec2 vQ;
void main() {
  float m = uG.x + uG.y + 0.3;
  vec2 p = uC.xy + position.xz * m;
  vQ = p - uC.xy;
  gl_Position = projectionMatrix * viewMatrix * vec4(p.x, uY, p.y, 1.0);
}`,
    fragmentShader: /* glsl */ `
uniform vec4 uC;
uniform vec4 uG;
uniform vec3 uCol;
uniform float uA;
uniform float uPx;
varying vec2 vQ;
// q = point relatif au héros (m) ; 1 sur l'arc ou une amorce de bord, 0 ailleurs
float motif(vec2 q) {
  float r = length(q);
  if (r < 1e-4) return 0.0;
  vec2 u = q / r;
  float c = dot(u, uC.zw);
  float R = uG.x;
  float e = uG.y * 0.5;
  if (c >= uG.w && abs(r - R) < e) return 1.0;
  // amorces : le long des deux bords du cône, de R − amorce à R
  vec2 n = vec2(-uC.w, uC.z);
  float s = sqrt(max(0.0, 1.0 - uG.w * uG.w));
  vec2 b1 = uC.zw * uG.w + n * s;
  vec2 b2 = uC.zw * uG.w - n * s;
  float l1 = dot(q, b1);
  float l2 = dot(q, b2);
  float d1 = abs(dot(q, vec2(-b1.y, b1.x)));
  float d2 = abs(dot(q, vec2(-b2.y, b2.x)));
  if (l1 > R - uG.z && l1 < R + e && d1 < e) return 1.0;
  if (l2 > R - uG.z && l2 < R + e && d2 < e) return 1.0;
  return 0.0;
}
void main() {
  // look pixel des VFX (comme le trait de visée) : motif lu au centre de la cellule de gros pixel, sur-échantillonné 2 × 2
  vec2 dx = dFdx(vQ), dy = dFdy(vQ);
  vec2 ctr = (floor(gl_FragCoord.xy / uPx) + 0.5) * uPx - gl_FragCoord.xy;
  vec2 p0 = vQ + dx * ctr.x + dy * ctr.y;
  float o = uPx * 0.25;
  float v = max(max(motif(p0 + dx * o + dy * o), motif(p0 - dx * o + dy * o)), max(motif(p0 + dx * o - dy * o), motif(p0 - dx * o - dy * o)));
  if (v <= 0.0) discard;
  gl_FragColor = vec4(uCol, uA);
  #include <colorspace_fragment>
}`,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    toneMapped: false,
  });
  mesh = new THREE.Mesh(g, mat);
  mesh.name = 'arc-cone-tir';
  mesh.frustumCulled = false; // positions écrites par le shader
  mesh.renderOrder = A.ordre;
  mesh.visible = false;
  ctx.scene.add(mesh);
}

/** Image (weapons.sync) : visible en Vue fixe, cône en service, héros vivant ; centre et axe du dernier pas (CT). */
export function sync() {
  if (mesh === null) return;
  const on = A.actif && CONE_TIR_R1.actif && CT[0] === 1 && P.alive && input !== null && !input.getModeSouris();
  if (!on) {
    if (mesh.visible) mesh.visible = false;
    MES[0] = 0;
    return;
  }
  uC.value.x = P.x;
  uC.value.y = P.z;
  uC.value.z = CT[3];
  uC.value.w = CT[4];
  uG.value.x = A.rayon;
  uG.value.y = A.epaisseur;
  uG.value.z = A.bord;
  uG.value.w = CT[5];
  uA.value = A.alpha;
  if (ST[0] !== run.agent) {
    ST[0] = run.agent;
    uCol.value.setHex(AGENTS[run.agent].accent);
  }
  mesh.visible = true;
  MES[0] = 1;
  MES[1] = P.x;
  MES[2] = P.z;
  MES[3] = CT[3];
  MES[4] = CT[4];
  MES[5] = A.rayon;
  MES[6] = A.alpha;
}
//#endregion e6:R1

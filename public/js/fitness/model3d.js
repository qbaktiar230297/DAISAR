// Вращаемая 3D-модель спортсмена (Three.js). Рисует только когда изменилась поза или ракурс.
import { LM } from './pose.js';
import { cameraPosition } from './fusion3d.js';

const VENDOR = '/vendor/three';
const BONES = [
  [LM.L_SHOULDER, LM.R_SHOULDER, .045], [LM.L_HIP, LM.R_HIP, .055], [LM.L_SHOULDER, LM.L_HIP, .05], [LM.R_SHOULDER, LM.R_HIP, .05],
  [LM.L_SHOULDER, LM.L_ELBOW, .04], [LM.L_ELBOW, LM.L_WRIST, .032], [LM.R_SHOULDER, LM.R_ELBOW, .04], [LM.R_ELBOW, LM.R_WRIST, .032],
  [LM.L_HIP, LM.L_KNEE, .058], [LM.L_KNEE, LM.L_ANKLE, .042], [LM.R_HIP, LM.R_KNEE, .058], [LM.R_KNEE, LM.R_ANKLE, .042],
  [LM.L_HEEL, LM.L_FOOT, .03], [LM.R_HEEL, LM.R_FOOT, .03], [LM.L_ANKLE, LM.L_HEEL, .03], [LM.R_ANKLE, LM.R_HEEL, .03],
];
const HEAD = [LM.NOSE, LM.L_EAR, LM.R_EAR];
export const VIEWS = { front: [0, .25, 1], side: [1, .15, 0], top: [0, 1, .001] };

export async function mountModel3d(host) {
  const [THREE, { OrbitControls }] = await Promise.all([import(`${VENDOR}/three.module.min.js`), import(`${VENDOR}/OrbitControls.js`)]);
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1));
  host.append(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42, 1, .05, 60);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, .9, 0); controls.minDistance = 1; controls.maxDistance = 12; controls.maxPolarAngle = Math.PI * .98;
  scene.add(new THREE.HemisphereLight(0xffffff, 0x24405f, 2.2));
  const sun = new THREE.DirectionalLight(0xffffff, 2); sun.position.set(2, 4, 3); scene.add(sun);
  scene.add(new THREE.GridHelper(6, 12, 0x4f7fb5, 0x24405f));

  const figure = new THREE.Group(), markers = new THREE.Group();
  scene.add(figure, markers);
  const skin = new THREE.MeshStandardMaterial({ color: 0x7fb4ff, roughness: .55 });
  const jointSkin = new THREE.MeshStandardMaterial({ color: 0xe8f2ff, roughness: .4 });
  const tube = new THREE.CylinderGeometry(1, 1, 1, 14), ball = new THREE.SphereGeometry(1, 18, 12);
  const mesh = (geometry, material) => { const item = new THREE.Mesh(geometry, material); item.visible = false; figure.add(item); return item; };
  const bones = BONES.map(() => mesh(tube, skin));
  const neck = mesh(tube, skin), head = mesh(ball, skin);
  const joints = new Map(BONES.flat().filter(Number.isInteger).map(id => [id, mesh(ball, jointSkin)]));
  const up = new THREE.Vector3(0, 1, 0), a = new THREE.Vector3(), b = new THREE.Vector3(), along = new THREE.Vector3();
  const link = (item, radius) => {
    along.subVectors(b, a); const length = along.length();
    item.visible = length > .01 && length < 1.2; // случайная точка не растягивает модель
    if (!item.visible) return;
    item.position.copy(a).add(b).multiplyScalar(.5);
    item.quaternion.setFromUnitVectors(up, along.divideScalar(length));
    item.scale.set(radius, length, radius);
  };

  let queued = 0, spinning = false, centred = false, disposed = false;
  const draw = () => {
    queued = 0;
    if (disposed) return;
    if (spinning) controls.update();
    renderer.render(scene, camera);
    if (spinning) queued = requestAnimationFrame(draw);
  };
  const invalidate = () => { if (!queued && !disposed) queued = requestAnimationFrame(draw); };
  controls.addEventListener('change', () => { if (!spinning) invalidate(); });
  const observer = new ResizeObserver(() => {
    const { clientWidth: w, clientHeight: h } = host;
    if (!w || !h) return;
    renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); invalidate();
  });
  observer.observe(host);

  function look(name) {
    const [x, y, z] = VIEWS[name], distance = 3.6 / Math.hypot(x, y, z);
    camera.position.set(x, y, z).multiplyScalar(distance).add(controls.target);
    controls.update(); invalidate();
  }
  look('front');

  return {
    /** pose: { points: [{x,y,z}|null] } в метрах или null, если человека не видно. */
    show(pose) {
      figure.visible = !!pose;
      if (pose) {
        const { points } = pose, set = (vector, p) => vector.set(p.x, p.y, p.z);
        BONES.forEach(([from, to, radius], index) => {
          if (!points[from] || !points[to]) { bones[index].visible = false; return; }
          set(a, points[from]); set(b, points[to]); link(bones[index], radius);
        });
        for (const [id, item] of joints) { item.visible = !!points[id]; if (points[id]) { set(item.position, points[id]); item.scale.setScalar(.05); } }
        const face = HEAD.map(id => points[id]).filter(Boolean), shoulders = [points[LM.L_SHOULDER], points[LM.R_SHOULDER]];
        head.visible = face.length > 0; neck.visible = false;
        if (face.length) {
          b.set(0, 0, 0); for (const p of face) b.add(set(along, p)); b.divideScalar(face.length);
          head.position.copy(b); head.scale.set(.095, .125, .105);
          if (shoulders[0] && shoulders[1]) { set(a, shoulders[0]).add(set(along, shoulders[1])).multiplyScalar(.5); link(neck, .04); }
        }
        const hips = [points[LM.L_HIP], points[LM.R_HIP]].filter(Boolean);
        if (hips.length) { // ракурс пользователя сохраняется, камера только следует за человеком
          a.set(0, .9, 0); for (const p of hips) { a.x += p.x / hips.length; a.z += p.z / hips.length; }
          along.subVectors(a, controls.target);
          if (!centred || along.length() > .25) { along.multiplyScalar(centred ? .2 : 1); controls.target.add(along); camera.position.add(along); controls.update(); centred = true; }
        }
      }
      invalidate();
    },
    /** Показывает, где стоят откалиброванные камеры. */
    setCameras(cameras) {
      markers.clear(); centred = false;
      for (const cam of cameras?.values() ?? []) {
        const marker = new THREE.Mesh(ball, jointSkin); marker.scale.setScalar(.06); marker.position.set(...cameraPosition(cam)); markers.add(marker);
      }
      invalidate();
    },
    look,
    spin(on) { spinning = controls.autoRotate = on; controls.autoRotateSpeed = 3; invalidate(); },
    dispose() {
      disposed = true; cancelAnimationFrame(queued); observer.disconnect(); controls.dispose();
      for (const item of [tube, ball, skin, jointSkin, renderer]) item.dispose();
      renderer.forceContextLoss(); renderer.domElement.remove();
    },
  };
}

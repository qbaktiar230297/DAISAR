// Вращаемая 3D-модель спортсмена (Three.js): студийный манекен с тенью. Рисует только когда изменилась поза или ракурс
// и блок виден на экране, чтобы не отнимать видеокарту у распознавания.
import { LM } from './pose.js';
import { cameraPosition } from './fusion3d.js';

const VENDOR = '/vendor/three';
/** Части тела: от сустава к суставу, наибольший радиус в метрах и форма (см. SHAPES). */
const LIMBS = [
  [LM.L_SHOULDER, LM.L_ELBOW, .052, 'arm'], [LM.R_SHOULDER, LM.R_ELBOW, .052, 'arm'], [LM.L_ELBOW, LM.L_WRIST, .045, 'forearm'], [LM.R_ELBOW, LM.R_WRIST, .045, 'forearm'],
  [LM.L_HIP, LM.L_KNEE, .083, 'thigh'], [LM.R_HIP, LM.R_KNEE, .083, 'thigh'], [LM.L_KNEE, LM.L_ANKLE, .060, 'shin'], [LM.R_KNEE, LM.R_ANKLE, .060, 'shin'],
  [LM.L_HEEL, LM.L_FOOT, .040, 'foot'], [LM.R_HEEL, LM.R_FOOT, .040, 'foot'], [LM.L_ANKLE, LM.L_HEEL, .034, 'foot'], [LM.R_ANKLE, LM.R_HEEL, .034, 'foot'],
];
/** Толщина вдоль части тела: доля длины и доля наибольшего радиуса. */
const SHAPES = {
  arm: [[0, .88], [.22, 1], [.55, .92], [1, .74]], forearm: [[0, .86], [.2, 1], [.6, .78], [1, .54]], thigh: [[0, .92], [.18, 1], [.6, .82], [1, .64]],
  shin: [[0, .74], [.26, 1], [.62, .70], [1, .52]], foot: [[0, .92], [.35, 1], [1, .72]],
};
const JOINTS = [
  [LM.L_ELBOW, .046, true], [LM.R_ELBOW, .046, true], [LM.L_KNEE, .062, true], [LM.R_KNEE, .062, true], [LM.L_SHOULDER, .062, true], [LM.R_SHOULDER, .062, true],
  [LM.L_HIP, .078, false], [LM.R_HIP, .078, false], [LM.L_WRIST, .031, true], [LM.R_WRIST, .031, true], [LM.L_ANKLE, .040, true], [LM.R_ANKLE, .040, true],
];
const HANDS = [[LM.L_ELBOW, LM.L_WRIST], [LM.R_ELBOW, LM.R_WRIST]], HEAD = [LM.NOSE, LM.L_EAR, LM.R_EAR];
const TRUNK = [LM.L_SHOULDER, LM.R_SHOULDER, LM.L_HIP, LM.R_HIP];
export const VIEWS = { front: [.35, .28, 1], side: [1, .18, .12], top: [0, 1, .001] };
const FRAME_MS = 40; // чаще 25 кадров в секунду модель не перерисовывается

/** still — показ техники: камера стоит на месте и не следует за человеком. */
export async function mountModel3d(host, { still = false } = {}) {
  const [THREE, { OrbitControls }] = await Promise.all([import(`${VENDOR}/three.module.min.js`), import(`${VENDOR}/OrbitControls.js`)]);
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1)); renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.12;
  host.append(renderer.domElement);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(34, 1, .05, 60);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, .9, 0); controls.minDistance = .9; controls.maxDistance = 12; controls.maxPolarAngle = Math.PI * .497; controls.enablePan = false;
  scene.add(new THREE.HemisphereLight(0xe6efff, 0x1b3157, 1.5));
  const key = new THREE.DirectionalLight(0xfff3df, 3.1); key.position.set(-2.4, 4.2, 2.6); key.castShadow = true; key.shadow.mapSize.set(1024, 1024); key.shadow.radius = 7; key.shadow.bias = -.0006;
  Object.assign(key.shadow.camera, { left: -1.8, right: 1.8, top: 2.2, bottom: -1.8, near: .5, far: 10 }); scene.add(key, key.target);
  const rim = new THREE.DirectionalLight(0x9cc3ff, 2.6); rim.position.set(3, 2.2, -3.2); scene.add(rim);

  const figure = new THREE.Group(), markers = new THREE.Group(), stage = new THREE.Group(), gear = new THREE.Group(); scene.add(figure, markers, stage, gear); let framed = null;
  const shade = new THREE.ShadowMaterial({ opacity: .38 }), floor = new THREE.Mesh(new THREE.PlaneGeometry(14, 14), shade); floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true;
  const rings = new THREE.PolarGridHelper(2.2, 12, 5, 72, 0xffffff, 0xffffff); Object.assign(rings.material, { transparent: true, opacity: .15, depthWrite: false }); rings.position.y = .001; stage.add(floor, rings);

  const skin = new THREE.MeshStandardMaterial({ color: 0xf3eee4, roughness: .56 }), gold = new THREE.MeshStandardMaterial({ color: 0xe5a93f, roughness: .38, metalness: .22 }), cloth = new THREE.MeshStandardMaterial({ color: 0x22467f, roughness: .78 }), dark = new THREE.MeshStandardMaterial({ color: 0x18202e, roughness: .72 }), steel = new THREE.MeshStandardMaterial({ color: 0xc3cad6, roughness: .34, metalness: .45 }), rubber = new THREE.MeshStandardMaterial({ color: 0x8a3c2b, roughness: .9 });
  const pole = new THREE.CylinderGeometry(1, 1, 1, 24), slab = new THREE.BoxGeometry(1, 1, 1);
  const ball = new THREE.SphereGeometry(1, 40, 28);
  /** Гладкое тело вращения со скруглёнными концами: высота 1, радиус 1. */
  const limbShape = profile => { const line = [new THREE.Vector2(0, -.5)]; for (let i = 0; i <= 16; i++) { const t = i / 16, k = profile.findIndex(([at]) => at >= t), [x1, r1] = profile[k], [x0, r0] = profile[Math.max(0, k - 1)], s = x1 > x0 ? (t - x0) / (x1 - x0) : 0, soft = s * s * (3 - 2 * s); line.push(new THREE.Vector2(r0 + (r1 - r0) * soft, t - .5)); } line.push(new THREE.Vector2(0, .5)); return new THREE.LatheGeometry(line, 40); };
  const shapes = Object.fromEntries(Object.entries(SHAPES).map(([name, profile]) => [name, limbShape(profile)]));
  const mesh = (geometry, material) => { const item = new THREE.Mesh(geometry, material); item.visible = false; item.castShadow = true; figure.add(item); return item; };
  const limbs = LIMBS.map(([, , , shape]) => mesh(shapes[shape], shape === 'foot' ? dark : skin)), joints = JOINTS.map(([, , accent]) => mesh(ball, accent ? gold : dark));
  const neck = mesh(shapes.forearm, skin), head = mesh(ball, skin), hands = HANDS.map(() => mesh(ball, skin)), chest = mesh(ball, cloth), waist = mesh(ball, cloth), pelvis = mesh(ball, dark);
  const V = () => new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), a = V(), b = V(), along = V(), right = V(), spine = V(), front = V(), low = V(), high = V(), basis = new THREE.Matrix4();
  const set = (vector, p) => vector.set(p.x, p.y, p.z);
  const link = (item, radius) => {
    along.subVectors(b, a); const length = along.length();
    item.visible = length > .01 && (length < 1.2 || item.geometry === pole); // случайная точка не растягивает модель
    if (!item.visible) return;
    item.position.copy(a).add(b).multiplyScalar(.5); item.quaternion.setFromUnitVectors(up, along.divideScalar(length)).normalize(); item.scale.set(radius, length, radius);
  };

  let queued = 0, spinning = false, centred = false, touched = false, disposed = false, seen = true, painted = 0;
  const draw = now => {
    queued = 0; if (disposed || !seen) return;
    if (now - painted < FRAME_MS && !spinning) { queued = requestAnimationFrame(draw); return; }
    painted = now; if (spinning) controls.update();
    renderer.render(scene, camera);
    if (spinning) queued = requestAnimationFrame(draw);
  };
  const invalidate = () => { if (!queued && !disposed && seen) queued = requestAnimationFrame(draw); };
  controls.addEventListener('change', () => { if (!spinning) invalidate(); }); controls.addEventListener('start', () => { touched = true; });
  const observer = new ResizeObserver(() => {
    const { clientWidth: w, clientHeight: h } = host;
    if (!w || !h) return;
    renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); if (framed) frame(...framed); invalidate();
  });
  observer.observe(host);
  const visibility = new IntersectionObserver(([entry]) => { seen = entry.isIntersecting; invalidate(); }); visibility.observe(host);

  function look(name) {
    const [x, y, z] = VIEWS[name], distance = (touched ? 3.4 : camera.position.distanceTo(controls.target) || 3.4) / Math.hypot(x, y, z);
    controls.maxPolarAngle = Math.PI * .497; camera.position.set(x, y, z).multiplyScalar(distance).add(controls.target); touched = false;
    controls.update(); invalidate();
  }
  camera.position.set(0, .9, 3.4); look('front');

  /** Ставит камеру так, чтобы вся фигура во всех переданных положениях помещалась в кадр. */
  function frame(points, view) {
    framed = [points, view]; low.setScalar(Infinity); high.setScalar(-Infinity); for (const p of points) if (p) { set(a, p); low.min(a); high.max(a); }
    const tall = high.y - low.y + .30, wide = Math.hypot(high.x - low.x, high.z - low.z) + .30, half = Math.tan(camera.fov * Math.PI / 360), distance = Math.max(tall / half / 2, wide / half / 2 / camera.aspect) * 1.08 + .25;
    controls.target.addVectors(low, high).multiplyScalar(.5); controls.target.y = Math.max(.24, controls.target.y + .03); camera.position.set(...view).normalize().multiplyScalar(distance).add(controls.target);
    key.position.set(controls.target.x - 2.4, 4.6, controls.target.z + 2.6); key.target.position.copy(controls.target); stage.position.set(controls.target.x, 0, controls.target.z); controls.update(); invalidate();
  }

  /** Туловище: грудь, пояс и таз вдоль позвоночника, развёрнутые по линии плеч. */
  function trunk(points) {
    const [ls, rs, lh, rh] = TRUNK.map(id => points[id]), whole = Boolean(ls && rs && lh && rh); for (const item of [chest, waist, pelvis]) item.visible = whole; if (!whole) return;
    a.set((ls.x + rs.x) / 2, (ls.y + rs.y) / 2, (ls.z + rs.z) / 2); b.set((lh.x + rh.x) / 2, (lh.y + rh.y) / 2, (lh.z + rh.z) / 2);
    spine.subVectors(a, b); const length = spine.length() || .5; spine.divideScalar(length); right.set(ls.x - rs.x, ls.y - rs.y, ls.z - rs.z); const width = Math.min(.46, Math.max(.26, right.length()));
    right.addScaledVector(spine, -right.dot(spine)); if (right.lengthSq() < 1e-5) right.set(1, 0, 0); right.normalize(); front.crossVectors(right, spine).normalize(); basis.makeBasis(right, spine, front);
    for (const [item, from, shift, x, y, z] of [[chest, a, -.30, width * .53, length * .37, .122], [waist, a, -.62, width * .42, length * .30, .102], [pelvis, b, .06, width * .46, length * .24, .112]]) { item.quaternion.setFromRotationMatrix(basis); item.position.copy(from).addScaledVector(spine, length * shift); item.scale.set(x, y, z); }
  }
  /** Камера следует за человеком и подбирает расстояние; свой ракурс и масштаб пользователя не меняются. */
  function follow(points) {
    low.setScalar(Infinity); high.setScalar(-Infinity); let count = 0;
    for (const p of points) if (p) { set(a, p); low.min(a); high.max(a); count++; } if (!count) return;
    b.addVectors(low, high).multiplyScalar(.5); b.y = Math.max(.32, b.y); along.subVectors(b, controls.target); const off = along.length();
    const wish = Math.min(4.6, Math.max(1.9, (high.y - low.y) * 1.92 + .42, Math.hypot(high.x - low.x, high.z - low.z) * 1.22 + .5)), distance = camera.position.distanceTo(controls.target);
    if (!centred || off > .08) { along.multiplyScalar(centred ? .14 : 1); controls.target.add(along); camera.position.add(along); }
    if (!touched && Math.abs(distance - wish) > .08) camera.position.sub(controls.target).multiplyScalar(1 + (wish / distance - 1) * (centred ? .10 : 1)).add(controls.target);
    key.position.set(controls.target.x - 2.4, 4.2, controls.target.z + 2.6); key.target.position.copy(controls.target); stage.position.set(controls.target.x, 0, controls.target.z); centred = true; controls.update();
  }

  return {
    /** pose: { points: [{x,y,z}|null] } в метрах или null, если человека не видно. */
    show(pose) {
      figure.visible = !!pose;
      if (pose) {
        const { points } = pose;
        LIMBS.forEach(([from, to, radius], index) => { if (!points[from] || !points[to]) { limbs[index].visible = false; return; } set(a, points[from]); set(b, points[to]); link(limbs[index], radius); });
        JOINTS.forEach(([id, radius], index) => { const item = joints[index]; item.visible = !!points[id]; if (item.visible) { set(item.position, points[id]); item.scale.setScalar(radius); } });
        HANDS.forEach(([elbow, wrist], index) => { const item = hands[index]; item.visible = !!(points[elbow] && points[wrist]); if (!item.visible) return; set(a, points[elbow]); set(b, points[wrist]); along.subVectors(b, a).normalize(); item.position.copy(b).addScaledVector(along, .065); item.quaternion.setFromUnitVectors(up, along); item.scale.set(.040, .080, .026); });
        trunk(points);
        const face = HEAD.map(id => points[id]).filter(Boolean), shoulders = [points[LM.L_SHOULDER], points[LM.R_SHOULDER]];
        head.visible = face.length > 0; neck.visible = false;
        if (face.length) {
          b.set(0, 0, 0); for (const p of face) b.add(set(along, p)); b.divideScalar(face.length);
          head.position.copy(b); head.scale.set(.076, .104, .088);
          if (shoulders[0] && shoulders[1]) { set(a, shoulders[0]).add(set(along, shoulders[1])).multiplyScalar(.5); head.quaternion.setFromUnitVectors(up, along.subVectors(b, a).normalize()); link(neck, .052); }
        }
        if (!still) follow(points);
      }
      invalidate();
    },
    frame,
    /** Снаряды для показа техники: перекладины { from, to, radius } и коврик { box, at }. */
    props(list) {
      gear.clear();
      for (const { from, to, radius, box, at, gold: bright } of list) {
        const item = new THREE.Mesh(box ? slab : pole, box ? rubber : bright ? gold : steel); item.castShadow = item.receiveShadow = true;
        if (box) { item.scale.set(...box); item.position.set(...at); } else { a.set(...from); b.set(...to); link(item, radius); }
        gear.add(item);
      }
      invalidate();
    },
    /** Показывает, где стоят откалиброванные камеры. */
    setCameras(cameras) {
      markers.clear(); centred = false;
      for (const cam of cameras?.values() ?? []) {
        const marker = new THREE.Mesh(ball, gold); marker.scale.setScalar(.06); marker.position.set(...cameraPosition(cam)); markers.add(marker);
      }
      invalidate();
    },
    look,
    spin(on) { spinning = controls.autoRotate = on; controls.autoRotateSpeed = 3; invalidate(); },
    dispose() {
      disposed = true; cancelAnimationFrame(queued); observer.disconnect(); visibility.disconnect(); controls.dispose();
      for (const item of [...Object.values(shapes), ball, floor.geometry, rings.geometry, rings.material, shade, skin, gold, cloth, dark, steel, rubber, pole, slab, renderer]) item.dispose();
      renderer.forceContextLoss(); renderer.domElement.remove();
    },
  };
}

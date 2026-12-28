// Показ правильной техники: манекен из model3d.js повторяет упражнение по кругу. Длины частей тела постоянны,
// положение локтей и коленей считается из точек опоры, поэтому движение выглядит естественно на всём пути.
import { LM } from './pose.js';
import { mountModel3d } from './model3d.js';

const SHIN = .43, THIGH = .44, TRUNK = .50, UPPER = .29, FORE = .26, SHOULDER = .19, HIP = .10;
const rad = degrees => degrees * Math.PI / 180, mix = (from, to, k) => from + (to - from) * k, clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k], sub = (a, b) => add(a, b, -1), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], size = a => Math.hypot(...a) || 1e-6, unit = a => a.map(value => value / size(a));
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** Сустав между двумя точками: звенья не растягиваются, локоть или колено смотрит в сторону pole. */
function bend(from, to, first, second, pole) {
  const line = sub(to, from), dir = unit(line), reach = clamp(size(line), Math.abs(first - second) + 1e-3, first + second - 1e-3), along = (first ** 2 - second ** 2 + reach ** 2) / (2 * reach);
  return add(add(from, dir, along), unit(sub(pole, dir.map(value => value * dot(pole, dir)))), Math.sqrt(Math.max(0, first ** 2 - along ** 2)));
}
const mirrored = point => [-point[0], point[1], point[2]];
/** Собирает позу из таза, груди и точек опоры; левая и правая стороны одинаковы, если не заданы отдельно. */
function body({ hip, chest, hand, elbow, ankle, ankleRight, knee, kneeRight = knee, toe = [0, 0, 1], toeRight = toe, look = 0 }) {
  const points = Array(33).fill(null), put = (id, p) => { points[LM[id]] = { x: p[0], y: p[1], z: p[2] }; }, spine = unit(sub(chest, hip)), front = unit(cross([1, 0, 0], spine)), up = unit(add(spine.map(value => value * Math.cos(rad(look))), front, Math.sin(rad(look))));
  put('NOSE', add(add(chest, up, .235), front, .085)); for (const [id, side] of [['L_EAR', 1], ['R_EAR', -1]]) put(id, add(add(chest, up, .25), [side * .07, 0, 0]));
  for (const [side, right] of [['L', false], ['R', true]]) {
    const turn = point => (right ? mirrored(point) : point), shoulder = add(chest, turn([SHOULDER, 0, 0])), pelvis = add(hip, turn([HIP, 0, 0])), wrist = turn(hand), foot = right && ankleRight ? ankleRight : turn(ankle), dir = unit(right ? toeRight : toe), sole = unit(cross([1, 0, 0], dir));
    put(`${side}_SHOULDER`, shoulder); put(`${side}_HIP`, pelvis); put(`${side}_WRIST`, wrist); put(`${side}_ELBOW`, bend(shoulder, wrist, UPPER, FORE, turn(elbow))); put(`${side}_ANKLE`, foot); put(`${side}_KNEE`, bend(pelvis, foot, THIGH, SHIN, right ? mirrored(kneeRight) : knee));
    const heel = add(add(foot, dir, -.05), sole, .055); put(`${side}_HEEL`, heel); put(`${side}_FOOT`, add(heel, dir, .20));
  }
  return { points };
}
const lean = (hip, degrees, length = TRUNK) => add(hip, [0, Math.cos(rad(degrees)), Math.sin(rad(degrees))], length);
/** Упор лёжа: прямая от лодыжек до плеч, ладони на полу. */
function prone(height) {
  const ankle = [.07, .150, -1.28], rise = height - ankle[1], chest = [0, height, ankle[2] + Math.sqrt(1.37 ** 2 - rise ** 2)], base = [0, ankle[1], ankle[2]];
  return body({ hip: add(base, sub(chest, base), .87 / 1.37), chest, hand: [.25, .035, .02], elbow: [.75, .15, -1], ankle, knee: [0, -1, 0], toe: [0, -1, .14] });
}
const post = (x, z, top) => ({ from: [x, 0, z], to: [x, top, z], radius: .024 });

/** k: 0 — исходное положение, 1 — крайняя точка движения. watch — три сустава и название угла на табло. */
export const DEMOS = {
  squats: { view: [.92, .20, 1], period: 3400, watch: ['L_HIP', 'L_KNEE', 'L_ANKLE', 'Колено'], pose: k => { const hip = [0, mix(.945, .50, k), mix(-.02, -.25, k)], chest = lean(hip, mix(3, 37, k)), arm = rad(mix(7, 90, k)); return body({ hip, chest, hand: add(chest, [mix(.25, .12, k), -.54 * Math.cos(arm), .54 * Math.sin(arm)]), elbow: [.5, -1, -.3], ankle: [.15, .085, 0], knee: [.34, 0, 1], toe: [.18, 0, 1] }); } },
  pushups: { view: [1, .34, .62], period: 2900, watch: ['L_SHOULDER', 'L_ELBOW', 'L_WRIST', 'Локоть'], pose: k => prone(mix(.575, .30, k)) },
  plank: { view: [1, .30, .52], period: 5200, watch: ['L_SHOULDER', 'L_HIP', 'L_KNEE', 'Корпус'], pose: k => prone(mix(.570, .578, k)) },
  pullups: { view: [.62, .02, 1], period: 3600, watch: ['L_SHOULDER', 'L_ELBOW', 'L_WRIST', 'Локоть'], props: [{ from: [-.95, 2.30, 0], to: [.95, 2.30, 0], radius: .020, gold: true }, post(-.95, 0, 2.36), post(.95, 0, 2.36)], pose: k => { const chest = [0, mix(1.752, 2.10, k), mix(-.03, -.11, k)], hip = lean(chest, mix(184, 191, k)); return body({ hip, chest, hand: [.30, 2.285, 0], elbow: [1, -.7, .15], ankle: add(hip, [.06, -.79, -.26]), knee: [0, 0, 1], toe: [0, -.86, .5], look: mix(0, -8, k) }); } },
  dips: { view: [1, .22, .82], period: 3200, watch: ['L_SHOULDER', 'L_ELBOW', 'L_WRIST', 'Локоть'], props: [-1, 1].flatMap(side => [{ from: [side * .30, 1.20, -.80], to: [side * .30, 1.20, .80], radius: .023, gold: true }, post(side * .30, -.72, 1.20), post(side * .30, .72, 1.20)]), pose: k => { const chest = [0, mix(1.757, 1.525, k), mix(.02, .15, k)], hip = lean(chest, 180 + mix(6, 24, k)); return body({ hip, chest, hand: [.30, 1.225, .02], elbow: [.2, .1, -1], ankle: add(hip, [.05, -.56, -.50]), knee: [0, 0, 1], toe: [0, -.8, -.6] }); } },
  crunch: { view: [1, .36, .30], period: 2800, watch: ['L_SHOULDER', 'L_HIP', 'L_KNEE', 'Корпус'], props: [{ box: [.78, .03, 2.0], at: [0, .015, -.16] }], pose: k => supine(mix(2, 29, k), mix(4, 26, k)) },
  situp: { view: [1, .30, .30], period: 3400, watch: ['L_SHOULDER', 'L_HIP', 'L_KNEE', 'Корпус'], props: [{ box: [.78, .03, 2.0], at: [0, .015, -.16] }], pose: k => supine(mix(2, 76, k), mix(4, 14, k)) },
  lunges: { view: [1, .20, .55], period: 3200, watch: ['L_HIP', 'L_KNEE', 'L_ANKLE', 'Колено'], pose: k => { const hip = [0, mix(.80, .47, k), mix(0, .02, k)]; return body({ hip, chest: lean(hip, 5), hand: add(hip, [.17, .14, .03]), elbow: [1, 0, -.5], ankle: [.11, .085, .42], ankleRight: [-.11, .17, -.42], knee: [0, 0, 1], kneeRight: [0, -.3, 1], toeRight: [0, -.75, .66] }); } },
  rope: { view: [.80, .16, 1], period: 1000, watch: ['L_HIP', 'L_KNEE', 'L_ANKLE', 'Колено'], pose: k => { const hip = [0, mix(.895, 1.045, k), 0]; return body({ hip, chest: lean(hip, mix(6, 2, k)), hand: add(hip, [.25, .15, .10]), elbow: [.6, -.3, -1], ankle: [.075, mix(.085, .190, k), 0], knee: [0, 0, 1], toe: [0, mix(0, -.75, k), 1] }); } },
};
/** Лёжа на коврике: стопы на полу, ладони у висков. */
function supine(rise, look) {
  const hip = [0, .135, 0], chest = add(hip, [0, Math.sin(rad(rise)), -Math.cos(rad(rise))], TRUNK), spine = unit(sub(chest, hip));
  return body({ hip, chest, hand: add(chest, spine.map((value, index) => value * .20 + [.12, 0, 0][index])), elbow: [1, .12, 0], ankle: [.13, .10, .50], knee: [0, 1, .1], look });
}
/** Доля движения по времени: плавно туда, короткая остановка, плавно обратно. */
const ease = t => t * t * (3 - 2 * t), wave = t => (t < .42 ? ease(t / .42) : t < .5 ? 1 : t < .9 ? 1 - ease((t - .5) / .4) : 0);
export const demoAngle = (name, points) => { const [a, b, c] = DEMOS[name].watch.slice(0, 3).map(id => { const p = points[LM[id]]; return [p.x, p.y, p.z]; }), u = unit(sub(a, b)), v = unit(sub(c, b)); return Math.round(Math.acos(clamp(dot(u, v), -1, 1)) * 180 / Math.PI); };

/** Запускает показ внутри host. onAngle получает название сустава и угол. Возвращает управление скоростью, паузой и выбором упражнения. */
export async function mountDemo(host, name, { onAngle = null } = {}) {
  const model = await mountModel3d(host, { still: true }), calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let demo, id, at = 0, last = 0, rate = 1, paused = calm, frame = 0, spoken = '';
  const paint = () => { const pose = demo.pose(calm ? 1 : wave(at / demo.period % 1)); model.show(pose); const angle = demoAngle(id, pose.points), text = `${demo.watch[3]} ${angle}`; if (onAngle && text !== spoken) { spoken = text; onAngle(demo.watch[3], angle); } };
  const choose = next => { id = next; demo = DEMOS[next]; at = 0; model.props(demo.props ?? []); model.frame([...demo.pose(0).points, ...demo.pose(1).points], demo.view); paint(); };
  const loop = now => { frame = 0; if (!host.isConnected) return stop(); if (!paused && !document.hidden) { at += Math.min(80, now - (last || now)) * rate; paint(); } last = now; frame = requestAnimationFrame(loop); };
  const stop = () => { cancelAnimationFrame(frame); model.dispose(); };
  choose(name); frame = requestAnimationFrame(loop);
  return { choose, dispose: stop, speed(value) { rate = value; }, pause(on) { paused = on; } };
}

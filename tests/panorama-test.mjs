// Панорама: геометрия камер, автосовмещение, швы, синхронизация и работа тренера на общем видео.
// Камеры и видеокарта заменены заглушками: саму картинку проверяют в браузере, см. чек-лист в docs/AI_FITNESS.md.
import { alignCameras, balance, coverage, defaultCameras, fromPanorama, lens, LIMITS, panoramaBounds, parseCamera, planSeams, rotation, toDirection, toFrame, toPanorama, turnAll } from '../public/js/fitness/stitch.js';
import { AthleteView, cameraAt, estimateLag, FrameClock, fromView, Panorama, PANORAMA_ID, pickFrames, restoreCameras, Screen, SourceDetector, toView } from '../public/js/fitness/panorama.js';
import { CameraManager, isStreamName } from '../public/js/fitness/camera.js';
import { WorkerPoseDetector } from '../public/js/fitness/detector.js';
import { DetectionLoop } from '../public/js/fitness/loop.js';
import { TrainerController } from '../public/js/fitness/controller.js';
import { LM } from '../public/js/fitness/pose.js';
import { squatPose, cycleValues, FPS } from './fitness/synth.mjs';

let fails = 0, n = 0;
const ok = (c, m) => { n++; console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) { fails++; process.exitCode = 1; } };
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const RAD = Math.PI / 180;
let seed = 7;
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const gauss = () => Math.sqrt(-2 * Math.log(random() + 1e-12)) * Math.cos(2 * Math.PI * random());
const make = list => defaultCameras(['a', 'b', 'c'].slice(0, list.length)).map((camera, i) => ({ ...camera, ...list[i] }));
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

// ============== геометрия ==============
{
  const [camera] = make([{ yaw: 25, pitch: -8, roll: 172, fov: 104, k1: -0.25, k2: 0.045, cx: 0.51, cy: 0.48 }]), view = lens(camera);
  const worst = Math.max(...[[0.02, 0.03], [0.5, 0.5], [0.97, 0.1], [0.3, 0.95]].map(([u, v]) => { const p = toFrame(view, toDirection(view, u, v)); return Math.hypot(p[0] - u, p[1] - v); }));
  ok(worst < 1e-6, 'точка кадра → направление → та же точка, вместе с искажением объектива');
  const edge = toDirection(lens({ ...camera, cx: 0.5, cy: 0.5, yaw: 0, pitch: 0, roll: 0 }), 1, 0.5);
  ok(near(Math.atan2(edge[0], edge[2]) / RAD, 52, 1e-3), 'угол обзора — настоящий, от края до края кадра');
  ok(toFrame(view, toDirection(view, 0.5, 0.5).map(value => -value)) === null, 'камера не видит то, что у неё за спиной');
  const bounds = { left: -1.8, right: 1.7, top: -0.4, bottom: 0.6 }, back = toPanorama(bounds, fromPanorama(bounds, 0.23, 0.8));
  ok(near(back.x, 0.23) && near(back.y, 0.8), 'точка панорамы → направление → та же точка');
  const cameras = make([{ yaw: -60, pitch: -5, roll: 2 }, { yaw: 0, pitch: -7 }, { yaw: 62, pitch: -4, roll: -3 }]), turned = turnAll(cameras, { yaw: 12, pitch: 4, roll: -6 });
  const between = list => rotation(list[0]).map(row => rotation(list[2]).map(other => row.reduce((sum, value, i) => sum + value * other[i], 0))).flat();
  ok(between(cameras).every((value, i) => near(value, between(turned)[i], 1e-9)) && Math.abs(turned[1].yaw) > 5, 'поворот всей панорамы не меняет взаимное положение камер');
}
{
  ok(parseCamera({ id: 'ip:a', fov: 500, pitch: 'x', delay: -5, board: true, off: true, script: 1 }).fov === LIMITS.fov[1], 'настройка камеры: значения не выходят за пределы');
  const parsed = parseCamera({ id: 'ip:a', board: true, off: true, script: 1 });
  ok(parsed.board && parsed.off && parsed.script === undefined && parseCamera({ yaw: 5 }) === null && parseCamera(null) === null, 'настройка камеры: лишние поля отброшены, без имени — отказ');
  const saved = make([{ yaw: 40, pitch: -3 }]);
  const restored = restoreCameras(saved, ['b', 'a']);
  ok(restored[1].yaw === 40 && restored[0].yaw === 100, 'новая камера встаёт справа от уже настроенных');
  ok(restoreCameras('мусор', ['a', 'b']).map(camera => camera.id).join() === 'a,b' && restoreCameras(saved, ['x', 'y'])[0].yaw < 0, 'повреждённая или чужая настройка → обычный веер');
}

// ============== автосовмещение ==============
/** Пары точек двух камер: общие направления с шумом и ложные совпадения. */
function matches(cameras, a, b, { count = 140, noise = 0.7, wrong = 0.35 } = {}) {
  const A = lens(cameras[a]), B = lens(cameras[b]), points = [];
  for (let guard = 0; points.length < count && guard < 200000; guard++) {
    const u = random(), v = random(), p = toFrame(B, toDirection(A, u, v));
    if (p && Math.min(...p) >= 0 && Math.max(...p) <= 1) points.push([u, v, ...p].map(value => value + gauss() * noise / 1000));
  }
  for (let i = Math.round(points.length * wrong / (1 - wrong)); i > 0; i--) points.push([random(), random(), random(), random()]);
  return { a, b, points: points.sort(() => random() - 0.5) };
}
/** Наибольшее расхождение соседних кадров после совмещения, пиксели кадра шириной 1000. */
function mismatch(truth, found, pairs) {
  let worst = 0;
  for (const [a, b] of pairs) for (let u = 0.02; u < 1; u += 0.04) for (let v = 0.05; v < 1; v += 0.1) {
    const p = toFrame(lens(truth[b]), toDirection(lens(truth[a]), u, v));
    if (!p || Math.min(...p) < 0.04 || Math.max(...p) > 0.96) continue;
    const q = toFrame(lens(found[b]), toDirection(lens(found[a]), u, v));
    worst = Math.max(worst, q ? Math.hypot(q[0] - p[0], (q[1] - p[1]) / truth[b].aspect) * 1000 : 999);
  }
  return worst;
}
{
  const truth = make([{ yaw: 58, pitch: -5, roll: 178, fov: 82, k1: -0.12, k2: 0.01 }, { yaw: -62, pitch: -4, roll: 2, fov: 104, k1: -0.25, k2: 0.045 }, { yaw: 0, pitch: -7, fov: 90, k1: -0.18, k2: 0.02 }]), pairs = [[0, 2], [1, 2]];
  const result = alignCameras(defaultCameras(['a', 'b', 'c']), pairs.map(([a, b]) => matches(truth, a, b)));
  const miss = result && mismatch(truth, result.cameras, pairs);
  ok(result?.joined.length === 3 && miss < 2.5, `три разные камеры, одна вверх ногами, порядок перепутан → совмещены, расхождение ${miss?.toFixed(1)} пикс.`);
  const partly = alignCameras(defaultCameras(['a', 'b', 'c']), [matches(truth, 1, 2), { a: 0, b: 2, points: Array.from({ length: 120 }, () => [random(), random(), random(), random()]) }]);
  ok(partly?.joined.join() === '1,2', 'у одной камеры нет общих деталей с другими → остальные всё равно совмещены');
  ok(alignCameras(defaultCameras(['a', 'b']), [{ a: 0, b: 1, points: Array.from({ length: 200 }, () => [random(), random(), random(), random()]) }]) === null, 'случайные совпадения не принимаются за совмещение');
}

// ============== швы и яркость ==============
{
  const cameras = make([{ yaw: -61, pitch: -8, fov: 86 }, { yaw: 0, pitch: -8, fov: 86 }, { yaw: 61, pitch: -8, fov: 86 }]), views = cameras.map(lens);
  ok(planSeams(cameras).every(seam => seam.shift === 0), 'без человека шов идёт посередине перекрытия');
  // Приседающий в 3,2 м от камер, точки тела: в сторону от середины и высота, метры
  const shape = [[0.15, 1.2], [0.2, 1.15], [0, 0.95], [0.3, 0.95], [0.55, 0.96], [-0.3, 0.46], [0.3, 0.45], [0, 0.09], [0.17, 0.04], [0, 1.68], [0.24, 1.15], [-0.24, 1.15]], sides = {};
  let mixed = 0, changes = 0, before = '';
  for (let azimuth = -80; azimuth <= 80; azimuth++) {
    const [sin, cos] = [Math.sin(azimuth * RAD), Math.cos(azimuth * RAD)], body = shape.map(([x, height]) => [sin * 3.2 + cos * x, 1.5 - height, cos * 3.2 - sin * x]);
    const plan = planSeams(cameras, body, sides);
    if (before && before !== JSON.stringify(sides)) changes++;
    before = JSON.stringify(sides);
    for (const point of body) { // те же веса, что в шейдере склейки
      const seen = views.map(view => coverage(view, point)), total = seen.reduce((sum, value) => sum + value, 0);
      if (!total) continue;
      const place = seen.map((value, i) => (value ? value / total + plan[i].shift : -9)), best = Math.max(...place);
      if (place.filter((value, i) => value - best + plan[i].soft > 1e-9).length > 1) mixed++;
    }
  }
  ok(mixed === 0, 'человек в любом месте панорамы целиком взят с одной камеры, вторая к нему не подмешивается');
  ok(changes <= 3, `пока человек проходит всю панораму, камера меняется один раз на каждом шве (${changes})`);
  const cells = scale => Uint8Array.from({ length: 64 }, (_, i) => (i % 4 === 3 ? 255 : (60 + i) * scale)), gains = balance([cells(1), cells(0.7), cells(1.2)]);
  ok(near(gains[0][0] / gains[1][0], 0.7, 0.03) && near(gains[2][0] / gains[0][0], 1 / 1.2, 0.03), 'яркость камер выравнивается по общим местам');
}

// ============== синхронизация ==============
{
  const clock = new FrameClock(), late = [0, 35, 5, 60, 0, 20], times = late.map((delay, i) => clock.time({ rtpTimestamp: 9000 + i * 3600, receiveTime: 1000 + i * 40 + delay }, 1000 + i * 40 + delay));
  ok(times.every((time, i) => near(time, 1000 + i * 40)), 'рывки сети не сдвигают время кадра');
  ok(clock.time({ rtpTimestamp: 90, receiveTime: 9000 }, 9000) === 9000 && clock.time({}, 77) === 77, 'камера перезапустилась или не ставит метки → берётся время получения');
  const lane = (times, delay = 0, live = true) => ({ delay, live, frames: times.map(t => ({ t })) });
  const { moment, picked } = pickFrames([lane([0, 40, 80, 120]), lane([10, 50]), lane([0], 0, false)]);
  ok(moment === 50 && picked[0].t === 40 && picked[1].t === 50 && picked[2].t === 0, 'кадры берутся по самой отстающей из работающих камер');
  ok(pickFrames([lane([0, 40, 80, 120], 80), lane([80, 120])]).picked.map(frame => frame.t).join() === '40,120', 'задержка из настройки учитывается');
  ok(pickFrames([lane([]), lane([])]).moment === null, 'кадров ещё нет → показывать нечего');
  const wave = shift => Array.from({ length: 160 }, (_, i) => ({ t: i * 50, value: [700, 1900, 3600, 5100, 6800].reduce((sum, at) => sum + Math.exp(-((i * 50 - shift - at) ** 2) / 60000), 0) }));
  const { lag, score } = estimateLag(wave(0), wave(200));
  ok(Math.abs(lag - 200) <= 30 && score > 0.6 && estimateLag([{ t: 0, value: 1 }], [{ t: 0, value: 1 }]) === null, `отставание камеры найдено по движению (${lag} мс)`);
}

// ============== вид спортсмена ==============
const person = (x, over = {}) => ({ candidates: 1, lm: Array.from({ length: 33 }, () => ({ x, y: 0.5, z: 0, v: 0.9 })), ...over });
{
  const bounds = { left: -1.7, right: 1.7, top: -0.4, bottom: 0.6 };
  let locked = false;
  const athlete = new AthleteView({ isLocked: () => locked });
  athlete.reset(bounds);
  const view = athlete.next(0), there = toView(view, fromView(view, 0.2, 0.7));
  ok(near(there.x, 0.2) && near(there.y, 0.7) && toView(view, [0, 0, -1]) === null, 'точка плоского вида → направление → та же точка');
  ok(near(view.azimuth, 0), 'поиск человека начинается с середины');
  const looked = new Set();
  for (let t = 0; t < 6000; t += 100) looked.add(athlete.next(t).azimuth.toFixed(2));
  const [first, last] = [Math.min(...looked), Math.max(...looked)];
  ok(looked.size >= 3 && first - view.right / 1.3 < bounds.left + 0.2 && last + view.right / 1.3 > bounds.right - 0.2, `пока человека нет, вид обходит всю панораму (${looked.size} мест)`);
  athlete.next(7000); athlete.follow(person(0.5), 7000);
  const still = athlete.next(7100);
  athlete.follow(person(0.6), 7100);
  ok(athlete.next(7200) === still, 'человек немного сдвинулся → вид не дрожит');
  athlete.follow(person(0.85), 7200);
  ok(athlete.next(7300).azimuth > still.azimuth + 0.2, 'человек уходит к краю → вид идёт за ним');
  const held = athlete.hold(-0.6); locked = true;
  athlete.follow(person(0.9), 7400);
  ok(athlete.next(20000) === held, 'перекладина отмечена → вид стоит на месте');
}

// ============== панорама целиком ==============
const element = tag => ({ tag, children: [], style: {}, className: '', append(...items) { this.children.push(...items); }, remove() {}, addEventListener() {}, play: async () => {},
  videoWidth: 1280, videoHeight: 720, requestVideoFrameCallback(callback) { this.callback = callback; return 1; }, cancelVideoFrameCallback() { this.callback = null; } });
function stand({ broken = [], ...options } = {}) {
  const canvas = { width: 0, height: 0 }, queue = [], opened = [], videos = [], statuses = [], draws = [];
  const it = { now: 1000, canvas, opened, videos, statuses, draws, released: [] };
  const stitcher = { capture: id => ({ id }), release: (id, slot) => { it.released.push(slot); }, forget() {}, resize(width, height) { canvas.width = width; canvas.height = height; }, sample: () => new Uint8Array(64 * 16 * 4), dispose() {},
    draw: (layers, area, extra) => draws.push({ slots: layers.map(layer => layer.slot), area, extra }) };
  it.stitcher = stitcher;
  it.panorama = new Panorama({
    canvas, stitcher, doc: { createElement: tag => { const made = element(tag); if (tag === 'video') videos.push(made); return made; } },
    now: () => it.now, frame: callback => queue.push(callback), cancel: () => { queue.length = 0; }, snapshot: async (...area) => ({ area }),
    open: async (name, { onLost }) => { opened.push({ name, onLost }); if (broken.includes(name)) throw new Error(`Нет камеры ${name}`); return { stream: { getTracks: () => [] }, peer: { close() {} } }; },
    onStatus: list => statuses.push(list), ...options,
  });
  it.sources = ['a', 'b', 'c'].map(name => ({ id: `ip:${name}`, name: `Камера ${name}` }));
  it.panorama.configure(it.sources, defaultCameras(it.sources.map(source => source.id)));
  /** Камеры с этими номерами прислали по кадру. */
  it.shoot = (...cameras) => { for (const i of cameras) { const { callback } = videos[i]; callback?.(it.now, { rtpTimestamp: it.now * 90, receiveTime: it.now }); } for (const callback of queue.splice(0)) callback(); };
  it.live = () => statuses.at(-1).map(item => (item.live ? '+' : '-')).join('');
  return it;
}
{
  const it = stand(), { panorama } = it, started = panorama.start();
  await settle(); await settle();
  ok(it.opened.map(item => item.name).join() === 'a,b,c', 'панорама открывает все камеры сразу');
  it.shoot(1);
  const { stream } = await started;
  ok(stream.panorama === panorama && panorama.readyState === 4 && it.live() === '-+-', 'первая же камера даёт картинку, остальных панорама не ждёт');
  it.now += 40; it.shoot(0, 1, 2);
  ok(it.live() === '+++' && it.draws.at(-1).slots.every(Boolean) && it.canvas.width / it.canvas.height > 3, 'все камеры сошлись в одну широкую картинку');
  let called = 0;
  panorama.requestVideoFrameCallback(() => called++);
  it.now += 40; it.shoot(0, 1, 2); it.now += 40; it.shoot(0, 1, 2);
  ok(called === 1, 'панорама сообщает о новом кадре, как обычное видео');
  for (let i = 0; i < 50; i++) { it.now += 40; it.shoot(0, 1); }
  ok(it.live() === '++-' && it.draws.at(-1).slots.map(Boolean).join() === 'true,true,false' && /не поступают/.test(it.statuses.at(-1)[2].message), 'камера замолчала → её застывший кадр убран, об этом сказано');
  it.now += 40; it.shoot(0, 1, 2);
  ok(it.live() === '+++', 'камера ожила → снова в панораме');
  const before = [...panorama.lanes.values()].flatMap(lane => lane.frames.map(frame => frame.slot));
  it.stitcher.broken = true; it.stitcher.broken = false; it.stitcher.onRestore(); it.released = [];
  for (let i = 0; i < 3; i++) { it.now += 40; it.shoot(0, 1, 2); }
  ok(before.length === 3 && !before.some(slot => it.released.includes(slot)) && it.draws.at(-1).slots.every(Boolean), 'видеокарта перезапустилась → старые кадры забыты, картинка собрана из новых');
  it.opened[0].onLost();
  ok(it.live() === '-++' && /Переподключаю/.test(it.statuses.at(-1)[0].message), 'связь потеряна → панорама работает на оставшихся камерах');
  panorama.adjust(panorama.cameras.map((camera, i) => (i === 2 ? { ...camera, off: true } : camera)));
  ok(it.statuses.at(-1).map(item => item.id).join() === 'ip:a,ip:b' && !panorama.lanes.has('ip:c'), 'убранная вручную камера отключается и не считается пропавшей');
  ok(cameraAt(panorama, 0.99, 0.5) === 1 && cameraAt(panorama, 0.01, 0.5) === 0, 'по точке картинки находится камера');
  const frozen = JSON.stringify(panorama.bounds);
  panorama.holdFrame(true); panorama.adjust(panorama.cameras.map(camera => ({ ...camera, yaw: camera.yaw + 10 })));
  const during = JSON.stringify(panorama.bounds); panorama.holdFrame(false);
  ok(during === frozen && JSON.stringify(panorama.bounds) !== frozen, 'пока камеру двигают, рамка картинки стоит на месте');
  panorama.close();
  ok(panorama.readyState === 0 && !panorama.lanes.size, 'панорама закрыта: камеры отпущены');
}
{
  const it = stand({ broken: ['a', 'b', 'c'] });
  const error = await it.panorama.start().then(() => null, reason => reason);
  ok(/Нет камеры/.test(error?.message) && !it.panorama.links, 'ни одна камера не ответила → понятная ошибка, соединения закрыты');
  const partly = stand({ broken: ['a'] }), started = partly.panorama.start();
  await settle(); await settle();
  partly.shoot(1); await started;
  ok(partly.live() === '-+-' && /Нет камеры a/.test(partly.statuses.at(-1)[0].message), 'одна камера не ответила → остальные работают');
  partly.panorama.close();
  const stopped = stand(), abort = new AbortController(), pending = stopped.panorama.start({ signal: abort.signal }).then(() => null, reason => reason);
  abort.abort();
  ok((await pending)?.code === 'cancelled' && !stopped.panorama.links, 'запуск отменён → камеры отпущены');
}

// ============== тренер на панораме ==============
{
  ok(!isStreamName(PANORAMA_ID.slice(3)), 'имя панорамы не совпадёт ни с одной камерой');
  const video = { ...element('video'), srcObject: 'old', pause() {}, setAttribute() {}, readyState: 2, currentTime: 5 };
  let changes = 0;
  const source = new Screen(video, () => changes++), used = [];
  const fake = kind => () => ({ ready: true, model: kind, init: async () => used.push(kind), detect: () => used.push(`${kind}: кадр`), detectImage: async () => person(0.5), dispose: () => used.push(`${kind}: закрыт`) });
  const detector = new SourceDetector(source, { page: fake('страница'), panorama: fake('поток') });
  await detector.init({ model: 'full' }); detector.detect(source, 1);
  const it = stand(), started = it.panorama.start();
  await settle(); await settle(); it.shoot(1);
  const { stream } = await started;
  source.srcObject = stream; await detector.init({ model: 'full' });
  const frame = await detector.detect(source, 2);
  ok(used.join() === 'страница,страница: кадр,поток' && frame.candidates === 1 && changes === 1, 'обычную камеру распознаёт страница, панораму — фоновый поток');
  ok(video.srcObject === null && source.videoWidth === it.canvas.width && it.draws.at(-1).area === it.panorama.bounds, 'вид спортсмена снят с того же холста, на экране осталась панорама');
  const spot = source.toPicture({ x: 0.5, y: 0.5, v: 1 }), line = source.holdLine({ x: 0.47, y: 0.2 }, { x: 0.55, y: 0.22 });
  ok(near(spot.x, 0.5, 0.01) && spot.v === 1, 'скелет рисуется на своём месте панорамы');
  const shown = line.map(point => source.toPicture(point));
  ok(near(shown[0].x, 0.47) && near(shown[1].x, 0.55) && near(shown[1].y, 0.22), 'отметка перекладины на панораме переводится в вид спортсмена и обратно');
  detector.dispose(); it.panorama.close();
  ok(used.slice(-2).join() === 'страница: закрыт,поток: закрыт', 'оба распознавателя закрываются');
}
{ // счёт целиком: человек приседает перед панорамой, одна камера в это время пропадает
  let clock = 0, next = null, state = null;
  const it = stand(), video = { ...element('video'), pause() {}, setAttribute() {}, readyState: 0 }, source = new Screen(video);
  const camera = new CameraManager({ mediaDevices: {}, isSecureContext: true, openBridge: (name, options) => it.panorama.start(options) });
  camera.deviceId = PANORAMA_ID;
  let pose = squatPose(175);
  const detector = () => new SourceDetector(source, { panorama: () => ({ ready: true, model: 'full', init: async () => {}, detectImage: async (image, t) => ({ ...pose, t, candidates: 1 }), dispose() {} }) });
  const ctl = new TrainerController({ video: source, camera, detectorFactory: detector, onState: value => { state = value; }, now: () => clock, loopDeps: { now: () => clock, schedule: (_, tick) => { next = tick; return () => {}; }, watch: () => () => {} } });
  ctl.selectExercise('squats'); ctl.autoStart = false;
  const enabled = ctl.enableCamera();
  await settle(); await settle(); it.shoot(0, 1, 2); await enabled;
  const feed = async (values, cameras) => { for (const angle of values) { clock += 1000 / FPS; it.now += 1000 / FPS; pose = squatPose(angle); it.shoot(...cameras); next?.({ mediaTime: clock / 1000 }); await settle(); } };
  await feed(Array(20).fill(175), [0, 1, 2]); await ctl.startWorkout();
  const twice = [...cycleValues(175, 62), ...cycleValues(175, 62)]; // бедро ниже параллели
  await feed(twice, [0, 1, 2]);
  const together = ctl.session.reps;
  it.opened[0].onLost(); await feed(twice, [1, 2]);
  ok(together === 2 && ctl.session.reps === 4 && state.cameraActive, `приседания на панораме засчитаны, пропажа одной камеры счёт не прервала (${together} → ${ctl.session.reps})`);
  ctl.dispose();
}

// ============== распознавание в фоне ==============
{
  const tried = [];
  const createWorker = () => ({ postMessage({ id, type, model, delegate }) { if (type === 'init') tried.push(`${/(lite|full|heavy)/.exec(model)[1]} ${delegate}`); setTimeout(() => this.onmessage({ data: tried.length < 3 ? { id, error: 'нет видеокарты' } : { id, result: { landmarks: [] } } })); }, terminate() {} });
  const detector = await new WorkerPoseDetector({ createWorker, attempts: () => [['full', 'GPU'], ['lite', 'GPU'], ['lite', 'CPU']] }).init({ model: 'auto' });
  ok(tried.join() === 'full GPU,lite GPU,lite CPU' && detector.model === 'lite', 'видеокарта не подошла → распознавание на процессоре');
  let closed = false;
  detector.dispose();
  ok(await detector.detectImage({ close: () => { closed = true; } }, 1, 1).then(() => false, () => closed), 'после закрытия снимок освобождается');
}
{
  let clock = 0, tick, reply; const taken = [];
  const loop = new DetectionLoop({ video: { readyState: 4, videoWidth: 10, currentTime: 0 }, detect: () => { taken.push(clock); return new Promise(resolve => { reply = resolve; }); }, onFrame() {} }, { now: () => clock, schedule: (_, callback) => { tick = callback; return () => {}; }, watch: () => () => {} });
  loop.start(); tick({ mediaTime: 1 });
  clock = 50; tick({ mediaTime: 2 });
  clock = 60; reply({}); await settle();
  ok(taken.join() === '0,60', 'пока считался прошлый кадр, пришёл новый → он распознаётся сразу');
  clock = 90; reply({}); await settle();
  ok(taken.length === 2, 'нового кадра не было → старый повторно не распознаётся');
  loop.stop();
}

console.log(fails ? `\n${fails} FAILED из ${n}` : `\nALL PASSED (${n})`);
process.exit(fails ? 1 : 0);

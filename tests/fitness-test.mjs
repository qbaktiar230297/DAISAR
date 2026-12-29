// AI-тренер: тесты чистой логики на синтетических последовательностях landmarks.
// Важно: это проверка конечных автоматов, математики и управления ресурсами. Точность распознавания настоящих движений
// камерой так не проверить — см. ручной чек-лист в docs/AI_FITNESS.md.
import { createAnalyzer } from '../public/js/fitness/analyzers/index.js';
import { calculateAngle, distance, normalizedDistance, calculateBodyAlignment, calculateRangeOfMotion, inclinationFromVertical, elevationAngle, median } from '../public/js/fitness/math.js';
import { LandmarkSmoother } from '../public/js/fitness/smoothing.js';
import { Pose, LM, toFrame, checkLandmarkVisibility } from '../public/js/fitness/pose.js';
import { createMultiView } from '../public/js/fitness/multiview.js';
import { CameraManager, CameraError, explainCameraError, openBridgeStream } from '../public/js/fitness/camera.js';
import { RepFusion } from '../public/js/fitness/views.js';
import { parseCalibration, triangulate, projectPoint, PoseFusion, singleCameraPose } from '../public/js/fitness/fusion3d.js';
import { WorkoutSession } from '../public/js/fitness/session.js';
import { Coach, numberWord, remainingPhrase } from '../public/js/fitness/voice.js';
import { DetectionLoop } from '../public/js/fitness/loop.js';
import { WorkerPoseDetector, modelOrder } from '../public/js/fitness/detector.js';
import * as localFace from '../public/js/fitness/face.js';
import { TrainerController } from '../public/js/fitness/controller.js';
import { checkReadiness } from '../public/js/fitness/readiness.js';
import { videoRect, project, unproject } from '../public/js/fitness/draw.js';
import { computeStats, groupSets } from '../public/js/fitness/stats.js';
import { WorkoutSeries, explainMisses, mergeMisses, within } from '../public/js/fitness/series.js';
import { weekPlan, nextInPlan, weekStart } from '../public/js/fitness/plan.js';
import { resolveConfig, EXERCISES } from '../public/js/fitness/config.js';
import { squatFeatures, thighAngle } from '../public/js/fitness/squat-model.js';
import { DEMOS, demoAngle } from '../public/js/fitness/demo3d.js';
import { pushupPose, pushupFrontPose, squatPose, pullupPose, dipPose, absPose, cycleValues, play, frameAt, emptyFrame, noise, FPS, blank } from './fitness/synth.mjs';

let fails = 0, n = 0;
const ok = (c, m) => { n++; console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) { fails++; process.exitCode = 1; } };
const near = (a, b, eps = 1e-6) => typeof a === 'number' && Math.abs(a - b) <= eps;
const mk = (id, opts) => createAnalyzer(id, opts);
const rep = (id, fn, a, b, opts = {}, mkopts = {}) => { const an = mk(id, mkopts); const r = play(an, cycleValues(a, b, opts), fn); return { an, r: r.last, t: r.t }; };

// ============== математика ==============
ok(near(calculateAngle({ x: 1, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 1 }), 90), 'angle: прямой угол');
ok(near(calculateAngle({ x: 1, y: 0 }, { x: 0, y: 0 }, { x: -1, y: 0 }), 180), 'angle: развёрнутый угол');
ok(calculateAngle({ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 1, y: 1 }) === null, 'angle: совпадающие точки → null (нет деления на ноль)');
ok(calculateAngle({ x: NaN, y: 0 }, { x: 0, y: 0 }, { x: 1, y: 1 }) === null && calculateAngle(null, { x: 0, y: 0 }, { x: 1, y: 1 }) === null, 'angle: NaN и пустые данные → null');
ok(near(calculateAngle({ x: 1, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 }, true), 90), 'angle: 3D');
ok(distance({ x: 0, y: 0 }, { x: 3, y: 4 }) === 5 && distance({ x: 0, y: 0 }, null) === null, 'distance');
ok(near(normalizedDistance({ x: 0, y: 0 }, { x: 3, y: 4 }, 10), 0.5) && normalizedDistance({ x: 0, y: 0 }, { x: 1, y: 1 }, 0) === null, 'normalizedDistance: масштаб 0 → null');
ok(near(inclinationFromVertical({ x: 0, y: 0 }, { x: 0, y: 5 }), 0) && near(inclinationFromVertical({ x: 0, y: 0 }, { x: 5, y: 0 }), 90), 'inclinationFromVertical');
ok(near(elevationAngle({ x: 0, y: 1 }, { x: 1, y: 0 }), 45), 'elevationAngle: плечо выше таза → +');
const al = calculateBodyAlignment({ x: 0.7, y: 0.5 }, { x: 0.45, y: 0.5 }, { x: 0.2, y: 0.5 });
ok(near(al.angle, 180, 1e-4) && near(al.deviation, 0, 1e-6), 'bodyAlignment: прямая линия');
ok(calculateBodyAlignment({ x: 0.7, y: 0.5 }, { x: 0.45, y: 0.6 }, { x: 0.2, y: 0.5 }).deviation > 0.1, 'bodyAlignment: таз ниже линии → провисание (>0)');
ok(calculateBodyAlignment({ x: 0.7, y: 0.5 }, { x: 0.45, y: 0.4 }, { x: 0.2, y: 0.5 }).deviation < -0.1, 'bodyAlignment: таз выше линии → «домик» (<0)');
const rom = calculateRangeOfMotion([170, NaN, 90, 120, undefined]);
ok(rom.min === 90 && rom.max === 170 && rom.range === 80 && rom.n === 3 && calculateRangeOfMotion([]).n === 0, 'rangeOfMotion игнорирует NaN');
ok(median([3, 1, 2]) === 2 && median([]) === null, 'median');
{ // инвариантность к соотношению сторон: кадр 16:9, координаты x сжаты в 16/9 раза
  const f = pushupPose(90); const wide = JSON.parse(JSON.stringify(f)); wide.aspect = 16 / 9; wide.lm.forEach(p => { p.x = p.x / (16 / 9); });
  const a1 = new Pose(f).angle2d(LM.L_SHOULDER, LM.L_ELBOW, LM.L_WRIST), a2 = new Pose(wide).angle2d(LM.L_SHOULDER, LM.L_ELBOW, LM.L_WRIST);
  ok(near(a1, 90, 0.5) && near(a1, a2, 1e-6), 'углы не зависят от соотношения сторон кадра (aspect)');
}
{ // 3D-путь: мировые координаты (метры) — угол не зависит от ракурса
  const f = pushupPose(90); f.world = f.lm.map(p => ({ x: p.x * 2 - 1, y: p.y * 2 - 1, z: 0, v: p.v }));
  ok(near(new Pose(f).angle(LM.L_SHOULDER, LM.L_ELBOW, LM.L_WRIST), 90, 0.5), 'angle берёт world-координаты, если они есть');
  const an = mk('pushups'); const fr = cycleValues(170, 85).map(e => { const p = pushupPose(e); p.world = p.lm.map(q => ({ x: q.x, y: q.y, z: 0, v: q.v })); return p; });
  let last; fr.forEach((p, i) => { p.t = i * 1000 / FPS; last = an.update(p); }); ok(last.reps === 1, 'подсчёт работает и на world-координатах');
}
ok(checkLandmarkVisibility(new Pose(pushupPose(90)), [LM.L_SHOULDER, LM.R_HIP]).ok && !checkLandmarkVisibility(new Pose(blank()), [LM.L_SHOULDER]).ok, 'checkLandmarkVisibility');
ok(toFrame({ landmarks: [] }, 0).lm === null && toFrame({ landmarks: [Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 0.9, presence: 0.4 }))], worldLandmarks: [] }, 5, 1.5).lm[0].v === 0.4, 'toFrame: v = min(visibility, presence)');

// ============== сглаживание ==============
{
  const sm = new LandmarkSmoother(); let jitterOut = [], raw = [];
  for (let i = 0; i < 90; i++) { const f = pushupPose(170); f.lm[LM.L_ELBOW].x += noise(i, 0.012); f.t = i * 33; raw.push(f.lm[LM.L_ELBOW].x); jitterOut.push(sm.smooth(f).lm[LM.L_ELBOW].x); }
  const sd = (a) => { const m = a.reduce((s, v) => s + v, 0) / a.length; return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / a.length); };
  ok(sd(jitterOut.slice(20)) < sd(raw.slice(20)) * 0.7, 'сглаживание уменьшает дрожание landmarks');
  const s2 = new LandmarkSmoother(); let out; for (let i = 0; i < 20; i++) { const f = pushupPose(170); f.t = i * 33; out = s2.smooth(f); }
  const base = out.lm[LM.L_WRIST].x; const spike = pushupPose(170); spike.lm[LM.L_WRIST].x = 0.05; spike.t = 20 * 33; out = s2.smooth(spike);
  ok(near(out.lm[LM.L_WRIST].x, base, 1e-6) && out.lm[LM.L_WRIST].outlier, 'нереалистичный скачок отсекается как выброс');
  let x; for (let i = 21; i < 26; i++) { const f = pushupPose(170); f.lm[LM.L_WRIST].x = 0.05; f.t = i * 33; x = s2.smooth(f).lm[LM.L_WRIST].x; }
  ok(x < base - 0.02, 'устойчивое смещение (>3 кадров) принимается, а не игнорируется навсегда');
}

// ============== отжимания (сценарии 1–3) ==============
{
  const { an, r } = rep('pushups', pushupPose, 170, 85);
  ok(r.reps === 1 && r.attempts === 0, '1. Полное отжимание → ровно +1');
  ok(an.repLog.length === 1 && an.repLog[0].range >= 60, '   журнал повторения содержит амплитуду');
  const seq = []; for (let i = 0; i < 3; i++) seq.push(...cycleValues(170, 85, { pre: i ? 0 : 700, post: 100 }));
  const two = play(mk('pushups'), seq, pushupPose).last; ok(two.reps === 3, '   три повторения подряд → 3');
}
{
  const { r } = rep('pushups', pushupPose, 170, 125);
  ok(r.reps === 0 && r.attempts === 1, '2. Неполное отжимание → 0 и попытка зафиксирована');
  const an = mk('pushups'); const all = []; const rr = cycleValues(170, 125);
  rr.forEach((v, i) => { const res = an.update(frameAt(pushupPose, v, i * 1000 / FPS)); all.push(...res.feedback.map(f => f.text)); });
  ok(all.includes('Опустись ниже'), '   подсказка «Опустись ниже»');
}
{ const { r } = rep('pushups', pushupPose, 170, 158); ok(r.reps === 0, '   Лёгкое движение руками (170→158) → 0'); }
{
  const an = mk('pushups'); const vals = cycleValues(170, 85, { hold: 6000, up: 1000 });
  let reps = []; let t = 0;
  vals.forEach((v, i) => { reps.push(an.update(frameAt(pushupPose, v, t)).reps); t += 1000 / FPS; });
  ok(Math.max(...reps.slice(0, reps.length - 40)) === 0 && reps.at(-1) === 1, '3. Удержание нижней позиции 6 с → без двойного подсчёта (1 повтор после подъёма)');
}
{ // провисание корпуса: предупреждение, но подсчёт не блокируется
  const an = mk('pushups'); let warned = false;
  cycleValues(170, 85).forEach((v, i) => { const res = an.update(frameAt((e) => pushupPose(e, { sag: 0.14 }), v, i * 1000 / FPS)); if (res.feedback.some(f => f.text === 'Держи корпус ровно')) warned = true; });
  ok(warned, '   Провисание таза → «Держи корпус ровно»');
  const an2 = mk('pushups'); let w2 = false; cycleValues(170, 85).forEach((v, i) => { if (an2.update(frameAt(pushupPose, v, i * 1000 / FPS)).feedback.some(f => f.text === 'Держи корпус ровно')) w2 = true; });
  ok(!w2, '   Ровный корпус → без предупреждения');
}
{ // лицом к камере: ног не видно, глубину решает модель по плечам, локтям и кистям
  const { an, r } = rep('pushups', pushupFrontPose, 168, 82); ok(r.reps === 1 && r.attempts === 0, `   Отжимание лицом к камере, ног не видно → +1 (${an.repLog[0]?.sure})`);
  const low = rep('pushups', pushupFrontPose, 168, 128).r; ok(low.reps === 0 && low.attempts === 1, '   Мелкое отжимание лицом к камере → не засчитано');
}
{ // сбой распознавания: на четыре кадра «падает» только скелет, кисть при этом далеко от своего места
  const an = mk('pushups'); let last; for (let i = 0; i < 120; i++) { const f = i > 60 && i < 65 ? pushupPose(85) : pushupPose(170); if (i > 60 && i < 65) for (const k of [LM.L_WRIST, LM.R_WRIST]) f.lm[k].x -= 0.2; f.t = i * 33; last = an.update(f); }
  ok(last.reps === 0 && last.attempts === 0, '   Скелет прыгнул на пару кадров → ни повтора, ни попытки');
}
{ // быстрая серия без пауз наверху и медленное отжимание
  const quick = []; for (let i = 0; i < 5; i++) quick.push(...cycleValues(165, 82, { pre: i ? 0 : 600, down: 400, hold: 60, up: 400, post: 0 }));
  ok(play(mk('pushups'), quick, pushupPose).last.reps === 5, '   Пять быстрых отжиманий без пауз → 5');
  ok(play(mk('pushups'), cycleValues(168, 85, { down: 4000, up: 4000 }), pushupPose).last.reps === 1, '   Медленное отжимание (8 с) → 1');
}
{ // человек просто стоит перед камерой
  const an = mk('pushups'); let last; for (let i = 0; i < 120; i++) last = an.update(frameAt(squatPose, 175, i * 33));
  ok(last.reps === 0 && last.status !== 'active', '   Человек просто стоит перед камерой → 0, упражнение не стартует');
}

// ============== приседания (4–5) ==============
// Глубину судит обученная модель по углу бёдер к полу. У фигуры из synth он равен «колено − 65°»: колено 65° — ровно параллель.
const DEEP = 62;
{
  const { r } = rep('squats', squatPose, 175, DEEP); ok(r.reps === 1 && r.attempts === 0, '4. Полное приседание → +1');
  const r3 = play(mk('squats'), [...cycleValues(175, DEEP, { post: 100 }), ...cycleValues(175, DEEP, { pre: 0, post: 100 }), ...cycleValues(175, DEEP, { pre: 0 })], squatPose).last; ok(r3.reps === 3, '   три приседания → 3');
}
{
  const { r } = rep('squats', squatPose, 175, 130); ok(r.reps === 0 && r.attempts === 1, '5. Неполное приседание (до 130°) → 0');
  const { r: r2 } = rep('squats', squatPose, 175, 160); ok(r2.reps === 0 && r2.attempts === 0, '   Лёгкое сгибание коленей (160°) → 0, не попытка');
  const { r: half } = rep('squats', squatPose, 175, 90); ok(half.reps === 0 && half.attempts === 1 && half.message.text === 'Присядь глубже', '   Полуприсед (бёдра на 25° выше параллели) → 0, «Присядь глубже»');
  { const shallow = mode => rep('squats', squatPose, 175, 112, {}, { mode }), usual = shallow('standard'), free = shallow('free');
    ok(usual.r.reps === 0 && free.r.reps === 1, `неглубокий присед: стандартный режим не засчитал, свободный засчитал (${usual.r.reps} и ${free.r.reps})`); }
  const std = rep('squats', squatPose, 175, 72).r, str = rep('squats', squatPose, 175, 72, {}, { mode: 'strict' }).r;
  ok(std.reps === 1 && str.reps === 0, '   STANDARD засчитывает бёдра на 7° выше параллели, STRICT — нет');
}
{ // живые условия: серия без пауз, шаг назад от камеры, сбойный кадр
  const at = (k, size = 1) => { const f = squatPose(k); f.lm = f.lm.map(p => p.v ? { ...p, x: 0.45 + (p.x - 0.45) * size, y: 0.9 + (p.y - 0.9) * size } : p); return f; };
  const run = (frames, fps = FPS) => { const an = mk('squats'); let last, due = 0; frames.forEach((f, i) => { const t = i * 1000 / FPS; if (t < due) return; due += 1000 / fps; last = an.update({ ...f, t }); }); return last; };
  const quick = Array.from({ length: 8 }, () => cycleValues(153, DEEP, { pre: 0, post: 0, hold: 60, down: 500, up: 500 })).flat();
  const series = run(quick.map(k => at(k)), 10); ok(series.reps >= 7, `   серия без пауз с первого кадра, 10 кадров/с → ${series.reps} из 8`);
  const three = (k, size = 1) => [1, 2, 3].flatMap(() => cycleValues(175, k, { pre: 300, post: 300 })).map(v => at(v, size)), hold = Array(FPS).fill(at(175));
  const walk = Array.from({ length: FPS * 2 }, (_, i) => at(175, 1 - 0.35 * i / (FPS * 2)));
  const deep = run([...hold, ...walk, ...three(DEEP, 0.65)]), half = run([...hold, ...walk, ...three(90, 0.65)]);
  ok(deep.reps === 3 && deep.attempts === 0, `   отошёл от камеры и присел трижды → ${deep.reps}, ошибок ${deep.attempts}`);
  ok(half.reps === 0 && half.attempts === 3, `   отошёл от камеры, три полуприседа → ${half.reps}, ошибок ${half.attempts}`);
  const jump = run([...hold, ...Array(3).fill(at(175, 1.45)), ...three(90)]);
  ok(jump.reps === 0 && jump.attempts === 3, `   сбойные кадры в стойке не делают полуприсед глубоким → ${jump.reps}, ошибок ${jump.attempts}`);
}
{ // модель глубины: на точной геометрии ошибается не больше чем на 3°, ракурс спереди не меняет решение
  const an = mk('squats'), at = (k, change = p => p) => an.measure(new Pose({ ...change(squatPose(k)), t: 0 }));
  const angle = (k, change) => thighAngle(squatFeatures(at(175, change), at(k, change)));
  const miss = [120, 100, 90, 80, 70, 65, 60].map(k => Math.abs(angle(k) - (k - 90 + Math.min(25, 0.3 * (180 - k)))));
  ok(Math.max(...miss) <= 3, `   модель глубины сбоку: ошибка до ${Math.max(...miss).toFixed(1)}°`);
  // Камера спереди на высоте 1,2 м в трёх метрах: таз отъезжает назад, и на картинке он выше, чем кажется
  const front = f => { const lm = f.lm.map(p => ({ ...p })); f.lm.forEach((p, i) => { if (!p.v) return; const away = 3 - (p.x - 0.45) * 2.2, tall = (0.9 - p.y) * 2.2, half = i === 11 || i === 12 ? 0.19 : 0.12; lm[i] = { ...p, x: 0.5 + (i % 2 ? half : -half) / away * 0.9, y: 0.5 + (1.2 - tall) / away * 0.9 }; }); return { ...f, lm }; };
  ok(Math.abs(angle(65, front)) <= 8 && angle(90, front) > 12, `   спереди: параллель ${angle(65, front).toFixed(0)}°, полуприсед ${angle(90, front).toFixed(0)}°`);
}
{ // покачивание и перемещение без приседания
  const an = mk('squats'); let last; for (let i = 0; i < 200; i++) { const f = squatPose(175 + noise(i, 5)); f.lm.forEach(p => { p.x += 0.002 * Math.sin(i / 7); }); f.t = i * 33; last = an.update(f); }
  ok(last.reps === 0, '   Покачивание тела / перемещение → 0');
}

// ============== подтягивания (6–7) ==============
{
  const { r } = rep('pullups', pullupPose, 170, 30); ok(r.reps === 1 && r.attempts === 0, '6. Полное подтягивание → +1');
  const { r: r3 } = rep('pullups', pullupPose, 170, 100); ok(r3.reps === 0 && r3.attempts === 1, '   Частичное подтягивание (до 100°) → 0 («Поднимись выше»)');
  const pr = rep('pullups', pullupPose, 170, 30, { down: 1200, hold: 8000, up: 1200 }).r; ok(pr.reps === 1, '   Длительное удержание наверху → не даёт лишних повторений');
}
{ // раскачивание
  const an = mk('pullups'); let last, msgs = []; let t = 0;
  for (let i = 0; i < 240; i++) { const f = pullupPose(172, { sway: 0.12 * Math.sin(i / 5) }); f.t = t; t += 33; last = an.update(f); msgs.push(...last.feedback.map(x => x.text)); }
  ok(last.reps === 0, '7. Раскачивание на турнике при прямых руках → 0');
  ok(msgs.includes('Не раскачивайся') || last.phase === 'SEARCHING', '   «Не раскачивайся»');
  const an2 = mk('pullups'); let t2 = 0, l2; for (let i = 0; i < 300; i++) { const f = pullupPose(150 + 22 * Math.sin(i / 6), { sway: 0.1 * Math.sin(i / 6) }); f.t = t2; t2 += 33; l2 = an2.update(f); }
  ok(l2.reps === 0, '   Качание с лёгким сгибанием рук (150–172°) → 0');
  const strict = mk('pullups', { mode: 'strict' }); let ts = 0, ls;
  for (const v of [...cycleValues(170, 30, { pre: 900 })]) { const i = ts / 33; const f = pullupPose(v, { sway: 0.13 * Math.sin(i / 4) }); f.t = ts; ts += 33; ls = strict.update(f); }
  ok(ls.reps === 0, '   STRICT: подтягивание с сильным раскачиванием не засчитывается');
}
{ // отметка перекладины
  const an = mk('pullups', { barY: 0.12 }); const lastA = play(an, cycleValues(170, 30), (e) => pullupPose(e, { bar: 0.2 })).last;
  const an2 = mk('pullups'); const lastB = play(an2, cycleValues(170, 30), (e) => pullupPose(e, { bar: 0.2 })).last;
  ok(an.barCalibrated && lastA.metrics.criterion === 'bar' && lastB.metrics.criterion === 'wrists', '   Критерий подбородка: перекладина (если отмечена) или линия кистей — явно различается в метриках');
  ok(lastA.reps === 0 && lastB.reps === 1, '   Перекладина выше кистей строже: подбородок обязан достичь отметки');
}
{
  const sequence = cycleValues(170, 19, { pre: 900, hold: 350, post: 1100 });
  const peak = sequence.indexOf(19);
  const descent = sequence.findIndex((angle, i) => i > peak && angle > 100);
  async function livePullup(interruption) {
    const ctl = new TrainerController({ video: {}, camera: { active: true } });
    ctl.selectExercise('pullups', { barY: 0.2 });
    await ctl.startWorkout();
    let brokenFrames = 0;
    let suspended = false;
    for (const [index, angle] of sequence.entries()) {
      const frame = frameAt(pullupPose, angle, index * 1000 / FPS);
      frame.candidates = 1;
      const lasting = interruption.startsWith('long') ? 18 : interruption === 'late' ? 1 : 6, broken = index >= descent && index < descent + lasting;
      if (broken && !interruption.endsWith('ambiguous')) for (const id of [LM.L_SHOULDER, LM.R_SHOULDER, LM.L_WRIST, LM.R_WRIST]) frame.lm[id].v = 0.1;
      if (broken && interruption.endsWith('ambiguous')) { frame.candidates = 2; frame.lm = null; }
      if (interruption === 'late' && index > descent) frame.t += 600;
      ctl.onFrame(frame);
      if (ctl.lastResult?.t === frame.t && ctl.lastResult.status === 'low-visibility') {
        brokenFrames++;
        ok(!ctl.lastResult.repCompleted && ctl.lastResult.reps === 0, 'кадр без видимых суставов не засчитывает повтор');
      }
      suspended ||= !!ctl.suspension;
    }
    return { reps: ctl.session.reps, brokenFrames, suspended };
  }
  for (const interruption of ['short', 'short-ambiguous']) {
    const current = await livePullup(interruption);
    ok(current.reps === 1 && current.brokenFrames === 6 && !current.suspended, `подтягивания: потеря слежения на 0,2 с (${interruption}) не стирает подъём`);
  }
  for (const interruption of ['long', 'late', 'long-ambiguous']) {
    const current = await livePullup(interruption);
    ok(current.reps === 0 && current.suspended,
      `подтягивания: потеря слежения (${interruption}) останавливает незавершённый цикл`);
  }
}
{
  const profile = cycleValues(170, 19, { pre: 800, hold: 350, post: 750 });
  let i = 0;
  const partialSide = angle => {
    const frame = pullupPose(angle);
    const hidden = i++ % 2 ? LM.L_WRIST : LM.R_WRIST;
    frame.lm[hidden].v = 0.1;
    return frame;
  };
  const alternating = mk('pullups', { mode: 'strict', barY: 0.2 });
  const { last } = play(alternating, profile, partialSide);
  ok(last.reps === 1 && alternating.repLog.every(rep => rep.reason !== 'sway'),
    'подтягивания: чередование видимой руки не выглядит как раскачивание');
  const swinging = mk('pullups', { mode: 'strict', barY: 0.2 });
  let sample = 0;
  const moved = angle => {
    const index = sample++;
    return pullupPose(angle, { sway: index > 38 ? 0.15 * Math.sin((index - 38) / 5) : 0 });
  };
  const { last: withSway } = play(swinging, profile, moved);
  ok(withSway.reps === 0 && swinging.repLog[0]?.reason === 'sway',
    'подтягивания: реальное раскачивание остаётся причиной незачёта в строгом режиме');
  const angled = mk('pullups', { mode: 'strict', barY: 0.2 });
  sample = 0;
  const { last: sightline } = play(angled, profile, angle => {
    const frame = moved(angle);
    frame.lm[LM.L_HIP].v = frame.lm[LM.R_WRIST].v = 0.1;
    return frame;
  });
  ok(sightline.reps === 0 && angled.repLog[0]?.reason === 'sway',
    'подтягивания: раскачивание измеряется при видимой кисти и тазе с противоположных сторон');
}
ok(modelOrder('auto', { memory: 16 })[0] === 'full' && modelOrder('auto', { memory: 2 })[0] === 'lite' && modelOrder('heavy').join() === 'heavy,full,lite', 'модель «Авто»: full, на слабом устройстве lite');
{ // автостарт: сустав мигает возле границы видимости
  const start = async hiddenAt => {
    const trainer = new TrainerController({ video: {}, camera: { active: true, stop() {} } }); trainer.selectExercise('abs', { variant: 'crunch' }); trainer.stage = 'preview';
    for (let i = 0; i < 60; i++) { const f = absPose(5); f.t = i * 100; f.candidates = 1; if (hiddenAt(i)) for (const id of [LM.L_KNEE, LM.R_KNEE]) f.lm[id].v = 0.3; trainer.onFrame(f); await null; if (trainer.stage === 'running') return i / 10; }
    return null;
  };
  const steady = await start(() => false), blinking = await start(i => i % 10 >= 7), lost = await start(i => i % 14 >= 7);
  ok(steady !== null && blinking !== null && blinking - steady < 0.6, `автостарт: колено пропадает на 0,3 с → отсчёт не сбрасывается (${steady} и ${blinking} с)`);
  ok(lost === null, 'автостарт: человека не видно по 0,7 с → отсчёт начинается заново');
}
{
  const barLine = { start: { x: 0.2, y: 0.1 }, end: { x: 0.8, y: 0.3 } };
  const right = mk('pullups', { barLine });
  const left = mk('pullups');
  ok(left.setBarLine(barLine.end, barLine.start) && near(left.barHeightAt(0.35), 0.15) &&
    near(left.barHeightAt(0.65), 0.25), 'подтягивания: высота наклонной перекладины зависит от позиции и порядка касаний');
  ok(!left.setBarLine({ x: 0.31, y: 0.2 }, { x: 0.32, y: 0.4 }) &&
    near(left.barHeightAt(0.65), 0.25) && left.barHeightAt(0.9) === null,
    'подтягивания: близкие точки отклоняются, а продолжение линии за отметками не используется');
  const shiftedPose = offset => angle => {
    const frame = pullupPose(angle);
    for (const point of frame.lm) point.x += offset;
    return frame;
  };
  const cycle = cycleValues(170, 30);
  const a = play(right, cycle, shiftedPose(0.17)).last;
  const b = play(left, cycle, shiftedPose(-0.17)).last;
  const outside = mk('pullups', { barLine });
  const c = play(outside, cycle, shiftedPose(-0.33)).last;
  ok(a.reps === 1 && b.reps === 0, 'подтягивания: наклонная линия засчитывает верх только там, где подбородок достиг отметки');
  ok(c.reps === 0 && outside.repLog[0]?.reason === 'bar-coverage',
    'подтягивания: вне размеченного отрезка счётчик не засчитывает повтор');
  right.setBar(null);
  ok(!right.barCalibrated && right.phase === 'SEARCHING' && right.reps === 1,
    'подтягивания: сброс отметки сбрасывает текущую фазу и сохраняет зачтённые повторения');
}
{
  const trainer = new TrainerController({ video: {}, camera: { active: true, stop() { this.active = false; } } });
  trainer.selectExercise('pullups');
  trainer.stage = 'preview';
  let t = 0;
  const feed = count => {
    for (let i = 0; i < count; i++) {
      trainer.onFrame(frameAt(pullupPose, 170, t));
      t += 100;
    }
  };
  feed(12);
  ok(trainer.autoProgress > 0 && trainer.setBarEditing(true) && !await trainer.startWorkout(),
    'разметка: вход блокирует ручной старт и сбрасывает отсчёт автостарта');
  feed(25);
  ok(trainer.stage === 'preview' && trainer.autoProgress === 0,
    'разметка: даже при устойчивой позе тренировка не стартует');
  trainer.setBarEditing(false);
  feed(10);
  ok(trainer.stage === 'preview' && trainer.autoProgress > 0,
    'после разметки отсчёт начинается заново');
  trainer.analyzer.setBarLine({ x: 0.25, y: 0.25 }, { x: 0.75, y: 0.35 });
  trainer.disableCamera();
  ok(!trainer.barEditing && !trainer.analyzer.barCalibrated,
    'выключение камеры сбрасывает разметку');
}
{
  const fixture = () => {
    const an = mk('pullups', { barY: 0.2, tracking: { smoothing: { minCutoff: 1e6, maxJump: 1 } } });
    const warmup = play(an, [...Array(22).fill(170), ...Array(15).fill(100)], pullupPose);
    return { an, t: warmup.t };
  };
  for (const invalid of ['single', 'occlusion', 'gap']) {
    const { an, t } = fixture();
    an.update(frameAt(pullupPose, 20, t));
    if (invalid === 'occlusion') {
      an.update(emptyFrame(t + 25));
      an.update(frameAt(pullupPose, 20, t + 75));
    }
    if (invalid === 'gap') an.update(frameAt(pullupPose, 20, t + 300));
    const { last } = play(an, [...Array(20).fill(110), ...Array(10).fill(170)], pullupPose, { t0: t + (invalid === 'gap' ? 335 : 110) });
    ok(last.reps === 0 && last.attempts === 1, `подтягивания: ненадёжная верхняя фаза (${invalid}) не засчитывается`);
  }
  const hideHead = (e, outOfFrame) => {
    const f = pullupPose(e);
    for (const id of [LM.NOSE, LM.MOUTH_L, LM.MOUTH_R]) {
      if (outOfFrame) f.lm[id].x = -0.02;
      else f.lm[id].v = 0.1;
    }
    return f;
  };
  for (const outOfFrame of [false, true]) {
    const { an, r } = rep('pullups', e => hideHead(e, outOfFrame), 170, 20);
    ok(r.reps === 0 && an.repLog[0]?.reason === 'head-missing', 'подтягивания: без головы в кадре верхняя точка не подтверждается');
  }
  const offscreen = hideHead(170, true);
  ok(!checkReadiness(offscreen, 'pullups').ready, 'подтягивания: голова за границей кадра блокирует автостарт');
  const wideGrip = angle => {
    const frame = pullupPose(angle);
    if (angle <= 110) for (const id of [LM.NOSE, LM.MOUTH_L, LM.MOUTH_R]) frame.lm[id].y -= 0.15;
    return frame;
  };
  ok(rep('pullups', wideGrip, 170, 96, { hold: 450 }).r.reps === 1, 'подтягивания: широкий хват — подбородок над перекладиной, а локти согнуты меньше обычного → +1');
  let frameNo = 0;
  const handsBehindHead = angle => { const f = pullupPose(angle); if (angle < 100) for (const id of [LM.L_WRIST, LM.R_WRIST, LM.L_ELBOW, LM.R_ELBOW]) f.lm[id].v = 0.1; frameNo++; return f; };
  ok(rep('pullups', handsBehindHead, 170, 20, { hold: 400 }).r.reps === 1 && frameNo > 30, 'подтягивания: у перекладины кисти закрыты головой → повтор засчитан по запомненному хвату');
  const stand = angle => { const f = pullupPose(170); const y = f.lm[LM.L_WRIST].y + (170 - angle) / 150 * 0.5; for (const id of [LM.L_WRIST, LM.R_WRIST]) f.lm[id].y = y; for (const id of [LM.L_ELBOW, LM.R_ELBOW]) f.lm[id].y = (y + f.lm[LM.L_SHOULDER].y) / 2; return f; };
  ok(rep('pullups', stand, 170, 20).r.reps === 0, 'подтягивания: человек стоит и опускает поднятые руки → 0');
  const grip = pullupPose(170);
  for (const wrist of [LM.L_WRIST, LM.R_WRIST]) grip.lm[wrist].y = -0.02;
  ok(mk('pullups').update(grip).status === 'low-visibility', 'подтягивания: координаты кистей за границей кадра не считаются видимыми');
  for (const fps of [8, 30]) {
    const an = mk('pullups', { mode: 'strict', barY: 0.2 });
    const { last } = play(an, cycleValues(170, 20, { hold: 400, fps }), pullupPose, { fps });
    ok(last.reps === 1, `подтягивания: строгий режим подтверждает полный повтор при ${fps} кадрах в секунду`);
  }
}

// ============== брусья (8–9) ==============
{
  const { r } = rep('dips', dipPose, 170, 80); ok(r.reps === 1, '8. Полное движение на брусьях → +1');
  const { r: r2 } = rep('dips', dipPose, 170, 130); ok(r2.reps === 0 && r2.attempts === 1, '9. Частичное движение на брусьях (до 130°) → 0');
  const std = rep('dips', dipPose, 170, 105).r, str = rep('dips', dipPose, 170, 105, {}, { mode: 'strict' }).r;
  ok(std.reps === 1 && str.reps === 0, '   Режимы: плечо на 15° выше параллели — STANDARD да, STRICT нет');
  const front = e => { const f = dipPose(e); for (const [l, r, x] of [[LM.L_SHOULDER, LM.R_SHOULDER, 0.09], [LM.L_ELBOW, LM.R_ELBOW, 0.11], [LM.L_WRIST, LM.R_WRIST, 0.12], [LM.L_HIP, LM.R_HIP, 0.06], [LM.L_KNEE, LM.R_KNEE, 0.06]]) { f.lm[l].x = 0.5 + x; f.lm[r].x = 0.5 - x; } return f; };
  ok(rep('dips', front, 170, 85).r.reps === 1 && rep('dips', front, 170, 130).r.reps === 0, '   Камера спереди: глубина считается по высотам, результат тот же');
  const hidden = e => { const f = dipPose(e); if (e < 110) for (const id of [LM.L_WRIST, LM.R_WRIST]) f.lm[id].v = 0.1; return f; };
  ok(rep('dips', hidden, 170, 85, { hold: 400 }).r.reps === 1, '   Внизу кисти закрыты корпусом → повтор засчитан по запомненной опоре');
  const lying = play(mk('dips'), cycleValues(170, 80), pushupPose).last; ok(lying.reps === 0, '   Геометрия отжиманий (горизонтальный корпус) не засчитывается как брусья');
}

// ============== пресс (10–12) ==============
{
  const c = rep('abs', absPose, 5, 30, {}, { variant: 'crunch' }).r; ok(c.reps === 1 && c.variant === 'crunch', '10. Полный crunch → +1');
  const s = rep('abs', absPose, 5, 75, {}, { variant: 'situp' }).r; ok(s.reps === 1 && s.variant === 'situp', '11. Полный sit-up → +1');
  const cs = rep('abs', absPose, 5, 30, {}, { variant: 'situp' }).r; ok(cs.reps === 0, '   Скручивание не засчитывается как sit-up (другая амплитуда)');
  const sc = rep('abs', absPose, 5, 75, {}, { variant: 'crunch' }).r; ok(sc.reps === 1, '   Sit-up в режиме crunch засчитывается (диапазон достигнут), без «двойного» счёта');
  const half = rep('abs', absPose, 5, 9, {}, { variant: 'crunch' }).r; ok(half.reps === 0, '   Слишком малый подъём (4°) → 0');
  const three = play(mk('abs', { variant: 'crunch' }), [30, 30, 15].flatMap(top => cycleValues(5, top)), absPose).last; ok(three.reps === 2 && three.attempts === 1, '   Скручивание вдвое меньше собственных → не засчитано');
  const sitting = mode => play(mk('abs', { variant: 'situp', mode }), [...cycleValues(5, 75), ...cycleValues(5, 75), ...cycleValues(5, 75, { hold: 3500 }).slice(0, -55)], absPose).last.reps;
  ok(sitting('standard') === 3 && sitting('strict') === 2, '   Последний подъём серии: остался сидеть → засчитан; в строгом режиме нужен возврат на спину');
  const rested = [...cycleValues(5, 75), ...cycleValues(5, 75), ...Array(FPS * 4).fill(5), ...cycleValues(5, 75, { hold: 3500 }).slice(0, -55)]; ok(play(mk('abs', { variant: 'situp' }), rested, absPose).last.reps === 2, '   Полежал и встал → лишний подъём не засчитан');
  const faceDown = e => { const f = pushupPose(e); f.lm[LM.L_EAR] = f.lm[LM.R_EAR] = { ...f.lm[LM.NOSE], y: f.lm[LM.NOSE].y - 0.03 }; return f; };
  ok(['crunch', 'situp'].every(variant => play(mk('abs', { variant }), [...cycleValues(170, 80), ...cycleValues(170, 80)], faceDown).last.reps === 0), '   Отжимания лицом вниз не засчитываются как пресс');
}
{
  const an = mk('abs', { variant: 'crunch' }); let last; const msgs = []; let t = 0;
  for (let i = 0; i < 200; i++) { const f = absPose(5, { headExtra: Math.min(0.1, i * 0.002) }); f.t = t; t += 33; last = an.update(f); msgs.push(...last.feedback.map(x => x.text)); }
  ok(last.reps === 0 && last.attempts === 0, '12. Подъём только головы → 0');
  ok(msgs.includes('Подними корпус, а не только голову'), '   Подсказка про подъём только головы');
}

// ============== потеря и возврат (13–14), дрожание (15) ==============
{
  const an = mk('pushups'); const full = cycleValues(170, 85); const half = Math.floor(full.length * 0.4); let t = 0; let last;
  full.slice(0, half).forEach(v => { last = an.update(frameAt(pushupPose, v, t)); t += 33; });
  const before = last.reps, phaseBefore = last.phase;
  for (let i = 0; i < 70; i++) { last = an.update(emptyFrame(t)); t += 33; } // 2.3 секунды без человека
  ok(last.reps === before && last.status === 'no-person', '13. Потеря человека → счёт заморожен, статус «не обнаружен»');
  ok(phaseBefore !== 'SEARCHING' && last.phase === 'SEARCHING', '    незавершённое повторение сброшено при долгой потере');
  // нижняя позиция без ключевых суставов (низкая видимость)
  const an2 = mk('pushups'); let t2 = 0, l2; full.slice(0, half).forEach(v => { l2 = an2.update(frameAt(pushupPose, v, t2)); t2 += 33; });
  for (let i = 0; i < 70; i++) { const f = pushupPose(100); f.lm[LM.L_ELBOW].v = 0.1; f.lm[LM.R_ELBOW].v = 0.1; f.t = t2; t2 += 33; l2 = an2.update(f); }
  ok(l2.reps === 0 && l2.status === 'low-visibility' && /руки/i.test(l2.hint), '    Потеря ключевых суставов → заморозка и подсказка «Покажите руки…»');
  // 14: возвращение прямо в нижней позиции и подъём
  full.slice(half).forEach(v => { last = an.update(frameAt(pushupPose, v, t)); t += 33; });
  ok(last.reps === 0, '14. Возврат в кадр и продолжение движения → без ложного повторения');
  full.forEach(v => { last = an.update(frameAt(pushupPose, v, t)); t += 33; });
  ok(last.reps === 1, '    после возврата настоящее повторение засчитывается (+1, а не +2)');
  // короткая потеря (<0.5 с) не рвёт цикл
  const an3 = mk('pushups'); let t3 = 0, l3; const sh = Math.floor(full.length * 0.55);
  full.slice(0, sh).forEach(v => { l3 = an3.update(frameAt(pushupPose, v, t3)); t3 += 33; });
  for (let i = 0; i < 6; i++) { l3 = an3.update(emptyFrame(t3)); t3 += 33; }
  full.slice(sh).forEach(v => { l3 = an3.update(frameAt(pushupPose, v, t3)); t3 += 33; });
  ok(l3.reps === 1, '    кратковременная потеря (0.2 с) не обрывает повторение');
  // перерыв в кадрах (вкладка спала)
  const an4 = mk('pushups'); let t4 = 0, l4; full.slice(0, half).forEach(v => { l4 = an4.update(frameAt(pushupPose, v, t4)); t4 += 33; });
  t4 += 5000; full.slice(half).forEach(v => { l4 = an4.update(frameAt(pushupPose, v, t4)); t4 += 33; });
  ok(l4.reps === 0, '    пауза в кадрах 5 с (вкладка была скрыта) → цикл аннулирован, без ложного счёта');
}
{
  const an = mk('pushups'); let last, t = 0;
  for (let i = 0; i < 250; i++) { last = an.update(frameAt(pushupPose, 168 + noise(i, 4), t)); t += 33; }
  ok(last.reps === 0 && last.attempts === 0, '15. Дрожание landmarks в стойке (±4°) → без повторений и попыток');
  const an2 = mk('pushups'); const vals = cycleValues(170, 85); let l2, t2 = 0; vals.forEach((v, i) => { const f = pushupPose(v); f.lm.forEach((p, j) => { p.x += noise(i * 33 + j, 0.004); p.y += noise(i * 17 + j, 0.004); }); f.t = t2; t2 += 33; l2 = an2.update(f); });
  ok(l2.reps === 1, '    повторение с дрожанием координат (±0.4% кадра) считается ровно один раз');
  const an3 = mk('squats'); let t3 = 0, l3; for (let i = 0; i < 400; i++) { l3 = an3.update(frameAt(squatPose, 118 + noise(i, 8), t3)); t3 += 33; }
  ok(l3.reps === 0, '    дрожание вокруг порога приседаний → 0 (гистерезис)');
}

// ============== переключение, пауза, сброс (16–18) ==============
{
  const a1 = mk('pushups'); play(a1, cycleValues(170, 85).slice(0, 40), pushupPose);
  const a2 = mk('squats'); ok(a2.reps === 0 && a2.phase === 'SEARCHING' && a1.phase !== 'SEARCHING' && a1 !== a2, '16. Быстрое переключение упражнений → состояние не переносится');
  const abs = mk('abs', { variant: 'situp' }); const abs2 = mk('abs'); ok(abs.variant === 'situp' && abs2.variant === 'crunch', '    варианты пресса независимы');
}
{
  const an = mk('pushups'); const vals = cycleValues(170, 85); let t = 0;
  vals.slice(0, 30).forEach(v => { an.update(frameAt(pushupPose, v, t)); t += 33; }); an.pause();
  let l; vals.slice(30).forEach(v => { l = an.update(frameAt(pushupPose, v, t)); t += 33; });
  ok(l.reps === 0 && l.status === 'paused', '17. Пауза → счётчик не меняется (даже если движение продолжается)');
  an.resume(); cycleValues(170, 85, { pre: 1800 }).forEach(v => { l = an.update(frameAt(pushupPose, v, t)); t += 33; });
  ok(l.reps === 1, '    после продолжения новое полное повторение засчитывается');
  an.reset(); ok(an.reps === 0 && an.attempts === 0 && an.phase === 'SEARCHING', '18. Сброс → возврат к нулю');
}
{
  const s = new WorkoutSession({ exercise: 'pushups', goal: 3, now: (() => { let c = 0; return () => c; })() });
  ok(s.state === 'idle' && s.elapsedMs === 0, 'сессия: до старта таймер 0 (тренировка не стартует сама)');
  let clock = 1000; const s2 = new WorkoutSession({ exercise: 'squats', goal: 2, now: () => clock });
  s2.start(); clock += 5000; ok(s2.elapsedMs === 5000, 'таймер идёт от системных часов, а не от числа кадров');
  s2.pause(); clock += 9000; ok(s2.elapsedMs === 5000, 'таймер стоит на паузе'); s2.resume(); clock += 2000; ok(s2.elapsedMs === 7000, 'таймер корректно продолжается');
  ok(s2.apply({ reps: 1, attempts: 0 }).repAdded && !s2.goalReached, 'сессия принимает повторения во время тренировки');
  const g = s2.apply({ reps: 2, attempts: 0 }); ok(g.goalJustReached && s2.goalReached, 'цель достигнута → событие один раз');
  ok(!s2.apply({ reps: 3, attempts: 0 }).goalJustReached, '   повторно не срабатывает');
  s2.pause(); ok(!s2.apply({ reps: 9, attempts: 0 }).repAdded && s2.reps === 3, 'на паузе результат не принимается');
  const sum = s2.finish(); ok(sum.reps === 3 && sum.duration_sec === 7 && sum.exercise === 'squats', 'итог: упражнение, повторения, длительность');
  s2.reset(); ok(s2.reps === 0 && s2.state === 'idle', 'сброс сессии');
  const s3 = new WorkoutSession({ exercise: 'abs', goal: 5 }); s3.setGoal(20); s3.setGoal('abc'); ok(s3.goal === null, 'цель: некорректное значение → без цели'); s3.setGoal(100); ok(s3.goal === 100, 'цель: 100');
}

// ============== камера (19) ==============
{
  const mkMd = (err) => ({ getUserMedia: async () => { throw err; } });
  for (const [name, code] of [['NotAllowedError', 'denied'], ['NotFoundError', 'not-found'], ['NotReadableError', 'busy'], ['OverconstrainedError', 'constraints']]) {
    let e; try { await new CameraManager({ mediaDevices: mkMd(Object.assign(new Error('x'), { name })), isSecureContext: true }).start({}); } catch (x) { e = x; }
    ok(e instanceof CameraError && e.code === code && /[а-я]/i.test(e.message), `19. Камера: ${name} → понятная ошибка (${code})`);
  }
  let e1; try { await new CameraManager({ mediaDevices: undefined, isSecureContext: true }).start({}); } catch (x) { e1 = x; }
  ok(e1?.code === 'not-found', '    нет mediaDevices → «Камера не найдена»');
  let e2; try { await new CameraManager({ mediaDevices: { getUserMedia: async () => ({}) }, isSecureContext: false }).start({}); } catch (x) { e2 = x; }
  ok(e2?.code === 'insecure' && /HTTPS/.test(e2.message), '    небезопасный адрес → «только по HTTPS или localhost»');
  ok(explainCameraError({ name: 'Weird', message: 'boom' }).code === 'unknown', '    неизвестная ошибка не ломает интерфейс');
}

// ============== цикл детекции, голос ==============
{
  let sched = []; let nowV = 0; const video = { readyState: 4, videoWidth: 640, videoHeight: 480, currentTime: 0 };
  let detected = 0; const lp = new DetectionLoop({ video, detect: () => { detected++; return { t: nowV, lm: null }; }, onFrame: () => {} }, { now: () => nowV, schedule: (v, cb) => { sched.push(cb); return () => { sched = sched.filter(c => c !== cb); }; } });
  ok(lp.start() === true && lp.start() === false, 'цикл детекции: повторный запуск не создаёт второй цикл');
  const tickOnce = () => { const cbs = sched; sched = []; cbs.forEach(cb => cb(null)); };
  video.currentTime = 1; nowV = 100; tickOnce(); tickOnce(); ok(detected === 1, 'один и тот же кадр не обрабатывается повторно');
  video.currentTime = 2; nowV = 200; tickOnce(); ok(detected === 2, 'новый кадр обрабатывается');
  lp.stop(); ok(sched.length === 0 && !lp.running, 'остановка снимает планировщик');
  // адаптация частоты при медленном inference
  let slowNow = 0; const v2 = { readyState: 4, videoWidth: 640, videoHeight: 480, currentTime: 0 }; let s2 = [];
  const lp2 = new DetectionLoop({ video: v2, detect: () => { slowNow += 90; return { t: slowNow, lm: null }; }, onFrame: () => {}, budgetMs: 38 }, { now: () => slowNow, schedule: (v, cb) => { s2.push(cb); return () => {}; } });
  lp2.start(); for (let i = 0; i < 30; i++) { v2.currentTime = i + 1; slowNow += 200; const c = s2; s2 = []; c.forEach(cb => cb(null)); }
  ok(lp2.interval > 0 && lp2.degraded, 'при тяжёлом inference частота обработки снижается автоматически');
}
{
  const spoken = []; let cancels = 0; let clk = 0;
  const synth = { speak: (u) => { spoken.push(u.text); u._u = u; }, cancel: () => { cancels++; }, getVoices: () => [{ lang: 'ru-RU', localService: true }], addEventListener() {} };
  const U = function (t) { this.text = t; }; const c = new Coach({ synth, Utterance: U, now: () => clk });
  ok(numberWord(1) === 'один' && numberWord(23) === 'двадцать три' && numberWord(100) === 'сто', 'числа прописью');
  ok(remainingPhrase(2) === 'Ещё два повторения до цели' && remainingPhrase(1) === 'Ещё одно повторение до цели' && remainingPhrase(5) === 'Ещё пять повторений до цели', 'фраза «ещё N» со склонением');
  c.count(1); ok(spoken[0] === 'один', 'озвучивание счёта');
  for (let i = 2; i < 12; i++) c.count(i); ok(spoken.length <= 12 && c.queue.length <= 2, 'очередь речи не растёт бесконечно при быстрых повторениях');
  clk = 1000; const ok1 = c.say('Опустись ниже', { priority: 2 }); clk = 1500; const ok2 = c.say('Опустись ниже', { priority: 2 });
  ok(ok1 && !ok2, 'подсказки не повторяются чаще cooldown');
  c.setEnabled(false); ok(!c.say('Отлично', { priority: 4 }) && !c.count(5), 'звук выключен → ничего не говорит');
  const mute = new Coach({ synth: null, Utterance: null }); ok(mute.supported === false && mute.say('x') === false, 'нет SpeechSynthesis → тихий fallback');
}

// ============== готовность, отрисовка, статистика, конфиг ==============
{
  ok(!checkReadiness(emptyFrame(0), 'pushups').person, 'готовность: нет человека');
  ok(checkReadiness(pushupPose(170), 'pushups').ready, 'готовность: поза в кадре → «Камера готова»');
  const noLegs = pushupPose(170); [LM.L_ANKLE, LM.R_ANKLE].forEach(i => { noLegs.lm[i].v = 0.1; });
  const r1 = checkReadiness(noLegs, 'pushups'); ok(!r1.ready && /ноги/i.test(r1.message), 'готовность: «Покажите ноги полностью»');
  ok(checkReadiness(pushupFrontPose(168), 'pushups').ready, 'готовность: отжимания лицом к камере → ноги не требуются');
  const noArms = pushupPose(170); [LM.L_WRIST, LM.R_WRIST].forEach(i => { noArms.lm[i].v = 0.1; }); ok(/руки/i.test(checkReadiness(noArms, 'pushups').message), 'готовность: «Покажите руки полностью»');
  const edge = pushupPose(170); edge.lm[LM.L_ANKLE].x = 0.005; edge.lm[LM.R_ANKLE].x = 0.005; ok(/дальше/i.test(checkReadiness(edge, 'pushups').message), 'готовность: «Встаньте дальше»');
  ok(checkReadiness(squatPose(175), 'squats').ready && checkReadiness(absPose(5), 'abs').ready && checkReadiness(pullupPose(170), 'pullups').ready && checkReadiness(dipPose(170), 'dips').ready, 'готовность: по одному профилю на каждое упражнение');
  const r = videoRect(1280, 720, 400, 800, 'cover'); ok(near(r.h, 800) && r.w > 400 && r.x < 0, 'videoRect cover: вертикальный экран обрезает по бокам');
  const r2 = videoRect(1280, 720, 400, 800, 'contain'); ok(near(r2.w, 400) && r2.h < 800 && r2.y > 0, 'videoRect contain: поля сверху/снизу');
  const marker = project({ x: .2, y: .35 }, r2, true);
  const original = unproject(marker.x, marker.y, r2, true);
  ok(near(original?.x, .2) && near(original?.y, .35) && unproject(20, r2.y - 1, r2) === null,
    'отметка перекладины совмещается с видео и отклоняет нажатие в поле');
  const p = project({ x: 0.25, y: 0.5 }, { x: 10, y: 20, w: 100, h: 200 }, false), pm = project({ x: 0.25, y: 0.5 }, { x: 10, y: 20, w: 100, h: 200 }, true);
  ok(near(p.x, 35) && near(pm.x, 85) && near(p.y, 120) && near(pm.y, 120), 'project: зеркало фронтальной камеры отражает только x');
  const now = Date.parse('2026-10-20T12:00:00Z'); const items = [
    { exercise: 'pushups', reps: 20, duration_sec: 60, started_at: '2026-10-19T10:00:00Z' }, { exercise: 'pushups', reps: 30, duration_sec: 90, started_at: '2026-10-01T10:00:00Z' },
    { exercise: 'squats', reps: 15, duration_sec: 50, started_at: '2026-08-01T10:00:00Z' }, { exercise: 'abs', variant: 'crunch', reps: 25, duration_sec: 70, created_at: '2026-10-20T08:00:00Z' }];
  const st = computeStats(items, now);
  ok(st.total.workouts === 4 && st.total.reps === 90 && st.byExercise.pushups.best === 30 && st.byExercise.pushups.workouts === 2, 'статистика: итоги и лучший результат');
  ok(st.week.workouts === 2 && st.week.reps === 45 && st.month.workouts === 3 && st.month.reps === 75, 'статистика: 7 и 30 дней');
  ok(st.last.exercise === 'abs' && st.perDay.length === 7, 'статистика: последняя тренировка и 7 дней');
  ok(near(resolveConfig('pushups', 'strict').bodyLineMin, 164) && resolveConfig('pushups', 'standard').bodyLineMin === 158 && resolveConfig('abs', 'strict').situp.lift === 55 && resolveConfig('abs', 'strict').situp.scale === 90, 'конфигурация: режимы переопределяют пороги');
  ok(Object.keys(EXERCISES).length === 8 && EXERCISES.rope.oneMode && EXERCISES.lunges.oneMode && EXERCISES.abs.variants.crunch && EXERCISES.abs.variants.situp && EXERCISES.plank.unit === 'sec', 'пять упражнений с повторениями + планка (секунды); у пресса два варианта');
}

// ============== планка (AI-счётчик нормативов): секунды удержания ==============
{
  const hold = (ms, fps, pose = (v) => pushupPose(170), t0 = 0, an = mk('plank')) => { const n = Math.round(ms * fps / 1000); let last, t = t0; for (let i = 0; i < n; i++) { const f = pose(); f.t = t; t += 1000 / fps; last = an.update(f); } return { an, last, t }; };
  const r10 = hold(11000, 30); ok(r10.last.reps >= 9 && r10.last.reps <= 10 && r10.last.phase === 'HOLDING', 'планка: 11 с ровного удержания → 9–10 секунд (минус время фиксации старта)');
  const r15 = hold(11000, 15); ok(Math.abs(r15.last.reps - r10.last.reps) <= 1, 'планка: секунды считаются по меткам времени, а не по числу кадров (15 и 30 кадр/с)');
  const msgs = []; const an = mk('plank'); let t = 0; for (let i = 0; i < 150; i++) { const f = pushupPose(170); f.t = t; t += 33; an.update(f); }
  const before = an.reps; for (let i = 0; i < 70; i++) { const f = pushupPose(170, { sag: 0.14 }); f.t = t; t += 33; const rr = an.update(f); msgs.push(...rr.feedback.map(x => x.text)); }
  ok(an.phase === 'BROKEN' && an.attempts === 1 && an.reps >= before, 'планка: провисание дольше допуска завершает попытку');
  ok(msgs.some(m => /таз/.test(m)) && msgs.some(m => /Планка завершена/.test(m)), '   подсказка про таз и итог попытки');
  const frozen = an.reps; for (let i = 0; i < 120; i++) { const f = pushupPose(170); f.t = t; t += 33; an.update(f); }
  ok(an.reps === frozen && an.phase === 'BROKEN', '   после завершения счёт заморожен, пока не нажат «Сбросить»'); an.reset(); ok(an.reps === 0 && an.phase === 'SEARCHING' && !an.broken, '   сброс начинает новую попытку');
  const ok2 = mk('plank'); let tt = 0; for (let i = 0; i < 150; i++) { const f = pushupPose(170); f.t = tt; tt += 33; ok2.update(f); }
  for (let i = 0; i < 12; i++) { const f = pushupPose(170, { sag: 0.14 }); f.t = tt; tt += 33; ok2.update(f); }
  for (let i = 0; i < 90; i++) { const f = pushupPose(170); f.t = tt; tt += 33; ok2.update(f); }
  ok(ok2.phase === 'HOLDING' && !ok2.broken, 'планка: короткая помарка (0.4 с) допускается');
  const stand = hold(6000, 30, () => squatPose(175)); ok(stand.last.reps === 0 && stand.last.phase === 'SEARCHING', 'планка: человек просто стоит → 0');
  const pz = mk('plank'); let tp = 0; for (let i = 0; i < 90; i++) { const f = pushupPose(170); f.t = tp; tp += 33; pz.update(f); }
  pz.pause(); const atPause = pz.reps; for (let i = 0; i < 150; i++) { const f = pushupPose(170); f.t = tp; tp += 33; pz.update(f); } ok(pz.reps === atPause, 'планка: пауза не копит время');
  const lost = mk('plank'); let tl = 0; for (let i = 0; i < 120; i++) { const f = pushupPose(170); f.t = tl; tl += 33; lost.update(f); }
  const r0 = lost.reps; for (let i = 0; i < 90; i++) { lost.update(emptyFrame(tl)); tl += 33; } ok(lost.reps === r0 && lost.status !== 'active', 'планка: потеря человека замораживает счёт');
  const std = hold(8000, 30, () => pushupPose(170, { sag: 0.008 })).last, str = hold(8000, 30, () => pushupPose(170, { sag: 0.008 }), 0, mk('plank', { mode: 'strict' })).last;
  ok(std.reps >= 6 && str.reps < std.reps, 'планка: STRICT требует более ровного корпуса, чем STANDARD');
  ok(checkReadiness(pushupPose(170), 'plank').ready, 'готовность: планка');
  const s2 = computeStats([{ exercise: 'plank', reps: 60, duration_sec: 61, started_at: '2026-10-19T10:00:00Z' }, { exercise: 'pushups', reps: 10, duration_sec: 30, started_at: '2026-10-19T11:00:00Z' }], Date.parse('2026-10-20T12:00:00Z'));
  ok(s2.total.reps === 10 && s2.byExercise.plank.best === 60 && s2.week.reps === 10, 'статистика: секунды планки не смешиваются с повторениями');
}

// ============== калибровка ==============
{
  const an = mk('pushups'); play(an, cycleValues(170, 85).slice(0, 5), pushupPose); an.startCalibration();
  play(an, cycleValues(168, 90, { pre: 300, post: 300 }), pushupPose); const r = an.finishCalibration();
  ok(r.applied && an.cfg.depth !== null && an.reps === 0, 'калибровка: пробное движение подстраивает пороги и не попадает в счётчик');
  const half = mk('pushups'); half.startCalibration(); play(half, cycleValues(170, 112, { pre: 300, post: 300 }), pushupPose); half.finishCalibration();
  const mine = play(half, [...cycleValues(170, 112, { pre: 1500 }), ...cycleValues(170, 125, { pre: 0 })], pushupPose, { t0: 5000 }).last;
  ok(mine.reps === 1 && mine.attempts === 1 && play(mk('pushups'), cycleValues(170, 112), pushupPose).last.reps === 0, `калибровка отжимания: личная глубина ${half.cfg.depth.toFixed(0)}° засчитывается, более мелкое — нет`);
  const an2 = mk('squats'); an2.startCalibration(); play(an2, cycleValues(175, 170, { pre: 200, post: 200 }), squatPose);
  const r2 = an2.finishCalibration(); ok(!r2.applied && an2.cfg.standKnee === 148 && an2.cfg.depth === null, 'калибровка: слишком малая амплитуда → пороги не меняются');
  const own = mk('squats'); own.startCalibration(); play(own, cycleValues(175, 85, { pre: 300, post: 300 }), squatPose); const r4 = own.finishCalibration();
  const shallow = play(own, [...cycleValues(175, 85, { pre: 1500 }), ...cycleValues(175, 110, { pre: 0 })], squatPose, { t0: 5000 }).last;
  ok(r4.applied && shallow.reps === 1 && shallow.attempts === 1, `калибровка приседа: личная глубина ${own.cfg.depth.toFixed(0)}° засчитывается, более мелкий присед — нет`);
  const an3 = mk('abs', { variant: 'crunch' }); an3.startCalibration(); play(an3, cycleValues(4, 34, { pre: 400, post: 400 }), absPose); const r3 = an3.finishCalibration();
  ok(r3.applied && an3.cfg.lift >= 5 && an3.cfg.lift <= 20, 'калибровка пресса: диапазон ограничен допустимыми пределами');
}

// ============== контроллер: ресурсы (16, 20) ==============
{
  const constraints = [];
  const tracks = [];
  const camera = new CameraManager({ mediaDevices: {
    enumerateDevices: async () => ['one', 'two', 'three'].map(id => ({ kind: 'videoinput', deviceId: id, label: id })),
    getUserMedia: async options => {
      constraints.push(options.video);
      const track = { readyState: 'live', stop() { this.readyState = 'ended'; }, addEventListener() {}, getSettings: () => ({}) };
      tracks.push(track);
      return { getTracks: () => [track], getVideoTracks: () => [track] };
    },
  } });
  const video = { play: async () => {}, pause() {}, setAttribute() {}, srcObject: null };
  ok((await camera.devices()).length === 3, 'три видеоустройства доступны для выбора');
  await camera.start(video, { deviceId: 'two' });
  ok(constraints[0].deviceId.exact === 'two' && !constraints[0].facingMode, 'выбранное видеоустройство открывается по точному ID');
  await camera.switchFacing(video);
  ok(tracks[0].readyState === 'ended' && !constraints[1].deviceId, 'переключение останавливает прежний поток и возвращает обычную камеру');
  camera.stop();
}
{
  const trackStops = []; const mkTrack = (i) => ({ readyState: 'live', stop() { trackStops.push(i); this.readyState = 'ended'; }, addEventListener() {}, getSettings: () => ({}) });
  const tracks = [mkTrack(1), mkTrack(2)]; const stream = { getTracks: () => tracks, getVideoTracks: () => tracks };
  const video = { srcObject: null, videoWidth: 640, videoHeight: 480, readyState: 4, currentTime: 0, play: async () => {}, pause() {}, setAttribute() {} };
  let detDisposed = 0, inits = 0; const detector = { init: async () => { inits++; }, detect: () => ({ t: 0, lm: null }), dispose: () => { detDisposed++; } };
  let loopStops = 0; const states = []; let speechCancel = 0;
  const coach = new Coach({ synth: { cancel: () => { speechCancel++; }, speak() {}, getVoices: () => [] }, Utterance: function (t) { this.text = t; } });
  const camera = new CameraManager({ mediaDevices: { getUserMedia: async () => stream }, isSecureContext: true });
  const ctl = new TrainerController({ video, camera, detectorFactory: () => detector, coach, onState: (s) => states.push(s), loopDeps: { now: () => 0, schedule: () => { return () => { loopStops++; }; } } });
  ctl.selectExercise('pushups'); const first = ctl.analyzer; ctl.selectExercise('squats'); ok(ctl.analyzer !== first && ctl.analyzer.exerciseId === 'squats' && ctl.session.exercise === 'squats', '16. Контроллер: смена упражнения создаёт новый анализатор и сессию');
  ok(await ctl.enableCamera() && ctl.stage === 'preview' && camera.active && inits === 1, 'камера включается по действию пользователя, модель загружается');
  ok(!(await ctl.startWorkout()) === false && ctl.stage === 'running', 'тренировка стартует только после явной команды'); ctl.pause(); ok(ctl.stage === 'paused', 'пауза в контроллере'); ctl.resume(); ctl.reset(); ok(ctl.session.reps === 0 && ctl.stage === 'running', 'сброс в контроллере: счёт с нуля, тренировка идёт');
  ctl.dispose();
  ok(trackStops.length === 2 && !camera.active && video.srcObject === null, '20. Выход со страницы: все треки камеры остановлены, srcObject очищен');
  ok(loopStops >= 1 && !ctl.loop?.running, '    цикл детекции остановлен');
  ok(detDisposed === 1 && ctl.detector === null, '    модель MediaPipe освобождена (close)');
  ok(speechCancel >= 1, '    речь остановлена');
  const before = states.length; ctl.emit(); ctl.onFrame({ t: 1, lm: null }); ok(states.length === before, '    после dispose события в интерфейс не отправляются');
  let threw = false; try { ctl.dispose(); } catch { threw = true; } ok(!threw, '    повторный dispose безопасен');
  // автостарт: тренировка начинается сама, когда тело найдено и нужные суставы видны
  {
    const mkTracks = () => { const tr = [{ readyState: 'live', stop() { this.readyState = 'ended'; }, addEventListener() {}, getSettings: () => ({}) }]; return { getTracks: () => tr, getVideoTracks: () => tr }; };
    const v2 = { srcObject: null, videoWidth: 640, videoHeight: 480, readyState: 4, currentTime: 0, play: async () => {}, pause() {}, setAttribute() {} };
    const auto = new TrainerController({ video: v2, camera: new CameraManager({ mediaDevices: { getUserMedia: async () => mkTracks() }, isSecureContext: true }), detectorFactory: () => ({ init: async () => {}, detect: () => ({ t: 0, lm: null }), dispose() {} }), onState: () => {}, loopDeps: { now: () => 0, schedule: () => () => {} } });
    auto.selectExercise('pushups'); await auto.enableCamera();
    let t = 0; for (let i = 0; i < 20; i++) { auto.onFrame({ ...squatPose(175), lm: null, t }); t += 100; }
    ok(auto.stage === 'preview', 'автостарт: человека нет в кадре → тренировка не начинается');
    for (let i = 0; i < 10; i++) { const f = pushupPose(170); f.t = t; t += 100; auto.onFrame(f); }
    ok(auto.stage === 'preview' && auto.autoProgress > 0 && auto.autoProgress < 1, 'автостарт: тело найдено — идёт удержание позиции (прогресс)');
    for (let i = 0; i < 10; i++) { const f = pushupPose(170); f.t = t; t += 100; auto.onFrame(f); }
    ok(auto.stage === 'running' && auto.session.state === 'running', 'автостарт: после ~1.5 с в правильной позиции тренировка начинается сама');
    const part = pushupPose(170); [LM.L_ANKLE, LM.R_ANKLE].forEach(i => { part.lm[i].v = 0.1; });
    const auto2 = new TrainerController({ video: v2, camera: new CameraManager({ mediaDevices: { getUserMedia: async () => mkTracks() }, isSecureContext: true }), detectorFactory: () => ({ init: async () => {}, detect: () => ({ t: 0, lm: null }), dispose() {} }), onState: () => {}, loopDeps: { now: () => 0, schedule: () => () => {} } });
    auto2.selectExercise('pushups'); await auto2.enableCamera(); let t2 = 0; for (let i = 0; i < 40; i++) { const f = JSON.parse(JSON.stringify(part)); f.t = t2; t2 += 100; auto2.onFrame(f); }
    ok(auto2.stage === 'preview', 'автостарт: ноги не видны → не стартует, пока не покажете всё тело');
    auto.reset(); ok(auto.stage === 'running' && auto.session.reps === 0, 'сброс во время тренировки: счёт с нуля, тренировка продолжается');
    auto.dispose(); auto2.dispose();
  }
  // отказ камеры: интерфейс не ломается
  const denied = new TrainerController({ video, camera: new CameraManager({ mediaDevices: { getUserMedia: async () => { throw Object.assign(new Error('x'), { name: 'NotAllowedError' }); } }, isSecureContext: true }), detectorFactory: () => detector, onState: (s) => { denied.last = s; } });
  denied.selectExercise('pullups'); const res = await denied.enableCamera();
  ok(res === false && denied.last.error?.code === 'denied' && denied.last.stage === 'idle' && /запрещён/.test(denied.last.error.message), '19. Контроллер: отказ в камере → понятное сообщение, состояние idle, без исключений');
}

{
  let resolveStream;
  const track = { readyState: 'live', stop() { this.readyState = 'ended'; }, addEventListener() {} };
  const manager = new CameraManager({ mediaDevices: {
    getUserMedia: () => new Promise(resolve => { resolveStream = resolve; }),
  }, isSecureContext: true });
  const pending = manager.start(null).catch(error => error);
  manager.stop();
  resolveStream({ getTracks: () => [track] });
  const result = await pending;
  ok(result.code === 'cancelled' && track.readyState === 'ended' && !manager.active,
    'отмена до разрешения камеры освобождает поздний поток');
}
{
  const modelPose = x => Array.from({ length: 33 }, () => ({ x, y: .5, visibility: .9, presence: .9 }));
  const points = { landmarks: [modelPose(.25), modelPose(.75)] };
  const ambiguous = toFrame(points, 400);
  const selected = toFrame(points, 400, 1, [0, 0, .5, 1]);
  ok(ambiguous.candidates === 2 && !ambiguous.lm && selected.candidates === 1 && selected.lm[0].x === .25,
    'выбор позы: неоднозначность и границы зоны');
  let clock = 1000;
  const trainer = new TrainerController({ video: {}, camera: { active: true }, now: () => clock });
  trainer.selectExercise('plank');
  await trainer.startWorkout();
  trainer.session.reps = 3;
  clock = 4000;
  trainer.onFrame({ ...ambiguous, t: clock });
  clock = 6000;
  ok(trainer.session.reps === 3 && trainer.session.elapsedMs === 0 && !!trainer.suspension,
    'неоднозначность замораживает итог и таймер тренировки');
}
{
  const one = Array.from({ length: 128 }, (_, i) => i === 0 ? 1 : 0);
  const two = Array.from({ length: 128 }, (_, i) => i === 1 ? 1 : 0);
  const saved = { version: 'sface-int8-v1', samples: [one, one, one] };
  ok(localFace.templateStatus?.(saved) === 'available'
    && localFace.templateStatus?.({ ...saved, version: 'unknown' }) === 'incompatible'
    && localFace.templateStatus?.({ ...saved, samples: [one] }) === 'invalid',
    'локальный шаблон: старый валидный, повреждённый и несовместимый различаются');
  ok(localFace.compareFaceSamples?.(saved, null, one) === 'retry'
    && localFace.compareFaceSamples?.(saved, one, one) === 'match'
    && localFace.compareFaceSamples?.(saved, one, two) === 'no_match',
    'локальный шаблон: сравнение требует второй кадр и отличает несовпадение');
  ok(localFace.faceKey({ id: 1, created_at: 'old' }) !== localFace.faceKey({ id: 1, created_at: 'new' }),
    'локальный шаблон привязан к аккаунту и дате создания');
}
{
  let clock = 1000, expire;
  const video = { readyState: 4, videoWidth: 640, currentTime: 1 };
  const ctl = new TrainerController({
    video, camera: { active: true }, now: () => clock,
    loopDeps: { now: () => clock, schedule: () => () => {}, watch: callback => { expire = callback; return () => {}; } },
  });
  ctl.detector = { model: 'lite', detect: (_, t) => ({
    t, candidates: 1, aspect: 1, lm: Array.from({ length: 33 }, () => ({ x: .5, y: .5, z: 0, v: .99 })),
  }) };
  ctl.selectExercise('plank');
  await ctl.startWorkout();
  ctl.startLoop();
  ctl.loop.run();
  ctl.session.reps = 3;
  clock = 6000;
  expire?.();
  ok(Boolean(ctl.suspension) && ctl.finish().duration_sec === 0 && ctl.session.reps === 3,
    'зависший кадр останавливает измерение до завершения тренировки');
  ctl.stopLoop();
}
{
  const previous = globalThis.indexedDB;
  const userKey = 'fixture:owner';
  const vectors = Array.from({ length: 3 }, () => Array.from({ length: 128 }, (_, i) => Number(i === 0)));
  let stored, failWrite = false, onPut;
  globalThis.indexedDB = { open() {
    const request = { result: {
      close() {},
      transaction() {
        let pending, aborted = false;
        const tx = {
          abort() { aborted = true; queueMicrotask(() => tx.onabort()); },
          objectStore: () => ({
            get: () => ({ result: stored }),
            put: value => {
              pending = value;
              if (onPut) queueMicrotask(onPut);
              return {};
            },
          }),
        };
        queueMicrotask(() => queueMicrotask(() => {
          if (aborted) return;
          if (pending && failWrite) { tx.abort(); return; }
          if (pending) stored = pending;
          tx.oncomplete();
        }));
        return tx;
      },
    } };
    queueMicrotask(() => request.onsuccess());
    return request;
  } };
  try {
    await localFace.saveFace(userKey, vectors, 'sface-int8-v1');
    const cancel = new AbortController();
    onPut = () => cancel.abort();
    const cancelled = await localFace.saveFace(userKey, vectors, 'sface-fp32-v2', cancel.signal).catch(error => error.name);
    onPut = undefined;
    failWrite = true;
    const failed = await localFace.saveFace(userKey, vectors, 'sface-fp32-v2').then(() => false, () => true);
    ok(cancelled === 'AbortError' && failed && (await localFace.storedFace(userKey)).version === 'sface-int8-v1',
      'отмена и ошибка транзакции сохраняют предыдущую версию шаблона');
    globalThis.indexedDB = { open() { throw new DOMException('Недоступно', 'SecurityError'); } };
    ok(await localFace.storedFace(userKey).then(() => false, error => error.name === 'SecurityError'),
      'запрет IndexedDB обнаруживается при чтении локального шаблона');
  } finally { globalThis.indexedDB = previous; }
}
{
  let rejectSwitch, state, clears = 0, watchdog;
  const track = {
    readyState: 'live', stop() { this.readyState = 'ended'; }, addEventListener() {},
  };
  const camera = new CameraManager({ mediaDevices: {
    getUserMedia: () => track.readyState === 'live'
      ? Promise.resolve({ getTracks: () => [track] })
      : new Promise((_, reject) => { rejectSwitch = reject; }),
  }, isSecureContext: true });
  const controller = new TrainerController({
    camera, video: { play: async () => {}, pause() {} },
    renderer: { clear() { clears++; }, render() {} },
    detectorFactory: () => ({ init: async () => {} }),
    onState: current => { state = current; },
    loopDeps: { schedule: () => () => {}, watch: callback => { watchdog = callback; return () => {}; } },
  });
  controller.selectExercise('pullups');
  await controller.enableCamera();
  const frame = pullupPose(170);
  frame.t = 10;
  controller.onFrame(frame);
  watchdog();
  ok(Boolean(state.cameraIssue) && !state.readiness && clears === 1,
    'застой видео скрывает старый скелет и сообщает о прерывании');
  controller.onFrame({ ...frame, t: 30 });
  ok(!state.cameraIssue && Boolean(state.readiness), 'превью восстанавливается после поступления нового кадра');
  const switching = controller.switchCamera();
  ok(!controller.loop.running && !state.cameraActive && state.enabling && track.readyState === 'ended',
    'при переключении старый поток и цикл останавливаются до получения новой камеры');
  rejectSwitch(Object.assign(new Error('busy'), { name: 'NotReadableError' }));
  ok(!await switching && state.stage === 'idle' && !state.enabling && state.error?.code === 'busy',
    'при ошибке переключения показано состояние, из которого можно запустить камеру повторно');
  controller.dispose();
}
// ============== IP-камеры через локальный мост ==============
{
  let closed = 0, requested = null, status = 200;
  class Peer {
    constructor() { this.iceGatheringState = 'complete'; this.connectionState = 'new'; }
    addTransceiver() {}
    async createOffer() { return { type: 'offer', sdp: 'offer' }; }
    async setLocalDescription(value) { this.localDescription = value; }
    async setRemoteDescription() {
      this.ontrack({ track: { readyState: 'live', stop() { this.readyState = 'ended'; }, addEventListener() {}, getSettings: () => ({}) } });
      this.connectionState = 'connected'; this.onconnectionstatechange();
    }
    close() { closed++; }
  }
  const fetcher = async url => { requested = url; return { status, ok: status === 200, json: async () => ({ type: 'answer', sdp: 'answer' }) }; };
  const manager = (send = fetcher) => new CameraManager({ mediaDevices: undefined, isSecureContext: true, openBridge: (name, options) => openBridgeStream(name, { ...options, PeerConnection: Peer, fetcher: send }) });
  const video = { play: async () => {}, pause() {}, setAttribute() {}, srcObject: null };
  const camera = manager();
  await camera.start(video, { deviceId: 'ip:hall-1' });
  ok(camera.active && requested === 'http://127.0.0.1:1984/api/webrtc?src=hall-1', 'IP-камера открывается через локальный мост');
  ok(!camera.mirrored, 'изображение IP-камеры не зеркалится');
  camera.stop();
  ok(closed === 1 && !camera.active && video.srcObject === null, 'остановка IP-камеры закрывает соединение');
  status = 404;
  const missing = await camera.start(video, { deviceId: 'ip:none' }).then(() => null, e => e);
  ok(missing?.code === 'bridge' && missing.message.includes('none') && closed === 2, 'неизвестный поток даёт понятную ошибку');
  const invalid = await camera.start(video, { deviceId: 'ip:../api/config' }).then(() => null, e => e);
  ok(invalid?.code === 'bridge', 'имя потока не может изменить адрес запроса');
  const down = await manager(async () => { throw new TypeError('offline'); }).start(video, { deviceId: 'ip:hall-1' }).then(() => null, e => e);
  ok(down?.message.includes('start-cameras.cmd'), 'незапущенный мост: сказано, какой файл открыть');
  const hanging = manager(() => new Promise(() => {}));
  const pending = hanging.start(video, { deviceId: 'ip:hall-1' }).then(() => null, e => e);
  await new Promise(resolve => setTimeout(resolve, 10));
  hanging.stop();
  ok((await pending)?.code === 'cancelled', 'ожидающее подключение IP-камеры можно отменить');
  ok(down.retryMs > 0 && !missing.retryMs && !invalid.retryMs, 'ждать есть смысл, только если моста нет: неверное имя само не исправится');
  status = 500; let reason = 'streams: dial tcp: i/o timeout';
  const failing = manager(async () => ({ status, ok: false, text: async () => reason }));
  const silent = await failing.start(video, { deviceId: 'ip:hall-1' }).then(() => null, e => e);
  ok(silent?.retryMs > 0 && silent.message.includes('кабель'), 'камера не отвечает мосту: сказано, что проверить, и подключение повторится');
  reason = 'streams: wrong user/pass';
  const locked = await failing.start(video, { deviceId: 'ip:hall-1' }).then(() => null, e => e);
  ok(!locked?.retryMs && locked.message.includes('пароль'), 'неверный пароль не подбирается повторами: камера могла бы заблокировать вход');
}

// ============== мост ещё запускается: тренер дожидается его сам ==============
{
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const video = { play: async () => {}, pause() {}, setAttribute() {}, srcObject: null };
  const trainer = (...answers) => {
    let tries = 0; const states = [];
    const camera = new CameraManager({ mediaDevices: undefined, isSecureContext: true, openBridge: async () => {
      const answer = answers[Math.min(tries++, answers.length - 1)];
      if (answer) throw answer;
      const track = { readyState: 'live', stop() { this.readyState = 'ended'; }, addEventListener() {}, getSettings: () => ({}) };
      return { stream: { getTracks: () => [track], getVideoTracks: () => [track] }, peer: { close() {} } };
    } });
    const ctl = new TrainerController({ video, camera, detectorFactory: () => ({ init: async () => {}, dispose() {} }), onState: state => states.push(state), loopDeps: { now: () => 0, schedule: () => () => {} } });
    ctl.selectExercise('squats'); camera.deviceId = 'ip:hall-1';
    return { ctl, camera, states, tries: () => tries };
  };
  const off = new CameraError('bridge', 'Мост не запущен.', { retryMs: 5 });
  const late = trainer(off, off, null);
  ok(await late.ctl.enableCamera() && late.tries() === 3 && late.camera.active, 'мост поднялся позже страницы: камера подключилась сама');
  ok(late.states.some(s => s.enabling && s.waiting === 'Мост не запущен.' && !s.error) && !late.states.at(-1).waiting, 'пока моста нет, показано ожидание, а не ошибка');
  const left = trainer(off), pending = left.ctl.enableCamera();
  await sleep(12); left.ctl.disableCamera(); const before = left.tries();
  ok(await pending === false && left.ctl.stage === 'idle' && !left.ctl.enabling && !left.states.at(-1).waiting, 'ожидание моста можно отменить');
  await sleep(20); ok(left.tries() === before, 'после отмены к мосту больше не обращаются');
  const wrong = trainer(new CameraError('bridge', 'Камеры «x» нет в настройках моста.'));
  ok(await wrong.ctl.enableCamera() === false && wrong.tries() === 1 && wrong.ctl.error?.message.includes('нет в настройках'), 'неверное имя потока сразу показывает ошибку');
  const moved = trainer(null, off, null); await moved.ctl.enableCamera();
  ok(await moved.ctl.switchCamera('ip:hall-2') && moved.tries() === 3 && moved.camera.active && moved.camera.deviceId === 'ip:hall-2', 'при смене камеры тренер тоже дожидается моста');
}

// ============== окна остальных камер ==============
{
  const el = () => ({ children: [], listeners: {}, textContent: '', append(...items) { for (const item of items) { item.parent = this; this.children.push(item); } },
    remove() { this.parent.children.splice(this.parent.children.indexOf(this), 1); }, addEventListener(type, fn) { this.listeners[type] = fn; } });
  const box = el(); let opened = [], closed = 0, selected = null, broken = true;
  const open = async name => {
    opened.push(name);
    if (name === 'bad' && broken) throw new Error('Нет связи.');
    return { stream: { getTracks: () => [] }, peer: { close: () => closed++ } };
  };
  const views = createMultiView({ container: box, open, onSelect: id => { selected = id; }, doc: { createElement: el } });
  const list = [{ deviceId: 'ip:two', name: 'Камера 2' }, { deviceId: 'ip:bad', name: 'Камера 3' }];
  views.sync(list); views.sync(list);
  await new Promise(resolve => setTimeout(resolve, 0));
  ok(box.children.length === 2 && opened.join() === 'two,bad' && !box.hidden, 'остальные камеры открываются в отдельных окнах без повторных подключений');
  box.children[0].listeners.click();
  ok(selected === 'ip:two', 'нажатие на окно выбирает камеру основной');
  broken = false; box.children[1].listeners.click();
  await new Promise(resolve => setTimeout(resolve, 0));
  ok(opened.length === 3 && box.children[1].children[2].textContent === '', 'неудачное окно переподключается по нажатию');
  views.stop();
  ok(box.children.length === 0 && closed === 2 && box.hidden, 'выключение камеры закрывает все окна');
}

// ============== несколько камер: один человек, общий счёт ==============
{
  const cycles = (n) => { const values = []; for (let i = 0; i < n; i++) values.push(...cycleValues(170, DEEP)); return values; };
  const step = 1000 / FPS;
  const fusion = new RepFusion();
  const near1 = mk('squats'), near2 = mk('squats');
  const values = cycles(4); const delay = Math.round(400 / step); let t = 0;
  for (let i = 0; i < values.length + delay; i++) {
    t = i * step;
    if (i < values.length) { near1.update({ ...squatPose(values[i]), t }); fusion.add(near1, t); }
    if (i >= delay) { near2.update({ ...squatPose(values[i - delay]), t }); fusion.add(near2, t); }
  }
  ok(near1.reps === 4 && near2.reps === 4 && fusion.reps === 4, `общий счёт: 4 повтора, увиденные двумя камерами с задержкой 400 мс → 4 (${fusion.reps})`);

  const events = (list) => ({ repLog: list });
  const a = events([]), b = events([]), f = new RepFusion();
  a.repLog.push({ failed: true, t: 1000 }); f.add(a, 1000);
  ok(f.reps === 0 && f.attempts === 1, 'общий счёт: незасчитанный повтор одной камеры виден как попытка');
  b.repLog.push({ t: 1300, durationMs: 1200 }); f.add(b, 1300);
  ok(f.reps === 1 && f.attempts === 0, 'общий счёт: другая камера увидела это движение целиком → засчитано, попытка снята');
  b.repLog.push({ t: 2600, durationMs: 1200 }); f.add(b, 2600);
  a.repLog.push({ t: 2700, durationMs: 1200 }); f.add(a, 2700);
  b.repLog.push({ t: 3900, durationMs: 1200 }); f.add(b, 3900);
  a.repLog.push({ t: 5200, durationMs: 1200 }); f.add(a, 5200);
  ok(f.reps === 4, `общий счёт: камеры, пропустившие разные повторы, дополняют друг друга (${f.reps})`);

  const hold = () => ({ unit: 'sec', holdMs: 0, broken: false }); const p1 = hold(), p2 = hold(), pf = new RepFusion();
  for (let ms = 0; ms <= 10000; ms += 100) {
    if (ms && ms <= 6000) p1.holdMs += 100;
    if (ms > 4000) p2.holdMs += 100;
    if (ms === 6100) p1.broken = true;
    pf.add(p1, ms); pf.add(p2, ms);
  }
  ok(pf.reps === 10 && pf.attempts === 0 && !pf.ended, `планка: 0–6 с видит одна камера, 4–10 с другая → 10 с без двойного учёта (${pf.reps})`);
  p2.broken = true; pf.add(p2, 10100);
  ok(pf.ended && pf.attempts === 1, 'планка: попытка завершается, когда её потеряли все камеры');
}
{
  const track = () => ({ readyState: 'live', stop() { this.readyState = 'ended'; }, addEventListener() {}, getSettings: () => ({}) });
  const stream = () => { const tracks = [track()]; return { getTracks: () => tracks, getVideoTracks: () => tracks }; };
  const v = () => ({ srcObject: null, videoWidth: 640, videoHeight: 480, readyState: 4, currentTime: 0, play: async () => {}, pause() {}, setAttribute() {} });
  let clock = 0, disposed = 0, last = null; const models = [];
  const ctl = new TrainerController({
    video: v(), camera: new CameraManager({ mediaDevices: { getUserMedia: async () => stream() }, isSecureContext: true }), model: 'full',
    detectorFactory: () => ({ init: async ({ model }) => { models.push(model); }, detect: () => ({ t: 0, lm: null }), dispose() { disposed++; } }),
    onState: s => { last = s; }, now: () => clock, loopDeps: { now: () => clock, schedule: () => () => {}, watch: () => () => {} },
  });
  ctl.selectExercise('squats'); await ctl.enableCamera();
  ctl.addView('ip:side', { video: v() }); await ctl.viewQueue;
  const side = ctl.views.get('ip:side');
  ok(models.join() === 'full,lite' && last.views.length === 1, 'дополнительная камера получает свою лёгкую модель');
  const headOnly = knee => { const f = squatPose(knee); for (let i = 23; i < 33; i++) f.lm[i].v = 0.1; return f; };
  const feed = (mainFn, sideFn, values) => { for (const knee of values) { clock += 1000 / FPS; if (mainFn) ctl.onFrame({ ...mainFn(knee), t: clock }); if (sideFn) ctl.onExtraFrame(side, { ...sideFn(knee), t: clock }); } };
  const stand = n => Array(n).fill(175);
  feed(headOnly, squatPose, stand(FPS * 2));
  ok(ctl.stage === 'running', 'автостарт: основная камера не видит ног, но боковая видит человека целиком');
  feed(headOnly, squatPose, [...stand(FPS), ...cycleValues(170, DEEP), ...cycleValues(170, DEEP)]);
  ok(ctl.session.reps === 2 && last.suspension === null && ctl.session.running, `повторы засчитывает камера, которой видно (${ctl.session.reps})`);
  feed(squatPose, squatPose, [...stand(FPS * 2), ...cycleValues(170, DEEP), ...cycleValues(170, DEEP)]);
  ok(ctl.session.reps === 4, `обе камеры видят одно движение → один повтор (${ctl.session.reps})`);
  feed(squatPose, headOnly, [...stand(FPS), ...cycleValues(170, DEEP)]);
  ok(ctl.session.reps === 5 && last.views[0].kind === 'warn' && ctl.session.running, `боковая потеряла человека → считает основная (${ctl.session.reps})`);
  feed(headOnly, headOnly, stand(FPS));
  const elapsed = ctl.session.elapsedMs; feed(headOnly, headOnly, stand(FPS));
  ok(last.suspension && ctl.session.state === 'paused' && ctl.session.elapsedMs === elapsed, 'никто не видит человека → таймер на паузе');
  feed(headOnly, squatPose, stand(FPS * 2));
  ok(ctl.session.running && last.suspension === null, 'человека снова видит одна камера → тренировка продолжается');
  ctl.pause(); const paused = ctl.session.reps; feed(squatPose, squatPose, cycleValues(170, DEEP));
  ok(ctl.session.reps === paused, 'на паузе не считает ни одна камера');
  ctl.resume(); ctl.reset(); ok(ctl.session.reps === 0 && ctl.fusion.reps === 0, 'сброс обнуляет общий счёт');
  ctl.removeView('ip:side'); ok(disposed === 1 && ctl.views.size === 0 && !side.loop.running, 'закрытое окно освобождает модель и цикл');
  ctl.addView('ip:late', { video: v() }); ctl.dispose(); await ctl.viewQueue;
  ok(disposed === 2, 'камера, закрытая во время загрузки, не оставляет модель в памяти');
}

{ // фоновое распознавание дополнительных камер
  const video = { readyState: 4, videoWidth: 640, videoHeight: 480, currentTime: 0 };
  let now = 0, tick = null, calls = 0, answer = null, fatal = null; const got = [];
  const loop = new DetectionLoop({ video, minIntervalMs: 66, detect: (v, t) => { calls++; return new Promise((resolve, reject) => { answer = { resolve: () => resolve({ t }), reject }; }); }, onFrame: f => got.push(f.t), onError: e => { fatal = e; } },
    { now: () => now, schedule: (v, cb) => { tick = cb; return () => {}; }, watch: () => () => {} });
  const next = () => { now += 100; video.currentTime = now; tick(null); };
  loop.start(); next(); next(); next();
  ok(calls === 1 && got.length === 0, 'фоновый детектор: новый кадр не берётся, пока не готов прошлый');
  now += 25; answer.resolve(); await loop.pending;
  ok(got.join() === '100' && loop.interval === 66, 'фоновый детектор: кадр сохраняет время съёмки, задержка не снижает частоту');
  for (let i = 0; i < 5; i++) { next(); answer.reject(new Error('x')); await loop.pending; }
  ok(fatal && !loop.running, 'фоновый детектор: пять ошибок подряд останавливают цикл');
  loop.start(); next(); const old = loop.pending; loop.stop(); answer.resolve(); await old;
  ok(got.length === 1, 'фоновый детектор: ответ после остановки отбрасывается');

  const sent = []; let closed = 0, terminated = 0;
  const worker = { postMessage(m) { sent.push(m); queueMicrotask(() => this.onmessage({ data: m.type === 'init' ? { id: m.id } : { id: m.id, result: { landmarks: [], worldLandmarks: [] } } })); }, terminate() { terminated++; } };
  const detector = new WorkerPoseDetector({ createWorker: () => worker, grab: async (v, o) => ({ ...o, close() { closed++; } }) });
  await detector.init({ model: 'lite' });
  const frame = await detector.detect({ videoWidth: 2560, videoHeight: 1440 }, 500);
  ok(sent[1].image.resizeWidth === 640 && sent[1].image.resizeHeight === 360 && frame.t === 500 && frame.lm === null, 'фоновый детектор передаёт уменьшенный кадр');
  detector.dispose(); ok(terminated === 1, 'фоновый поток завершается');
  const dead = { postMessage() { queueMicrotask(() => dead.onerror({ message: 'нет' })); }, terminate() { terminated++; } };
  const broken = new WorkerPoseDetector({ createWorker: () => dead });
  ok(await broken.init().then(() => false, e => e.message === 'Распознавание недоступно') && terminated === 2, 'фоновый поток не запустился → понятная ошибка');
}
{ // дополнительные камеры дают около 7 кадров в секунду: этого должно хватать для счёта
  const make = { squats: [squatPose, 170, DEEP], pushups: [pushupPose, 172, 80] };
  for (const [exercise, [pose, top, bottom]] of Object.entries(make)) {
    for (const fps of [7, 5]) {
      const a = mk(exercise); const values = [...Array(FPS * 2).fill(top)]; for (let i = 0; i < 5; i++) values.push(...cycleValues(top, bottom)); values.push(...Array(FPS).fill(top));
      let due = 0; values.forEach((value, i) => { const t = i * 1000 / FPS; if (t < due) return; due += 1000 / fps; a.update({ ...pose(value), t }); });
      ok(a.reps === 5, `${exercise}: ${fps} кадров/с → 5 повторов (${a.reps})`);
    }
  }
}

// ============== единая 3D-поза по откалиброванным камерам ==============
{
  const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);
  const unit = a => a.map(value => value / Math.hypot(...a));
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const camera = (position, f) => {
    const z = unit([0, 1, 0].map((value, i) => value - position[i])), x = unit(cross(z, [0, 1, 0])), y = cross(z, x), R = [x, y, z];
    return { width: 1920, height: 1080, K: [[f, 0, 960], [0, f, 540], [0, 0, 1]], dist: [-0.12, 0.03, 0.001, 0, 0], R, t: R.map(row => -dot(row, position)) };
  };
  const file = { cameras: { front: camera([0.4, 1.6, 3.2], 1300), left: camera([3, 1.5, 0.9], 1250), right: camera([-2.8, 1.8, 1], 1350) } };
  const cameras = parseCalibration(file);
  // Боковая поза из synth превращается в объёмную: рост около 1,7 м, левая и правая стороны разнесены
  const solid = knee => squatPose(knee).lm.map((p, i) => p.v ? { x: (p.x - 0.45) * 2.2, y: (0.9 - p.y) * 2.2, z: i === 0 ? 0 : i % 2 ? 0.17 : -0.17, v: 0.95 } : null);
  let seed = 7; const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const shoot = (id, knee, t, noise = 3) => {
    const cam = cameras.get(id);
    const lm = solid(knee).map(p => { const q = p && projectPoint(cam, p); return q ? { x: q.x + (random() - 0.5) * 2 * noise / 1920, y: q.y + (random() - 0.5) * 2 * noise / 1080, z: 0, v: 0.95 } : { x: 0.5, y: 0.5, z: 0, v: 0 }; });
    return { t, aspect: 16 / 9, candidates: 1, lm, world: null };
  };
  const observe = (point, ids) => ids.map(id => ({ cam: cameras.get(id), v: 0.9, ...projectPoint(cameras.get(id), point) }));
  const target = { x: 0.3, y: 1.1, z: -0.2 }, off = p => p ? Math.hypot(p.x - target.x, p.y - target.y, p.z - target.z) : Infinity;
  ok(off(triangulate(observe(target, ['front', 'left']))) < 0.001 && off(triangulate(observe(target, ['front', 'left', 'right']))) < 0.001, 'триангуляция: две и три камеры с искажением объектива дают точную точку');
  const wrong = observe(target, ['front', 'left', 'right']); wrong[2].x += 0.2;
  const cleaned = triangulate(wrong);
  ok(off(cleaned) < 0.001 && cleaned.cameras.join() === 'front,left', 'триангуляция: ошибшаяся камера отбрасывается');
  ok(triangulate(observe(target, ['front'])) === null, 'триангуляция: одной камеры мало');
  let refused = 0;
  for (const bad of [{}, { cameras: { a: file.cameras.front } }, { cameras: { a: file.cameras.front, b: { ...file.cameras.left, R: [[1, 0, 0], [0, 2, 0], [0, 0, 1]] } } }]) { try { parseCalibration(bad); } catch { refused++; } }
  ok(refused === 3, 'повреждённая калибровка не принимается');

  // Камеры снимают в разные моменты, а «right» отстаёт на 200 мс
  const cycle = [...Array(FPS).fill(170)]; for (let i = 0; i < 6; i++) cycle.push(...cycleValues(170, DEEP)); cycle.push(...Array(FPS).fill(170));
  const kneeAt = t => cycle[Math.max(0, Math.min(cycle.length - 1, Math.round(t * FPS / 1000)))], end = cycle.length * 1000 / FPS;
  const shots = [['front', 0, 0], ['left', 45, 0], ['right', 90, 200]].flatMap(([id, start, lag]) => Array.from({ length: Math.floor((end - start) / 135) }, (_, i) => ({ id, taken: start + i * 135, t: start + i * 135 + lag }))).sort((a, b) => a.t - b.t);
  const fusion = new PoseFusion(cameras), miss = [], bones = [];
  for (const { id, taken, t } of shots) {
    const pose = fusion.push(id, shoot(id, kneeAt(taken), t));
    if (!pose || t < 8000) continue;
    const truth = solid(kneeAt(pose.t));
    for (const i of [11, 12, 23, 24, 25, 26, 27, 28]) if (pose.points[i]) miss.push(Math.hypot(pose.points[i].x - truth[i].x, pose.points[i].y - truth[i].y, pose.points[i].z - truth[i].z));
    if (pose.cameras.length === 3) bones.push(1);
  }
  miss.sort((a, b) => a - b); const median = miss[miss.length >> 1] * 100;
  const shift = fusion.lag('right') - fusion.lag('front');
  ok(Math.abs(shift - 200) <= 80, `синхронизация: отставание камеры 200 мс найдено по движению (${shift} мс)`);
  ok(median < 3 && bones.length > 50, `3D-поза в движении: медианная ошибка сустава ${median.toFixed(1)} см`);

  // Весь тренер: счёт по 3D и пропажа камер
  const media = () => ({ srcObject: null, videoWidth: 1920, videoHeight: 1080, readyState: 4, currentTime: 0, play: async () => {}, pause() {}, setAttribute() {} });
  let clock = 0, last = null; const peers = [];
  const source = () => { const tracks = [{ readyState: 'live', stop() { this.readyState = 'ended'; }, addEventListener() {} }]; return { getTracks: () => tracks, getVideoTracks: () => tracks }; };
  const openBridge = async (name, { onLost }) => { peers.push(onLost); return { stream: source(), peer: { close() {} } }; };
  const ctl = new TrainerController({
    video: media(), camera: new CameraManager({ mediaDevices: {}, isSecureContext: true, openBridge }), detectorFactory: () => ({ init: async () => {}, detect: () => ({ t: 0, lm: null }), dispose() {} }),
    onState: s => { last = s; }, now: () => clock, loopDeps: { now: () => clock, schedule: () => () => {}, watch: () => () => {} },
  });
  ctl.selectExercise('squats'); ctl.setCalibration(cameras); ctl.camera.deviceId = 'ip:left'; await ctl.enableCamera();
  for (const id of ['ip:front', 'ip:right']) ctl.addView(id, { video: media() });
  await ctl.viewQueue;
  const run = (ids, from, to) => { for (const { id, taken, t } of shots) { if (taken < from || taken >= to || !ids.includes(id)) continue; clock = t; const frame = shoot(id, kneeAt(taken), t); if (ctl.camera.deviceId === 'ip:' + id) ctl.onFrame(frame); else ctl.onExtraFrame(ctl.views.get('ip:' + id), frame); } };
  run(['front', 'left', 'right'], 0, 1000); ctl.autoStart = false; if (ctl.stage === 'preview') await ctl.startWorkout();
  const cycleMs = cycleValues(170, DEEP).length * 1000 / FPS, two = 1000 + 2 * cycleMs, four = 1000 + 4 * cycleMs;
  run(['front', 'left', 'right'], 1000, two);
  ok(ctl.session.reps === 2 && last.pose3d.error !== null && last.views.length === 2, `три камеры и 3D-поза видят одно движение → один счёт (${ctl.session.reps})`);
  run(['front', 'left'], two, four);
  ok(ctl.session.reps === 4 && last.pose3d.cameras.length === 2, `третья камера пропала → 3D по двум, счёт продолжается (${ctl.session.reps})`);
  let replaced = null; ctl.onMainLost = id => { replaced = id; ctl.removeView(id); ctl.switchCamera(id, { lost: true }); return true; };
  peers[0](); await new Promise(resolve => setTimeout(resolve, 0));
  ok(replaced === 'ip:front' && ctl.camera.deviceId === 'ip:front' && ctl.stage === 'running' && ctl.session.reps === 4, 'основная камера пропала → её заменила другая, счёт сохранён');
  run(['front'], four, end);
  ok(ctl.session.reps === 6 && last.pose3d === null, `осталась одна камера → обычный счёт без 3D, ни один повтор не потерян (${ctl.session.reps})`);
  ctl.dispose();
}
{ // приблизительная модель по одной камере и автоматическое переподключение окна
  const world = Array.from({ length: 33 }, (_, i) => ({ x: i / 100, y: i / 40, z: -0.1, v: 0.9 }));
  const pose = singleCameraPose({ t: 5, world });
  ok(pose.error === null && Math.min(...pose.points.filter(Boolean).map(p => p.y)) === 0 && singleCameraPose({ t: 5, world: null }) === null, 'без калибровки 3D-модель строится по одной камере и стоит на полу');
  const element = () => ({ children: [], style: {}, append(...x) { this.children.push(...x); }, remove() {}, addEventListener() {}, play: async () => {} });
  let tries = 0; const opened = [];
  const view = createMultiView({ container: element(), onSelect() {}, onOpen: id => opened.push(id), retryMs: [5], doc: { createElement: element },
    open: async () => { if (++tries < 3) throw new Error('Нет связи.'); return { stream: { getTracks: () => [] }, peer: { close() {} } }; } });
  view.sync([{ deviceId: 'ip:a', name: 'A' }]);
  await new Promise(resolve => setTimeout(resolve, 80));
  ok(tries === 3 && opened.join() === 'ip:a', 'пропавшая камера переподключается сама');
  view.stop();
}

// ---- показ техники: манекен не растягивается, не проваливается в пол, амплитуда упражнения видна ----
{
  const gap = (points, a, b) => Math.hypot(points[LM[a]].x - points[LM[b]].x, points[LM[a]].y - points[LM[b]].y, points[LM[a]].z - points[LM[b]].z);
  for (const [name, demo] of Object.entries(DEMOS)) {
    const steps = Array.from({ length: 21 }, (_, index) => demo.pose(index / 20).points);
    const sides = ['L', 'R'], whole = steps.every(points => points.filter(Boolean).every(({ x, y, z }) => [x, y, z].every(Number.isFinite)));
    const limbs = steps.every(points => sides.every(s => near(gap(points, `${s}_SHOULDER`, `${s}_ELBOW`), .29, .012) && near(gap(points, `${s}_ELBOW`, `${s}_WRIST`), .26, .012) && near(gap(points, `${s}_HIP`, `${s}_KNEE`), .44, .012) && near(gap(points, `${s}_KNEE`, `${s}_ANKLE`), .43, .012)));
    const floor = Math.min(...steps.flat().filter(Boolean).map(({ y }) => y)), range = Math.abs(demoAngle(name, steps[0]) - demoAngle(name, steps.at(-1)));
    ok(whole && limbs, `показ «${name}»: длины рук и ног постоянны на всём движении`);
    const hangs = ['pullups', 'dips'].includes(name);
    ok(floor > -.045 && (hangs ? floor > .2 : floor < .07), `показ «${name}»: ${hangs ? 'ноги не касаются пола' : 'стопы стоят на полу'} (${floor.toFixed(2)} м)`);
    ok(name === 'plank' ? range <= 3 : range >= 20, `показ «${name}»: ${name === 'plank' ? 'корпус неподвижен' : `амплитуда ${range}°`}`);
  }
}

// ---- подходы и отдых ----
{
  let clock = 0;
  const series = new WorkoutSeries({ sets: 3, rest: 60, now: () => clock });
  ok(series.number === 1 && !series.started && series.add({ reps: 10, misses: { depth: 2 } }) && series.resting && series.restLeft === 60 && series.number === 2, 'после первого подхода начинается отдых');
  clock = 49_000; const early = series.tick(); clock = 50_500; const warn = series.tick(), again = series.tick(); clock = 60_000;
  ok(early === null && warn === 'warn' && again === null && series.tick() === 'go' && !series.resting && series.tick() === null, 'за 10 секунд до конца отдыха — одно предупреждение, потом сигнал к подходу');
  ok(series.add({ reps: 12, misses: { depth: 1, bow: 1 } }) && !series.add({ reps: 7 }) && series.total === 29 && series.best.reps === 12 && !series.resting, 'последний подход отдыха не начинает, лучший подход известен');
  const longer = new WorkoutSeries({ sets: 2, rest: 30, now: () => clock }); longer.add({ reps: 1 }); longer.extend(15); const left = longer.restLeft; longer.skip();
  ok(left === 45 && !longer.resting && longer.tick() === null, 'отдых можно продлить и пропустить');
  const misses = explainMisses('squats', mergeMisses(series.results));
  ok(misses.length === 2 && misses[0].count === 3 && /параллел/.test(misses[0].title) && explainMisses('pushups', null).length === 0, 'причины незачёта складываются по подходам, частая — первой');
  ok(within('4', 1, 10, 1) === 4 && within('40', 1, 10, 1) === 1 && within(undefined, 1, 10, 2) === 2 && within('abc', 1, 10, 3) === 3, 'число подходов из ссылки проверяется');
}
{
  const key = 'k', at = h => new Date(2026, 11, 22, h).toISOString();
  const list = [{ id: 3, exercise: 'pushups', reps: 8, set_key: key, set_no: 2, started_at: at(10) }, { id: 2, exercise: 'pushups', reps: 10, set_key: key, set_no: 1, started_at: at(9) }, { id: 1, exercise: 'pushups', reps: 25, started_at: at(8) }];
  const groups = groupSets(list), st = computeStats(list, +new Date(2026, 11, 22, 12));
  ok(groups.length === 2 && groups[0].sets.map(w => w.reps).join() === '10,8' && groups[0].reps === 18 && groups[0].first.id === 2, 'подходы одной тренировки собираются в одну запись по порядку');
  ok(st.total.workouts === 2 && st.week.workouts === 2 && st.byExercise.pushups.workouts === 2 && st.byExercise.pushups.best === 25 && st.total.reps === 43, 'в статистике подходы — одна тренировка, лучший результат — по подходу');
}

// ---- недельный план ----
{
  const monday = +new Date(2026, 11, 21), now = +new Date(2026, 11, 23, 12), day = (shift, hour = 10) => new Date(monday + shift * 86400000 + hour * 3600000).toISOString();
  ok(weekStart(now) === monday && weekStart(+new Date(2026, 11, 27, 23, 59)) === monday && weekStart(+new Date(2026, 11, 28)) === monday + 7 * 86400000, 'неделя плана начинается в понедельник');
  const empty = weekPlan([], now), first = nextInPlan(empty);
  ok(empty.fresh && empty.days.length === 3 && first.number === 1 && first.item.exercise === 'pullups' && first.item.goal === 3 && /sets=4&goal=3&rest=90/.test(first.item.href), 'без истории план начинается с посильной нагрузки');
  const past = [{ exercise: 'pullups', reps: 10, started_at: day(-5) }, { exercise: 'pushups', reps: 40, started_at: day(-4) }, { exercise: 'plank', reps: 92, started_at: day(-4) }, { exercise: 'pushups', reps: 90, started_at: day(-200) }];
  const plan = weekPlan(past, now), goals = plan.days.map(d => d.items.map(item => item.goal));
  ok(goals[0][0] === 6 && goals[0][1] === 24 && goals[1][1] === 20 && goals[1][2] === 55 && goals[2].join() === '11,41,97', `нагрузка — доля лучшего подхода за два месяца, контроль — выше рекорда (${goals.map(g => g.join('/')).join(' ')})`);
  const done = [...Array(4)].map(() => ({ exercise: 'pullups', reps: 6, started_at: day(0) })).concat([...Array(5)].map(() => ({ exercise: 'pushups', reps: 24, started_at: day(0, 11) })), [...Array(2)].map(() => ({ exercise: 'abs', variant: 'situp', reps: 9, started_at: day(1) })), { exercise: 'abs', variant: 'crunch', reps: 9, started_at: day(1) });
  const part = weekPlan([...past, ...done], now), next = nextInPlan(part);
  ok(part.days[0].done === 2 && part.days[1].items[1].done === 1 && next.item.variant === 'situp' && next.item.done === 2 && /variant=situp&sets=1&/.test(next.item.href), 'сделанные подходы засчитываются по порядку, осталось доделать один');
  ok(part.days[0].items[1].goal === 24 && weekPlan([...past, { exercise: 'pushups', reps: 60, started_at: day(0) }], now).days[0].items[1].goal === 24, 'новый рекорд не меняет цель посреди недели');
  const all = plan.days.flatMap(d => d.items.flatMap(item => Array.from({ length: item.sets }, () => ({ exercise: item.exercise, variant: item.variant, reps: item.goal, started_at: day(2, 9) }))));
  const full = weekPlan([...past, ...all], now);
  const home = weekPlan(past, now, { bar: false }).days.map(d => d.items.map(item => item.exercise));
  ok(!home.flat().includes('pullups') && home[0][0] === 'lunges' && home[2][0] === 'squats' && new Set(home[2]).size === 3, 'без перекладины подтягивания заменяются выпадами и приседаниями');
  ok(full.current === -1 && nextInPlan(full) === null && full.trainedToday && full.days.every(d => d.done === d.total), 'выполненная неделя закрывает план');
}

// ---- подход заканчивается сам, камера ждёт следующего ----
{
  let clock = 0; const ended = [];
  const trainer = new TrainerController({ video: {}, camera: { active: true, stop() { this.active = false; } }, now: () => clock, coach: new Coach({ synth: null }) });
  trainer.onSetEnd = at => ended.push(at);
  trainer.selectExercise('squats', { goal: 5 });
  await trainer.startWorkout();
  const feed = (list, step = 1000 / FPS) => { for (const make of list) { clock += step; const frame = make(clock); frame.candidates ??= frame.lm ? 1 : 0; trainer.onFrame(frame); } };
  const squat = cycleValues(170, 68).map(angle => t => frameAt(squatPose, angle, t)), gone = seconds => Array.from({ length: Math.round(seconds * FPS) }, () => t => ({ ...emptyFrame(t), candidates: 0 }));
  feed(gone(12)); ok(!ended.length && trainer.stage === 'running', 'пока нет ни одного повтора, подход сам не заканчивается');
  feed(squat); feed(squat); const reps = trainer.session.reps, leftAt = clock;
  feed(gone(5)); const warned = trainer.idleLeft;
  feed(squat); const back = trainer.idleLeft === null && trainer.stage === 'running' && !ended.length;
  ok(reps === 2 && warned > 3500 && warned < 5600 && back, `вышел на 5 секунд и вернулся → подход продолжается (осталось ${Math.round(warned)} мс)`);
  feed(Array.from({ length: 12 * FPS }, () => t => ({ ...emptyFrame(t), candidates: 2 }))); ok(!ended.length, 'посторонний в кадре подход не заканчивает');
  feed(gone(11)); ok(ended.length === 1, 'ушёл из кадра на 10 секунд → подход закончен');
  const set = trainer.endSet(ended[0]);
  ok(set.reps === trainer.session.reps && set.duration_sec < (clock - 11000) / 1000 && trainer.stage === 'rest' && trainer.camera.active && 'depth' in { depth: 0, ...set.misses }, `после подхода — отдых, камера включена, ожидание в длительность не входит (${set.duration_sec} с из ${Math.round(clock / 1000)})`);
  feed(squat); ok(trainer.session.reps === set.reps && trainer.stage === 'rest', 'во время отдыха повторы не считаются');
  trainer.nextSet(); ok(trainer.stage === 'preview' && trainer.session.reps === 0 && trainer.session.goal === 5, 'после отдыха ждём исходное положение, счёт с нуля');
  await trainer.startWorkout(); feed(squat); trainer.endSet(); trainer.interruptCamera('Вкладка скрыта'); const kept = trainer.stage; trainer.nextSet();
  ok(kept === 'rest' && trainer.stage === 'idle', 'камера выключилась во время отдыха → тренировка не потеряна, для подхода её включают снова');
  void leftAt;
}

console.log(fails ? `\n${fails} FAILED из ${n}` : `\nALL PASSED (${n})`);
process.exit(fails ? 1 : 0);

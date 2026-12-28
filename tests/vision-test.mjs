import assert from 'node:assert/strict';
import { restoreAnatomicalSides, LM } from '../public/js/fitness/pose.js';
import { state } from '../public/js/state.js';
import { loadHistory, saveWorkout } from '../public/js/fitness/storage.js';
import { modelClient } from '../public/js/vision/model-client.js';
import * as faceScanner from '../public/js/vision/face-scanner.js';
import * as media from '../public/js/vision/media.js';
import { movementTracker } from '../public/js/vision/motion.js';
import { closeHash, diffText, markedChoice, perspectiveMap, sensitiveBoxes } from '../public/js/vision/document-analysis.js';

function frame(t, left, right) {
  const lm = Array.from({ length: 33 }, () => ({ x: .5, y: .45, z: 0, v: .99 }));
  [[23,25,27], [24,26,28]].forEach((indices, i) => {
    indices.forEach((n, j) => { lm[n] = { x: [left,right][i][j][0], y: [left,right][i][j][1], z: 0, v: .99 }; });
  });
  return { t, lm, aspect: 1 };
}

const flat = [[.43,.42],[.43,.66],[.43,.90]];
const other = [[.57,.42],[.57,.66],[.57,.90]];
const up = (leg, lift) => leg.map(([x,y]) => [x,y-lift]);
// Скакалка: корпус поднимается волной, стопы — тоже. foot — насколько стопы отрываются, x — смещение в сторону.
{
  const FPS = 25;
  const person = (t, lift, { foot = lift, x = 0, seen = true } = {}) => {
    const lm = Array.from({ length: 33 }, () => ({ x: .5 + x, y: .3 - lift, z: 0, v: seen ? .99 : .1 }));
    for (const [ids, y, up] of [[[11, 12], .32, lift], [[23, 24], .52, lift], [[25, 26], .70, lift], [[27, 28], .88, foot], [[29, 30, 31, 32], .91, foot]]) ids.forEach((id, k) => { lm[id] = { x: .47 + .06 * (k % 2) + x, y: y - up, z: 0, v: seen ? .99 : .1 }; });
    return { t, lm, aspect: 1 };
  };
  const jump = (tracker, from, seconds, rate, height, options = () => ({})) => { let last; for (let i = 0; i < seconds * FPS; i++) { const t = i / FPS, phase = t * rate / 60; last = tracker.update(person(from + t * 1000, height * Math.max(0, Math.sin(Math.PI * 2 * phase)), options(t, phase))); } return last; };
  const skip = movementTracker('rope');
  jump(skip, 0, 1, 60, 0);
  const steady = jump(skip, 1000, 10, 132, .05);
  assert.ok(Math.abs(steady.reps - 22) <= 1 && steady.stats.longest === steady.reps && Math.abs(steady.stats.pace - 132) <= 8, `22 прыжка в ровном темпе: ${steady.reps}, темп ${steady.stats.pace}`);
  jump(skip, 11000, 2, 60, 0);
  const second = jump(skip, 13000, 5, 180, .03);
  assert.ok(Math.abs(second.reps - steady.reps - 15) <= 1 && second.stats.longest === steady.reps, `после остановки начинается новая серия: ${second.reps}`);
  const mixed = movementTracker('rope'); jump(mixed, 0, 5, 120, .07); const faster = jump(mixed, 5000, 5, 190, .03);
  assert.ok(Math.abs(faster.reps - 26) <= 2, `смена высоты и темпа не теряет прыжки: ${faster.reps}`);
  const squatting = movementTracker('rope'), bob = jump(squatting, 0, 8, 120, .05, () => ({ foot: 0 }));
  assert.ok(bob.reps === 0 && /стопы/.test(bob.hint), 'приседания в такт без отрыва стоп — не прыжки');
  assert.equal(jump(movementTracker('rope'), 0, 8, 110, .012).reps, 0, 'покачивание стоя — не прыжки');
  assert.equal(jump(movementTracker('rope'), 0, 6, 110, .05, t => ({ x: t * .25 })).reps, 0, 'человек идёт — не прыжки');
  const blink = movementTracker('rope'), kept = jump(blink, 0, 10, 120, .05, t => ({ seen: !(t > 4 && t < 4.2) }));
  assert.ok(kept.reps >= 18, `сбой распознавания на 0,2 с серию не прерывает: ${kept.reps}`);
}

const lunges = movementTracker('lunges');
const frontLeft = [[.46,.56],[.65,.60],[.65,.88]];
const rearRight = [[.52,.56],[.35,.80],[.22,.88]];
/** Плавно перевести ноги из одного положения в другое и подержать: at(ms) — кадры каждые 50 мс. */
const blend = (a, b, k) => a.map((p, i) => p.map((v, j) => v + k * (b[i][j] - v)));
const lungeSet = (tracker, from, [left, right], { label = item => item } = {}) => {
  let last; const feed = (t, k) => { last = tracker.update(label(frame(from + t, blend(flat, left, k), blend(other, right, k)))); };
  for (let t = 0; t < 400; t += 50) feed(t, 0);
  for (let t = 0; t <= 400; t += 50) feed(400 + t, t / 400);
  for (let t = 50; t <= 400; t += 50) feed(800 + t, 1 - t / 400);
  for (let t = 50; t <= 300; t += 50) feed(1200 + t, 0);
  return last;
};
let counted = lungeSet(lunges, 0, [frontLeft, rearRight]);
assert.deepEqual(counted.stats, { left: 1, right: 0 });
counted = lungeSet(lunges, 1600, [rearRight, frontLeft]);
assert.deepEqual(counted.stats, { left: 1, right: 1 });
counted = lungeSet(lunges, 3200, [[[.46,.475],[.62,.60],[.65,.88]], [[.52,.475],[.36,.70],[.22,.88]]]);
assert.ok(counted.reps === 2 && counted.attempts === 1 && /ниже/.test(counted.hint), 'неглубокий выпад не засчитан, есть подсказка');
counted = lungeSet(lunges, 4800, [[[.43,.60],[.40,.72],[.43,.90]], [[.57,.60],[.60,.72],[.57,.90]]]);
assert.ok(counted.reps === 2 && counted.attempts === 1, 'присед за выпад не считается');

const balance = movementTracker('balance');
for (let t = 0; t <= 2100; t += 100) balance.update(frame(t, up(flat,.14), other));
assert.equal(balance.update(frame(2200, flat, other)).stats.right, 2);
balance.update({ t: 2400, lm: null });
assert.equal(balance.update(frame(4500, up(flat,.14), other)).stats.right, 2);

const changes = diffText('Номер 5\nСрок 2028\nАдрес', 'номер 5\nСрок 2029\nАдрес');
assert.deepEqual(changes.map(x => [x.kind, x.line]), [['removed', 2], ['added', 2]]);
assert.equal(closeHash('00001111','00000111',1), true);
assert.equal(closeHash('00001111','01110111',1), false);
assert.deepEqual(markedChoice([.03,.6,.03,0]), { index: 1, state: 'read' });
assert.equal(markedChoice([.05,.6,.5,0]).state, 'review');
assert.equal(markedChoice([.06,.12,.11,0]).state, 'blank');
const map = perspectiveMap([[.1,.15],[.9,.05],[.8,.9],[.2,.95]]);
assert.ok(Math.abs(map(1,1)[0]-.8)<1e-8 && Math.abs(map(1,1)[1]-.9)<1e-8);
assert.throws(() => perspectiveMap([[0,0],[1,1],[1,0],[0,1]]));
assert.equal(sensitiveBoxes([{ text: 'ИИН 123456789012', bbox: { x0: 20, y0: 30, x1: 100, y1: 60 } },
  { text: 'Обычный заголовок', bbox: { x0: 50, y0: 60, x1: 100, y1: 80 } }], 300,200).length, 1);
assert.equal(typeof faceScanner.assessFaceFrame, 'function');
const face = Array.from({ length: 478 }, () => ({ x: .5, y: .5 }));
Object.assign(face[234], { x: .3 }); Object.assign(face[454], { x: .7 });
Object.assign(face[10], { y: .26 }); Object.assign(face[152], { y: .72 });
const capture = { videoWidth: 960, videoHeight: 720 };
const dark = { drawImage() {}, clearRect() {}, getImageData: () => ({ data: new Uint8Array(24 * 24 * 4) }) };
assert.match(faceScanner.assessFaceFrame(capture, [face, face], 0).framing, /одно лицо/);
assert.match(faceScanner.assessFaceFrame(capture, [face], 0, dark).framing, /свет/);
assert.match(faceScanner.assessFaceFrame(capture, [face], 36).framing, /Повернитесь/);
const partial = face.slice(); partial[61] = null;
assert.match(faceScanner.assessFaceFrame(capture, [partial], 0).framing, /целиком/);
const intervals = [];
assert.equal(typeof media.appendCoverage, 'function', 'video analysis records evaluated and skipped ranges');
media.appendCoverage(intervals, 0, 100, 'assessed');
media.appendCoverage(intervals, 100, 200, 'assessed');
media.appendCoverage(intervals, 150, 300, 'skipped');
media.appendCoverage(intervals, 300, 300, 'assessed');
assert.deepEqual(intervals, [
  { from: 0, to: 200, kind: 'assessed' }, { from: 200, to: 300, kind: 'skipped' },
]);
const video = new EventTarget();
video.load = () => {};
video.removeAttribute = () => { video.src = ''; };
const abort = new AbortController();
const loading = media.prepareVideo(video, new Blob(['synthetic video'], { type: 'video/webm' }), { signal: abort.signal });
abort.abort();
await assert.rejects(loading, error => error.name === 'AbortError');
await assert.rejects(media.prepareVideo(video, new Blob(['not video'], { type: 'image/png' })), /MP4/);
{
  const anatomical = Array.from({length: 33}, (_, index) => ({ index }));
  const recorded = restoreAnatomicalSides({ lm: anatomical, world: anatomical });
  assert.equal(recorded.lm[LM.L_ANKLE], anatomical[LM.R_ANKLE]);
  assert.deepEqual(restoreAnatomicalSides(recorded).lm, anatomical);
  assert.deepEqual(restoreAnatomicalSides(recorded).world, anatomical);
  const tracker = movementTracker('lunges');
  const labelMirrored = item => restoreAnatomicalSides(restoreAnatomicalSides(item));
  assert.deepEqual(lungeSet(tracker, 0, [frontLeft, rearRight], { label: labelMirrored }).stats, { left: 1, right: 0 });
  const hidden = labelMirrored(frame(1600, frontLeft, rearRight));
  for (const id of [LM.L_HIP, LM.R_HIP]) hidden.lm[id].v = 0;
  assert.equal(tracker.update(hidden).status, 'low-visibility');
}
{
  const workers = [];
  const previous = { Worker: globalThis.Worker, OffscreenCanvas: globalThis.OffscreenCanvas, createImageBitmap: globalThis.createImageBitmap };
  globalThis.Worker = class {
    constructor() { workers.push(this); }
    postMessage(job) { this.job = job; }
    terminate() { this.terminated = true; }
  };
  globalThis.OffscreenCanvas = class {};
  globalThis.createImageBitmap = async () => ({ close() {} });
  const client = modelClient('pose');
  try {
    const cancelled = client.run({});
    const rejected = assert.rejects(cancelled, /остановлена/);
    await Promise.resolve();
    client.close();
    const current = client.run({});
    await Promise.resolve();
    workers[0].onmessage({ data: { id: workers[0].job.id, result: 'устаревший кадр' } });
    workers[1].onmessage({ data: { id: workers[1].job.id, result: 'текущий кадр' } });
    await rejected;
    assert.equal(await current, 'текущий кадр');
    assert.equal(workers[0].terminated, true);
  } finally { client.close(); Object.assign(globalThis, previous); }
}
{
  const current = { id: 1, created_at: '2026-01-01' };
  const previous = { fetch: globalThis.fetch, window: globalThis.window, localStorage: globalThis.localStorage };
  globalThis.window = new EventTarget();
  globalThis.localStorage = { getItem: () => null };
  state.me = current;
  state.config.features = ['workout-idempotency-v1'];
  let returnedOwner = current;
  let reads = 0;
  const requests = [];
  globalThis.fetch = async (route, options) => {
    requests.push([route, options.method]);
    if (route === '/api/auth/config') return Response.json({ features: [] });
    if (route === '/api/auth/me') return Response.json({ user: returnedOwner });
    if (route === '/api/workouts?limit=500') {
      reads++;
      return Response.json({ items: [{ id: 42, exercise: 'plank' }] });
    }
    return Response.json({}, { status: 404 });
  };
  try {
    assert.deepEqual(await loadHistory(current.id), [{ id: 42, exercise: 'plank' }]);
    await assert.rejects(saveWorkout(current.id, { exercise: 'plank' }), error => error.status === 503);
    assert(requests.every(([,method]) => method === 'GET'));
    returnedOwner = { ...current, id: 2 };
    await assert.rejects(loadHistory(current.id), error => error.status === 403);
    assert.equal(reads, 1);
  } finally { state.me = null; Object.assign(globalThis, previous); }
}
console.log('ALL PASSED (movement, video ranges, cancellation, scanned pages and privacy masks)');

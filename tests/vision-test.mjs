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
const rope = movementTracker('rope');
rope.update(frame(0, flat, other));
for (const t of [100, 500]) {
  rope.update(frame(t, up(flat, .08), up(other, .08)));
  rope.update(frame(t + 110, flat, other));
}
const jumps = rope.update(frame(620, flat, other));
assert.equal(jumps.reps, 2);
assert.equal(jumps.stats.longest, 2);
assert.equal(jumps.stats.pace, 150);

const lunges = movementTracker('lunges');
const frontLeft = [[.46,.49],[.65,.52],[.65,.80]];
const rearRight = [[.52,.49],[.35,.72],[.22,.80]];
lunges.update(frame(0, flat, other));
lunges.update(frame(150, frontLeft, rearRight));
let counted = lunges.update(frame(380, flat, other));
assert.deepEqual(counted.stats, { left: 1, right: 0 });
lunges.update(frame(650, rearRight, frontLeft));
counted = lunges.update(frame(900, flat, other));
assert.deepEqual(counted.stats, { left: 1, right: 1 });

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
  tracker.update(labelMirrored(frame(0, flat, other)));
  const turned = labelMirrored(frame(100, frontLeft, rearRight));
  turned.lm[LM.L_KNEE].v = 0;
  assert.equal(tracker.update(turned).status, 'low-visibility');
  assert.equal(tracker.update(labelMirrored(frame(200, flat, other))).reps, 0);
  tracker.update(labelMirrored(frame(350, frontLeft, rearRight)));
  assert.deepEqual(tracker.update(labelMirrored(frame(500, flat, other))).stats, { left: 1, right: 0 });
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

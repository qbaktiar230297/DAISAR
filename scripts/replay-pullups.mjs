// Compare manually counted clips with DAISAR's browser detector and pull-up analyzer.
import { readFile, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const publicDir = fileURLToPath(new URL('../public/', import.meta.url));
const origin = 'http://arlan-replay.test';
const modelNames = ['lite', 'full', 'heavy'];
const mediaTypes = new Map([['.mp4', 'video/mp4'], ['.webm', 'video/webm']]);
const types = new Map([['.js', 'text/javascript'], ['.mjs', 'text/javascript'], ['.wasm', 'application/wasm']]);

async function loadManifest(path) {
  const document = JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
  const { models = modelNames, fps = 15, mode = 'standard', pipeline = 'analyzer', includeSignals = false, clips } = document;
  if (!Array.isArray(models) || !models.length || models.some(model => !modelNames.includes(model)) || new Set(models).size !== models.length) {
    throw new Error('Choose distinct models from lite, full and heavy.');
  }
  if (!Number.isFinite(fps) || fps < 5 || fps > 30 || !['standard', 'strict'].includes(mode)) {
    throw new Error('Choose a sampling rate between 5 and 30 FPS and standard or strict mode.');
  }
  if (!['analyzer', 'controller'].includes(pipeline)) throw new Error('Choose analyzer or controller replay.');
  if (typeof includeSignals !== 'boolean') throw new Error('includeSignals must be a boolean.');
  if (!Array.isArray(clips) || !clips.length) throw new Error('At least one annotated clip is required.');
  const seen = new Set();
  const validated = [];
  for (const clip of clips) {
    const { id, video, expected, start = 0, end = null, barY = null, barLine = null } = clip;
    if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,60}$/.test(id) || seen.has(id) || typeof video !== 'string') {
      throw new Error('Each clip needs a unique short ID and a local video path.');
    }
    if (!Number.isSafeInteger(expected) || expected < 0 || !Number.isFinite(start) || start < 0 ||
        (end !== null && (!Number.isFinite(end) || end <= start)) ||
        (barY !== null && (!Number.isFinite(barY) || barY < 0 || barY > 1 || barLine !== null))) {
      throw new Error(`Invalid expected count, interval or bar position for ${id}.`);
    }
    const file = resolve(dirname(path), video);
    const mediaType = mediaTypes.get(extname(file).toLowerCase());
    if (!mediaType || !(await stat(file).catch(() => null))?.isFile()) throw new Error(`Cannot read local MP4 or WebM for ${id}.`);
    seen.add(id);
    validated.push({ id, file, mediaType, expected, start, end, barY, barLine });
  }
  return { models, fps, mode, pipeline, includeSignals, clips: validated };
}

async function replay(page, options) {
  return page.evaluate(async ({ model, mode, fps, start, end, barY, barLine, pipeline, includeSignals }) => {
    const [{ PoseDetector }, { createAnalyzer }] = await Promise.all([
      import('/js/fitness/detector.js'),
      import('/js/fitness/analyzers/index.js'),
    ]);
    const detector = new PoseDetector();
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    document.body.append(video);
    let clock = 0;
    let controller = null;
    const settings = { mode, barY, barLine };
    if (pipeline === 'controller') {
      const { TrainerController } = await import('/js/fitness/controller.js');
      controller = new TrainerController({ video, camera: { active: true }, now: () => clock });
      controller.selectExercise('pullups', settings);
      controller.setSound(false);
      await controller.startWorkout();
    }
    const analyzer = controller?.analyzer || createAnalyzer('pullups', settings);
    if (barLine !== null && !analyzer.barLine) throw new Error('Invalid barLine. Set two separated points within the frame.');

    function mediaEvent(name, startOperation) {
      return new Promise((resolve, reject) => {
        const events = new AbortController();
        const finish = error => {
          clearTimeout(timeout);
          events.abort();
          if (error) reject(error);
          else resolve();
        };
        const timeout = setTimeout(() => finish(new Error(`Timed out waiting for ${name}`)), 10000);
        video.addEventListener(name, () => finish(), { signal: events.signal });
        video.addEventListener('error', () => finish(new Error(video.error?.message || 'Video decoding error')), { signal: events.signal });
        try { startOperation(); } catch (error) { finish(error); }
      });
    }

    let src;
    try {
      const response = await fetch('/clip');
      if (!response.ok) throw new Error('Could not load the local clip.');
      src = URL.createObjectURL(await response.blob());
      await mediaEvent('loadeddata', () => { video.src = src; });
      const stop = Math.min(end ?? video.duration, video.duration);
      if (!Number.isFinite(stop) || start >= stop || (end !== null && end > video.duration + 0.05)) {
        throw new Error('The annotated interval is outside the video.');
      }
      await detector.init({ model, delegate: 'CPU' });
      const changes = [];
      const motion = [];
      const durations = [];
      const signal = { analyzed: 0, onePerson: 0, usablePose: 0, confirmedChin: 0, suspended: 0, maxElbow: null, minElbow: null };
      let previous = '';
      for (let index = 0; start + index / fps < stop; index++) {
        const seconds = start + index / fps;
        if (Math.abs(video.currentTime - seconds) > 0.001) {
          await mediaEvent('seeked', () => { video.currentTime = seconds; });
        }
        const before = performance.now();
        clock = index * 1000 / fps;
        const frame = detector.detect(video, clock);
        durations.push(performance.now() - before);
        controller?.onFrame(frame);
        const result = controller ? controller.lastResult : analyzer.update(frame);
        const suspension = controller?.suspension ?? null;
        const { elbow, gap, chinAbove } = result?.t === clock && frame.lm && !suspension ? result.metrics : {};
        if (includeSignals) {
          motion.push({
            seconds: +seconds.toFixed(3),
            elbow: Number.isFinite(elbow) ? +elbow.toFixed(1) : null,
            gap: Number.isFinite(gap) ? +gap.toFixed(3) : null,
            chinAbove: chinAbove ?? null,
          });
        }
        signal.analyzed++;
        if (frame.candidates === 1) signal.onePerson++;
        if (suspension) signal.suspended++;
        if (frame.lm && Number.isFinite(elbow)) {
          signal.usablePose++;
          signal.minElbow = Math.min(signal.minElbow ?? elbow, elbow);
          signal.maxElbow = Math.max(signal.maxElbow ?? elbow, elbow);
          if (chinAbove === true) signal.confirmedChin++;
        }
        const status = suspension ? 'suspended' : result?.status ?? 'positioning';
        const tracking = suspension ? 'lost' : result?.tracking ?? 'tracking';
        const state = [analyzer.phase, tracking, status, analyzer.reps, analyzer.attempts, suspension].join('/');
        const feedback = result?.t === clock && !suspension ? result.feedback.map(event => event.code) : [];
        if (state !== previous || feedback.length) {
          changes.push({ seconds: +seconds.toFixed(3), phase: analyzer.phase, tracking, status,
            reps: analyzer.reps, attempts: analyzer.attempts, elbow: Number.isFinite(elbow) ? +elbow.toFixed(1) : null,
            gap: Number.isFinite(gap) ? +gap.toFixed(3) : null, chinAbove: chinAbove ?? null, suspension, feedback });
        }
        previous = state;
      }
      durations.sort((a, b) => a - b);
      const percentile = fraction => +durations[Math.ceil(fraction * durations.length) - 1].toFixed(2);
      return {
        model: detector.model, delegate: detector.delegate, count: controller?.session.reps ?? analyzer.reps,
        signals: signal, inferenceMs: { median: percentile(0.5), p95: percentile(0.95) },
        repLog: analyzer.repLog, changes, ...(includeSignals ? { motion } : {}),
      };
    } finally {
      detector.dispose();
      video.remove();
      if (src) URL.revokeObjectURL(src);
    }
  }, options);
}

function aggregate(records, model) {
  const results = records.filter(record => record.requested === model);
  const differences = results.map(record => record.count - record.expected);
  return {
    clips: results.length,
    exact: differences.filter(diff => diff === 0).length,
    meanAbsoluteError: +(differences.reduce((sum, diff) => sum + Math.abs(diff), 0) / results.length).toFixed(3),
    overCount: differences.reduce((sum, diff) => sum + Math.max(0, diff), 0),
    underCount: differences.reduce((sum, diff) => sum + Math.max(0, -diff), 0),
  };
}

const [manifestPath, output] = process.argv.slice(2);
if (!manifestPath || !output) {
  console.error('Usage: node scripts/replay-pullups.mjs manifest.json report.json');
  process.exit(2);
}
const { models, fps, mode, pipeline, includeSignals, clips } = await loadManifest(resolve(manifestPath));
const playwright = process.env.ARLAN_PLAYWRIGHT || require.resolve('playwright', {
  paths: [process.cwd(), fileURLToPath(new URL('../../academy-360/', import.meta.url))],
});
const { chromium } = require(playwright);
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ serviceWorkers: 'block' });
  let current;
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta charset="utf-8">' });
    if (url.pathname === '/clip') return route.fulfill({ path: current.file, contentType: current.mediaType });
    if (!/^\/(?:js\/fitness|vendor\/mediapipe)\/(?:[\w.-]+\/)*[\w.-]+$/.test(url.pathname)) return route.abort();
    const path = resolve(publicDir, url.pathname.slice(1));
    return route.fulfill({ path, contentType: types.get(extname(path)) || 'application/octet-stream' });
  });
  await page.goto(origin + '/');
  const records = [];
  for (const model of models) {
    for (const clip of clips) {
      current = clip;
      const { id, expected, start, end, barY, barLine } = clip;
      const result = await replay(page, { model, mode, fps, start, end, barY, barLine, pipeline, includeSignals });
      records.push({ id, expected, start, end, barY, barLine, requested: model, ...result });
      console.log(`${model} / ${id}: ${result.count} of ${expected} expected`);
    }
  }
  const byModel = Object.fromEntries(models.map(model => [model, aggregate(records, model)]));
  await writeFile(output, JSON.stringify({ fps, mode, pipeline, byModel, records }, null, 2) + '\n', { flag: 'wx' });
} finally {
  await browser.close();
}

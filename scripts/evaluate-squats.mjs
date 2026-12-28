// Проверка счётчика приседаний на размеченных открытых данных. Работает тот же код, что и на сайте.
//   node scripts/evaluate-squats.mjs clips     ПАПКА                    Zenodo 19550070: один файл — один повтор (28 человек)
//   node scripts/evaluate-squats.mjs kinesquat ПАПКА                    Zenodo 25166739: ролики с метками авторов (15 человек)
//   node scripts/evaluate-squats.mjs videos    ПАПКА_СКЕЛЕТОВ МЕТКИ.csv  Mendeley kgbb3yn47p + метки MotionIQ (25 человек);
//                                                                       скелеты готовит scripts/extract-poses.py
// Ни один из этих людей не участвовал в обучении модели (scripts/train-squats.py).
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, basename } from 'node:path';
import { createAnalyzer } from '../public/js/fitness/analyzers/index.js';
import { table, skeleton, print, usage } from './evaluation.mjs';

const files = folder => readdirSync(folder, { withFileTypes: true, recursive: true }).filter(f => f.isFile()).map(f => join(f.parentPath, f.name));

/** Прогоняет кадры через анализатор и возвращает повторы: время нижней точки и решение. */
function watch(frames, mode) {
  const analyzer = createAnalyzer('squats', { mode }), found = [];
  analyzer.onRep = ({ rep, durationMs, verdict }) => { if (durationMs >= analyzer.cfg.minRepMs) found.push({ low: rep.lowT, ok: verdict.ok, angle: verdict.angle, reason: verdict.reason }); };
  for (const frame of frames) analyzer.update(frame);
  // Запись кончилась на подъёме: глубина уже известна
  if (analyzer.rep && analyzer.phase === 'ASCENDING') { const verdict = analyzer.verdict(analyzer.rep); found.push({ low: analyzer.rep.lowT, ok: verdict.ok, angle: verdict.angle, reason: verdict.reason }); }
  return found;
}

const readers = {
  // Файл начинается и кончается стойкой, поэтому крайние прямые кадры придерживаем: человек встал перед камерой и стоит
  clips(folder, _, mode) {
    return files(folder).filter(f => /p\d+_\w+_\d+\.csv$/.test(f)).map(file => {
      const [person, kind] = basename(file).split('_');
      const poses = readFileSync(file, 'utf8').trim().split(/\r?\n/).slice(1).map(line => { const v = line.split(',').map(Number); return Array.from({ length: 33 }, (_, i) => ({ x: v[1 + 4 * i], y: v[2 + 4 * i], z: v[3 + 4 * i], v: v[4 + 4 * i] })); });
      const tall = lm => lm[27].y + lm[28].y - lm[23].y - lm[24].y, third = Math.ceil(poses.length / 3);
      const tallest = (from, to) => { let best = from; for (let i = from; i < to; i++) if (tall(poses[i]) > tall(poses[best])) best = i; return best; };
      const first = tallest(0, third), last = tallest(poses.length - third, poses.length);
      const frames = [...Array(24).fill(poses[first]), ...poses.slice(first, last + 1), ...Array(12).fill(poses[last])].map((lm, i) => ({ t: i * 1000 / 30, aspect: 16 / 9, candidates: 1, lm, world: null }));
      const seen = watch(frames, mode);
      return { id: basename(file, '.csv'), person, kind, good: kind === 'Standard', seen: seen[0] ?? null, extra: Math.max(0, seen.length - 1) };
    });
  },
  kinesquat(folder, _, mode) {
    const data = existsSync(join(folder, 'data')) ? join(folder, 'data') : folder, reps = table(join(data, 'reps.csv'));
    return table(join(data, 'clips.csv')).flatMap(clip => {
      const [width, height] = clip.split === 'self' ? [1080, 1920] : ['i04', 'w01'].includes(clip.clip_id) ? [854, 480] : [1280, 720]; // размеры исходных видео
      const torso = +clip.norm_torso_px, x0 = +clip.norm_origin_x_px, y0 = +clip.norm_origin_y_px;
      const frames = readFileSync(join(data, 'landmarks', `${clip.clip_id}.csv`), 'utf8').trim().split(/\r?\n/).slice(1).map(line => {
        const v = line.split(',');
        const lm = v[1] === '' ? null : Array.from({ length: 33 }, (_, i) => ({ x: (+v[1 + 3 * i] * torso + x0) / width, y: (y0 - +v[2 + 3 * i] * torso) / height, z: 0, v: +v[3 + 3 * i] }));
        return { t: +v[0] * 1000 / 30, aspect: width / height, candidates: lm ? 1 : 0, lm, world: null };
      });
      const seen = watch(frames, mode), ms = frame => +frame * 1000 / 30;
      return reps.filter(r => r.clip_id === clip.clip_id).map(r => {
        const mine = seen.filter(s => s.low >= ms(r.start_frame) - 200 && s.low <= ms(r.end_frame) + 200);
        return { id: `${clip.clip_id}#${r.rep_index}`, person: clip.person_id, kind: r.fault, good: r.label === '1', seen: mine[0] ?? null, extra: Math.max(0, mine.length - 1) };
      });
    });
  },
  // Глубину размечали только сбоку и по диагонали. Метка «dataset» проставлена автоматически всему ролику и бывает неверной
  // (в subject_007_squat_good_diagonal вообще не приседают), поэтому берутся только повторы, размеченные руками.
  // Несколько файлов в наборе — копии друг друга, вторая копия пропускается.
  videos(folder, labels, mode) {
    const copies = new Set(['subject_006_squat_bad_side', 'subject_006_squat_good_side', 'subject_026_squat_bad_side', 'subject_023_squat_good_side', 'subject_003_squat_good_diagonal']);
    const clips = Map.groupBy(table(labels).filter(r => r.tag_source === 'user' && (r.shallow_depth === '0' || r.shallow_depth === '1') && !copies.has(r.clip_id)), r => r.clip_id);
    return [...clips].filter(([id]) => existsSync(join(folder, `${id}.json`))).flatMap(([id, reps]) => {
      const seen = watch(skeleton(join(folder, `${id}.json`)), mode);
      return reps.map(r => {
        const mine = seen.filter(s => s.low >= +r.descent_start_s * 1000 && s.low <= +r.ascent_end_s * 1000 + 100);
        return { id: `${id}#${r.rep_idx}`, person: r.subject_id, kind: `${r.view} ${r.form_tags}`, good: r.shallow_depth === '0', seen: mine[0] ?? null, extra: Math.max(0, mine.length - 1) };
      });
    });
  },
};

const [kind, folder, ...rest] = process.argv.slice(2), mode = rest.includes('--strict') ? 'strict' : 'standard';
if (!readers[kind] || !folder) usage(import.meta.url);
print(readers[kind](folder, rest.find(a => !a.startsWith('--')), mode), rest.includes('--json'));

// Проверка счётчика любого упражнения на открытых видео. Скелеты готовит scripts/extract-poses.py, счётчик — тот же код, что на сайте.
//   node scripts/evaluate-exercise.mjs labels УПРАЖНЕНИЕ ПАПКА_СКЕЛЕТОВ МЕТКИ.csv   засчитан ли каждый размеченный повтор
//   node scripts/evaluate-exercise.mjs counts УПРАЖНЕНИЕ ПАПКА_СКЕЛЕТОВ ПОДХОДЫ.json  число повторов в подходах MM-Fit
// Упражнение: pushups, squats, abs:crunch, abs:situp, pullups, dips. Метки: scripts/labels. Ключи: --strict, --json, --view=side,diagonal (только эти ракурсы).
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createAnalyzer } from '../public/js/fitness/analyzers/index.js';
import { table, skeleton, cycles, match, print, usage } from './evaluation.mjs';

const [kind, exercise = '', folder, list, ...keys] = process.argv.slice(2), [id, variant] = exercise.split(':');
const analyzer = () => createAnalyzer(id, { mode: keys.includes('--strict') ? 'strict' : 'standard', variant });
const SHIFT = 2; // с: границы подходов в MM-Fit отмечены с такой точностью

/**
 * Метки: clip, person, view, t (мс, крайняя точка движения), label: full — полный повтор, partial — неполный, border — спорный,
 * не проверяется, start — исходное положение (тогда короткий ролик достраивается до полных повторов, см. cycles).
 */
function labels() {
  const views = keys.find(key => key.startsWith('--view='))?.slice(7).split(',');
  return [...Map.groupBy(table(list).filter(r => !views || views.includes(r.view)), r => r.clip)].filter(([clip]) => existsSync(join(folder, `${clip}.json`))).flatMap(([clip, rows]) => {
    const frames = skeleton(join(folder, `${clip}.json`)), short = rows.some(r => r.label === 'start');
    return (short ? cycles(frames, rows) : [{ frames, rows: rows.map(row => ({ row, at: +row.t })) }]).flatMap(play => {
      const counter = analyzer(), found = [];
      counter.onRep = ({ rep, verdict, t }) => found.push({ from: rep.startT, low: rep.lowT, to: t, ok: verdict.ok, reason: verdict.reason, angle: verdict.angle, chin: verdict.chin, lift: verdict.lift });
      for (const frame of play.frames) counter.update(frame);
      const mine = match(play.rows.map(r => r.at), found);
      return play.rows.map(({ row }, i) => ({ id: `${clip}@${row.t}${row.cut ? 'cut' : ''}`, person: row.person, kind: row.view, label: row.label, good: row.label === 'full', seen: mine[i] })).filter(r => r.label !== 'border');
    });
  });
}

/** Подходы: [{ id, sets: [[начало с, конец с, повторов]] }]. Повторы вне подходов — ложные. */
function counts() {
  let sets = 0, exact = 0, close = 0, found = 0, total = 0, extra = 0, rest = 0;
  for (const video of JSON.parse(readFileSync(list, 'utf8'))[exercise]) {
    const file = join(folder, `${video.id}.json`); if (!existsSync(file)) continue;
    const counter = analyzer(), times = [], frames = skeleton(file);
    counter.onRep = ({ rep, verdict }) => { if (verdict.ok) times.push(rep.lowT / 1000); };
    for (const frame of frames) counter.update(frame);
    const inside = ([from, to]) => times.filter(t => t >= from - SHIFT && t <= to + SHIFT).length;
    for (const set of video.sets) { const seen = inside(set); sets++; total += set[2]; found += Math.min(seen, set[2]); exact += seen === set[2]; close += Math.abs(seen - set[2]) <= 1; }
    extra += times.length - video.sets.reduce((sum, set) => sum + inside(set), 0);
    rest += frames.at(-1).t / 60000 - video.sets.reduce((sum, [from, to]) => sum + (to - from) / 60, 0);
  }
  console.log(`подходов ${sets}: засчитано ${found} из ${total} повторов (${(100 * found / total).toFixed(1)}%), точный счёт в ${exact}, ошибка не больше одного в ${close}; ложных вне подходов ${extra} за ${rest.toFixed(0)} мин`);
}

if (!folder || !list) usage(import.meta.url);
if (kind === 'labels') print(labels(), keys.includes('--json')); else if (kind === 'counts') counts(); else usage(import.meta.url);

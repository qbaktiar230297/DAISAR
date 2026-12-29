// Общие части проверок точности: чтение таблиц и скелетов, доля верных решений и её разброс по людям.
import { readFileSync } from 'node:fs';
import { toFrame } from '../public/js/fitness/pose.js';

export const table = file => { const [head, ...rows] = readFileSync(file, 'utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/).map(line => line.split(',')); return rows.map(row => Object.fromEntries(head.map((key, i) => [key, row[i]]))); };

/** Скелеты из scripts/extract-poses.py в виде кадров анализатора, тем же путём, что и на сайте. */
export function skeleton(file) {
  const { aspect, frames } = JSON.parse(readFileSync(file, 'utf8'));
  const points = v => Array.from({ length: 33 }, (_, i) => ({ x: v[4 * i], y: v[4 * i + 1], z: v[4 * i + 2], visibility: v[4 * i + 3] }));
  return frames.map(f => {
    const people = f.lm ? [f, ...(f.others ?? [])] : [];
    return toFrame({ landmarks: people.map(p => points(p.lm)), worldLandmarks: people.map(p => p.world && points(p.world)) }, f.t, aspect);
  });
}

/**
 * Короткий ролик начинается и кончается посреди повтора, а счётчику нужны полные. Подход и возврат достраиваются из тех же кадров
 * в обратном порядке. rows — метки ролика; start — моменты исходного положения. Метка с cut — неполный повтор: движение обрывается
 * в этот момент и идёт обратно; cut = 2 — то же, но внутри серии, после двух полных повторов из этого же ролика. Возвращает [{ frames, rows: [{ row, at }] }], at — время метки в достроенной записи.
 */
export function cycles(frames, rows) {
  const times = frames.map(f => f.t), index = t => times.reduce((best, x, i) => Math.abs(x - t) < Math.abs(times[best] - t) ? i : best, 0), step = (times.at(-1) - times[0]) / (times.length - 1);
  const near = i => frames.reduce((best, f, k) => f.lm && (best < 0 || Math.abs(k - i) < Math.abs(best - i)) ? k : best, -1); // стоп-кадр исходного положения должен быть со скелетом
  const starts = rows.filter(r => r.label === 'start').map(r => near(index(r.t))), path = (from, to) => Array.from({ length: Math.abs(to - from) + 1 }, (_, i) => from + Math.sign(to - from) * i);
  const play = (parts, marks) => {
    const order = [...Array(Math.ceil(1200 / step)).fill(parts[0][0]), ...parts.flat(), ...Array(Math.ceil(600 / step)).fill(parts.at(-1).at(-1))], lead = Math.ceil(1200 / step);
    return { frames: order.map((i, k) => ({ ...frames[i], t: k * step })), rows: marks.map(([row, k]) => ({ row, at: (lead + k) * step })) };
  };
  const whole = rows.filter(r => r.label !== 'start' && !r.cut), first = starts[0], last = starts.at(-1), end = frames.length - 1, plays = [];
  if (!starts.length) return plays;
  if (whole.length) plays.push(play([path(first, 0), path(0, end), path(end, last)], whole.map(r => [r, first + 1 + index(r.t)])));
  for (const r of rows.filter(r => r.cut)) {
    const top = index(r.t), before = r.cut === '2' ? [path(first, last), path(last, first)] : [], done = before.flat().length;
    const from = before.length ? first : starts.reduce((best, i) => Math.abs(i - top) < Math.abs(best - top) ? i : best);
    plays.push(play([...before, path(from, top), path(top, from)], [[r, done + Math.abs(top - from)]]));
  }
  return plays;
}

/** Находит для каждой метки повтор счётчика: метка внутри него или не дальше near мс от его крайней точки. Один повтор — одной метке. found — [{ from, low, to }]. */
export function match(marks, found, near = 500) {
  const pairs = marks.flatMap((at, i) => found.flatMap((rep, k) => {
    const d = Math.abs(rep.low - at), inside = at >= rep.from && at <= rep.to;
    return inside || d <= near ? [{ i, k, d: inside ? d : d + 1e6 }] : [];
  })).sort((a, b) => a.d - b.d);
  const result = marks.map(() => null), used = new Set();
  for (const { i, k } of pairs) if (!result[i] && !used.has(k)) { result[i] = found[k]; used.add(k); }
  return result;
}

/** Подсказка — строки с командами из начала самого скрипта. */
export function usage(url) { console.error(readFileSync(new URL(url), 'utf8').split('\n').filter(l => l.startsWith('//')).map(l => l.slice(3)).join('\n')); process.exit(1); }

const percent = (part, whole) => whole ? `${(100 * part / whole).toFixed(1)}%` : '—';
const right = rep => rep.good ? !!rep.seen?.ok : !rep.seen?.ok; // незамеченный правильный повтор — ошибка
const accuracy = reps => reps.filter(right).length / reps.length;

/** Разброс точности, если бы пришли другие люди: пересэмплируем людей, а не отдельные повторы. */
function interval(reps, rounds = 2000) {
  const people = [...Map.groupBy(reps, r => r.person).values()]; let seed = 1; const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const values = Array.from({ length: rounds }, () => accuracy(people.flatMap(() => people[Math.floor(random() * people.length)]))).sort((a, b) => a - b);
  return [values[Math.floor(0.025 * rounds)], values[Math.floor(0.975 * rounds)]].map(v => `${(100 * v).toFixed(0)}`).join('–') + '%';
}

function report(reps) {
  const good = reps.filter(r => r.good), bad = reps.filter(r => !r.good), lines = [];
  lines.push(`повторов ${reps.length}, людей ${new Set(reps.map(r => r.person)).size}: верных решений ${percent(reps.filter(right).length, reps.length)} (95% интервал по людям ${interval(reps)})`);
  lines.push(`  правильные засчитаны: ${good.filter(right).length} из ${good.length} (${percent(good.filter(right).length, good.length)}), не замечено ${good.filter(r => !r.seen).length}`);
  lines.push(`  ошибочные не засчитаны: ${bad.filter(right).length} из ${bad.length} (${percent(bad.filter(right).length, bad.length)})`);
  return lines.join('\n');
}

/** reps: [{ id, person, kind, good, seen: { ok } | null }] */
export function print(reps, json = false) {
  if (json) { console.log(JSON.stringify(reps)); return; }
  console.log(report(reps));
  for (const [name, group] of Map.groupBy(reps, r => r.kind)) console.log(`  ${name}: ${group.filter(right).length} из ${group.length}`);
  const missed = Map.groupBy(reps.filter(r => !right(r)), r => r.person);
  console.log('ошибки по людям:', [...missed].map(([person, group]) => `${person} ${group.length}/${reps.filter(r => r.person === person).length}`).join(', ') || 'нет');
}

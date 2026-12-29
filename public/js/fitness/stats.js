// Статистика тренировок (чистая функция): итоги по упражнениям, активность за 7 и 30 дней, лучшие результаты.
import { EXERCISES as CORE, EXTRA_EXERCISES } from './config.js';
const EXERCISES = { ...CORE, ...EXTRA_EXERCISES };

const DAY = 86400000;
const dayKey = (d) => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
export const stamp = (w) => Date.parse(w.started_at || w.created_at) || 0;

const repLike = (w) => EXERCISES[w.exercise].unit !== 'sec'; // секунды планки в общий счёт повторений не входят

/** Подходы одной тренировки — одна запись: { first, sets: [строки по порядку], reps, best }. Порядок списка сохраняется. */
export function groupSets(list) {
  const groups = new Map();
  for (const w of list) {
    const key = w.set_key ? `${w.exercise}:${w.set_key}` : w;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(w);
  }
  return [...groups.values()].map(sets => {
    sets.sort((a, b) => (a.set_no ?? 1) - (b.set_no ?? 1));
    return { first: sets[0], sets, reps: sets.reduce((sum, w) => sum + w.reps, 0), best: Math.max(...sets.map(w => w.reps)) };
  });
}
const sessions = list => groupSets(list).length; // сколько тренировок, если подходы считать вместе

export function computeStats(items = [], now = Date.now()) {
  const list = items.filter(w => EXERCISES[w.exercise]).slice().sort((a, b) => stamp(b) - stamp(a));
  const byExercise = {};
  for (const id of Object.keys(EXERCISES)) byExercise[id] = { workouts: 0, reps: 0, best: 0, bestAt: null, seconds: 0, last: null };
  for (const w of list) {
    const e = byExercise[w.exercise];
    e.reps += w.reps; e.seconds += w.duration_sec || 0;
    if (w.mode !== 'free' && w.reps > e.best) { e.best = w.reps; e.bestAt = w.started_at || w.created_at; }
    if (!e.last) e.last = w;
  }
  for (const { first } of groupSets(list)) byExercise[first.exercise].workouts++;
  const period = (days) => {
    const from = now - days * DAY; const sub = list.filter(w => stamp(w) >= from);
    const activeDays = new Set(sub.map(w => dayKey(stamp(w))));
    return { workouts: sessions(sub), reps: sub.filter(repLike).reduce((s, w) => s + w.reps, 0), activeDays: activeDays.size, seconds: sub.reduce((s, w) => s + (w.duration_sec || 0), 0) };
  };
  const perDay = [];
  for (let i = 6; i >= 0; i--) { const d = now - i * DAY; const k = dayKey(d); perDay.push({ day: k, reps: list.filter(w => dayKey(stamp(w)) === k && repLike(w)).reduce((s, w) => s + w.reps, 0) }); }
  return { total: { workouts: sessions(list), reps: list.filter(repLike).reduce((s, w) => s + w.reps, 0) }, last: list[0] || null, byExercise, week: period(7), month: period(30), perDay, list };
}

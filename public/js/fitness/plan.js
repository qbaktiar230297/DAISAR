// Недельный план тренировок. Считается прямо из истории: нагрузка — доля лучшего подхода человека, поэтому растёт вместе с ним.
// Три тренировки в неделю с днём отдыха между ними; последняя — контрольный подход на максимум.
import { EXERCISES } from './config.js';
import { stamp } from './stats.js';

const DAY = 86400000;
const FRESH_DAYS = 60; // более старый результат уже не показывает нынешнюю форму
/** С чего начать, когда результатов ещё нет. */
const START = { pullups: 3, pushups: 10, squats: 15, abs: 10, plank: 30, lunges: 10 };
const CAP = { pullups: 30, pushups: 100, squats: 100, abs: 100, plank: 300, lunges: 100 };

const WEEK = [
  { title: 'Сила', rest: 90, items: [{ exercise: 'pullups', sets: 4, part: 0.6 }, { exercise: 'pushups', sets: 4, part: 0.6 }, { exercise: 'abs', variant: 'situp', sets: 3, part: 0.6 }] },
  { title: 'Выносливость', rest: 60, items: [{ exercise: 'squats', sets: 4, part: 0.6 }, { exercise: 'pushups', sets: 3, part: 0.5 }, { exercise: 'plank', sets: 3, part: 0.6 }] },
  { title: 'Контроль', rest: 120, items: [{ exercise: 'pullups', sets: 1, test: true }, { exercise: 'pushups', sets: 1, test: true }, { exercise: 'plank', sets: 1, test: true }] },
];

/** Без перекладины: вместо подтягиваний — выпады, в контрольный день — приседания. */
const withoutBar = item => (item.exercise !== 'pullups' ? item : { ...item, exercise: item.test ? 'squats' : 'lunges' });

/** Полночь понедельника той недели, в которую попадает момент now. */
export function weekStart(now) {
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  day.setDate(day.getDate() - (day.getDay() + 6) % 7);
  return +day;
}

const kind = item => (item.exercise === 'abs' ? `abs:${item.variant ?? 'crunch'}` : item.exercise);

/** Лучший подход человека за последние два месяца. */
function recentBest(history, item, now) {
  return history.filter(w => w.mode !== 'free' && kind(w) === kind(item) && now - stamp(w) <= FRESH_DAYS * DAY).reduce((best, w) => Math.max(best, w.reps), 0);
}

function target(item, best) {
  const seconds = EXERCISES[item.exercise].unit === 'sec', cap = CAP[item.exercise];
  if (!best) return START[item.exercise];
  if (item.test) return Math.min(cap, best + (seconds ? 5 : 1)); // побить свой результат
  const goal = Math.max(1, Math.round(best * item.part));
  return Math.min(cap, seconds ? Math.max(10, Math.round(goal / 5) * 5) : goal);
}

/**
 * План на неделю: { days: [{ title, rest, items, done, total }], current, trainedToday, fresh }.
 * Подходы недели засчитываются по порядку, поэтому заниматься можно в любые дни.
 */
export function weekPlan(history = [], now = Date.now(), { bar = true } = {}) {
  const from = weekStart(now), known = history.filter(w => EXERCISES[w.exercise]);
  const week = known.filter(w => stamp(w) >= from && stamp(w) <= now + DAY && w.reps > 0);
  const pool = {};
  for (const w of week) pool[kind(w)] = (pool[kind(w)] ?? 0) + 1;
  const earlier = known.filter(w => stamp(w) < from); // цель недели не меняется посреди недели
  const days = WEEK.map(day => {
    const items = day.items.map(item => (bar ? item : withoutBar(item))).map(item => {
      const best = recentBest(earlier, item, now) || recentBest(known, item, now), goal = target(item, best);
      const done = Math.min(item.sets, pool[kind(item)] ?? 0);
      pool[kind(item)] = (pool[kind(item)] ?? 0) - done;
      const left = item.sets - done, query = new URLSearchParams({ ...(item.variant && { variant: item.variant }), sets: String(left || item.sets), goal: String(goal), rest: String(day.rest) });
      return { ...item, goal, done, rest: day.rest, href: `#/fitness/${item.exercise}?${query}` };
    });
    return { title: day.title, rest: day.rest, items, done: items.filter(item => item.done >= item.sets).length, total: items.length };
  });
  const current = days.findIndex(day => day.done < day.total), today = new Date(now).toDateString();
  return { days, current, fresh: !known.length, trainedToday: week.some(w => new Date(stamp(w)).toDateString() === today) };
}

/** Следующее упражнение плана или null, если неделя выполнена. */
export function nextInPlan(plan) {
  const day = plan.days[plan.current];
  return day ? { day, number: plan.current + 1, item: day.items.find(item => item.done < item.sets) } : null;
}

// Тренировка из нескольких подходов: итог каждого и отдых между ними. Отдых считается по часам, а не по кадрам,
// поэтому он идёт и тогда, когда камера выключена или вкладка в фоне.
export const SET_PRESETS = [1, 2, 3, 4, 5];
export const REST_PRESETS = [30, 60, 90, 120, 180];
const WARN_AT = 10; // за сколько секунд до конца отдыха предупредить

/** Число из ссылки или настроек: только из допустимых границ. */
export const within = (value, low, high, fallback) => { const n = Math.round(Number(value)); return Number.isFinite(n) && n >= low && n <= high ? n : fallback; };

export class WorkoutSeries {
  constructor({ sets = 1, rest = 60, now = () => Date.now() } = {}) {
    Object.assign(this, { sets, rest, now });
    this.reset();
  }
  reset() { this.results = []; this.restUntil = null; this.warned = false; }

  /** Номер подхода, который идёт или начнётся следующим. */
  get number() { return Math.min(this.results.length + 1, this.sets); }
  get started() { return this.results.length > 0; }
  get resting() { return this.restUntil !== null; }
  get restLeft() { return this.resting ? Math.max(0, Math.ceil((this.restUntil - this.now()) / 1000)) : 0; }
  get total() { return this.results.reduce((sum, set) => sum + set.reps, 0); }
  get best() { return this.results.reduce((best, set) => (set.reps > (best?.reps ?? -1) ? set : best), null); }

  /** Подход закончен. true — впереди отдых и следующий подход, false — тренировка выполнена. */
  add(summary) {
    this.results.push(summary);
    this.restUntil = null;
    if (this.results.length >= this.sets) return false;
    this.restUntil = this.now() + this.rest * 1000;
    this.warned = false;
    return true;
  }
  extend(seconds) { if (this.resting) { this.restUntil += seconds * 1000; this.warned = this.restLeft <= WARN_AT; } }
  skip() { this.restUntil = null; }

  /** Вызывается несколько раз в секунду. 'warn' — скоро следующий подход, 'go' — отдых закончился. */
  tick() {
    if (!this.resting) return null;
    if (this.restLeft <= 0) { this.restUntil = null; return 'go'; }
    if (this.warned || this.restLeft > WARN_AT || this.rest <= WARN_AT * 1.5) return null;
    this.warned = true;
    return 'warn';
  }
}

/** Что было не так в незасчитанных повторах: название ошибки и совет. Ключи — причины из анализаторов упражнений. */
const COMMON = {
  depth: ['Неглубокое движение', 'Опускайтесь ниже, без спешки.'],
  sway: ['Раскачивание корпуса', 'Зафиксируйте корпус перед каждым повтором.'],
  slow: ['Слишком долгая пауза внизу', 'Возвращайтесь в исходное положение без остановки.'],
  height: ['Подбородок ниже перекладины', 'Тянитесь, пока подбородок не окажется над перекладиной.'],
  'head-missing': ['Голова вышла из кадра', 'Поднимите камеру или отойдите, чтобы вверху была видна голова.'],
  'bar-coverage': ['Не видно кистей', 'Поставьте камеру так, чтобы кисти на перекладине были в кадре.'],
  range: ['Малая амплитуда', 'Поднимайте корпус выше, плечи отрывайте от пола полностью.'],
  bow: ['Наклон вместо приседа', 'Сгибайте колени и держите спину ровнее.'],
  broken: ['Корпус ушёл с прямой линии', 'Держите таз на одной линии с плечами и стопами.'],
};
const OWN = {
  squats: { depth: ['Присед выше параллели', 'Опускайте таз до уровня коленей.'] },
  pushups: { depth: ['Неглубокое отжимание', 'Опускайте плечи до уровня локтей.'] },
  dips: { depth: ['Неполное опускание', 'Опускайтесь, пока плечи не станут почти параллельны полу.'] },
};

/** Причины по убыванию: [{ title, advice, count }]. */
export function explainMisses(exercise, misses) {
  return Object.entries(misses ?? {}).map(([code, count]) => {
    const [title, advice] = OWN[exercise]?.[code] ?? COMMON[code] ?? ['Неполный повтор', 'Выполняйте движение с полной амплитудой.'];
    return { title, advice, count };
  }).sort((a, b) => b.count - a.count);
}

export const mergeMisses = sets => sets.reduce((sum, set) => { for (const [code, count] of Object.entries(set.misses ?? {})) sum[code] = (sum[code] ?? 0) + count; return sum; }, {});

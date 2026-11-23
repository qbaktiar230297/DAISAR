// Настройки упражнений AI-тренера. Все пороги — именованные параметры; стартовые значения приблизительные,
// их нужно откалибровать на реальных людях (см. чек-лист в docs/AI_FITNESS.md). Режимы: STANDARD и STRICT.

/** Общие параметры отслеживания. */
export const TRACKING = {
  minVisibility: 0.5,        // ниже — сустав считается «не виден»
  cycleInvalidateMs: 500,    // потеря ключевых суставов дольше этого — текущее повторение аннулируется
  relockMs: 700,             // после возврата в кадр нужно устойчиво показать стартовую позу
  startHoldMs: 450,          // удержание стартовой позы для «взведения» счётчика
  smoothing: { minCutoff: 1.2, beta: 8, maxJump: 0.28 },
  maxFrameGapMs: 1500,       // больший перерыв между кадрами = потеря слежения
};

const SIDE_VIEW = 'Боковой ракурс или под небольшим углом';

export const EXERCISES = {
  plank: {
    id: 'plank', title: 'Планка', en: 'Plank', icon: 'timer', normId: 'plank', unit: 'sec', unitLabel: 'с', goalPresets: [20, 30, 45, 60, 90, 120, 180],
    short: 'Упор лёжа: корпус ровной линией. Камера считает секунды удержания.',
    camera: `${SIDE_VIEW}, камера на уровне пола, тело от плеч до лодыжек в кадре.`,
    need: ['body'], needText: 'плечи, таз и лодыжки',
    base: {
      plankMinInclination: 55,                    // наклон всего тела от вертикали: упор лёжа — почти горизонталь
      bodyLineMin: 160, maxDeviation: 0.08,       // линия плечо–таз–лодыжка: угол в тазу и отклонение таза (в долях длины тела)
      graceMs: 1500,                              // допуск на нарушение положения до завершения попытки
    },
    modes: { standard: {}, strict: { bodyLineMin: 166, maxDeviation: 0.055, graceMs: 700 } },
    calibLimits: {},
  },
  pushups: {
    id: 'pushups', title: 'Отжимания', en: 'Push-ups', icon: 'dumbbell', normId: 'pushups',
    short: 'Упор лёжа: корпус прямой, грудь к полу.',
    camera: `${SIDE_VIEW}, камера на уровне пола, тело целиком в кадре.`,
    need: ['arms', 'legs'], needText: 'плечи, локти, кисти, таз и лодыжки',
    base: {
      requiredHold: 'plank',
      topElbow: 158, topElbowExit: 148,           // разгибание: вход в TOP / выход из него (гистерезис)
      bottomElbow: 98, bottomElbowExit: 112,      // сгибание: вход в BOTTOM / выход из него
      minRangeDeg: 55,                            // минимальная амплитуда локтя за повторение
      minBottomMs: 60, minRepMs: 700, maxRepMs: 15000,
      plankMinInclination: 55,                    // наклон торса от вертикали: упор лёжа — почти горизонталь
      bodyLineMin: 158, sagDeviation: 0.07, pikeDeviation: 0.09, bodyWarnMs: 350,
      scaleTooCloseTorso: 0.62,                   // торс занимает слишком большую часть кадра → «отойди»
    },
    modes: { standard: {}, strict: { topElbow: 164, topElbowExit: 154, bottomElbow: 90, bottomElbowExit: 104, minRangeDeg: 70, minBottomMs: 120, bodyLineMin: 164, sagDeviation: 0.05, pikeDeviation: 0.07 } },
    calibLimits: { bottom: [80, 115], top: [150, 172] },
  },
  squats: {
    id: 'squats', title: 'Приседания', en: 'Squats', icon: 'footprints', normId: null,
    short: 'Стоя, ноги на ширине плеч, присед до параллели бёдер.',
    camera: `${SIDE_VIEW} (сбоку или три четверти), ноги целиком в кадре.`,
    need: ['legs', 'torso'], needText: 'плечи, таз, колени и лодыжки',
    base: {
      standKnee: 160, standKneeExit: 150, standHip: 150,
      bottomKnee: 108, bottomKneeExit: 124, parallelDepth: 0.0,   // parallelDepth: (y таза − y колена)/длина бедра ≥ 0 → бедро ниже параллели
      looseBottomKnee: 120, minDropLeg: 0.18,                       // опускание таза ≥ доли длины ноги относительно стойки
      minBottomMs: 60, minRepMs: 800, maxRepMs: 15000, trunkMaxLean: 62, minRangeDeg: 50,
    },
    modes: { standard: {}, strict: { bottomKnee: 95, bottomKneeExit: 112, looseBottomKnee: 105, minDropLeg: 0.26, minBottomMs: 120, trunkMaxLean: 55 } },
    calibLimits: { bottom: [85, 125], top: [155, 175] },
  },
  pullups: {
    id: 'pullups', title: 'Подтягивания', en: 'Pull-ups', icon: 'activity', normId: 'pullups',
    short: 'Вис на перекладине, подбородок выше перекладины.',
    camera: 'Спереди под небольшим углом; руки, плечи, голова и бёдра в кадре. Для точности можно отметить перекладину.',
    need: ['arms', 'torso', 'head'], needText: 'кисти, локти, плечи, голову и таз',
    base: {
      hangElbow: 152, hangElbowExit: 140,                  // вис: руки почти прямые
      topElbow: 92, topElbowExit: 104,                      // верх: локти согнуты
      hangGapMin: 0.62,                                     // (y плеч − y кистей)/торс: в висе плечи заметно ниже кистей
      topGapMax: 0.50,                                      // наверху плечи близко к уровню кистей
      chinTol: 0.12,                                        // подбородок не ниже линии хвата больше чем на долю торса
      swayMax: 0.30, swayWindowMs: 1500,                    // размах раскачивания таза по горизонтали (в долях торса)
      swayBlocksCount: false,
      minRangeDeg: 55, minTopMs: 60, minRepMs: 900, maxRepMs: 20000, wristsMustBeAbove: true,
    },
    modes: { standard: {}, strict: { hangElbow: 160, hangElbowExit: 148, topElbow: 80, topElbowExit: 92, topGapMax: 0.40, chinTol: 0.0, swayMax: 0.20, swayBlocksCount: true, minRangeDeg: 70, minTopMs: 120 } },
    calibLimits: { bottom: [60, 100], top: [150, 170] },
  },
  dips: {
    id: 'dips', title: 'Брусья', en: 'Parallel bar dips', icon: 'users', normId: null,
    short: 'Упор на брусьях: опуститься до сгибания локтей и подняться.',
    camera: `${SIDE_VIEW}; тело от кистей до таза в кадре.`,
    need: ['arms', 'torso', 'knees'], needText: 'плечи, локти, кисти, таз и колени',
    base: {
      topElbow: 158, topElbowExit: 146, bottomElbow: 104, bottomElbowExit: 118,
      supportGapMin: 0.62,                                  // в упоре плечи заметно выше кистей: (y кистей − y плеч)/торс
      bottomGapMax: 0.52, minDropTorso: 0.22,               // опускание плеч относительно верхней точки (доли торса)
      torsoMaxInclination: 50,                              // корпус близок к вертикали (иначе это не брусья, а отжимания)
      swayMax: 0.30, minRangeDeg: 50, minBottomMs: 60, minRepMs: 800, maxRepMs: 15000,
    },
    modes: { standard: {}, strict: { topElbow: 164, topElbowExit: 152, bottomElbow: 94, bottomElbowExit: 106, minRangeDeg: 65, minDropTorso: 0.30, swayMax: 0.20, minBottomMs: 120 } },
    calibLimits: { bottom: [75, 112], top: [150, 172] },
  },
  abs: {
    id: 'abs', title: 'Пресс', en: 'Abs', icon: 'flame', normId: null,
    short: 'Скручивания или подъёмы корпуса из положения лёжа.',
    camera: 'Строго сбоку; плечи, таз и колени в кадре, камера на уровне пола.',
    need: ['torso', 'knees'], needText: 'плечи, таз, колени и лодыжки',
    variants: { crunch: 'Скручивания', situp: 'Подъёмы корпуса' },
    base: {
      lyingMaxElevation: 28,                                // в исходном положении торс близок к горизонтали
      minRepMs: 700, maxRepMs: 15000, restHoldMs: 60, topHoldMs: 40,
      crunch: { liftEnter: 11, liftTop: 20, liftExit: 15, liftRest: 6 },       // подъём плеч над исходным положением, градусы
      situp: { liftEnter: 25, liftTop: 52, liftExit: 40, liftRest: 10, hipFlexMax: 100 },
      headOnlyShoulderMax: 5,                                // подъём только головы: плечи сдвинулись меньше, чем на столько градусов
    },
    modes: {
      standard: {},
      strict: { crunch: { liftEnter: 14, liftTop: 25, liftExit: 19, liftRest: 5 }, situp: { liftEnter: 30, liftTop: 62, liftExit: 48, liftRest: 8, hipFlexMax: 88 }, restHoldMs: 100, topHoldMs: 70 },
    },
    calibLimits: {},
  },
};

export const EXTRA_EXERCISES = {
  rope: { title: 'Скакалка', icon: 'activity' },
  lunges: { title: 'Выпады', icon: 'footprints' },
  balance: { title: 'Равновесие', icon: 'timer', unit: 'sec' },
};
export const MODES = { standard: 'Стандартный', strict: 'Строгий' };
export const GOAL_PRESETS = [5, 10, 15, 20, 30, 50, 100];

/** Итоговая конфигурация упражнения для режима: base + overrides режима (глубокое слияние одного уровня вложенности). */
export function resolveConfig(exId, mode = 'standard', overrides = {}) {
  const def = EXERCISES[exId];
  if (!def) throw new Error(`Неизвестное упражнение: ${exId}`);
  const merge = (a, b) => {
    const out = { ...a };
    for (const [k, v] of Object.entries(b || {})) out[k] = v && typeof v === 'object' && !Array.isArray(v) && a[k] && typeof a[k] === 'object' ? { ...a[k], ...v } : v;
    return out;
  };
  return merge(merge(def.base, def.modes[mode] || {}), overrides);
}

// Настройки упражнений AI-тренера. Все пороги — именованные параметры; стартовые значения приблизительные,
// их нужно откалибровать на реальных людях (см. чек-лист в docs/AI_FITNESS.md). Режимы: STANDARD и STRICT.

/** Общие параметры отслеживания. */
export const TRACKING = {
  minVisibility: 0.5,        // ниже — сустав считается «не виден»
  cycleInvalidateMs: 500,    // потеря ключевых суставов дольше этого — текущее повторение аннулируется
  relockMs: 300,             // после возвращения в кадр нужные суставы должны быть видны устойчиво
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
      sagMax: 0.02, pikeMax: 0.15,                // таз ниже и выше линии плечо–лодыжка, в долях длины тела. У ровной планки MediaPipe ставит таз на 0.04–0.09 выше линии
      graceMs: 1500,                              // допуск на нарушение положения до завершения попытки
    },
    modes: { standard: {}, strict: { sagMax: 0.005, pikeMax: 0.125, graceMs: 700 } },
    calibLimits: {},
  },
  pushups: {
    id: 'pushups', title: 'Отжимания', en: 'Push-ups', icon: 'dumbbell', normId: 'pushups',
    short: 'Упор лёжа: корпус прямой, грудь к полу.',
    camera: 'Сбоку, по диагонали или лицом к камере; камера у пола, руки и плечи целиком в кадре.',
    need: ['arms', 'legs'], needText: 'плечи, локти, кисти, таз и лодыжки',
    needFacing: ['arms', 'torso'],                // лицом к камере ноги скрыты за телом
    base: {
      topElbow: 130, topElbowExit: 120, startMs: 150,    // упор перед первым повтором; прямую руку MediaPipe часто видит согнутой до 130°
      startDrop: 0.10, minDrop: 0.15,             // начало повтора и наименьшее движение: доля высоты плеч над кистями
      returnPart: 0.85, bouncePart: 0.6,          // какую часть высоты вернуть, чтобы повтор закончился
      extremeMs: 120, lostMs: 200,                // нижняя точка держится хотя бы столько, иначе это сбойный кадр; у пола человек часто теряется из вида — он внизу
      handShift: 0.60, awayMs: 400,               // кисть дальше от своего места — ошибка распознавания или руки переставили
      depth: null,                                // личная глубина после калибровки; общая — в pushup-model.js
      minRepMs: 450, maxRepMs: 15000,
      maxFeetDrop: 0.5, maxHipDrop: 0.6,          // стопы и таз ниже кистей и плеч больше чем на такую долю руки — человек стоит или сидит
      plankMinInclination: 55,                    // линия плечо–лодыжка от вертикали: положение корпуса видно только сбоку
      bodyLineMin: 158, sagDeviation: 0.07, pikeDeviation: 0.09, bodyWarnMs: 350,
    },
    modes: { standard: {}, strict: { returnPart: 0.92, bouncePart: 0.85, bodyLineMin: 164, sagDeviation: 0.05, pikeDeviation: 0.07 } },
    calibLimits: {},
  },
  squats: {
    id: 'squats', title: 'Приседания', en: 'Squats', icon: 'footprints', normId: null,
    short: 'Стоя, ноги на ширине плеч, присед до параллели бёдер.',
    camera: `${SIDE_VIEW} (сбоку или три четверти), ноги целиком в кадре.`,
    need: ['legs', 'torso'], needText: 'плечи, таз, колени и лодыжки',
    base: {
      standKnee: 148, standKneeExit: 138, standHip: 140, standHoldMs: 150, // стойка перед первым повтором; в быстрой серии она длится доли секунды
      startDrop: 0.07, startBend: 22,                                // начало приседа: таз опустился на долю высоты ноги или колено согнулось
      minDrop: 0.10, minBend: 30, minThigh: 0.8,                     // меньше — это не приседание, а покачивание
      returnPart: 0.85, bouncePart: 0.7,                             // какую часть высоты вернуть, чтобы повтор закончился
      depth: null,                                                   // личная глубина после калибровки; общая — в squat-model.js
      minRepMs: 500, maxRepMs: 15000, trunkMaxLean: 62, minRangeDeg: 50,
    },
    modes: { standard: {}, strict: { returnPart: 0.92, bouncePart: 0.85, trunkMaxLean: 55 } },
    calibLimits: { top: [140, 175] },
  },
  pullups: {
    id: 'pullups', title: 'Подтягивания', en: 'Pull-ups', icon: 'activity', normId: 'pullups',
    short: 'Вис на перекладине, подбородок выше перекладины.',
    camera: 'Спереди под небольшим углом; руки, плечи, голова и бёдра в кадре. Для точности можно отметить перекладину.',
    need: ['arms', 'torso', 'head'], needText: 'кисти, локти, плечи, голову и таз',
    base: {
      hangElbow: 140, hangElbowExit: 125, startMs: 250,     // вис перед первым повтором; прямую руку MediaPipe часто видит согнутой до 140°
      hangGapMin: 0.62,                                     // (y плеч − y кистей)/торс: в висе плечи заметно ниже кистей
      startDrop: 0.12, minDrop: 0.20,                       // начало повтора и наименьшее движение: доля высоты виса
      returnPart: 0.75, bouncePart: 0.70,                   // какую часть высоты вернуть, чтобы повтор закончился
      chin: -0.06,                                          // верх: рот выше линии кистей на такую долю виса — подбородок у перекладины
      ownChin: null,                                        // личная верхняя точка после калибровки
      extremeMs: 120,                                       // верх держится хотя бы столько, иначе это сбойный кадр
      handShift: 0.60, awayMs: 400, handsLostMs: 1500,      // кисть дальше от своего места — хват отпущен или ошибка распознавания
      swayMax: 0.32, swayWindowMs: 1500, swayBlocksCount: false, // размах наклона корпуса, в длинах торса: спокойно — до 0.27, рывками — от 0.34
      minRepMs: 450, maxRepMs: 20000,
    },
    modes: { standard: {}, strict: { hangElbow: 150, returnPart: 0.85, bouncePart: 0.88, chin: -0.12, swayBlocksCount: true } },
    calibLimits: {},
  },
  dips: {
    id: 'dips', title: 'Брусья', en: 'Parallel bar dips', icon: 'users', normId: null,
    short: 'Упор на брусьях: опуститься до сгибания локтей и подняться.',
    camera: `${SIDE_VIEW}; тело от кистей до таза в кадре.`,
    need: ['arms', 'torso', 'knees'], needText: 'плечи, локти, кисти, таз и колени',
    base: {
      topElbow: 142, topElbowLoose: 130, startMs: 250,      // упор: руки прямые. На фотографиях MediaPipe видит прямую руку согнутой до 146–152°
      supportGapMin: 0.62,                                  // в упоре плечи заметно выше кистей: (y кистей − y плеч)/торс
      torsoMaxInclination: 50,                              // корпус близок к вертикали (иначе это не брусья, а отжимания)
      startDrop: 0.10, minDrop: 0.15,                       // начало повтора и наименьшее движение: доля высоты упора
      returnPart: 0.80, bouncePart: 0.70,                   // какую часть высоты вернуть, чтобы повтор закончился
      depth: 20, ownDepth: null,                            // внизу плечевая кость не выше этого угла к полу, почти как в отжиманиях; ownDepth — после калибровки
      extremeMs: 100, handShift: 0.50, awayMs: 400,         // кисть дальше от своего места — рука снята с бруса или ошибка распознавания
      swayMax: 0.30, minRepMs: 500, maxRepMs: 15000,
    },
    modes: { standard: {}, strict: { topElbow: 148, returnPart: 0.90, bouncePart: 0.85, depth: 12, swayMax: 0.20 } },
    calibLimits: {},
  },
  abs: {
    id: 'abs', title: 'Пресс', en: 'Abs', icon: 'flame', normId: null,
    short: 'Скручивания или подъёмы корпуса из положения лёжа.',
    camera: 'Строго сбоку; плечи, таз и колени в кадре, камера на уровне пола.',
    need: ['torso', 'knees'], needText: 'плечи, таз, колени и лодыжки',
    variants: { crunch: 'Скручивания', situp: 'Подъёмы корпуса' },
    base: {
      lyingMax: 28, lyingLoose: 36, startMs: 250,           // лёжа линия «таз — плечи» близка к горизонтали, градусы
      faceUp: -0.05,                                        // (уши − нос)/торс по высоте: на спине около 0.09, лицом вниз около −0.12
      hipShift: 0.6, awayMs: 400,                           // таз дальше от своего места (в длинах торса) — человек встал или повернулся
      extremeMs: 100, maxRepMs: 15000,
      // scale — подъём, который считается полным ходом; lift — сколько градусов нужно для зачёта
      // ownPart — доля собственного обычного хода, меньше которой повтор неполный
      crunch: { scale: 30, startDrop: 0.12, minDrop: 0.15, returnPart: 0.60, bouncePart: 0.50, lift: 5.5, ownPart: 0.55, minRepMs: 400 },
      situp: { scale: 90, startDrop: 0.12, minDrop: 0.25, returnPart: 0.70, bouncePart: 0.60, lift: 42, minRepMs: 600, sitMs: 1500, pauseMs: 800 }, // остался сидеть после последнего подъёма серии: столько ждать и насколько пауза перед ним может быть дольше обычной
      headOnlyMax: 4,                                       // подъём только головы: корпус повернулся меньше, чем на столько градусов
    },
    modes: { standard: {}, strict: { crunch: { returnPart: 0.80, bouncePart: 0.70, lift: 9, ownPart: 0.70 }, situp: { returnPart: 0.85, bouncePart: 0.80, lift: 55, sitMs: 0 } } },
    calibLimits: {},
  },
  // границы этих двух — в самих счётчиках vision/lunge.js и vision/rope.js; режим у них один
  lunges: {
    id: 'lunges', title: 'Выпады', en: 'Lunges', icon: 'footprints', normId: null, oneMode: true, goalPresets: [6, 10, 16, 20, 30, 40],
    short: 'Шаг вперёд и опускание, пока колено задней ноги не окажется у пола.',
    camera: 'Спереди или сбоку; плечи, таз, колени и стопы целиком в кадре.',
    need: ['legs', 'torso'], needText: 'плечи, таз, колени и стопы',
    base: {}, modes: { standard: {}, strict: {} }, calibLimits: {},
  },
  rope: {
    id: 'rope', title: 'Скакалка', en: 'Jump rope', icon: 'activity', normId: null, oneMode: true, goal: 100, goalPresets: [50, 100, 150, 200, 300, 500],
    short: 'Прыжки в ровном темпе: с двух ног или с ноги на ногу.',
    camera: 'Спереди или под углом; тело целиком в кадре, вместе со стопами. Над головой оставьте место.',
    need: ['body'], needText: 'плечи, таз и стопы',
    base: {}, modes: { standard: {}, strict: {} }, calibLimits: {},
  },
};

export const EXTRA_EXERCISES = {
  balance: { title: 'Равновесие', icon: 'timer', unit: 'sec' },
};
/** Свободный режим засчитывает каждый замеченный повтор и отмечает неполные; в рекорды, план и нормативы он не идёт. */
export const MODES = { free: 'Свободный', standard: 'Стандартный', strict: 'Строгий' };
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

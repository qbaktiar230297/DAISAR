// Подписи тренировок: общие для выбора упражнения, истории и тренировочного экрана.
import { EXERCISES as CORE, EXTRA_EXERCISES } from './config.js';

export const EXERCISES = { ...CORE, ...EXTRA_EXERCISES };
export const ORDER = ['pushups', 'plank', 'pullups', 'squats', 'dips', 'abs', 'lunges', 'rope'];
export const VARIANT_RU = { crunch: 'Скручивания', situp: 'Подъёмы корпуса' };
export const isSec = id => EXERCISES[id]?.unit === 'sec'; // планка и равновесие считаются в секундах удержания
export const amount = (id, n) => (isSec(id) ? `${n} с` : String(n));
export const exName = w => `${EXERCISES[w.exercise].title}${w.variant ? ` · ${VARIANT_RU[w.variant]}` : ''}`;
export const duration = sec => (sec >= 3600 ? `${Math.floor(sec / 3600)} ч ${Math.round((sec % 3600) / 60)} мин` : sec >= 60 ? `${Math.floor(sec / 60)} мин ${sec % 60} с` : `${sec} с`);
/** «4 подхода по 8» или «1 подход, 12». */
export const setsText = (id, sets, goal) => {
  const n = sets % 10, word = sets % 100 > 10 && sets % 100 < 20 ? 'подходов' : n === 1 ? 'подход' : n >= 2 && n <= 4 ? 'подхода' : 'подходов';
  return sets === 1 ? `${sets} ${word}, ${amount(id, goal)}` : `${sets} ${word} по ${amount(id, goal)}`;
};

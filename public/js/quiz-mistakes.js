// Вопросы, в которых человек ошибся. Хранятся в этом браузере по аккаунту: «тема:номер вопроса».
import { state, accountKey } from './state.js';

const key = () => `arlan-quiz-mistakes:${accountKey(state.me)}`;

export function mistakes() {
  try { const list = JSON.parse(localStorage.getItem(key()) || '[]'); return Array.isArray(list) ? list.filter(id => typeof id === 'string') : []; } catch { return []; }
}
/** Ошибся — вопрос попадает в список, ответил верно — уходит из него. */
export function noteAnswer(id, ok) {
  const list = mistakes().filter(item => item !== id);
  if (!ok) list.push(id);
  try { localStorage.setItem(key(), JSON.stringify(list.slice(-200))); } catch { /* список — удобство, без него тесты работают */ }
}

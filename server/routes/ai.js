import { HttpError, bad, clean, rateLimit, computeSkills } from '../lib.js';
import { QUIZ, NORMS, EXERCISES } from '../content.js';
import { aiEnabled, complete, systemPrompt, AiError } from '../ai.js';

export function aiGuard(user) {
  if (!aiEnabled()) throw new HttpError(503, 'ИИ-помощник не настроен администратором');
  rateLimit(`ai|${user.id}`, 20, 10 * 60 * 1000);
  rateLimit(`aid|${user.id}`, 200, 24 * 60 * 60 * 1000);
}
const wrap = async (fn) => { try { return await fn(); } catch (e) { if (e instanceof AiError) throw new HttpError(e.status === 429 ? 429 : 502, e.message); throw e; } };

export default function register(r) {
  // Разбор вопроса теста
  r('POST', '/api/ai/explain', async (ctx) => {
    aiGuard(ctx.user);
    const q = QUIZ[ctx.body.subject]?.questions?.[Number(ctx.body.id)];
    if (!q) throw bad('Вопрос не найден');
    const chosen = clean(ctx.body.chosen, 300);
    const prompt = `Вопрос теста «${QUIZ[ctx.body.subject].title}»: ${q.q}\nВарианты: ${q.o.map((o, i) => `${i + 1}) ${o}`).join('; ')}.\nПравильный ответ: ${q.o[q.a]}.\nОфициальное пояснение составителей: ${q.e}\n${chosen ? `Пользователь выбрал: «${chosen}».` : 'Пользователь не ответил.'}\n` +
      'Объясни простыми словами (3–5 предложений), почему правильный ответ именно такой' + (chosen ? ' и в чём ошибка выбранного варианта' : '') + ', и дай один приём, как это запомнить. Используй ТОЛЬКО факты из условия и официального пояснения; не добавляй номера статей, сведения о других языках, органах и документах, которых там нет.';
    const text = await wrap(() => complete([{ role: 'system', content: systemPrompt(ctx.user) }, { role: 'user', content: prompt }], { maxTokens: 400, temperature: 0.3 }));
    return { text };
  });

  // Персональный план подготовки
  r('POST', '/api/ai/plan', async (ctx) => {
    aiGuard(ctx.user);
    const s = computeSkills(ctx.user.id);
    const goals = Object.values(EXERCISES).map(e => `${e.title}: цель ${e.input === 'mmss' ? `${Math.floor(NORMS[e.id].best / 60)}:${String(NORMS[e.id].best % 60).padStart(2, '0')}` : NORMS[e.id].best} ${e.input === 'mmss' ? 'мин.' : e.unit}`).join('; ');
    const focus = clean(ctx.body.focus, 200);
    const prompt = `Составь для пользователя реалистичный план подготовки на 7 дней по его показателям (они указаны выше). Цели по нормативам: ${goals}.\n` +
      (focus ? `Пожелание пользователя: ${focus}.\n` : '') +
      'Формат: заголовок «План на 7 дней», затем по дням (День 1 … День 7) 2–4 пункта: тренировка/тест/курс из приложения и примерное время. Начни с самых слабых мест, оставь день отдыха, в конце добавь 3 совета по восстановлению и мотивации. Без медицинских назначений; напомни при проблемах со здоровьем консультироваться с врачом.';
    const text = await wrap(() => complete([{ role: 'system', content: systemPrompt(ctx.user) }, { role: 'user', content: prompt }], { maxTokens: 900, temperature: 0.5 }));
    return { text, level: s.level };
  });
}

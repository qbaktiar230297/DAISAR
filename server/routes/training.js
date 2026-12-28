import crypto from 'node:crypto';
import { get, all, run, now } from '../db.js';
import {
  HttpError, bad, computeSkills, courseProgress, candidateReadiness, profileSkills, clean, intIn, parseJSON, userCard,
} from '../lib.js';
import { EXERCISES, QUIZ, COURSES, NPA, FAQ, gradeOf, fmtValue, RANKS, BLOOD, EDUCATION, SPORT_RANKS, AWARD_TYPES, DOC_CATEGORIES, REQUEST_TYPES } from '../content.js';

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = crypto.randomInt(0, i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/** Время чтения курса: около 160 слов в минуту. */
const readingMinutes = course => course.lessons.reduce((sum, [, , more]) => sum + Math.max(1, Math.round(more.body.split(/\s+/).length / 160)), 0);

export default function register(r) {
  r('GET', '/api/meta', async () => ({
    ranks: RANKS, blood: BLOOD, education: EDUCATION, sport_ranks: SPORT_RANKS, award_types: AWARD_TYPES, doc_categories: DOC_CATEGORIES, request_types: REQUEST_TYPES,
    exercises: Object.values(EXERCISES).map(({ pct, ...e }) => e),
  }), { auth: false });

  // ---- Показатели ---------------------------------------------------------------
  r('GET', '/api/skills', async (ctx) => {
    const uid = ctx.query.user ? Number(ctx.query.user) : ctx.user.id;
    const t = get('SELECT * FROM users WHERE id = ? AND blocked = 0', uid);
    if (!t) throw new HttpError(404, 'Профиль не найден');
    const isMe = uid === ctx.user.id;
    const owner = userCard(t, { includeService: isMe });
    const skills = profileSkills(t, ctx.user);
    return skills ? { skills, owner, is_me: isMe } : { hidden: true, owner };
  });

  r('GET', '/api/readiness', async (ctx) => ({ readiness: candidateReadiness(ctx.user.id, ctx.user) }));

  // ---- Нормативы и стрельба --------------------------------------------------------
  r('POST', '/api/results', async (ctx) => {
    const ex = EXERCISES[ctx.body.exercise];
    if (!ex) throw bad('Неизвестное упражнение');
    const value = intIn(ctx.body.value, ex.min, ex.max, ex.title);
    const rounded = ex.input === 'reps' ? Math.round(value) : Math.round(value * 10) / 10;
    const before = computeSkills(ctx.user.id);
    const pct = Math.round(ex.pct(rounded));
    run('INSERT INTO results (user_id, exercise, value, pct, created_at) VALUES (?,?,?,?,?)', ctx.user.id, ex.id, rounded, pct, now());
    const after = computeSkills(ctx.user.id);
    const cat = ex.category === 'sport' ? 'sport' : 'shooting';
    return {
      result: { exercise: ex.id, title: ex.title, value: rounded, display: fmtValue(ex, rounded), pct, grade: gradeOf(pct) },
      category: cat, before: before[cat].pct, after: after[cat].pct, skills: after,
    };
  });

  r('GET', '/api/results', async (ctx) => {
    const ex = EXERCISES[ctx.query.exercise];
    if (!ex) throw bad('Неизвестное упражнение');
    const rows = all('SELECT id, value, pct, created_at, source, status FROM results WHERE user_id = ? AND exercise = ? ORDER BY id DESC LIMIT 30', ctx.user.id, ex.id);
    return { exercise: { id: ex.id, title: ex.title, unit: ex.unit, input: ex.input, target: ex.target, hint: ex.hint }, history: rows.map(x => { const pct = Math.round(ex.pct(x.value)); return { ...x, pct, display: fmtValue(ex, x.value), grade: gradeOf(pct) }; }) };
  });

  r('DELETE', '/api/results/:id', async (ctx) => {
    const x = get('SELECT * FROM results WHERE id = ? AND user_id = ?', Number(ctx.params.id), ctx.user.id);
    if (x && x.reviewed_by && x.status === 'accepted') throw new HttpError(403, 'Подтверждённый инструктором результат удалить нельзя');
    run('DELETE FROM results WHERE id = ? AND user_id = ?', Number(ctx.params.id), ctx.user.id);
    return { ok: true };
  });

  // ---- Тесты -----------------------------------------------------------------------
  r('GET', '/api/quiz', async (ctx) => ({
    subjects: Object.entries(QUIZ).map(([id, q]) => {
      const last = get('SELECT score, total, created_at FROM quiz_attempts WHERE user_id = ? AND subject = ? ORDER BY id DESC LIMIT 1', ctx.user.id, id);
      const best = get('SELECT MAX(score) AS s FROM quiz_attempts WHERE user_id = ? AND subject = ?', ctx.user.id, id).s;
      const attempts = get('SELECT COUNT(*) AS n FROM quiz_attempts WHERE user_id = ? AND subject = ?', ctx.user.id, id).n;
      return { id, title: q.title, desc: q.desc, total: q.questions.length, last, best, attempts };
    }),
  }));

  // Тренировка без оценки: верный ответ и пояснение приходят сразу. subject = all — вопросы всех тем.
  const practice = subject => {
    const chosen = subject === 'all' ? Object.entries(QUIZ) : Object.hasOwn(QUIZ, subject) ? [[subject, QUIZ[subject]]] : null;
    if (!chosen) throw new HttpError(404, 'Тест не найден');
    return { id: subject, title: subject === 'all' ? 'Все темы' : QUIZ[subject].title, questions: chosen.flatMap(([id, quiz]) => quiz.questions.map((x, idx) => ({ id: `${id}:${idx}`, topic: quiz.title, q: x.q, options: shuffle(x.o.map((t, i) => ({ i, t }))), answer: x.a, explanation: x.e }))) };
  };
  r('GET', '/api/quiz/:subject', async (ctx) => {
    if (ctx.query.practice) return practice(ctx.params.subject);
    const q = QUIZ[ctx.params.subject];
    if (!q) throw new HttpError(404, 'Тест не найден');
    const questions = shuffle(q.questions.map((x, idx) => ({ id: idx, q: x.q, options: shuffle(x.o.map((t, i) => ({ i, t }))) })));
    return { id: ctx.params.subject, title: q.title, questions };
  });

  r('POST', '/api/quiz/:subject', async (ctx) => {
    const q = QUIZ[ctx.params.subject];
    if (!q) throw new HttpError(404, 'Тест не найден');
    const answers = Array.isArray(ctx.body.answers) ? ctx.body.answers : [];
    const chosen = new Map(answers.map(a => [Number(a.q), Number(a.i)]));
    let score = 0;
    const review = q.questions.map((x, idx) => {
      const c = chosen.has(idx) ? chosen.get(idx) : null;
      const ok = c === x.a;
      if (ok) score++;
      return { id: idx, q: x.q, chosen: c == null ? null : x.o[c] ?? null, correct: x.o[x.a], ok, explanation: x.e };
    });
    const total = q.questions.length;
    const before = computeSkills(ctx.user.id).tests.pct;
    run('INSERT INTO quiz_attempts (user_id, subject, score, total, created_at) VALUES (?,?,?,?,?)', ctx.user.id, ctx.params.subject, score, total, now());
    const after = computeSkills(ctx.user.id).tests.pct;
    const pct = Math.round(score / total * 100);
    return { score, total, pct, grade: gradeOf(pct), review, before, after };
  });

  // ---- Курсы -------------------------------------------------------------------------
  r('GET', '/api/courses', async (ctx) => {
    const prog = new Map(courseProgress(ctx.user.id).map(p => [p.id, p]));
    return { courses: COURSES.map(c => ({ id: c.id, title: c.title, hours: c.hours, level: c.level, icon: c.icon, summary: c.summary, lessons: c.lessons.length, minutes: readingMinutes(c), ...prog.get(c.id) })) };
  });
  r('GET', '/api/courses/:id', async (ctx) => {
    const c = COURSES.find(x => x.id === ctx.params.id);
    if (!c) throw new HttpError(404, 'Курс не найден');
    const p = courseProgress(ctx.user.id).find(x => x.id === c.id);
    return { course: { id: c.id, title: c.title, hours: c.hours, level: c.level, icon: c.icon, summary: c.summary, lessons: c.lessons.map(([title, text, { body, ...check }]) => ({ title, text, body, check })) }, progress: p };
  });
  r('POST', '/api/courses/:id/lesson', async (ctx) => {
    const c = COURSES.find(x => x.id === ctx.params.id);
    if (!c) throw new HttpError(404, 'Курс не найден');
    const idx = intIn(ctx.body.index, 0, c.lessons.length - 1, 'Урок');
    const row = get('SELECT done_lessons FROM user_courses WHERE user_id = ? AND course_id = ?', ctx.user.id, c.id);
    const done = new Set(parseJSON(row?.done_lessons, []));
    if (ctx.body.done) done.add(idx); else done.delete(idx);
    const arr = [...done].sort((a, b) => a - b);
    run(`INSERT INTO user_courses (user_id, course_id, done_lessons, updated_at) VALUES (?,?,?,?)
         ON CONFLICT(user_id, course_id) DO UPDATE SET done_lessons = excluded.done_lessons, updated_at = excluded.updated_at`, ctx.user.id, c.id, JSON.stringify(arr), now());
    return { progress: courseProgress(ctx.user.id).find(x => x.id === c.id) };
  });
  r('POST', '/api/courses/:id/start', async (ctx) => {
    const c = COURSES.find(x => x.id === ctx.params.id);
    if (!c) throw new HttpError(404, 'Курс не найден');
    run('INSERT OR IGNORE INTO user_courses (user_id, course_id, done_lessons, updated_at) VALUES (?,?,?,?)', ctx.user.id, c.id, '[]', now());
    return { progress: courseProgress(ctx.user.id).find(x => x.id === c.id) };
  });

  // ---- Дополнительные навыки ------------------------------------------------------------
  r('GET', '/api/extra-skills', async (ctx) => ({ skills: all('SELECT id, name, level FROM user_skills WHERE user_id = ? ORDER BY id', ctx.user.id) }));
  r('POST', '/api/extra-skills', async (ctx) => {
    const name = clean(ctx.body.name, 60);
    if (name.length < 2) throw bad('Название навыка слишком короткое', 'name');
    const level = intIn(ctx.body.level ?? 50, 0, 100, 'Уровень');
    if (get('SELECT COUNT(*) AS n FROM user_skills WHERE user_id = ?', ctx.user.id).n >= 30) throw bad('Не более 30 навыков');
    const id = run('INSERT INTO user_skills (user_id, name, level) VALUES (?,?,?)', ctx.user.id, name, level).id;
    return { skill: { id, name, level } };
  });
  r('PATCH', '/api/extra-skills/:id', async (ctx) => {
    const s = get('SELECT * FROM user_skills WHERE id = ? AND user_id = ?', Number(ctx.params.id), ctx.user.id);
    if (!s) throw new HttpError(404, 'Навык не найден');
    const level = intIn(ctx.body.level, 0, 100, 'Уровень');
    run('UPDATE user_skills SET level = ? WHERE id = ?', level, s.id);
    return { skill: { id: s.id, name: s.name, level } };
  });
  r('DELETE', '/api/extra-skills/:id', async (ctx) => {
    run('DELETE FROM user_skills WHERE id = ? AND user_id = ?', Number(ctx.params.id), ctx.user.id);
    return { ok: true };
  });

  // ---- НПА и FAQ -----------------------------------------------------------------------------
  r('GET', '/api/npa', async (ctx) => {
    const q = clean(ctx.query.q, 60).toLowerCase();
    const marks = new Set(all("SELECT ref FROM bookmarks WHERE user_id = ? AND kind = 'npa'", ctx.user.id).map(x => x.ref));
    const list = NPA.filter(n => !q || (n.title + ' ' + n.desc + ' ' + n.kind).toLowerCase().includes(q));
    return { items: list.map(n => ({ ...n, bookmarked: marks.has(n.id) })) };
  });
  r('GET', '/api/faq', async () => ({ items: FAQ.map(([q, a]) => ({ q, a })) }));
}

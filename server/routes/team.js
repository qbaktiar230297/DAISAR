import { get, all, run, tx, now } from '../db.js';
import { HttpError, bad, clean, notify, userCard, computeSkills, intIn, validDate, descendantDepartments, audit } from '../lib.js';
import { deptMemberIds, subordinates } from './work.js';
import { VETERAN_INFO, REQUEST_TYPES, EXERCISES } from '../content.js';

const METRIC_RULES = {
  staff_plan: [0, 5000], staff_actual: [0, 5000], solve_rate: [0, 100], prevention: [0, 100000], appeals: [0, 100], discipline: [0, 1000],
};
const PERIODS = ['month', 'quarter', 'year'];

function requireLeader(user) {
  if (user.role !== 'leader') throw new HttpError(403, 'Раздел доступен только руководителю');
  if (!user.verified) throw new HttpError(403, 'Статус руководителя ожидает подтверждения кадровой службой');
  if (!user.department) throw new HttpError(400, 'Укажите подразделение в профиле, чтобы работать с аналитикой');
}

function metricsFor(department, period) {
  const out = {};
  for (const k of Object.keys(METRIC_RULES)) out[k] = { value: 0, delta: 0 };
  const dep = get('SELECT staff_plan FROM departments WHERE name = ?', department);
  if (dep) out.staff_plan.value = dep.staff_plan;
  for (const m of all('SELECT key, value, delta FROM metrics WHERE department = ? AND period = ?', department, period)) out[m.key] = { value: m.value, delta: m.delta };
  const names = [department, ...descendantDepartments(department)].map(n => n.toLowerCase());
  out.staff_actual = { value: all("SELECT department FROM users WHERE role = 'employee' AND verified = 1 AND blocked = 0").filter(u => names.includes(String(u.department || '').toLowerCase())).length, delta: 0 }; // считается автоматически: подразделение и нижестоящие
  return out;
}

// ---- Помощник --------------------------------------------------------------------------
function assistantAnswer(q, user) {
  const s = q.toLowerCase();
  const L = (label, href) => ({ label, href });
  const rules = [
    [/привет|здравств|добрый|салем|сәлем/, () => ({ text: `Здравствуйте, ${user.full_name?.split(' ')[1] || user.login}! Я помощник DAISAR. Спросите про нормативы, тесты, награды, документы или посмотрите свой прогресс.`, links: [] })],
    [/прогресс|результат|показател|статист|как мои дела|рейтинг/, () => {
      const sk = computeSkills(user.id);
      const parts = [['Спорт', sk.sport.pct, '#/prep/sport'], ['Тесты', sk.tests.pct, '#/prep/tests'], ['Стрельба', sk.shooting.pct, '#/prep/shooting']].sort((a, b) => a[1] - b[1]);
      return { text: `Ваши показатели: профессиональные навыки — ${sk.professional}%, спорт — ${sk.sport.pct}%, тесты — ${sk.tests.pct}%, стрельба — ${sk.shooting.pct}%. Уровень профессионализма: ${sk.level.toFixed(1)} из 10. Больше всего потенциала в разделе «${parts[0][0]}» (${parts[0][1]}%).`, links: [L('Профессиональные навыки', '#/skills'), L(`Улучшить: ${parts[0][0]}`, parts[0][2])] };
    }],
    [/посовет|что дальше|с чего начать|рекоменд|слаб/, () => {
      const sk = computeSkills(user.id);
      const weak = [['спорт (нормативы)', sk.sport.pct, '#/prep/sport'], ['тесты', sk.tests.pct, '#/prep/tests'], ['стрельбу', sk.shooting.pct, '#/prep/shooting']].sort((a, b) => a[1] - b[1])[0];
      return { text: `Рекомендую начать с раздела «${weak[0]}» — сейчас он на ${weak[1]}%. После каждого прохождения шкала в профиле обновляется автоматически.`, links: [L('Перейти', weak[2])] };
    }],
    [/норматив|спорт|подтяг|бег|отжим|планк|упражнен/, () => {
      const list = Object.values(EXERCISES).filter(e => e.category === 'sport').map(e => e.title).join(', ');
      return { text: `Нормативы: ${list}. Результат переводится в проценты (до 100%) и оценку: от 90% — «Отлично», от 70% — «Хорошо», от 50% — «Удовлетворительно». Спортивная шкала в профиле — среднее по всем упражнениям, поэтому она растёт по мере сдачи новых нормативов.`, links: [L('Сдать норматив', '#/prep/sport')] };
    }],
    [/стрельб|пистолет/, () => ({ text: 'Стрельба из пистолета оценивается по сумме очков (максимум 30). Введите результат в разделе «Стрельба» — он попадёт в профессиональные навыки.', links: [L('Стрельба', '#/prep/shooting')] })],
    [/тест|экзамен|конституц|этик|коррупц/, () => ({ text: 'Доступны 4 теста: Конституция РК, Закон о правоохранительной службе, Этика госслужащего, Закон о коррупции. После каждого теста показан разбор ответов, пересдавать можно без ограничений.', links: [L('Пройти тест', '#/prep/tests')] })],
    [/наград|медал|знак|аттестат|приз|достижен/, () => ({ text: 'Чтобы добавить награду: Профиль → «Награды / Достижения» → «Добавить». Выберите тип (медаль, приз, знак отличия, аттестат), укажите название и дату, прикрепите фото награды и скан документа. Другие пользователи увидят награду в вашем профиле (это можно отключить в настройках приватности).', links: [L('Мои награды', '#/awards'), L('Приватность', '#/settings')] })],
    [/документ|скан|справк|удостоверен/, () => ({ text: 'Документы хранятся в разделе «Мои документы»: загрузите PDF или фото, выберите категорию и срок действия. По умолчанию документы видите только вы.', links: [L('Мои документы', '#/activity/docs')] })],
    [/парол|логин|войти|вход|пароль/, () => ({ text: 'Сменить пароль можно в «Настройки → Безопасность». Если вы забыли пароль — на экране входа нажмите «Забыли пароль?».', links: [L('Настройки', '#/settings')] })],
    [/приватн|кто видит|скрыт|видимост/, () => ({ text: 'В «Настройки → Приватность» вы выбираете, какие разделы видят другие. Сканы к наградам включаются отдельно. Личные документы можно передать кадровой службе по одному на время проверки статуса.', links: [L('Приватность', '#/settings'), L('Мои документы', '#/profile/docs')] })],
    [/курс|обучен|урок/, () => ({ text: 'В разделе «Курсы» 7 программ: от основ службы до цифровой безопасности. Отмечайте пройденные уроки — прогресс влияет на «Доп. навыки».', links: [L('Курсы', '#/prep/courses')] })],
    [/нпа|закон|кодекс|нормативн/, () => ({ text: 'В библиотеке НПА собраны основные кодексы и законы со ссылками на adilet.zan.kz. Их можно добавлять в избранное.', links: [L('Библиотека НПА', '#/prep/npa')] })],
    [/сообщен|написать|чат|связаться/, () => ({ text: 'Откройте раздел «Сообщения» или профиль человека и нажмите «Написать». Найти людей можно через поиск.', links: [L('Сообщения', '#/messages'), L('Люди', '#/people')] })],
    [/заявк|отпуск|рапорт|больнич|справк/, () => ({ text: `Служебные заявки: ${REQUEST_TYPES.map(t => t.title).join(', ')}. Отправьте заявку — руководитель получит уведомление и вынесет решение.`, links: [L('Служебные сервисы', '#/activity/services')] })],
    [/задач|план|заметк/, () => ({ text: 'Задачи — в разделе «Деятельность», личный план и заметки — в боковой панели профиля (ПЛАН, ЗАМЕТКИ).', links: [L('Задачи', '#/activity/tasks'), L('Мой план', '#/profile/plan')] })],
    [/спасибо|благодар/, () => ({ text: 'Всегда рад помочь! Если появятся вопросы — пишите.', links: [] })],
  ];
  for (const [re, fn] of rules) if (re.test(s)) return fn();
  return { text: 'Я пока не нашёл точного ответа. Попробуйте спросить про нормативы, тесты, награды, документы, приватность, курсы или «покажи мой прогресс».', links: [] };
}

export default function register(r) {
  // ---- Руководитель: подразделение ----------------------------------------------------------
  r('GET', '/api/dept', async (ctx) => {
    requireLeader(ctx.user);
    const period = PERIODS.includes(ctx.query.period) ? ctx.query.period : 'month';
    const dep = ctx.user.department;
    const ids = deptMemberIds(ctx.user);
    const rows = ids.length ? all(`SELECT * FROM users WHERE id IN (${ids.map(() => '?').join(',')}) ORDER BY full_name COLLATE NOCASE`, ...ids) : [];
    const members = rows.map(m => {
      const sk = computeSkills(m.id);
      const t = get("SELECT SUM(CASE WHEN status != 'done' THEN 1 ELSE 0 END) AS open, SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS done FROM tasks WHERE owner_id = ?", m.id);
      return { user: userCard(m, { includeService: true }), pct: { professional: sk.professional, sport: sk.sport.pct, tests: sk.tests.pct, shooting: sk.shooting.pct, interview: sk.interview.pct, service: sk.service.pct, extra: sk.extra.pct }, level: sk.level, tasks: { open: t.open || 0, done: t.done || 0 } };
    });
    const series = {};
    for (const key of ['solve_rate', 'prevention']) {
      series[key] = all('SELECT ym, value FROM metric_series WHERE department = ? AND key = ? ORDER BY ym DESC LIMIT 6', dep, key).reverse();
    }
    const requests = (ids.length ? all(`SELECT * FROM requests WHERE status = 'pending' AND user_id IN (${ids.map(() => '?').join(',')}) ORDER BY id DESC`, ...ids) : [])
      .map(x => ({ ...x, title: REQUEST_TYPES.find(t => t.id === x.type)?.title || x.type, user: userCard(get('SELECT * FROM users WHERE id = ?', x.user_id)) }));
    return { department: dep, children: descendantDepartments(dep), period, members, metrics: metricsFor(dep, period), series, requests };
  });

  r('PUT', '/api/dept/metrics', async (ctx) => {
    requireLeader(ctx.user);
    const period = PERIODS.includes(ctx.body.period) ? ctx.body.period : 'month';
    const values = ctx.body.values && typeof ctx.body.values === 'object' ? ctx.body.values : {};
    const dep = ctx.user.department;
    const ym = new Date().toISOString().slice(0, 7);
    for (const [key, v] of Object.entries(values)) {
      const rule = METRIC_RULES[key];
      if (!rule) continue;
      const value = intIn(v.value, rule[0], rule[1], key);
      const delta = Math.max(-1000, Math.min(1000, Number(v.delta) || 0));
      run(`INSERT INTO metrics (department, key, period, value, delta, updated_at) VALUES (?,?,?,?,?,?)
           ON CONFLICT(department, key, period) DO UPDATE SET value = excluded.value, delta = excluded.delta, updated_at = excluded.updated_at`, dep, key, period, value, delta, now());
      if (period === 'month' && (key === 'solve_rate' || key === 'prevention')) {
        run(`INSERT INTO metric_series (department, key, ym, value) VALUES (?,?,?,?)
             ON CONFLICT(department, key, ym) DO UPDATE SET value = excluded.value`, dep, key, ym, value);
      }
    }
    return { metrics: metricsFor(dep, period) };
  });

  r('POST', '/api/dept/evaluate', async (ctx) => {
    requireLeader(ctx.user);
    const id = Number(ctx.body.user_id);
    if (!deptMemberIds(ctx.user).includes(id)) throw new HttpError(403, 'Сотрудник не из вашего подразделения');
    const score = intIn(ctx.body.score, 0, 100, 'Оценка собеседования');
    tx(() => {
      const target = get('SELECT full_name, login FROM users WHERE id = ?', id);
      run('UPDATE users SET interview_score = ?, interview_note = ? WHERE id = ?', score, clean(ctx.body.note, 500), id);
      audit(ctx.user, 'interview.evaluate', target.full_name || target.login, '', id);
    });
    notify(id, `Руководитель оценил результаты собеседования: ${score}%`, '#/skills');
    return { ok: true };
  });

  r('POST', '/api/dept/requests/:id/decide', async (ctx) => {
    requireLeader(ctx.user);
    const x = get('SELECT * FROM requests WHERE id = ?', Number(ctx.params.id));
    if (!x || !deptMemberIds(ctx.user).includes(x.user_id)) throw new HttpError(404, 'Заявка не найдена');
    if (x.status !== 'pending') throw bad('Заявка уже рассмотрена');
    const status = ctx.body.status;
    if (!['approved', 'rejected'].includes(status)) throw bad('Неверное решение');
    const comment = clean(ctx.body.comment, 300);
    const title = REQUEST_TYPES.find(t => t.id === x.type)?.title || x.type;
    tx(() => {
      const changed = run("UPDATE requests SET status = ?, comment = ?, decided_by = ?, decided_at = ? WHERE id = ? AND status = 'pending'", status, comment, ctx.user.id, now(), x.id).changes;
      if (!changed) throw bad('Заявка уже рассмотрена');
      const target = get('SELECT full_name, login FROM users WHERE id = ?', x.user_id);
      audit(ctx.user, status === 'approved' ? 'request.approve' : 'request.reject', target.full_name || target.login, `Заявка №${x.id}`, x.user_id);
    });
    notify(x.user_id, `Заявка «${title}» ${status === 'approved' ? 'одобрена' : 'отклонена'}${comment ? `: ${comment}` : ''}`, '#/activity/services');
    return { ok: true };
  });

  // ---- Сообщество ----------------------------------------------------------------------------------
  const postView = (p, me) => {
    const a = get('SELECT * FROM users WHERE id = ?', p.user_id);
    const meRow = get('SELECT is_admin FROM users WHERE id = ?', me);
    return {
      can_delete: p.user_id === me || !!meRow?.is_admin, comments: get('SELECT COUNT(*) AS n FROM post_comments WHERE post_id = ?', p.id).n,
      id: p.id, body: p.body, created_at: p.created_at, image_url: p.file_id ? `/files/${p.file_id}` : null, author: userCard(a),
      likes: get('SELECT COUNT(*) AS n FROM post_likes WHERE post_id = ?', p.id).n,
      liked: !!get('SELECT 1 FROM post_likes WHERE post_id = ? AND user_id = ?', p.id, me), mine: p.user_id === me,
    };
  };
  r('GET', '/api/posts', async (ctx) => ({ posts: all('SELECT * FROM posts ORDER BY id DESC LIMIT 50').map(p => postView(p, ctx.user.id)) }));
  r('POST', '/api/posts', async (ctx) => {
    const body = clean(ctx.body.body, 1500);
    if (body.length < 2) throw bad('Напишите текст публикации', 'body');
    let fileId = null;
    if (ctx.body.file_id) {
      const f = get("SELECT id FROM files WHERE id = ? AND user_id = ? AND kind = 'post'", Number(ctx.body.file_id), ctx.user.id);
      if (!f) throw bad('Изображение не найдено');
      fileId = f.id;
    }
    const id = run('INSERT INTO posts (user_id, body, file_id, created_at) VALUES (?,?,?,?)', ctx.user.id, body, fileId, now()).id;
    return { post: postView(get('SELECT * FROM posts WHERE id = ?', id), ctx.user.id) };
  });
  r('DELETE', '/api/posts/:id', async (ctx) => {
    const p = ctx.user.is_admin ? get('SELECT * FROM posts WHERE id = ?', Number(ctx.params.id)) : get('SELECT * FROM posts WHERE id = ? AND user_id = ?', Number(ctx.params.id), ctx.user.id);
    if (!p) throw new HttpError(404, 'Публикация не найдена');
    run('DELETE FROM posts WHERE id = ?', p.id);
    return { ok: true };
  });
  r('POST', '/api/posts/:id/like', async (ctx) => {
    const p = get('SELECT * FROM posts WHERE id = ?', Number(ctx.params.id));
    if (!p) throw new HttpError(404, 'Публикация не найдена');
    const ex = get('SELECT 1 FROM post_likes WHERE post_id = ? AND user_id = ?', p.id, ctx.user.id);
    if (ex) run('DELETE FROM post_likes WHERE post_id = ? AND user_id = ?', p.id, ctx.user.id);
    else { run('INSERT INTO post_likes (post_id, user_id) VALUES (?,?)', p.id, ctx.user.id); if (p.user_id !== ctx.user.id) notify(p.user_id, `${ctx.user.full_name || ctx.user.login} оценил(а) вашу публикацию`, '#/community'); }
    return { liked: !ex, likes: get('SELECT COUNT(*) AS n FROM post_likes WHERE post_id = ?', p.id).n };
  });

  const commentView = (c, me) => {
    const a = get('SELECT * FROM users WHERE id = ?', c.user_id);
    return { id: c.id, body: c.body, created_at: c.created_at, author: userCard(a), can_delete: c.user_id === me.id || !!me.is_admin };
  };
  r('GET', '/api/posts/:id/comments', async (ctx) => {
    if (!get('SELECT 1 FROM posts WHERE id = ?', Number(ctx.params.id))) throw new HttpError(404, 'Публикация не найдена');
    return { comments: all('SELECT * FROM post_comments WHERE post_id = ? ORDER BY id LIMIT 200', Number(ctx.params.id)).map(c => commentView(c, ctx.user)) };
  });
  r('POST', '/api/posts/:id/comments', async (ctx) => {
    const p = get('SELECT * FROM posts WHERE id = ?', Number(ctx.params.id));
    if (!p) throw new HttpError(404, 'Публикация не найдена');
    const body = clean(ctx.body.body, 800);
    if (body.length < 1) throw bad('Напишите комментарий', 'body');
    const recent = get('SELECT COUNT(*) AS n FROM post_comments WHERE user_id = ? AND created_at > ?', ctx.user.id, new Date(Date.now() - 60000).toISOString()).n;
    if (recent >= 20) throw new HttpError(429, 'Слишком много комментариев за минуту');
    const id = run('INSERT INTO post_comments (post_id, user_id, body, created_at) VALUES (?,?,?,?)', p.id, ctx.user.id, body, now()).id;
    if (p.user_id !== ctx.user.id) notify(p.user_id, `${ctx.user.full_name || ctx.user.login} прокомментировал(а) вашу публикацию`, '#/community');
    return { comment: commentView(get('SELECT * FROM post_comments WHERE id = ?', id), ctx.user), count: get('SELECT COUNT(*) AS n FROM post_comments WHERE post_id = ?', p.id).n };
  });
  r('DELETE', '/api/posts/:id/comments/:cid', async (ctx) => {
    const c = get('SELECT * FROM post_comments WHERE id = ? AND post_id = ?', Number(ctx.params.cid), Number(ctx.params.id));
    if (!c || (c.user_id !== ctx.user.id && !ctx.user.is_admin)) throw new HttpError(404, 'Комментарий не найден');
    run('DELETE FROM post_comments WHERE id = ?', c.id);
    return { count: get('SELECT COUNT(*) AS n FROM post_comments WHERE post_id = ?', c.post_id).n };
  });

  // ---- Мероприятия ----------------------------------------------------------------------------------------
  const eventView = (e, me) => ({
    ...e, can_delete: e.created_by === me || !!get('SELECT is_admin FROM users WHERE id = ?', me)?.is_admin, signups: get('SELECT COUNT(*) AS n FROM event_signups WHERE event_id = ?', e.id).n,
    joined: !!get('SELECT 1 FROM event_signups WHERE event_id = ? AND user_id = ?', e.id, me),
  });
  r('GET', '/api/events', async (ctx) => ({ events: all('SELECT * FROM events ORDER BY date').map(e => eventView(e, ctx.user.id)) }));
  r('POST', '/api/events/:id/signup', async (ctx) => {
    const e = get('SELECT * FROM events WHERE id = ?', Number(ctx.params.id));
    if (!e) throw new HttpError(404, 'Мероприятие не найдено');
    const ex = get('SELECT 1 FROM event_signups WHERE event_id = ? AND user_id = ?', e.id, ctx.user.id);
    if (ex) run('DELETE FROM event_signups WHERE event_id = ? AND user_id = ?', e.id, ctx.user.id);
    else run('INSERT INTO event_signups (event_id, user_id) VALUES (?,?)', e.id, ctx.user.id);
    return { event: eventView(e, ctx.user.id) };
  });
  r('POST', '/api/events', async (ctx) => {
    if (!['leader', 'veteran'].includes(ctx.user.role) && !ctx.user.is_admin) throw new HttpError(403, 'Недостаточно прав');
    const title = clean(ctx.body.title, 160);
    if (title.length < 3) throw bad('Укажите название', 'title');
    const date = clean(ctx.body.date, 10);
    if (!validDate(date)) throw bad('Укажите дату', 'date');
    const id = run('INSERT INTO events (title, description, date, place, audience, created_by) VALUES (?,?,?,?,?,?)', title, clean(ctx.body.description, 1000), date, clean(ctx.body.place, 160), 'all', ctx.user.id).id;
    return { event: eventView(get('SELECT * FROM events WHERE id = ?', id), ctx.user.id) };
  });

  r('DELETE', '/api/events/:id', async (ctx) => {
    const e = get('SELECT * FROM events WHERE id = ?', Number(ctx.params.id));
    if (!e || (e.created_by !== ctx.user.id && !ctx.user.is_admin)) throw new HttpError(404, 'Мероприятие не найдено');
    run('DELETE FROM events WHERE id = ?', e.id);
    return { ok: true };
  });

  r('GET', '/api/info', async () => ({ items: VETERAN_INFO }));

  // ---- Помощник ------------------------------------------------------------------------------------------------
  r('POST', '/api/assistant', async (ctx) => {
    const q = clean(ctx.body.q, 300);
    if (!q) throw bad('Введите вопрос');
    return assistantAnswer(q, ctx.user);
  });
}

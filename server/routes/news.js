import fs from 'node:fs';
import path from 'node:path';
import { get, all, run, now, ROOT } from '../db.js';
import { HttpError, bad, clean, notify, userCard, audit, findDepartment } from '../lib.js';

const DEFAULT_PRIVACY = `Политика обработки персональных данных

1. Оператор. Данные обрабатывает оператор сервиса DAISAR (далее — Оператор). Наименование и контакты Оператора указаны администратором системы.

2. Какие данные обрабатываются. Фамилия, имя, отчество, ИИН, дата и место рождения, контактные данные (телефон, e-mail, адрес), сведения об образовании и службе, награды и загруженные документы, результаты тестов и нормативов, сообщения и служебные заявки, а также технические данные (время входа, IP-адрес для защиты от подбора пароля).

3. Цели. Ведение личного кабинета, подтверждение статуса сотрудника, организация подготовки и аттестации, служебная переписка, обеспечение безопасности сервиса.

4. Помощник на основе ИИ. Если администратор включил ИИ-помощника, текст ваших вопросов и обезличенные показатели подготовки (проценты по нормативам и тестам, без ИИН, контактов и документов) передаются поставщику ИИ (OpenAI) для формирования ответа. Не вводите в вопросах персональные данные, пароли и номера документов.

4а. Доступ к данным. Видимость разделов профиля для других пользователей настраивает сам пользователь в «Настройки → Приватность». Кадровая служба видит данные учётной записи и документы, которые заявитель передал на время проверки статуса. Подтверждённые руководители видят служебные показатели своих подчинённых и сведения о сроках документов в сводке.

5. Хранение и защита. Пароли хранятся в виде необратимых хэшей. Доступ к данным ограничивается по ролям; действия администраторов фиксируются в журнале. Данные хранятся, пока существует аккаунт.

6. Права пользователя. Пользователь вправе просмотреть и исправить свои данные, скачать их копию («Настройки → Скачать мои данные») и удалить аккаунт («Настройки → Опасная зона»). Отзыв согласия оформляется удалением аккаунта или обращением к Оператору.

7. Правовая основа. Обработка осуществляется с согласия пользователя в соответствии с Законом Республики Казахстан «О персональных данных и их защите».

Текст является шаблоном: оператор обязан привести его в соответствие с фактической организацией обработки данных (файл legal/privacy.txt).`;

export default function register(r) {
  // ---- Объявления ----
  const view = (a) => ({
    id: a.id, title: a.title, body: a.body, department: a.department, pinned: !!a.pinned, created_at: a.created_at,
    author: a.created_by ? (() => { const u = get('SELECT * FROM users WHERE id = ?', a.created_by); return u ? userCard(u) : null; })() : null,
  });
  r('GET', '/api/announcements', async (ctx) => {
    const limit = Math.min(50, Number(ctx.query.limit) || 30);
    const rows = ctx.user.is_admin
      ? all('SELECT * FROM announcements ORDER BY pinned DESC, id DESC LIMIT ?', limit)
      : all("SELECT * FROM announcements WHERE department = '' OR department = ? ORDER BY pinned DESC, id DESC LIMIT ?", ctx.user.department, limit);
    return { items: rows.map(view), can_post: !!(ctx.user.is_admin || (ctx.user.role === 'leader' && ctx.user.verified)) };
  });

  r('POST', '/api/announcements', async (ctx) => {
    const u = ctx.user;
    if (!u.is_admin && !(u.role === 'leader' && u.verified)) throw new HttpError(403, 'Публиковать объявления могут администратор и подтверждённый руководитель');
    const title = clean(ctx.body.title, 160), body = clean(ctx.body.body, 3000);
    if (title.length < 3) throw bad('Укажите заголовок', 'title');
    let dept = u.is_admin ? clean(ctx.body.department, 160) : u.department;
    if (u.is_admin && dept) { const d = findDepartment(dept); if (d) dept = d.name; else if (get('SELECT COUNT(*) AS n FROM departments').n > 0) throw bad('Подразделение не найдено', 'department'); }
    const id = run('INSERT INTO announcements (title, body, department, pinned, created_by, created_at) VALUES (?,?,?,?,?,?)', title, body, dept, u.is_admin && ctx.body.pinned ? 1 : 0, u.id, now()).id;
    const targets = dept ? all("SELECT id FROM users WHERE department = ? AND id != ? AND blocked = 0", dept, u.id) : all('SELECT id FROM users WHERE id != ? AND blocked = 0', u.id);
    for (const t of targets.slice(0, 2000)) notify(t.id, `Объявление: ${title}`, '#/news');
    audit(u, 'announcement.create', title, dept || 'все');
    return { item: view(get('SELECT * FROM announcements WHERE id = ?', id)) };
  });

  r('DELETE', '/api/announcements/:id', async (ctx) => {
    const a = get('SELECT * FROM announcements WHERE id = ?', Number(ctx.params.id));
    if (!a || (a.created_by !== ctx.user.id && !ctx.user.is_admin)) throw new HttpError(404, 'Объявление не найдено');
    run('DELETE FROM announcements WHERE id = ?', a.id);
    audit(ctx.user, 'announcement.delete', a.title);
    return { ok: true };
  });

  // ---- Политика конфиденциальности (текст редактируется в legal/privacy.txt) ----
  r('GET', '/api/legal', async () => {
    const f = path.join(ROOT, 'legal', 'privacy.txt');
    return { privacy: fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : DEFAULT_PRIVACY, org: process.env.ORG_NAME || '', contact: process.env.CONTACT_EMAIL || '' };
  }, { auth: false });
}

import { get, all, run, now } from '../db.js';
import { HttpError, bad, clean, notify, userCard, validDate, needsVerification, descendantDepartments } from '../lib.js';
import { REQUEST_TYPES, NPA, COURSES } from '../content.js';

const PRIORITIES = ['low', 'normal', 'high'];
const STATUSES = ['new', 'progress', 'done'];
const NOTE_COLORS = ['orange', 'blue', 'green', 'purple', 'gold'];

/** Всё подчинение руководителя: сотрудники его подразделения и всех нижестоящих, а также руководители нижестоящих подразделений. */
export function subordinates(leader) {
  if (leader.role !== 'leader' || !leader.department || !leader.verified || leader.blocked) return [];
  const children = descendantDepartments(leader.department);
  const rows = all("SELECT id, role, department FROM users WHERE role IN ('employee','leader') AND verified = 1 AND blocked = 0 AND id != ?", leader.id);
  const own = String(leader.department).toLowerCase(), kids = new Set(children.map(n => n.toLowerCase()));
  return rows.filter(u => { const d = String(u.department || '').toLowerCase(); return (u.role === 'employee' && (d === own || kids.has(d))) || (u.role === 'leader' && kids.has(d)); });
}
export const deptMemberIds = (leader) => subordinates(leader).map(x => x.id);

function taskView(t) {
  const owner = get('SELECT * FROM users WHERE id = ?', t.owner_id);
  const creator = get('SELECT * FROM users WHERE id = ?', t.creator_id);
  const today = new Date().toISOString().slice(0, 10);
  return {
    id: t.id, title: t.title, description: t.description, due: t.due, status: t.status, priority: t.priority,
    created_at: t.created_at, done_at: t.done_at, overdue: !!(t.due && t.status !== 'done' && t.due < today),
    owner: owner ? userCard(owner) : null, creator: creator ? userCard(creator) : null, assigned: t.owner_id !== t.creator_id,
  };
}

export default function register(r) {
  // ---- Задачи ------------------------------------------------------------------------
  r('GET', '/api/tasks', async (ctx) => {
    const mine = all("SELECT * FROM tasks WHERE owner_id = ? ORDER BY CASE status WHEN 'done' THEN 1 ELSE 0 END, CASE WHEN due = '' THEN 1 ELSE 0 END, due, id DESC", ctx.user.id).map(taskView);
    const assigned = all('SELECT * FROM tasks WHERE creator_id = ? AND owner_id != ? ORDER BY id DESC LIMIT 100', ctx.user.id, ctx.user.id).map(taskView);
    return { mine, assigned };
  });

  r('POST', '/api/tasks', async (ctx) => {
    const b = ctx.body;
    const title = clean(b.title, 160);
    if (title.length < 2) throw bad('Укажите название задачи', 'title');
    const due = clean(b.due, 10);
    if (due && !validDate(due)) throw bad('Неверная дата', 'due');
    const priority = PRIORITIES.includes(b.priority) ? b.priority : 'normal';
    if (b.owner_id === 'all') {
      if (ctx.user.role !== 'leader' || !ctx.user.verified) throw new HttpError(403, 'Назначать задачи другим может только подтверждённый руководитель');
      const ids = deptMemberIds(ctx.user);
      if (!ids.length) throw bad('В подразделении нет подтверждённых сотрудников', 'owner_id');
      for (const id of ids) {
        run('INSERT INTO tasks (owner_id, creator_id, title, description, due, status, priority, created_at) VALUES (?,?,?,?,?,?,?,?)', id, ctx.user.id, title, clean(b.description, 1000), due, 'new', priority, now());
        notify(id, `Новая задача от руководителя: «${title}»${due ? ` (срок: ${due})` : ''}`, '#/activity/tasks');
      }
      return { count: ids.length };
    }
    let owner = ctx.user.id;
    if (b.owner_id && Number(b.owner_id) !== ctx.user.id) {
      if (ctx.user.role !== 'leader' || !ctx.user.verified) throw new HttpError(403, 'Назначать задачи другим может только подтверждённый руководитель');
      if (!deptMemberIds(ctx.user).includes(Number(b.owner_id))) throw new HttpError(403, 'Сотрудник не из вашего подразделения');
      owner = Number(b.owner_id);
    }
    const id = run('INSERT INTO tasks (owner_id, creator_id, title, description, due, status, priority, created_at) VALUES (?,?,?,?,?,?,?,?)',
      owner, ctx.user.id, title, clean(b.description, 1000), due, 'new', priority, now()).id;
    if (owner !== ctx.user.id) notify(owner, `Новая задача от руководителя: «${title}»${due ? ` (срок: ${due})` : ''}`, '#/activity/tasks');
    return { task: taskView(get('SELECT * FROM tasks WHERE id = ?', id)) };
  });

  r('PATCH', '/api/tasks/:id', async (ctx) => {
    const t = get('SELECT * FROM tasks WHERE id = ?', Number(ctx.params.id));
    if (!t || (t.owner_id !== ctx.user.id && t.creator_id !== ctx.user.id)) throw new HttpError(404, 'Задача не найдена');
    const b = ctx.body;
    let { title, description, due, priority, status, done_at } = t;
    if ('status' in b) {
      if (!STATUSES.includes(b.status)) throw bad('Неверный статус');
      status = b.status; done_at = status === 'done' ? now() : null;
    }
    if (t.creator_id === ctx.user.id) {
      if ('title' in b) { title = clean(b.title, 160); if (title.length < 2) throw bad('Укажите название задачи', 'title'); }
      if ('description' in b) description = clean(b.description, 1000);
      if ('due' in b) { due = clean(b.due, 10); if (due && !validDate(due)) throw bad('Неверная дата', 'due'); }
      if ('priority' in b && PRIORITIES.includes(b.priority)) priority = b.priority;
    }
    run('UPDATE tasks SET title=?, description=?, due=?, priority=?, status=?, done_at=? WHERE id=?', title, description, due, priority, status, done_at, t.id);
    if (status === 'done' && t.status !== 'done' && t.creator_id !== t.owner_id && t.owner_id === ctx.user.id) {
      notify(t.creator_id, `${ctx.user.full_name || ctx.user.login} выполнил(а) задачу «${title}»`, '#/team/tasks');
    }
    return { task: taskView(get('SELECT * FROM tasks WHERE id = ?', t.id)) };
  });

  r('DELETE', '/api/tasks/:id', async (ctx) => {
    const t = get('SELECT * FROM tasks WHERE id = ?', Number(ctx.params.id));
    if (!t || t.creator_id !== ctx.user.id) throw new HttpError(404, 'Задача не найдена');
    run('DELETE FROM tasks WHERE id = ?', t.id);
    return { ok: true };
  });

  // ---- Календарь: задачи, цели плана, мероприятия, сроки документов за месяц ----
  r('GET', '/api/calendar', async (ctx) => {
    const d = new Date();
    const month = /^\d{4}-\d{2}$/.test(ctx.query.month || '') ? ctx.query.month : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const from = `${month}-01`, to = `${month}-31`, me = ctx.user.id;
    const items = [
      ...all("SELECT id, title, due, status, priority FROM tasks WHERE owner_id = ? AND due BETWEEN ? AND ?", me, from, to)
        .map(t => ({ date: t.due, kind: 'task', title: t.title, done: t.status === 'done', high: t.priority === 'high', link: '#/activity/tasks' })),
      ...all('SELECT id, title, due, done FROM plan_items WHERE user_id = ? AND due BETWEEN ? AND ?', me, from, to)
        .map(p => ({ date: p.due, kind: 'plan', title: p.title, done: !!p.done, link: '#/profile/plan' })),
      ...all('SELECT e.id, e.title, e.date, e.place, (SELECT 1 FROM event_signups s WHERE s.event_id = e.id AND s.user_id = ?) AS joined FROM events e WHERE e.date BETWEEN ? AND ?', me, from, to)
        .map(e => ({ date: e.date, kind: 'event', title: e.title, place: e.place, joined: !!e.joined, link: '#/events' })),
      ...all("SELECT id, title, expires FROM documents WHERE user_id = ? AND expires BETWEEN ? AND ?", me, from, to)
        .map(x => ({ date: x.expires, kind: 'doc', title: `Истекает: ${x.title}`, link: '#/activity/docs' })),
    ].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    return { month, items };
  });

  // ---- Заметки ----------------------------------------------------------------------------
  r('GET', '/api/notes', async (ctx) => ({ notes: all('SELECT * FROM notes WHERE user_id = ? ORDER BY updated_at DESC', ctx.user.id) }));
  r('POST', '/api/notes', async (ctx) => {
    const title = clean(ctx.body.title, 120), body = clean(ctx.body.body, 5000);
    if (!title && !body) throw bad('Заметка пустая');
    const color = NOTE_COLORS.includes(ctx.body.color) ? ctx.body.color : 'orange';
    const id = run('INSERT INTO notes (user_id, title, body, color, created_at, updated_at) VALUES (?,?,?,?,?,?)', ctx.user.id, title, body, color, now(), now()).id;
    return { note: get('SELECT * FROM notes WHERE id = ?', id) };
  });
  r('PATCH', '/api/notes/:id', async (ctx) => {
    const n = get('SELECT * FROM notes WHERE id = ? AND user_id = ?', Number(ctx.params.id), ctx.user.id);
    if (!n) throw new HttpError(404, 'Заметка не найдена');
    const title = 'title' in ctx.body ? clean(ctx.body.title, 120) : n.title;
    const body = 'body' in ctx.body ? clean(ctx.body.body, 5000) : n.body;
    const color = NOTE_COLORS.includes(ctx.body.color) ? ctx.body.color : n.color;
    run('UPDATE notes SET title=?, body=?, color=?, updated_at=? WHERE id=?', title, body, color, now(), n.id);
    return { note: get('SELECT * FROM notes WHERE id = ?', n.id) };
  });
  r('DELETE', '/api/notes/:id', async (ctx) => {
    run('DELETE FROM notes WHERE id = ? AND user_id = ?', Number(ctx.params.id), ctx.user.id);
    return { ok: true };
  });

  // ---- Личный план ------------------------------------------------------------------------------
  r('GET', '/api/plan', async (ctx) => ({ items: all('SELECT * FROM plan_items WHERE user_id = ? ORDER BY done, CASE WHEN due = \'\' THEN 1 ELSE 0 END, due, id', ctx.user.id) }));
  r('POST', '/api/plan', async (ctx) => {
    const title = clean(ctx.body.title, 160);
    if (title.length < 2) throw bad('Опишите цель', 'title');
    const due = clean(ctx.body.due, 10);
    if (due && !validDate(due)) throw bad('Неверная дата', 'due');
    const id = run('INSERT INTO plan_items (user_id, title, due, done, created_at) VALUES (?,?,?,0,?)', ctx.user.id, title, due, now()).id;
    return { item: get('SELECT * FROM plan_items WHERE id = ?', id) };
  });
  r('PATCH', '/api/plan/:id', async (ctx) => {
    const it = get('SELECT * FROM plan_items WHERE id = ? AND user_id = ?', Number(ctx.params.id), ctx.user.id);
    if (!it) throw new HttpError(404, 'Пункт не найден');
    const done = 'done' in ctx.body ? (ctx.body.done ? 1 : 0) : it.done;
    const title = 'title' in ctx.body ? clean(ctx.body.title, 160) || it.title : it.title;
    run('UPDATE plan_items SET done = ?, title = ? WHERE id = ?', done, title, it.id);
    return { item: get('SELECT * FROM plan_items WHERE id = ?', it.id) };
  });
  r('DELETE', '/api/plan/:id', async (ctx) => {
    run('DELETE FROM plan_items WHERE id = ? AND user_id = ?', Number(ctx.params.id), ctx.user.id);
    return { ok: true };
  });

  // ---- Служебные заявки ------------------------------------------------------------------------------
  r('GET', '/api/requests', async (ctx) => ({
    requests: all('SELECT * FROM requests WHERE user_id = ? ORDER BY id DESC LIMIT 50', ctx.user.id).map(x => ({ ...x, title: REQUEST_TYPES.find(t => t.id === x.type)?.title || x.type })),
  }));
  r('POST', '/api/requests', async (ctx) => {
    if (needsVerification(ctx.user.role) && !ctx.user.verified) throw new HttpError(403, 'Служебные заявки доступны после подтверждения статуса кадровой службой');
    const type = REQUEST_TYPES.find(t => t.id === ctx.body.type);
    if (!type) throw bad('Выберите тип заявки', 'type');
    const text = clean(ctx.body.text, 1000);
    if (text.length < 5) throw bad('Опишите заявку подробнее', 'text');
    const id = run('INSERT INTO requests (user_id, type, text, status, created_at) VALUES (?,?,?,?,?)', ctx.user.id, type.id, text, 'pending', now()).id;
    if (ctx.user.department) {
      for (const l of all("SELECT id FROM users WHERE role = 'leader' AND verified = 1 AND department = ?", ctx.user.department)) {
        notify(l.id, `Новая заявка «${type.title}» от ${ctx.user.full_name || ctx.user.login}`, '#/team/tasks');
      }
    }
    return { request: { ...get('SELECT * FROM requests WHERE id = ?', id), title: type.title } };
  });
  r('DELETE', '/api/requests/:id', async (ctx) => {
    const x = get('SELECT * FROM requests WHERE id = ? AND user_id = ?', Number(ctx.params.id), ctx.user.id);
    if (!x) throw new HttpError(404, 'Заявка не найдена');
    if (x.status !== 'pending') throw bad('Рассмотренную заявку удалить нельзя');
    run('DELETE FROM requests WHERE id = ?', x.id);
    return { ok: true };
  });

  // ---- Сообщения ---------------------------------------------------------------------------------------
  r('GET', '/api/messages/threads', async (ctx) => {
    const me = ctx.user.id;
    const rows = all(`SELECT * FROM messages WHERE id IN (
      SELECT MAX(id) FROM messages WHERE from_id = ? OR to_id = ? GROUP BY CASE WHEN from_id = ? THEN to_id ELSE from_id END) ORDER BY id DESC`, me, me, me);
    return {
      threads: rows.map(m => {
        const peerId = m.from_id === me ? m.to_id : m.from_id;
        const peer = get('SELECT * FROM users WHERE id = ?', peerId);
        const unread = get('SELECT COUNT(*) AS n FROM messages WHERE from_id = ? AND to_id = ? AND read_at IS NULL', peerId, me).n;
        return { peer: userCard(peer), last: { body: m.body, created_at: m.created_at, mine: m.from_id === me }, unread };
      }),
    };
  });
  r('GET', '/api/messages/with/:id', async (ctx) => {
    const peer = get('SELECT * FROM users WHERE id = ?', Number(ctx.params.id));
    if (!peer) throw new HttpError(404, 'Пользователь не найден');
    const me = ctx.user.id;
    run('UPDATE messages SET read_at = ? WHERE from_id = ? AND to_id = ? AND read_at IS NULL', now(), peer.id, me);
    const after = Number(ctx.query.after) || 0;
    const rows = all('SELECT * FROM (SELECT * FROM messages WHERE ((from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?)) AND id > ? ORDER BY id DESC LIMIT 200) ORDER BY id', me, peer.id, peer.id, me, after);
    const readUpto = get('SELECT MAX(id) AS m FROM messages WHERE from_id = ? AND to_id = ? AND read_at IS NOT NULL', me, peer.id).m || 0;
    return { peer: userCard(peer), read_upto: readUpto, messages: rows.map(m => ({ id: m.id, body: m.body, created_at: m.created_at, mine: m.from_id === me })) };
  });
  r('POST', '/api/messages', async (ctx) => {
    const to = Number(ctx.body.to);
    const body = clean(ctx.body.body, 2000);
    if (!body) throw bad('Введите сообщение');
    if (to === ctx.user.id) throw bad('Нельзя написать самому себе');
    if (!get('SELECT 1 FROM users WHERE id = ?', to)) throw new HttpError(404, 'Пользователь не найден');
    const recent = get('SELECT COUNT(*) AS n FROM messages WHERE from_id = ? AND created_at > ?', ctx.user.id, new Date(Date.now() - 60000).toISOString()).n;
    if (recent >= 30) throw new HttpError(429, 'Слишком много сообщений за минуту');
    const id = run('INSERT INTO messages (from_id, to_id, body, created_at) VALUES (?,?,?,?)', ctx.user.id, to, body, now()).id;
    return { message: { id, body, created_at: now(), mine: true } };
  });
  r('GET', '/api/counters', async (ctx) => ({
    messages: get('SELECT COUNT(*) AS n FROM messages WHERE to_id = ? AND read_at IS NULL', ctx.user.id).n,
    notifications: get('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read = 0', ctx.user.id).n,
  }));

  // ---- Уведомления ------------------------------------------------------------------------------------------
  r('GET', '/api/notifications', async (ctx) => ({ items: all('SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 60', ctx.user.id) }));
  r('POST', '/api/notifications/read', async (ctx) => {
    if (ctx.body.id) run('UPDATE notifications SET read = 1 WHERE id = ? AND user_id = ?', Number(ctx.body.id), ctx.user.id);
    else run('UPDATE notifications SET read = 1 WHERE user_id = ?', ctx.user.id);
    return { ok: true };
  });
  r('POST', '/api/notifications/clear', async (ctx) => {
    run('DELETE FROM notifications WHERE user_id = ?', ctx.user.id);
    return { ok: true };
  });

  // ---- Избранное ------------------------------------------------------------------------------------------------
  r('GET', '/api/bookmarks', async (ctx) => {
    const rows = all('SELECT * FROM bookmarks WHERE user_id = ? ORDER BY created_at DESC', ctx.user.id);
    return {
      items: rows.map(b => ({
        ...b,
        link: b.kind === 'user' ? `#/u/${b.ref}` : b.kind === 'course' ? `#/prep/courses/${b.ref}` : '#/prep/npa',
      })),
    };
  });
  r('POST', '/api/bookmarks', async (ctx) => {
    const kind = ctx.body.kind, ref = String(ctx.body.ref ?? '');
    let title = null;
    if (kind === 'npa') title = NPA.find(n => n.id === ref)?.title;
    else if (kind === 'course') title = COURSES.find(c => c.id === ref)?.title;
    else if (kind === 'user') title = get('SELECT full_name, login FROM users WHERE id = ?', Number(ref)) && (get('SELECT full_name, login FROM users WHERE id = ?', Number(ref)).full_name || ref);
    else throw bad('Неверный тип');
    if (!title) throw new HttpError(404, 'Объект не найден');
    const ex = get('SELECT 1 FROM bookmarks WHERE user_id = ? AND kind = ? AND ref = ?', ctx.user.id, kind, ref);
    if (ex) { run('DELETE FROM bookmarks WHERE user_id = ? AND kind = ? AND ref = ?', ctx.user.id, kind, ref); return { bookmarked: false }; }
    run('INSERT INTO bookmarks (user_id, kind, ref, title, created_at) VALUES (?,?,?,?,?)', ctx.user.id, kind, ref, title, now());
    return { bookmarked: true };
  });
}

// Автоматические напоминания: сроки задач, истекающие документы, мероприятия. Каждое напоминание отправляется один раз.
import { db, get, all, run, now } from './db.js';
import { notify } from './lib.js';
import { EXERCISES } from './content.js';

db.exec('CREATE TABLE IF NOT EXISTS reminders (key TEXT PRIMARY KEY, created_at TEXT NOT NULL)');

/** Локальная дата сервера со смещением в днях, формат YYYY-MM-DD. */
export function localDate(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86400000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const fmt = (s) => { const [y, m, d] = s.split('-'); return `${d}.${m}.${y}`; };

function once(key, fn) {
  if (get('SELECT 1 FROM reminders WHERE key = ?', key)) return 0;
  run('INSERT INTO reminders (key, created_at) VALUES (?, ?)', key, now());
  fn();
  return 1;
}

export function runReminders() {
  const today = localDate(0), tomorrow = localDate(1), in30 = localDate(30);
  let sent = 0;
  for (const t of all("SELECT id, owner_id, title, due FROM tasks WHERE status != 'done' AND due = ?", tomorrow)) {
    sent += once(`task-soon:${t.id}:${t.due}`, () => notify(t.owner_id, `Завтра срок задачи «${t.title}»`, '#/activity/tasks'));
  }
  for (const t of all("SELECT id, owner_id, creator_id, title, due FROM tasks WHERE status != 'done' AND due != '' AND due < ?", today)) {
    sent += once(`task-overdue:${t.id}:${t.due}`, () => {
      notify(t.owner_id, `Просрочена задача «${t.title}» (срок ${fmt(t.due)})`, '#/activity/tasks');
      if (t.creator_id !== t.owner_id) notify(t.creator_id, `Сотрудник не выполнил в срок задачу «${t.title}»`, '#/team/tasks');
    });
  }
  for (const d of all("SELECT id, user_id, title, expires FROM documents WHERE expires != '' AND expires <= ?", in30)) {
    const expired = d.expires < today;
    sent += once(`doc:${d.id}:${d.expires}:${expired ? 'x' : 's'}`, () => notify(d.user_id, expired ? `Истёк срок действия документа «${d.title}»` : `Срок действия документа «${d.title}» истекает ${fmt(d.expires)}`, '#/activity/docs'));
  }
  for (const e of all('SELECT e.id, e.title, e.place, s.user_id FROM events e JOIN event_signups s ON s.event_id = e.id WHERE e.date = ?', tomorrow)) {
    sent += once(`event:${e.id}:${e.user_id}`, () => notify(e.user_id, `Завтра мероприятие «${e.title}»${e.place ? ` — ${e.place}` : ''}`, '#/events'));
  }
  for (const p of all('SELECT id, user_id, title, due FROM plan_items WHERE done = 0 AND due = ?', tomorrow)) {
    sent += once(`plan:${p.id}:${p.due}`, () => notify(p.user_id, `Завтра срок цели плана: «${p.title}»`, '#/profile/plan'));
  }
  // сроки годности нормативов: предупреждаем за 14 дней и сообщаем, когда результат устарел (по одному разу на результат)
  const VALID = Number(process.env.NORM_VALID_DAYS) || 180;
  for (const x of all("SELECT r.id, r.user_id, r.exercise, r.created_at FROM results r WHERE r.status = 'accepted' AND r.id = (SELECT MAX(id) FROM results WHERE user_id = r.user_id AND exercise = r.exercise AND status = 'accepted')")) {
    const left = VALID - Math.floor((Date.now() - Date.parse(x.created_at)) / 86400000);
    const title = EXERCISES[x.exercise]?.title; if (!title || EXERCISES[x.exercise].category !== 'sport') continue;
    if (left < 0) sent += once(`norm-expired:${x.id}`, () => notify(x.user_id, `Результат по нормативу «${title}» устарел — пересдайте`, '#/fitcard'));
    else if (left <= 14) sent += once(`norm-soon:${x.id}`, () => notify(x.user_id, `Через ${left} дн. истекает срок результата по нормативу «${title}»`, '#/fitcard'));
  }
  return sent;
}

export function scheduleReminders() {
  const tick = () => { try { runReminders(); } catch (e) { console.error('[DAISAR] Напоминания:', e.message); } };
  setTimeout(tick, 4000);
  setInterval(tick, 60 * 60 * 1000).unref();
}

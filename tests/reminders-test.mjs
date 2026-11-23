// Напоминания: сроки задач, просрочка, документы, мероприятия; каждое отправляется один раз.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'arlan-rem-'));
process.env.ARLAN_DATA = tmp;
const { run, all, now } = await import('../server/db.js');
const { runReminders, localDate } = await import('../server/reminders.js');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) { fails++; process.exitCode = 1; } };

const mk = (login) => run("INSERT INTO users (login, email, pass_hash, pass_salt, role, full_name, created_at) VALUES (?,?,'x','x','employee',?,?)", login, login + '@x.kz', login, now()).id;
const a = mk('a'), b = mk('b');
run('INSERT INTO tasks (owner_id, creator_id, title, due, status, created_at) VALUES (?,?,?,?,?,?)', a, b, 'Завтрашняя', localDate(1), 'new', now());
run('INSERT INTO tasks (owner_id, creator_id, title, due, status, created_at) VALUES (?,?,?,?,?,?)', a, b, 'Просроченная', localDate(-2), 'progress', now());
run('INSERT INTO tasks (owner_id, creator_id, title, due, status, created_at) VALUES (?,?,?,?,?,?)', a, b, 'Сделанная', localDate(-2), 'done', now());
run('INSERT INTO documents (user_id, title, expires, created_at) VALUES (?,?,?,?)', a, 'Удостоверение', localDate(10), now());
run('INSERT INTO documents (user_id, title, expires, created_at) VALUES (?,?,?,?)', a, 'Старая справка', localDate(-5), now());
run('INSERT INTO documents (user_id, title, expires, created_at) VALUES (?,?,?,?)', a, 'Паспорт', localDate(400), now());
const ev = run('INSERT INTO events (title, date, place) VALUES (?,?,?)', 'Встреча', localDate(1), 'Астана').id;
run('INSERT INTO event_signups (event_id, user_id) VALUES (?,?)', ev, a);

const sent = runReminders();
const na = all('SELECT text FROM notifications WHERE user_id = ?', a).map(x => x.text);
const nb = all('SELECT text FROM notifications WHERE user_id = ?', b).map(x => x.text);
ok(na.some(t => t.includes('Завтра срок задачи «Завтрашняя»')), 'task due tomorrow reminder');
ok(na.some(t => t.includes('Просрочена задача «Просроченная»')) && nb.some(t => t.includes('не выполнил в срок')), 'overdue task -> owner and assigner');
ok(!na.some(t => t.includes('Сделанная')), 'done task ignored');
ok(na.some(t => t.includes('«Удостоверение» истекает')) && na.some(t => t.includes('Истёк срок действия документа «Старая справка»')), 'document expiring/expired reminders');
ok(!na.some(t => t.includes('Паспорт')), 'far expiry ignored');
ok(na.some(t => t.includes('Завтра мероприятие «Встреча»')), 'event reminder for signed-up user');
ok(sent === 5, 'one reminder per event, 5 total (got ' + sent + ')');
ok(runReminders() === 0, 'second run sends nothing (no duplicates)');
const ago = (d) => new Date(Date.now() - d * 86400000).toISOString();
run("INSERT INTO results (user_id, exercise, value, pct, created_at) VALUES (?,?,?,?,?)", a, 'pullups', 10, 67, ago(172));
run("INSERT INTO results (user_id, exercise, value, pct, created_at) VALUES (?,?,?,?,?)", a, 'pushups', 30, 60, ago(200));
run("INSERT INTO results (user_id, exercise, value, pct, created_at) VALUES (?,?,?,?,?)", a, 'plank', 60, 50, ago(5));
run("INSERT INTO results (user_id, exercise, value, pct, created_at, status) VALUES (?,?,?,?,?,'pending')", a, 'plank', 90, 75, ago(190));
const nn = runReminders(); const nt = all('SELECT text FROM notifications WHERE user_id = ?', a).map(x => x.text);
ok(nn === 2 && nt.some(t => /Через \d+ дн\. истекает срок результата по нормативу «Подтягивание»/.test(t)) && nt.some(t => /«Отжимание» устарел/.test(t)), 'norm expiry: предупреждение за 14 дней и «устарел»; свежий и ожидающий зачёта результаты игнорируются (got ' + nn + ')');
ok(runReminders() === 0, 'norm expiry: без дублей');
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* база может быть ещё открыта */ }
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
process.exit(fails ? 1 : 0);

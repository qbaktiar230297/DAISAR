// Сквозная проверка API: node tests/api-test.mjs (сервер должен быть запущен на :3001, база — свежая с демо-данными)
import { randomUUID } from 'node:crypto';
import { makeIin } from '../server/iin.js';
const B = process.env.BASE || 'http://localhost:3001';
class Client {
  constructor() { this.cookies = new Map(); }
  get cookie() { return [...this.cookies].map(([key, value]) => `${key}=${value}`).join('; '); }
  async req(method, url, body, raw, ctype, extraHeaders = {}) {
    const headers = { 'X-Requested-With': 'arlan', ...extraHeaders };
    if (this.cookie) headers.Cookie = this.cookie;
    let b;
    if (raw) { b = raw; headers['Content-Type'] = ctype; } else if (body !== undefined) { b = JSON.stringify(body); headers['Content-Type'] = 'application/json'; }
    const r = await fetch(B + url, { method, headers, body: b });
    for (const header of r.headers.getSetCookie()) {
      const [name, value] = header.split(';')[0].split('=');
      if (value) this.cookies.set(name, value);
      else this.cookies.delete(name);
    }
    const ct = r.headers.get('content-type') || '';
    const data = ct.includes('json') ? await r.json() : await r.arrayBuffer();
    return { status: r.status, data, headers: r.headers };
  }
}
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) { fails++; process.exitCode = 1; } };
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const pdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');

const a = new Client();
const login = 'tester' + (Date.now() % 100000);
let r = await a.req('POST', '/api/auth/register', { role: 'employee', login, password: 'weak', email: login + '@x.kz', phone: '+7 701 000 00 01', iin: makeIin('1991-02-03', true, 9000), profile: { last_name: 'Тестов', first_name: 'Тест' } });
ok(r.status === 400, 'weak password rejected: ' + r.data.error);
r = await a.req('POST', '/api/auth/register', { role: 'candidate', login: login + 'x', password: 'Passw0rdX', email: login + 'x@x.kz', phone: '', iin: '123456789012', profile: { last_name: 'A', first_name: 'B' } });
ok(r.status === 400 && r.data.field === 'iin', 'IIN with bad checksum rejected: ' + r.data.error);
r = await a.req('POST', '/api/auth/register', { role: 'candidate', login: login + 'y', password: 'Passw0rdX', email: login + 'y@x.kz', phone: '', iin: makeIin('1991-02-05'), profile: { last_name: 'A', first_name: 'B', birth_date: '1990-01-01' } });
ok(r.status === 400 && r.data.field === 'birth_date', 'birth date must match IIN');
const iin = makeIin('1991-02-03', true, Date.now() % 5000);
r = await a.req('POST', '/api/auth/register', { role: 'employee', login, password: 'Passw0rdX', email: login + '@x.kz', phone: '+7 701 000 00 01', iin, department: 'Управление уголовной полиции, г. Астана', profile: { last_name: 'Тестов', first_name: 'Тест', middle_name: 'Тестович', height: '180' } });
ok(r.status === 200 && r.data.user.full_name === 'Тестов Тест Тестович', 'register ok');
const me = r.data.user;
r = await a.req('POST', '/api/auth/register', { role: 'employee', login, password: 'Passw0rdX', email: 'o' + login + '@x.kz', phone: '', iin: makeIin('1991-02-04'), profile: { last_name: 'A', first_name: 'B' } });
ok(r.status === 409, 'duplicate login rejected');
r = await a.req('POST', '/api/files?kind=avatar&name=a.png', undefined, Buffer.from('not an image at all, just text'), 'image/png');
ok(r.status === 400, 'fake image rejected: ' + r.data.error);
r = await a.req('POST', '/api/files?kind=award_photo&name=m.png', undefined, png, 'image/png');
ok(r.status === 200, 'photo upload'); const photo = r.data.file;
r = await a.req('POST', '/api/files?kind=award_scan&name=doc.pdf', undefined, pdf, 'application/pdf');
ok(r.status === 200, 'scan upload'); const scan = r.data.file;
r = await a.req('POST', '/api/awards', { type: 'medal', title: 'Медаль теста', issuer: 'МВД', date: '2024-05-01', description: 'd', photo_id: photo.id, scan_id: scan.id });
ok(r.status === 200 && r.data.award.photo_url && r.data.award.scan, 'award created with photo+scan');
const award = r.data.award;
r = await a.req('POST', '/api/awards', { type: 'medal', title: 'X', date: '2999-01-01' });
ok(r.status === 400, 'future date rejected');

// другой пользователь видит
const b = new Client();
r = await b.req('POST', '/api/auth/login', { login: 'batyrov.me', password: 'Arlan2026', role: 'employee' });
ok(r.status === 200, 'batyrov login');
r = await new Client().req('POST', '/api/auth/login', { login: 'batyrov.me', password: 'Arlan2026', role: 'leader' });
ok(r.status === 403, 'wrong role rejected: ' + r.data.error);
r = await b.req('GET', `/api/awards?user=${me.id}`);
ok(r.data.awards.length === 1 && !r.data.hidden && r.data.awards[0].scan === null, 'other user sees award without its scan by default');
r = await b.req('GET', award.photo_url);
ok(r.status === 200 && r.data.byteLength === png.length && r.headers.get('cache-control').includes('no-store'), 'other user can load photo without caching');
const anon = new Client();
r = await anon.req('GET', award.photo_url);
ok(r.status === 401, 'anonymous cannot load photo');
r = await b.req('GET', award.scan.url);
ok(r.status === 404, 'award scan is private by default, including its direct link');
await a.req('PATCH', '/api/me/visibility', { award_scans: true });
r = await b.req('GET', award.scan.url);
ok(r.status === 200, 'other can load scan after owner shares it');
const unattached = (await a.req('POST', '/api/files?kind=award_photo&name=unattached.png', undefined, png, 'image/png')).data.file;
r = await b.req('GET', unattached.url);
ok(r.status === 404, 'an upload is private until attached to an award');
await a.req('PATCH', '/api/me/visibility', { awards: false });
r = await b.req('GET', `/api/awards?user=${me.id}`);
ok(r.data.hidden === true && r.data.awards.length === 0, 'hidden awards not shown');
r = await b.req('GET', award.photo_url);
ok(r.status === 404, 'hidden photo not loadable (' + r.status + ')');
r = await b.req('GET', `/api/users/${me.id}`);
ok(r.data.awards.visible === false && r.data.user.profile.height === undefined, 'public view hides biometrics/awards');
await a.req('PATCH', '/api/me/visibility', { awards: true });
await a.req('PATCH', '/api/me/visibility', { service: false });
r = await b.req('GET', `/api/users/${me.id}`);
ok(r.data.user.department === '' && r.data.user.hidden.includes('service'), 'service setting hides department in public profile');
r = await b.req('GET', '/api/search?q=' + encodeURIComponent('Уголовной полиции'));
ok(!r.data.people.some(u => u.id === me.id), 'directory search does not match hidden service fields');
r = await a.req('GET', `/api/users/${me.id}`);
ok(!!r.data.user.department, 'owner still sees hidden service fields');
await a.req('PATCH', '/api/me/visibility', { service: true });
r = await b.req('PATCH', `/api/awards/${award.id}`, { title: 'hack', type: 'medal' });
ok(r.status === 404, 'cannot edit foreign award');
r = await b.req('DELETE', `/api/awards/${award.id}`);
ok(r.status === 404, 'cannot delete foreign award');
const raw = await fetch(B + '/api/awards', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: a.cookie }, body: '{}' });
ok(raw.status === 403, 'csrf header required');

// спорт меняет шкалу
r = await a.req('GET', '/api/skills');
const before = r.data.skills.sport.pct;
r = await a.req('POST', '/api/results', { exercise: 'pullups', value: 15 });
ok(r.data.after > before && r.data.result.grade === 'Отлично', `sport scale grows ${before} -> ${r.data.after}`);
r = await a.req('POST', '/api/results', { exercise: 'run1000', value: 240 });
ok(r.data.result.grade === 'Хорошо', 'run1000 240s => Хорошо');
r = await a.req('POST', '/api/results', { exercise: 'sprint100', value: 13 });
ok(r.data.result.pct === 100, 'sprint 13s => 100%');
r = await a.req('POST', '/api/results', { exercise: 'pullups', value: 999 });
ok(r.status === 400, 'out-of-range rejected');
  r = await a.req('GET', '/api/quiz/law?practice=1'); const drill = r.data.questions;
  ok(r.status === 200 && drill.length === 15 && drill.every(x => x.id.startsWith('law:') && x.explanation && x.options.some(o => o.i === x.answer)), 'тренировка: верный ответ и пояснение приходят с вопросом');
  r = await a.req('GET', '/api/quiz/all?practice=1'); ok(r.status === 200 && r.data.questions.length === 55 && new Set(r.data.questions.map(x => x.topic)).size === 4 && new Set(r.data.questions.map(x => x.id)).size === 55, 'тренировка: вопросы всех тем для пробного экзамена');
  r = await a.req('GET', '/api/quiz/nothing?practice=1'); ok(r.status === 404, 'тренировка: неизвестная тема отклоняется');
  r = await a.req('GET', '/api/quiz/law'); ok(r.data.questions.every(x => !('answer' in x) && !('explanation' in x)), 'тест на оценку верных ответов не раскрывает');
r = await a.req('GET', '/api/quiz/constitution');
ok(r.data.questions.length === 10 && !JSON.stringify(r.data).includes('"a":'), 'quiz has no answers leaked');
r = await a.req('POST', '/api/quiz/constitution', { answers: [] });
ok(r.data.score === 0, 'empty quiz = 0');
r = await a.req('POST', '/api/tasks', { title: 'Моя задача', due: '2030-01-01' }); ok(r.status === 200, 'task created');
r = await a.req('POST', '/api/requests', { type: 'leave', text: 'Прошу отпуск на неделю' }); ok(r.status === 403, 'unverified employee cannot file service requests');
ok(r.data.error && r.data.error.includes('подтверждения'), 'explains why');

// --- подтверждение статуса кадровой службой ---
const hr = new Client();
await hr.req('POST', '/api/auth/login', { login: 'hr.demo', password: 'Arlan2026' });
r = await a.req('GET', '/api/auth/me'); ok(r.data.user.verified === false && r.data.user.is_admin === false, 'new employee is unverified, not admin');
r = await b.req('GET', '/api/admin/pending'); ok(r.status === 403, 'non-admin cannot open admin panel');
r = await hr.req('GET', '/api/admin/pending');
ok(r.status === 200 && r.data.items.some(x => x.user.id === me.id), 'admin sees pending registration');
ok(r.data.items.some(x => x.user.login === 'newbie.demo'), 'seeded pending request visible');
const docFile = (await a.req('POST', '/api/files?kind=document&name=hr.pdf', undefined, pdf, 'application/pdf')).data.file;
const doc = (await a.req('POST', '/api/documents', { title: 'Документ для проверки', file_id: docFile.id })).data.document;
r = await hr.req('GET', docFile.url);
ok(r.status === 404, 'staff verification does not expose unshared documents');
r = await a.req('PATCH', `/api/documents/${doc.id}`, { share_with_hr: true });
ok(r.status === 200, 'owner can share a document for the active verification');
r = await hr.req('GET', '/api/admin/pending');
ok(r.data.items.find(x => x.user.id === me.id).documents.some(d => d.url === docFile.url), 'shared document is shown in the HR application');
r = await hr.req('GET', docFile.url);
ok(r.status === 200, 'HR can open the shared document during verification');
r = await b.req('GET', docFile.url);
ok(r.status === 404, 'HR sharing does not expose the document to other users');
r = await a.req('PATCH', `/api/documents/${doc.id}`, { share_with_hr: false });
ok(r.status === 200, 'owner can revoke HR access');
r = await hr.req('GET', docFile.url);
ok(r.status === 404, 'HR cannot open the revoked document');
await a.req('PATCH', `/api/documents/${doc.id}`, { share_with_hr: true });
const lead0 = new Client(); await lead0.req('POST', '/api/auth/login', { login: 'leader.demo', password: 'Arlan2026' });
r = await lead0.req('GET', '/api/dept?period=month');
ok(!r.data.members.some(m => m.user.id === me.id), 'unverified employee is NOT in leader dept list');
r = await lead0.req('POST', '/api/tasks', { title: 'Задача неподтверждённому', owner_id: me.id }); ok(r.status === 403, 'leader cannot assign tasks to unverified employee');
r = await hr.req('POST', `/api/admin/verify/${me.id}`, { approve: true, comment: 'Проверено' }); ok(r.status === 200, 'admin approves');
r = await hr.req('GET', docFile.url);
ok(r.status === 404, 'the approval automatically revokes HR access');
r = await a.req('GET', '/api/auth/me'); ok(r.data.user.verified === true, 'employee now verified');
r = await a.req('POST', '/api/requests', { type: 'leave', text: 'Прошу отпуск на неделю' }); ok(r.status === 200, 'verified employee can file service requests');
const reqId = r.data.request.id;

const l = new Client();
await l.req('POST', '/api/auth/login', { login: 'leader.demo', password: 'Arlan2026' });
r = await l.req('GET', '/api/dept?period=month');
ok(r.status === 200 && r.data.members.some(m => m.user.id === me.id), 'leader sees new member of same dept');
ok(r.data.requests.some(x => x.id === reqId), 'leader sees request');
r = await l.req('POST', `/api/dept/requests/${reqId}/decide`, { status: 'approved', comment: 'ок' }); ok(r.status === 200, 'request approved');
r = await l.req('POST', '/api/tasks', { title: 'От руководителя', owner_id: me.id }); ok(r.status === 200, 'leader assigns task');
r = await l.req('POST', '/api/dept/evaluate', { user_id: me.id, score: 88, note: 'ok' }); ok(r.status === 200, 'interview evaluated');
r = await b.req('GET', '/api/dept'); ok(r.status === 403, 'employee cannot access dept');

const searchAudit = encodeURIComponent('тЕсТоВ');
r = await hr.req('GET', `/api/admin/audit?action=document.access&q=${searchAudit}`);
ok(r.status === 200 && r.data.items.length === 1 && r.data.items[0].target_user_id === me.id && r.data.items[0].actor_name, 'audit records only successful HR document access and matches Cyrillic regardless of case');
ok(r.data.items[0]?.detail === `Файл №${docFile.id}`, 'document audit identifies the file without storing its name');
r = await hr.req('GET', `/api/admin/audit?action=document.share&q=${searchAudit}&limit=1`);
const beforeAudit = r.data.next_before;
ok(r.data.items.length === 1 && beforeAudit === r.data.items[0].id, 'audit returns a cursor when more filtered events exist');
r = await hr.req('GET', `/api/admin/audit?action=document.share&q=${searchAudit}&limit=1&before=${beforeAudit}`);
ok(r.data.items.length === 1 && r.data.items[0].id < beforeAudit && r.data.next_before === null, 'audit pagination retains its filters and does not repeat events');
r = await hr.req('GET', '/api/admin/audit?action=document.revoke');
ok(r.data.items.some(x => x.target_user_id === me.id), 'document sharing revocation is recorded');
r = await hr.req('GET', '/api/admin/audit?action=request.approve');
ok(r.data.items.some(x => x.target_user_id === me.id && x.detail === `Заявка №${reqId}`), 'audit records the service request decision without its content');
r = await b.req('GET', '/api/admin/audit?action=document.access');
ok(r.status === 403, 'audit filters are restricted to HR');

// --- смена статуса ---
const cd = new Client(); await cd.req('POST', '/api/auth/login', { login: 'candidate.demo', password: 'Arlan2026' });
r = await cd.req('POST', '/api/me/role', { role: 'candidate' }); ok(r.status === 400, 'same status rejected');
r = await cd.req('POST', '/api/me/role', { role: 'leader', comment: 'Назначен начальником отдела' });
ok(r.status === 200 && r.data.user.role === 'candidate' && r.data.user.pending_role === 'leader', 'leader request stays pending, role unchanged');
r = await cd.req('GET', '/api/dept'); ok(r.status === 403, 'pending requester has no leader access');
r = await hr.req('POST', '/api/admin/verify/3', { approve: false, comment: 'Нет подтверждающих документов' }); ok(r.status === 200, 'admin rejects status request');
r = await cd.req('GET', '/api/auth/me'); ok(r.data.user.role === 'candidate' && !r.data.user.pending_role, 'rejected: still candidate');
r = await cd.req('POST', '/api/me/role', { role: 'veteran' }); ok(r.status === 200 && r.data.user.role === 'veteran', 'switch to veteran is immediate');
r = await cd.req('POST', '/api/me/role', { role: 'employee' }); ok(r.data.user.pending_role === 'employee', 'employee request pending');
r = await cd.req('POST', '/api/me/role', { cancel: true }); ok(!r.data.user.pending_role, 'request can be withdrawn');
r = await hr.req('POST', '/api/admin/users/3/role', { role: 'candidate' }); ok(r.status === 200, 'admin can set role directly');
r = await hr.req('POST', '/api/admin/users/5/role', { role: 'candidate' }); ok(r.status === 400, 'admin cannot change own status');
r = await b.req('POST', '/api/tasks', { title: 'Задача чужому', owner_id: me.id }); ok(r.status === 403, 'employee cannot assign tasks');
r = await a.req('GET', '/api/notifications'); ok(r.data.items.length >= 3, 'notifications delivered: ' + r.data.items.length);
r = await a.req('GET', '/api/skills'); ok(r.data.skills.interview.pct === 88, 'interview score reflected');
r = await a.req('POST', '/api/messages', { to: 1, body: 'Привет' }); ok(r.status === 200, 'message sent');
r = await b.req('GET', '/api/counters'); ok(r.data.messages >= 2, 'recipient unread: ' + r.data.messages);

const browserAlerts = async client => (await client.req('GET', '/api/notifications')).data.items.filter(n => n.link === '#/settings?section=sessions');
const otherBrowser = new Client();
ok((await browserAlerts(a)).length === 0, 'initial registration does not alert the account owner');
await otherBrowser.req('POST', '/api/auth/login', { login, password: 'incorrect' });
ok((await browserAlerts(a)).length === 0, 'failed login does not send a browser alert');
await otherBrowser.req('POST', '/api/auth/login', { login, password: 'Passw0rdX' });
ok((await browserAlerts(a)).length === 1, 'existing session sees an alert for a new browser with the same user agent');
const markerOnly = new Client();
markerOnly.cookies.set('arlan_browser', otherBrowser.cookies.get('arlan_browser'));
ok((await markerOnly.req('GET', '/api/auth/me')).data.user === null, 'browser marker does not authenticate a request');
await otherBrowser.req('POST', '/api/auth/logout');
await otherBrowser.req('POST', '/api/auth/login', { login, password: 'Passw0rdX' });
ok((await browserAlerts(a)).length === 1, 'the same browser is recognized after logout');
const sessions = (await a.req('GET', '/api/me/sessions')).data.items;
ok(sessions.length === 2, 'both browser sessions are listed');
r = await a.req('POST', '/api/me/sessions/revoke', { id: sessions.find(s => !s.current).id });
ok(r.data.ok && (await otherBrowser.req('GET', '/api/auth/me')).data.user === null, 'revoked browser loses its session');
await otherBrowser.req('POST', '/api/auth/login', { login, password: 'Passw0rdX' });
ok((await browserAlerts(a)).length === 2, 'a revoked browser triggers a new alert upon login');
r = await a.req('POST', '/api/me/sessions/revoke-others');
ok(r.data.closed === 1 && (await a.req('GET', '/api/auth/me')).data.user?.id === me.id, 'ending other sessions preserves the current session');
ok((await otherBrowser.req('GET', '/api/auth/me')).data.user === null, 'ending other sessions signs out the other browser');

r = await a.req('POST', '/api/auth/password', { current: 'Passw0rdX', next: 'Newpass123' }); ok(r.status === 200, 'password changed');
await a.req('POST', '/api/auth/logout'); r = await a.req('GET', '/api/auth/me'); ok(r.data.user === null, 'logged out');
r = await a.req('POST', '/api/auth/login', { login: login.toUpperCase(), password: 'Newpass123' }); ok(r.status === 200, 'login case-insensitive with new password');
r = await anon.req('POST', '/api/auth/forgot', { login }); const code = r.data.demo_code; ok(!!code, 'forgot returns demo code');
r = await anon.req('POST', '/api/auth/reset', { login, code: '000000', password: 'Another123' }); ok(r.status === 400, 'wrong code rejected');
r = await anon.req('POST', '/api/auth/reset', { login, code, password: 'Another123' }); ok(r.status === 200, 'reset ok');
r = await a.req('POST', '/api/auth/login', { login, password: 'Another123' }); ok(r.status === 200, 'login after reset');
ok((await browserAlerts(a)).length === 3, 'password reset forgets previously recognized browsers');
r = await a.req('POST', '/api/auth/delete', { password: 'Another123' }); ok(r.status === 200, 'account deleted');
r = await b.req('GET', award.photo_url); ok(r.status === 404, 'files removed with account');

// --- нормативы, настраиваемые кадровой службой ---
r = await b.req('GET', '/api/skills'); const pullBefore = r.data.skills.sport.items.find(i => i.id === 'pullups');
r = await b.req('PUT', '/api/admin/norms', { norms: {} }); ok(r.status === 403, 'non-admin cannot change norms');
r = await hr.req('PUT', '/api/admin/norms', { norms: { pullups: { best: 30, worst: 0 } } });
ok(r.status === 200 && r.data.exercises.find(e => e.id === 'pullups').best === 30, 'admin updates norm');
r = await b.req('GET', '/api/skills'); const pullAfter = r.data.skills.sport.items.find(i => i.id === 'pullups');
ok(pullAfter.pct < pullBefore.pct && pullAfter.target === 30, `stored result is rescored under new norm (${pullBefore.pct}% -> ${pullAfter.pct}%)`);
r = await hr.req('PUT', '/api/admin/norms', { norms: { sprint100: { best: 18, worst: 13 } } }); ok(r.status === 400, 'lower-is-better norm validated');
r = await hr.req('PUT', '/api/admin/norms', { norms: {}, thresholds: { excellent: 80, good: 90, sat: 50 } }); ok(r.status === 400, 'thresholds order validated');
r = await hr.req('PUT', '/api/admin/norms', { norms: {}, thresholds: { excellent: 95, good: 75, sat: 55 } }); ok(r.status === 200, 'thresholds saved');
r = await hr.req('POST', '/api/admin/norms/reset'); ok(r.data.exercises.find(e => e.id === 'pullups').best === 15 && r.data.thresholds.excellent === 90, 'norms reset to defaults');

// --- сообщество: комментарии, модерация, мероприятия ---
const pc = new Client(); await pc.req('POST', '/api/auth/login', { login: 'candidate.demo', password: 'Arlan2026' });
r = await pc.req('POST', '/api/posts', { body: 'Пост для проверки комментариев' }); const postId = r.data.post.id;
r = await b.req('POST', `/api/posts/${postId}/comments`, { body: 'Комментарий коллеги' }); ok(r.status === 200 && r.data.count === 1, 'comment added');
const cid = r.data.comment.id;
r = await pc.req('GET', '/api/notifications'); ok(r.data.items.some(n => n.text.includes('прокомментировал')), 'author notified about comment');
r = await pc.req('DELETE', `/api/posts/${postId}/comments/${cid}`); ok(r.status === 404, 'non-author non-admin cannot delete comment');
r = await hr.req('DELETE', `/api/posts/${postId}/comments/${cid}`); ok(r.status === 200 && r.data.count === 0, 'admin moderates comment');
r = await hr.req('DELETE', `/api/posts/${postId}`); ok(r.status === 200, 'admin deletes any post');
const vet = new Client(); await vet.req('POST', '/api/auth/login', { login: 'veteran.demo', password: 'Arlan2026' });
r = await vet.req('POST', '/api/events', { title: 'Тестовая встреча', date: '2030-01-01', place: 'Астана', description: 'd' }); const evId = r.data.event.id;
ok(r.data.event.can_delete === true, 'creator can delete own event');
r = await b.req('DELETE', `/api/events/${evId}`); ok(r.status === 404, 'others cannot delete event');
r = await vet.req('DELETE', `/api/events/${evId}`); ok(r.status === 200, 'event deleted');

// --- задача всем сотрудникам, экспорт данных ---
r = await lead0.req('POST', '/api/tasks', { title: 'Всем: сдать отчёт', owner_id: 'all' }); ok(r.status === 200 && r.data.count >= 9, 'task for all dept members: ' + r.data.count);
r = await b.req('GET', '/api/tasks'); ok(r.data.mine.some(t => t.title === 'Всем: сдать отчёт'), 'member received the task');
r = await b.req('GET', '/api/me/export'); ok(r.status === 200 && r.data.user.login === 'batyrov.me' && !JSON.stringify(r.data).includes('pass_hash'), 'data export without secrets');
r = await b.req('POST', '/api/me/avatar', { file_id: null }); ok(r.status === 200 && r.data.avatar_url === null, 'avatar can be removed');
// ---- AI-тренировки: история и ресурсы MediaPipe ----
{
  const anon = new Client();
  r = await anon.req('GET', '/api/workouts'); ok(r.status === 401, 'workouts: вход обязателен');
  r = await b.req('POST', '/api/workouts', { exercise: 'dance', reps: 5 }); ok(r.status === 400, 'workouts: неизвестное упражнение отклонено');
  r = await b.req('POST', '/api/workouts', { exercise: 'pushups', reps: -1 }); ok(r.status === 400, 'workouts: отрицательные повторения отклонены');
  r = await b.req('POST', '/api/workouts', { exercise: 'pushups', reps: 0, duration_sec: 1 }); ok(r.status === 400, 'workouts: пустая тренировка не сохраняется');
  const started = new Date(Date.now() - 120000).toISOString();
  r = await b.req('POST', '/api/workouts', { exercise: 'abs', variant: 'situp', mode: 'strict', reps: 12, attempts: 2, goal: 15, duration_sec: 95, started_at: started, pose_model: 'heavy' });
  ok(r.status === 200 && r.data.workout.variant === 'situp' && r.data.workout.mode === 'strict' && r.data.workout.reps === 12, 'workouts: тренировка пресса сохранена с вариантом и режимом');
  const wid = r.data.workout.id;
  r = await b.req('POST', '/api/workouts', { exercise: 'abs', variant: 'situp', mode: 'strict', reps: 12, attempts: 2, goal: 15, duration_sec: 95, started_at: started });
  ok(r.data.duplicate === true && r.data.workout.id === wid, 'workouts: повторная отправка не создаёт дубль');
  r = await b.req('POST', '/api/workouts', { exercise: 'squats', variant: 'situp', mode: 'weird', reps: 20, duration_sec: 60 });
  ok(r.status === 200 && r.data.workout.variant === null && r.data.workout.mode === 'standard', 'workouts: вариант только у пресса, неизвестный режим → standard');
  r = await b.req('GET', '/api/workouts'); ok(r.status === 200 && r.data.items.length >= 2 && r.data.items[0].exercise === 'squats', 'workouts: история, новые первыми');
  ok(r.data.items.find(w => w.id === wid)?.pose_model === 'heavy' && r.data.items[0].pose_model === null, 'workouts: модель сохраняется в истории и необязательна для старых клиентов');
  const other = new Client(); await other.req('POST', '/api/auth/login', { login: 'candidate.demo', password: 'Arlan2026', role: 'candidate' });
  r = await other.req('GET', '/api/workouts'); ok(!r.data.items.some(w => w.id === wid), 'workouts: чужая история не видна');
  await other.req('DELETE', '/api/workouts/' + wid); r = await b.req('GET', '/api/workouts'); ok(r.data.items.some(w => w.id === wid), 'workouts: чужую тренировку удалить нельзя');
  await b.req('DELETE', '/api/workouts/' + wid); r = await b.req('GET', '/api/workouts'); ok(!r.data.items.some(w => w.id === wid), 'workouts: своя тренировка удаляется');
  r = await b.req('GET', '/api/me/export'); ok(Array.isArray(r.data.ai_workouts), 'workouts: входят в выгрузку данных');
  r = await anon.req('GET', '/api/auth/config'); ok(['fitness', 'vacancies', 'subordination', 'plank'].every(f => r.data.features.includes(f)), 'config: сервер сообщает список возможностей (клиент замечает устаревший сервер)');
  r = await b.req('GET', '/api/search?q=' + encodeURIComponent('инженер')); ok(r.data.vacancies.some(v => v.title === 'Инженер-программист'), 'search: вакансии находятся в глобальном поиске (без учёта регистра)');
  const wasm = await fetch(B + '/vendor/mediapipe/wasm/vision_wasm_internal.wasm', { method: 'HEAD' });
  ok(wasm.status === 200 && wasm.headers.get('content-type') === 'application/wasm', 'MediaPipe: wasm отдаётся локально с верным MIME');
  const model = await fetch(B + '/vendor/mediapipe/models/pose_landmarker_lite.task', { method: 'HEAD' }); ok(model.status === 200, 'MediaPipe: модель позы доступна на сервере');
  const bundle = await fetch(B + '/vendor/mediapipe/vision_bundle.mjs', { method: 'HEAD' }); ok(bundle.status === 200 && /javascript/.test(bundle.headers.get('content-type')), 'MediaPipe: ES-модуль отдаётся как JavaScript');
  const csp = (await fetch(B + '/')).headers.get('content-security-policy') || '';
  ok(/script-src 'self' 'wasm-unsafe-eval';/.test(csp) && !/unsafe-inline'? *;? *connect/.test(csp.split('script-src')[1].split(';')[0]), "CSP: скрипты только свои (+ wasm), без 'unsafe-inline' и внешних источников");
}
// ---- Идемпотентное сохранение тренировок ----
{
  const authenticated = (await b.req('GET', '/api/auth/me')).data.user;
  const owner = { 'X-ARLAN-Workout-Owner': `${authenticated.id}:${authenticated.created_at}` };
  const endpoint = '/api/workouts/keyed';
  const workout = { exercise: 'squats', reps: 7, duration_sec: 32, client_workout_id: randomUUID() };
  const postKeyed = (body, headers = owner, client = b) => client.req('POST', endpoint, body, null, null, headers);
  const history = () => b.req('GET', endpoint, undefined, null, null, owner);
  const config = (await new Client().req('GET', '/api/auth/config')).data;
  ok(config.features.includes('workout-idempotency-v1'), 'workouts: совместимый API заявлен в конфигурации');
  ok((await postKeyed(workout, owner, new Client())).status === 401, 'workouts: сохранение требует сеанса');
  ok((await postKeyed(workout, {})).status === 400, 'workouts: сохранение с ключом требует контекст аккаунта');
  ok((await postKeyed(workout, { 'X-ARLAN-Workout-Owner': 'other' })).status === 403, 'workouts: смена аккаунта блокирует сохранение');
  const mismatched = await b.req('GET', endpoint, undefined, null, null, { 'X-ARLAN-Workout-Owner': 'other' });
  ok(mismatched.status === 403 && !mismatched.data.items, 'workouts: история чужого контекста не раскрывается');
  ok((await postKeyed({ ...workout, client_workout_id: 'invalid' })).status === 400, 'workouts: невалидный UUID отклоняется');
  ok((await postKeyed({ ...workout, frame: 'synthetic' })).status === 400, 'workouts: лишние поля отклоняются');
  {
    const setKey = crypto.randomUUID(), base = { exercise: 'pushups', duration_sec: 30, set_key: setKey, misses: { depth: 2, 'head-missing': 1 } };
    const sets = []; for (const [i, reps] of [12, 10].entries()) sets.push((await postKeyed({ ...base, reps, set_no: i + 1, client_workout_id: crypto.randomUUID() })).data.workout);
    ok(config.features.includes('workout-sets-v1') && sets.every((w, i) => w.set_key === setKey && w.set_no === i + 1 && w.misses.depth === 2 && w.misses['head-missing'] === 1), 'workouts: подходы сохраняются с общим ключом и причинами незачёта');
    const wrong = [{ set_key: 'x', set_no: 1 }, { set_key: setKey, set_no: 21 }, { set_key: setKey }, { misses: { 'Плохо': 1 } }, { misses: { depth: 0 } }, { misses: [1] }];
    const codes = []; for (const patch of wrong) codes.push((await postKeyed({ exercise: 'pushups', reps: 5, duration_sec: 30, ...patch, client_workout_id: crypto.randomUUID() })).status);
    ok(codes.every(code => code === 400), 'workouts: неверные поля подхода отклоняются');
    for (const w of sets) await b.req('DELETE', '/api/workouts/' + w.id);
  }
  const concurrent = await Promise.all([postKeyed(workout), postKeyed(workout)]);
  const saved = concurrent[0].data.workout;
  ok(concurrent.every(r => r.status === 200 && r.data.workout?.id === saved?.id)
    && saved?.client_workout_id === workout.client_workout_id && concurrent.some(r => r.data.duplicate),
  'workouts: параллельные повторы возвращают один канонический итог');
  ok((await postKeyed({ ...workout, reps: 8 })).status === 409, 'workouts: итог нельзя переписать тем же ключом');
  const videoResult = await postKeyed({ ...workout, origin: 'video', client_workout_id: randomUUID() });
  ok(videoResult.status === 200 && videoResult.data.workout?.origin === 'video', 'workouts: итог по записи сохранён');
  if (videoResult.data.workout) {
    const videoId = videoResult.data.workout.id;
    const videoKey = videoResult.data.workout.client_workout_id;
    const replay = await postKeyed({ ...workout, origin: 'video', client_workout_id: videoKey });
    ok(replay.data.workout?.id === videoId && replay.data.workout.origin === 'video', 'workouts: повтор сохраняет источник записи');
    const credit = await b.req('POST', '/api/fitcard/record', { workout_id: videoId, credit: true });
    ok(credit.status === 400, 'workouts: итог по записи исключён из зачёта');
  }
  if (saved) {
    await b.req('DELETE', '/api/workouts/' + saved.id);
    ok((await postKeyed(workout)).status === 410, 'workouts: поздний повтор не восстанавливает удалённую тренировку');
    ok(!(await history()).data.items?.some(item => item.client_workout_id === workout.client_workout_id),
      'workouts: удалённая тренировка не отображается');
  }
}
// ---- Вакансии и подчинение ----
{
  const anon = new Client();
  r = await anon.req('GET', '/api/vacancies'); ok(r.status === 200 && r.data.total >= 9 && r.data.items[0].title, 'vacancies: список открыт без входа');
  ok(r.data.items.every(v => v.mine === false && v.applied === false) && !('duties' in r.data.items[0]), 'vacancies: в списке нет приватных данных');
  r = await anon.req('GET', '/api/vacancies?q=' + encodeURIComponent('ИНЖЕНЕР')); ok(r.data.total === 1 && r.data.items[0].organization === 'Академия управления МВД', 'vacancies: поиск без учёта регистра (кириллица)');
  r = await anon.req('GET', '/api/vacancies?category=it&city=' + encodeURIComponent('астана') + '&salary_min=800000'); ok(r.data.total >= 1 && r.data.items.every(v => v.category === 'it' && v.salary_to >= 800000), 'vacancies: фильтры категория/город/зарплата');
  r = await anon.req('GET', '/api/vacancies?sort=salary'); ok(r.data.items[0].salary_to >= r.data.items[1].salary_to, 'vacancies: сортировка по зарплате');
  const vid = (await anon.req('GET', '/api/vacancies?q=' + encodeURIComponent('инженер'))).data.items[0].id;
  r = await anon.req('GET', '/api/vacancies/' + vid); ok(r.status === 200 && r.data.item.duties && r.data.item.contact_email, 'vacancies: карточка видна без входа');
  r = await anon.req('POST', '/api/vacancies/' + vid + '/apply', { message: 'x' }); ok(r.status === 401, 'vacancies: отклик без входа запрещён');
  r = await anon.req('POST', '/api/vacancies', { title: 'Тест', organization: 'Орг' }); ok(r.status === 401, 'vacancies: размещение без входа запрещено');

  const cand = new Client(); await cand.req('POST', '/api/auth/login', { login: 'candidate.demo', password: 'Arlan2026', role: 'candidate' });
  r = await cand.req('POST', '/api/vacancies', { title: 'Тестовая должность', organization: 'Орг' }); ok(r.status === 403, 'vacancies: кандидат не может размещать вакансии');
  r = await cand.req('POST', '/api/vacancies/' + vid + '/apply', { message: 'Хочу работать' }); ok(r.status === 200, 'vacancies: кандидат откликается');
  r = await cand.req('POST', '/api/vacancies/' + vid + '/apply', {}); ok(r.status === 409, 'vacancies: повторный отклик отклонён');
  r = await cand.req('GET', '/api/vacancies/' + vid); ok(r.data.item.applied === true && r.data.item.mine === false, 'vacancies: карточка помнит отклик');
  r = await cand.req('GET', '/api/vacancies/my/applications'); ok(r.data.items.length === 1 && r.data.items[0].status === 'new' && r.data.items[0].title === 'Инженер-программист', 'vacancies: «Мои отклики»');
  r = await cand.req('GET', '/api/vacancies/' + vid + '/applications'); ok(r.status === 403, 'vacancies: чужие отклики кандидату недоступны');
  r = await cand.req('PATCH', '/api/vacancies/' + vid, { status: 'closed' }); ok(r.status === 403, 'vacancies: чужую вакансию закрыть нельзя');
  r = await cand.req('DELETE', '/api/vacancies/' + vid); ok(r.status === 403, 'vacancies: чужую вакансию удалить нельзя');

  const hr = new Client(); await hr.req('POST', '/api/auth/login', { login: 'hr.demo', password: 'Arlan2026', role: 'employee' });
  r = await hr.req('POST', '/api/vacancies', { title: 'Аналитик', organization: 'Тест', salary_from: 500000, salary_to: 300000 }); ok(r.status === 400 && r.data.field === 'salary_to', 'vacancies: «зарплата до» меньше «от» отклонена');
  r = await hr.req('POST', '/api/vacancies', { title: 'Аналитик данных', organization: 'Центр анализа', city: 'Астана', category: 'it', employment: 'contract', experience: '1-3', salary_from: 500000, duties: 'Отчёты\nДашборды', contact_email: 'bad' }); ok(r.status === 400 && r.data.field === 'contact_email', 'vacancies: неверный e-mail отклонён');
  r = await hr.req('POST', '/api/vacancies', { title: 'Аналитик данных', organization: 'Центр анализа', city: 'Астана', category: 'it', employment: 'contract', experience: '1-3', salary_from: 500000, duties: 'Отчёты\nДашборды', deadline: '2020-01-01' });
  ok(r.status === 200 && r.data.item.mine === true, 'vacancies: кадровая служба размещает вакансию '); const own = r.data.item.id;
  r = await anon.req('GET', '/api/vacancies?q=' + encodeURIComponent('аналитик данных')); ok(r.data.total === 0, 'vacancies: вакансия с истёкшим сроком не в открытом списке');
  r = await hr.req('PATCH', '/api/vacancies/' + own, { deadline: '' }); ok(r.status === 200 && r.data.item.deadline === null, 'vacancies: автор редактирует вакансию');
  r = await anon.req('GET', '/api/vacancies?q=' + encodeURIComponent('аналитик данных')); ok(r.data.total === 1, 'vacancies: после правки вакансия в списке');
  r = await hr.req('GET', '/api/vacancies/' + vid + '/applications'); ok(r.status === 200 && r.data.items.length === 1 && r.data.items[0].message === 'Хочу работать' && r.data.items[0].user.email, 'vacancies: автор видит отклики с контактами');
  const aid = r.data.items[0].id;
  r = await hr.req('PATCH', '/api/vacancies/applications/' + aid, { status: 'invited' }); ok(r.status === 200, 'vacancies: статус отклика меняется');
  r = await cand.req('GET', '/api/vacancies/my/applications'); ok(r.data.items[0].status === 'invited', 'vacancies: кандидат видит новый статус');
  r = await cand.req('GET', '/api/notifications'); ok(r.data.items.some(n => /Отклик на «Инженер-программист»: приглашён/.test(n.text)), 'vacancies: уведомление кандидату о приглашении');
  r = await hr.req('PATCH', '/api/vacancies/' + own, { status: 'closed' }); r = await anon.req('GET', '/api/vacancies/' + own); ok(r.status === 404, 'vacancies: закрытая вакансия скрыта от гостей');
  r = await hr.req('GET', '/api/vacancies/' + own); ok(r.status === 200 && r.data.item.status === 'closed', 'vacancies: закрытая вакансия видна автору');
  r = await cand.req('POST', '/api/vacancies/' + own + '/apply', {}); ok(r.status === 404, 'vacancies: на закрытую вакансию откликнуться нельзя');
  r = await hr.req('DELETE', '/api/vacancies/' + own); ok(r.status === 200, 'vacancies: автор удаляет вакансию');
  r = await cand.req('DELETE', '/api/vacancies/' + vid + '/apply'); r = await cand.req('GET', '/api/vacancies/my/applications'); ok(r.data.items.length === 0, 'vacancies: отклик можно отозвать');

  // подчинение: руководитель управления видит сотрудников нижестоящего отдела и его руководителя
  r = await lead0.req('GET', '/api/dept'); const names = r.data.members.map(m => m.user.login);
  ok(names.includes('dozn.one') && names.includes('dozn.two') && names.includes('dozn.lead') && names.includes('batyrov.me'), 'подчинение: видны сотрудники своего и нижестоящего подразделений и руководитель нижестоящего');
  ok(!names.includes('leader.demo') && r.data.children.includes('Отдел дознания, г. Астана'), 'подчинение: сам руководитель в списке не числится, нижестоящие подразделения указаны');
  const sub = new Client(); await sub.req('POST', '/api/auth/login', { login: 'dozn.lead', password: 'Arlan2026', role: 'leader' });
  r = await sub.req('GET', '/api/dept'); const sn = r.data.members.map(m => m.user.login);
  ok(sn.includes('dozn.one') && !sn.includes('batyrov.me') && !sn.includes('leader.demo'), 'подчинение: руководитель отдела видит только своих, вышестоящее начальство и соседей — нет');
  const duty = r.data.members.find(m => m.user.login === 'dozn.one').user.id;
  r = await lead0.req('POST', '/api/dept/evaluate', { user_id: duty, score: 80, note: '' }); ok(r.status === 200, 'подчинение: вышестоящий руководитель оценивает сотрудника нижестоящего отдела');
  const hi = (await lead0.req('GET', '/api/dept')).data.members.find(m => m.user.login === 'dozn.lead').user.id;
  r = await sub.req('POST', '/api/dept/evaluate', { user_id: (await lead0.req('GET', '/api/auth/me')).data.user.id, score: 50, note: '' }); ok(r.status === 403, 'подчинение: нижестоящий не может оценивать вышестоящего');
  r = await lead0.req('POST', '/api/tasks', { title: 'Задача нижестоящему', owner_id: hi }); ok(r.status === 200, 'подчинение: задача руководителю нижестоящего отдела назначается');
}
// ---- Физическая карта и зачёты ----
{
  const cand = new Client(); await cand.req('POST', '/api/auth/login', { login: 'candidate.demo', password: 'Arlan2026', role: 'candidate' });
  const mkW = async (cl, body) => (await cl.req('POST', '/api/workouts', { started_at: new Date(Date.now() - Math.random() * 1e6).toISOString(), ...body })).data.workout;
  r = await b.req('GET', '/api/fitcard'); const before = r.data.card.items.find(i => i.id === 'pushups');
  ok(r.status === 200 && r.data.me && r.data.card.items.length === 6 && typeof before.validity.state === 'string', 'fitcard: карта строится по нормативам, есть срок годности');
  ok(before.marks.map(mark => mark.grade).join() === 'Удовлетворительно,Хорошо,Отлично' && before.marks[0].value < before.marks[1].value && before.marks[1].value < before.marks[2].value && /раз/.test(before.marks[0].display), 'fitcard: пороги всех оценок для табло тренировки');
  { const cc = (await cand.req('GET', '/api/fitcard')).data.card.items.find(i => i.id === 'plank'); ok(cc.need && cc.need.grade === 'Удовлетворительно' && cc.need.value > 0, 'fitcard: без результата показано, сколько нужно для первой оценки'); }
  const w1 = await mkW(b, { exercise: 'pushups', mode: 'standard', reps: 30, duration_sec: 90 });
  r = await b.req('POST', '/api/fitcard/record', { workout_id: w1.id, credit: true }); ok(r.status === 400, 'fitcard: на зачёт нельзя отправить тренировку не в строгом режиме');
  r = await b.req('POST', '/api/fitcard/record', { workout_id: w1.id }); ok(r.status === 200 && r.data.status === 'accepted' && r.data.after >= 0, 'fitcard: результат по камере записан в карту');
  r = await b.req('POST', '/api/fitcard/record', { workout_id: w1.id }); ok(r.status === 409, 'fitcard: одну тренировку нельзя записать дважды');
  r = await b.req('GET', '/api/fitcard'); let it = r.data.card.items.find(i => i.id === 'pushups');
  ok(it.current.value === 30 && it.current.source === 'ai' && !it.current.verified && it.current.source_label === 'По камере', 'fitcard: источник «по камере», не подтверждено');
  const skAfter = (await b.req('GET', '/api/skills')).data.skills.sport.items.find(i => i.id === 'pushups'); ok(skAfter.value === 30, 'fitcard: принятый результат попал в шкалу «Спорт»');
  const w2 = await mkW(b, { exercise: 'pushups', mode: 'strict', reps: 45, attempts: 1, duration_sec: 110 });
  r = await b.req('POST', '/api/fitcard/record', { workout_id: w2.id, credit: true }); ok(r.status === 200 && r.data.status === 'pending', 'fitcard: строгая тренировка отправлена на зачёт');
  const rid = (await b.req('GET', '/api/fitcard')).data.card.items.find(i => i.id === 'pushups').pending.id;
  ok((await b.req('GET', '/api/skills')).data.skills.sport.items.find(i => i.id === 'pushups').value === 30, 'зачёт: ожидающий результат не влияет на шкалу до подтверждения');
  r = await b.req('GET', '/api/credits'); ok(r.status === 403, 'зачёт: сотрудник не видит очередь зачётов');
  r = await cand.req('POST', '/api/credits/' + rid + '/decide', { status: 'accepted' }); ok(r.status === 403, 'зачёт: чужой пользователь не может подтвердить');
  r = await lead0.req('GET', '/api/credits'); ok(r.status === 200 && r.data.pending.some(x => x.id === rid && x.workout.mode === 'strict' && x.user.login === 'batyrov.me'), 'зачёт: руководитель видит заявку подчинённого с данными тренировки');
  const n1 = (await lead0.req('GET', '/api/notifications')).data.items; ok(n1.some(n => /Зачёт:/.test(n.text)), 'зачёт: руководителю пришло уведомление');
  r = await lead0.req('POST', '/api/credits/' + rid + '/decide', { status: 'rejected' }); ok(r.status === 400 && r.data.field === 'note', 'зачёт: отказ требует причину');
  r = await lead0.req('POST', '/api/credits/' + rid + '/decide', { status: 'accepted' }); ok(r.status === 200, 'зачёт: руководитель подтверждает результат');
  r = await lead0.req('POST', '/api/credits/' + rid + '/decide', { status: 'accepted' }); ok(r.status === 404, 'зачёт: повторное решение невозможно');
  r = await b.req('GET', '/api/fitcard'); it = r.data.card.items.find(i => i.id === 'pushups');
  ok(it.current.value === 45 && it.current.verified === true && it.current.source_label === 'Подтверждено инструктором' && it.current.reviewer, 'зачёт: результат стал «подтверждено инструктором» и попал в карту');
  ok((await b.req('GET', '/api/skills')).data.skills.sport.items.find(i => i.id === 'pushups').value === 45, 'зачёт: подтверждённый результат вошёл в шкалу «Спорт»');
  r = await b.req('DELETE', '/api/results/' + rid); ok(r.status === 403, 'зачёт: подтверждённый результат нельзя удалить');
  const n2 = (await b.req('GET', '/api/notifications')).data.items; ok(n2.some(n => /Зачёт по «Отжимание».*подтверждён/.test(n.text)), 'зачёт: сотруднику пришло уведомление о подтверждении');
  const w3 = await mkW(b, { exercise: 'pullups', mode: 'strict', reps: 8, duration_sec: 60 });
  const rec3 = await b.req('POST', '/api/fitcard/record', { workout_id: w3.id, credit: true });
  r = await lead0.req('POST', '/api/credits/' + rec3.data.id + '/decide', { status: 'rejected', note: 'Не соблюдена техника' }); ok(r.status === 200, 'зачёт: отказ с причиной');
  r = await b.req('GET', '/api/fitcard'); it = r.data.card.items.find(i => i.id === 'pullups'); ok(!it.pending && it.history.some(h => h.status === 'rejected' && h.review_note === 'Не соблюдена техника') && it.current.value !== 8, 'зачёт: отклонённый результат не засчитан, причина видна');
  const wp = await mkW(b, { exercise: 'plank', mode: 'standard', reps: 120, duration_sec: 30 }); r = await b.req('POST', '/api/fitcard/record', { workout_id: wp.id }); ok(r.status === 400, 'fitcard: время планки не может превышать длительность тренировки');
  const wd = await mkW(b, { exercise: 'dips', mode: 'standard', reps: 10, duration_sec: 40 }); r = await b.req('POST', '/api/fitcard/record', { workout_id: wd.id }); ok(r.status === 400, 'fitcard: для упражнений без норматива запись в карту недоступна');
  r = await cand.req('POST', '/api/fitcard/record', { workout_id: w1.id }); ok(r.status === 404, 'fitcard: чужую тренировку записать нельзя');
  r = await cand.req('GET', '/api/fitcard?user=' + (await b.req('GET', '/api/auth/me')).data.user.id); ok(r.status === 200 && !r.data.me && !r.data.can_review, 'fitcard: чужая карта открыта по приватности «показатели»');
  ok(r.data.card.items.every(i => !i.pending && i.history.every(h => h.status === 'accepted' && !('review_note' in h) && !('workout_id' in h))), 'fitcard: public history contains only accepted results without review details');
  const hr2 = new Client(); await hr2.req('POST', '/api/auth/login', { login: 'hr.demo', password: 'Arlan2026', role: 'employee' });
  r = await hr2.req('GET', '/api/credits'); ok(r.status === 200, 'зачёт: кадровая служба видит очередь зачётов');
  r = await hr2.req('GET', '/api/admin/audit?action=credit.approve');
  ok(r.data.items.filter(x => x.detail === `Результат №${rid}`).length === 1, 'audit records a credit decision once');
}
// ---- Панель «Готовность» руководителя ----
{
  r = await b.req('GET', '/api/dept/readiness'); ok(r.status === 403, 'readiness: сотруднику недоступно');
  r = await lead0.req('GET', '/api/dept/readiness'); const rd = r.data;
  ok(r.status === 200 && rd.totals.people >= 12 && rd.columns.length === 5 && rd.people.every(p => p.norms.length === 5), 'readiness: панель по всему подчинению (включая нижестоящий отдел)');
  ok(rd.totals.ready + rd.people.filter(p => !p.ready).length === rd.totals.people && rd.totals.ready_pct === Math.round(rd.totals.ready / rd.totals.people * 100), 'readiness: итоги согласованы с людьми');
  ok(rd.people.some(p => p.user.login === 'dozn.one') && !rd.people.some(p => p.user.login === 'leader.demo'), 'readiness: нижестоящие в списке, сам руководитель — нет');
  ok(rd.people.every((p, i, a) => i === 0 || a[i - 1].severity >= p.severity), 'readiness: самые проблемные — сверху');
  const dz = rd.people.find(p => p.user.login === 'dozn.one'); ok(dz.norms.every(n => n.state === 'none') && !dz.ready && dz.reasons.some(x => /Нет результата/.test(x.text)), 'readiness: без результатов человек «не готов» с понятной причиной');
  r = await lead0.req('POST', '/api/dept/readiness/remind', { user_id: dz.user.id }); ok(r.status === 200 && r.data.sent === true, 'readiness: напоминание отправлено');
  r = await lead0.req('POST', '/api/dept/readiness/remind', { user_id: dz.user.id }); ok(r.status === 200 && r.data.sent === false, 'readiness: повторное напоминание в тот же день не отправляется');
  const dzc = new Client(); await dzc.req('POST', '/api/auth/login', { login: 'dozn.one', password: 'Arlan2026', role: 'employee' });
  r = await dzc.req('GET', '/api/notifications'); ok(r.data.items.some(n => /Руководитель напоминает: Нет результата/.test(n.text)), 'readiness: сотрудник получил напоминание со списком причин');
  const hrc = new Client(); await hrc.req('POST', '/api/auth/login', { login: 'hr.demo', password: 'Arlan2026', role: 'employee' });
  const hrId = (await hrc.req('GET', '/api/auth/me')).data.user.id;
  r = await lead0.req('POST', '/api/dept/readiness/remind', { user_id: hrId }); ok(r.status === 403, 'readiness: напомнить можно только своему подчинённому');
  // подтверждённые результаты делают человека «готовым» только когда сданы все нормативы
  const rb = rd.people.find(p => p.user.login === 'batyrov.me'); ok(rb.norms.some(n => n.state === 'valid'), 'readiness: действующие результаты учитываются');
}
// ---- Стрельба: подсчёт по фото мишени ----
{
  const cand = new Client(); await cand.req('POST', '/api/auth/login', { login: 'candidate.demo', password: 'Arlan2026', role: 'candidate' });
  const up = async (cl) => (await cl.req('POST', '/api/files?kind=target_photo&name=t.png', undefined, png, 'image/png')).data.file;
  const f1 = await up(b); ok(f1 && f1.id, 'shooting: фото мишени загружается');
  const geo = { center: { x: 0.5, y: 0.5 }, radius: 0.4, target_mm: 500, caliber_mm: 9 };
  const hit = (frac) => ({ x: 0.5 + 0.4 * frac, y: 0.5 });
  r = await b.req('POST', '/api/shooting/record', { ...geo, file_id: f1.id, shots: [hit(0.05), hit(0.25)] }); ok(r.status === 400, 'shooting: нужно ровно три пробоины');
  r = await b.req('POST', '/api/shooting/record', { ...geo, file_id: f1.id, radius: 0.001, shots: [hit(0), hit(0), hit(0)] }); ok(r.status === 400, 'shooting: без внешнего края мишени — отказ');
  r = await b.req('POST', '/api/shooting/record', { ...geo, file_id: 999999, shots: [hit(0), hit(0), hit(0)] }); ok(r.status === 400, 'shooting: чужое/несуществующее фото не принимается');
  r = await b.req('POST', '/api/shooting/record', { ...geo, file_id: f1.id, total: 30, shots: [hit(0.05), hit(0.25), hit(0.5)], credit: true });
  ok(r.status === 200 && r.data.status === 'pending' && r.data.total === 24, 'shooting: сервер сам считает очки (клиентскому «total: 30» не верит) — 24');
  const rid = r.data.id;
  r = await b.req('POST', '/api/shooting/record', { ...geo, file_id: f1.id, shots: [hit(0), hit(0), hit(0)] }); ok(r.status === 409, 'shooting: одно фото нельзя использовать дважды');
  r = await lead0.req('GET', '/api/credits'); const cr = r.data.pending.find(x => x.id === rid);
  ok(cr && cr.target && cr.target.shots.length === 3 && cr.target.photo === '/files/' + f1.id && cr.target.shots[0].score === 10, 'shooting: проверяющий видит заявку с фото и отметками');
  let fr = await lead0.req('GET', cr.target.photo); ok(fr.status === 200, 'shooting: руководитель по подчинению открывает фото мишени');
  fr = await cand.req('GET', cr.target.photo); ok(fr.status === 404 || fr.status === 403, 'shooting: посторонний фото мишени не видит');
  r = await b.req('GET', '/api/fitcard'); const pi = r.data.card.items.find(i => i.id === 'pistol');
  ok(pi && pi.scan === true && pi.pending && pi.pending.source_label === 'По фото мишени', 'fitcard: стрельба есть в карте, результат ожидает зачёта');
  r = await lead0.req('POST', '/api/credits/' + rid + '/decide', { status: 'accepted' }); ok(r.status === 200, 'shooting: инструктор подтверждает результат');
  r = await b.req('GET', '/api/skills'); ok(r.data.skills.shooting.items[0].value === 24, 'shooting: подтверждённый результат попал в шкалу «Стрельба»');
  const f2 = await up(b); r = await b.req('POST', '/api/shooting/record', { ...geo, file_id: f2.id, shots: [hit(0), hit(0.02), hit(0.04)] });
  ok(r.status === 200 && r.data.status === 'accepted' && r.data.total === 30 && r.data.after >= r.data.before, 'shooting: запись в карту без зачёта сразу принимается (30 из 30)');
}
{
  const created = await b.req('POST', '/api/vision/inventory', { code: 'ARLAN-QR-101', title: 'Тестовый штатив' });
  ok(created.status === 200, 'vision: создаёт карточку со считанным кодом');
  const id = created.data.id;
  r = await b.req('POST', '/api/vision/inventory', { code: 'ARLAN-QR-101', title: 'Повторная карточка' });
  ok(r.status === 409, 'vision: дубликат QR отклоняется');
  r = await hr.req('POST', `/api/vision/inventory/${id}/operation`, { action: 'issue', holder: 'Другой аккаунт' });
  ok(r.status === 404, 'vision: чужой аккаунт не может выдать оборудование');
  r = await b.req('POST', `/api/vision/inventory/${id}/operation`, { action: 'issue', holder: 'Сотрудник А' });
  ok(r.status === 200, 'vision: выдача записана');
  r = await b.req('POST', `/api/vision/inventory/${id}/operation`, { action: 'issue', holder: 'Сотрудник Б' });
  ok(r.status === 409, 'vision: повторная выдача отклонена');
  await b.req('POST', `/api/vision/inventory/${id}/operation`, { action: 'return' });
  r = await b.req('GET', '/api/vision/inventory?code=ARLAN-QR-101');
  ok(r.data.item.holder === null && r.data.events.map(e => e.action).join() === 'return,issue', 'vision: история выдачи и возврата сохраняется');
  await b.req('POST', '/api/vision/occupancy', { room: 'Зал 1', count: 3, reached_limit: false });
  r = await b.req('GET', '/api/vision/occupancy');
  ok(r.data.items.some(i => i.room === 'Зал 1' && i.count === 3), 'vision: сохраняется числовой замер заполненности');
  r = await hr.req('GET', '/api/vision/occupancy');
  ok(r.data.items.every(i => i.room !== 'Зал 1'), 'vision: чужие замеры недоступны');
  r = await b.req('POST', '/api/workouts', { exercise: 'lunges', reps: 9, duration_sec: 25, vision_stats: { left: 5, right: 4 } });
  ok(r.status === 200 && r.data.workout.vision_stats.right === 4, 'vision: сохраняются результаты выпадов по сторонам');
  r = await b.req('POST', '/api/workouts', { exercise: 'pushups', mode: 'strict', reps: 9, duration_sec: 25, origin: 'video' });
  const recordedWorkout = r.data.workout.id;
  r = await b.req('POST', '/api/fitcard/record', { workout_id: recordedWorkout, credit: true });
  ok(r.status === 400, 'vision: результат из видео остаётся личной тренировкой');
}
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');

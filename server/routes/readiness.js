// Панель «Готовность» для руководителя: по подчинённым — действующие нормативы, документы со сроком, тесты и причины,
// по которым человек «не готов». Готов = все нормативы сданы, не устарели и не ниже порога «удовлетворительно»,
// и нет просроченных документов. Считается по принятым результатам (ожидающие зачёта и отклонённые не учитываются).
import { db, get, all, run, now } from '../db.js';
import { HttpError, userCard, notify } from '../lib.js';
import { EXERCISES, THRESHOLDS, SPORT_IDS, gradeOf, fmtValue } from '../content.js';
import { subordinates } from './work.js';
import { NORM_VALID_DAYS } from './fitcard.js';

const DAY = 86400000;
const WARN_DAYS = 14, DOC_WARN_DAYS = 30;

function personReadiness(u, { includeDocumentTitles = false } = {}) {
  const reasons = [];
  const norms = SPORT_IDS.map(id => {
    const ex = EXERCISES[id];
    const r = get("SELECT value, pct, created_at, reviewed_by FROM results WHERE user_id = ? AND exercise = ? AND status = 'accepted' ORDER BY id DESC LIMIT 1", u.id, id);
    if (!r) { reasons.push({ level: 'bad', text: `Нет результата: ${ex.title}` }); return { id, title: ex.title, state: 'none', pct: null }; }
    const pct = Math.round(ex.pct(r.value)), left = NORM_VALID_DAYS - Math.floor((Date.now() - Date.parse(r.created_at)) / DAY);
    const state = left < 0 ? 'expired' : left <= WARN_DAYS ? 'soon' : 'valid';
    if (state === 'expired') reasons.push({ level: 'bad', text: `Устарел результат: ${ex.title}` });
    else if (state === 'soon') reasons.push({ level: 'warn', text: `Скоро истекает: ${ex.title} (${left} дн.)` });
    if (pct < THRESHOLDS.sat) reasons.push({ level: 'bad', text: `Ниже порога: ${ex.title} (${fmtValue(ex, r.value)})` });
    return { id, title: ex.title, state, pct, grade: gradeOf(pct), display: fmtValue(ex, r.value), days_left: left, verified: !!r.reviewed_by, below: pct < THRESHOLDS.sat };
  });
  const docs = all("SELECT CASE WHEN ? = 1 THEN title END AS title, expires FROM documents WHERE user_id = ? AND expires != ''", Number(includeDocumentTitles), u.id);
  const today = new Date().toISOString().slice(0, 10), soon = new Date(Date.now() + DOC_WARN_DAYS * DAY).toISOString().slice(0, 10);
  const expiredDocs = docs.filter(d => d.expires < today), soonDocs = docs.filter(d => d.expires >= today && d.expires <= soon);
  if (includeDocumentTitles) {
    for (const d of expiredDocs) reasons.push({ level: 'bad', text: `Документ просрочен: ${d.title}` });
    for (const d of soonDocs) reasons.push({ level: 'warn', text: `Документ истекает: ${d.title} (${d.expires.split('-').reverse().join('.')})` });
  } else {
    if (expiredDocs.length) reasons.push({ level: 'bad', text: `Просрочено документов: ${expiredDocs.length}` });
    if (soonDocs.length) reasons.push({ level: 'warn', text: `Скоро истекают документы: ${soonDocs.length}` });
  }
  const tests = get('SELECT AVG(best) AS avg, COUNT(*) AS n FROM (SELECT MAX(score * 100.0 / total) AS best FROM quiz_attempts WHERE user_id = ? GROUP BY subject)', u.id);
  const sportAvg = Math.round(norms.reduce((s, n) => s + (n.pct ?? 0), 0) / norms.length);
  const ready = norms.every(n => n.state === 'valid' || n.state === 'soon') && !norms.some(n => n.below) && expiredDocs.length === 0;
  const severity = reasons.filter(r => r.level === 'bad').length * 10 + reasons.filter(r => r.level === 'warn').length
    + (includeDocumentTitles ? 0 : 10 * Math.max(0, expiredDocs.length - 1) + Math.max(0, soonDocs.length - 1));
  return { user: userCard(u, { includeService: true }), ready, sport_pct: sportAvg, norms, docs: { expired: expiredDocs.length, soon: soonDocs.length, total: docs.length }, tests_pct: tests?.n ? Math.round(tests.avg) : null, reasons, severity };
}

db.exec('CREATE TABLE IF NOT EXISTS reminders (key TEXT PRIMARY KEY, created_at TEXT NOT NULL)');

export default function register(r) {
  // «Напомнить»: уведомление сотруднику со списком причин (не чаще раза в сутки на человека)
  r('POST', '/api/dept/readiness/remind', async (ctx) => {
    if (ctx.user.role !== 'leader' || !ctx.user.verified) throw new HttpError(403, 'Раздел доступен только руководителю');
    const id = Number(ctx.body?.user_id);
    const u = subordinates(ctx.user).find(s => s.id === id) && get('SELECT * FROM users WHERE id = ?', id);
    if (!u) throw new HttpError(403, 'Сотрудник не из вашего подчинения');
    const p = personReadiness(u, { includeDocumentTitles: true });
    if (!p.reasons.length) return { ok: true, sent: false, message: 'Замечаний нет — напоминание не нужно' };
    const key = `lead-remind:${ctx.user.id}:${id}:${new Date().toISOString().slice(0, 10)}`;
    if (get('SELECT 1 AS x FROM reminders WHERE key = ?', key)) return { ok: true, sent: false, message: 'Сегодня вы уже напоминали этому сотруднику' };
    run('INSERT INTO reminders (key, created_at) VALUES (?, ?)', key, now());
    notify(id, `Руководитель напоминает: ${p.reasons.slice(0, 3).map(x => x.text).join('; ')}${p.reasons.length > 3 ? ` и ещё ${p.reasons.length - 3}` : ''}`, '#/fitcard');
    return { ok: true, sent: true };
  });

  r('GET', '/api/dept/readiness', async (ctx) => {
    if (ctx.user.role !== 'leader') throw new HttpError(403, 'Раздел доступен только руководителю');
    if (!ctx.user.verified) throw new HttpError(403, 'Статус руководителя ожидает подтверждения кадровой службой');
    const people = subordinates(ctx.user).map(s => get('SELECT * FROM users WHERE id = ?', s.id)).filter(Boolean).map(personReadiness)
      .sort((a, b) => b.severity - a.severity || a.user.full_name.localeCompare(b.user.full_name, 'ru'));
    const n = people.length;
    const normCells = people.flatMap(p => p.norms);
    const pctOf = (a, b) => (b ? Math.round(a / b * 100) : 0);
    const byDept = {};
    for (const p of people) { const d = p.user.department || '—'; (byDept[d] ||= { department: d, total: 0, ready: 0, sport: 0 }); byDept[d].total++; byDept[d].ready += p.ready ? 1 : 0; byDept[d].sport += p.sport_pct; }
    return {
      department: ctx.user.department, valid_days: NORM_VALID_DAYS,
      totals: {
        people: n, ready: people.filter(p => p.ready).length, ready_pct: pctOf(people.filter(p => p.ready).length, n),
        norms_valid_pct: pctOf(normCells.filter(c => c.state === 'valid' || c.state === 'soon').length, normCells.length),
        norms_expired: normCells.filter(c => c.state === 'expired').length, norms_missing: normCells.filter(c => c.state === 'none').length, norms_soon: normCells.filter(c => c.state === 'soon').length,
        docs_expired: people.reduce((s, p) => s + p.docs.expired, 0), docs_soon: people.reduce((s, p) => s + p.docs.soon, 0),
        sport_avg: n ? Math.round(people.reduce((s, p) => s + p.sport_pct, 0) / n) : 0,
      },
      departments: Object.values(byDept).map(d => ({ ...d, sport: Math.round(d.sport / d.total), ready_pct: pctOf(d.ready, d.total) })).sort((a, b) => a.ready_pct - b.ready_pct),
      columns: SPORT_IDS.map(id => ({ id, title: EXERCISES[id].title })),
      people,
    };
  });
}

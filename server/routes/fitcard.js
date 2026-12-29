// Физическая карта: результаты нормативов с источником (вручную / по камере / подтверждено инструктором),
// сроки годности, «сколько не хватает до оценки» и очередь зачётов у руководителей и кадровой службы.
import { get, all, run, tx, now } from '../db.js';
import { HttpError, bad, clean, notify, userCard, visibilityOf, computeSkills, FILE_HOOKS, audit } from '../lib.js';
import { scoreSession, SHOTS } from '../../public/js/shoot/score.js';
import { EXERCISES, THRESHOLDS, NORMS, gradeOf, fmtValue, SPORT_IDS } from '../content.js';
import { subordinates } from './work.js';

export const NORM_VALID_DAYS = Number(process.env.NORM_VALID_DAYS) || 180;
const WARN_DAYS = 14;
/** Какое упражнение AI-тренера соответствует нормативу. */
const WORKOUT_NORM = { pushups: 'pushups', pullups: 'pullups', plank: 'plank' };
const SOURCE = { manual: 'Вручную', ai: 'По камере', target: 'По фото мишени' };
const CARD_IDS = [...SPORT_IDS, 'pistol'];
const DAY = 86400000;

const isReviewer = (u) => !!u && !!(u.is_admin || (u.role === 'leader' && u.verified));
/** Может ли пользователь подтверждать результаты этого человека. */
export function canReview(user, target) {
  if (!isReviewer(user) || user.blocked || target.blocked || user.id === target.id) return false;
  if (user.is_admin) return true;
  return subordinates(user).some(s => s.id === target.id);
}
// Проверяющие видят фото, отправленные на зачёт.
FILE_HOOKS.push((viewer, f, owner) => f.kind === 'target_photo' && canReview(viewer, owner) && !!get(
  "SELECT 1 FROM shooting_sessions s JOIN results r ON r.id = s.result_id AND r.user_id = s.user_id WHERE s.file_id = ? AND s.user_id = ? AND (r.status = 'pending' OR r.reviewed_by IS NOT NULL)",
  f.id, owner.id,
));

/** Значение результата, при котором достигается заданный процент (линейная шкала нормы). */
function valueForPct(ex, pct) {
  const n = NORMS[ex.id]; const raw = n.worst + (n.best - n.worst) * (pct / 100);
  if (ex.lowerBetter) return ex.input === 'mmss' ? Math.floor(raw) : Math.floor(raw * 10) / 10;
  return ex.input === 'time' || ex.input === 'reps' ? Math.ceil(raw) : Math.ceil(raw * 10) / 10;
}
const gradeSteps = () => [['Удовлетворительно', THRESHOLDS.sat], ['Хорошо', THRESHOLDS.good], ['Отлично', THRESHOLDS.excellent]];
const nextGrade = pct => gradeSteps().find(([, p]) => pct < p) || null;

function rowView(r, ex, includeReview = true) {
  const pct = Math.round(ex.pct(r.value));
  const reviewer = includeReview && r.reviewed_by ? get('SELECT full_name, login FROM users WHERE id = ?', r.reviewed_by) : null;
  return {
    id: r.id, value: r.value, display: fmtValue(ex, r.value), pct, grade: gradeOf(pct), created_at: r.created_at,
    source: r.source, source_label: r.reviewed_by && r.status === 'accepted' ? 'Подтверждено инструктором' : SOURCE[r.source] || 'Вручную',
    status: r.status, verified: !!(r.reviewed_by && r.status === 'accepted'),
    ...(includeReview ? { reviewer: reviewer ? (reviewer.full_name || reviewer.login) : null, review_note: r.review_note || '', workout_id: r.workout_id } : {}),
  };
}

function buildCard(target, includeReview) {
  const items = CARD_IDS.map(id => {
    const ex = EXERCISES[id];
    const rows = (includeReview
      ? all('SELECT * FROM results WHERE user_id = ? AND exercise = ? ORDER BY id DESC LIMIT 20', target.id, id)
      : all("SELECT * FROM results WHERE user_id = ? AND exercise = ? AND status = 'accepted' ORDER BY id DESC LIMIT 20", target.id, id))
      .map(r => rowView(r, ex, includeReview));
    const current = rows.find(r => r.status === 'accepted') || null;
    const pending = rows.find(r => r.status === 'pending') || null;
    const accepted = rows.filter(r => r.status === 'accepted');
    const best = accepted.length ? accepted.reduce((b, r) => (r.pct > b.pct ? r : b)) : null;
    let validity = { state: 'none', days_left: null };
    if (current) {
      const age = Math.floor((Date.now() - Date.parse(current.created_at)) / DAY), left = NORM_VALID_DAYS - age;
      validity = { state: left < 0 ? 'expired' : left <= WARN_DAYS ? 'soon' : 'valid', days_left: left };
    }
    const ng = current ? nextGrade(current.pct) : [gradeOf(THRESHOLDS.sat), THRESHOLDS.sat];
    const need = ng ? { grade: ng[0], value: valueForPct(ex, ng[1]), display: fmtValue(ex, valueForPct(ex, ng[1])), delta: current ? Math.abs(valueForPct(ex, ng[1]) - current.value) : null } : null;
    return {
      id, title: ex.title, unit: ex.unit, input: ex.input, lowerBetter: !!ex.lowerBetter, ai: !!WORKOUT_NORM[id], scan: id === 'pistol', hint: ex.hint,
      current, best: best && best.id !== current?.id ? best : null, pending, need, validity,
      marks: gradeSteps().map(([grade, pct]) => ({ grade, value: valueForPct(ex, pct), display: fmtValue(ex, valueForPct(ex, pct)) })),
      trend: accepted.slice(0, 10).reverse().map(r => ({ pct: r.pct, at: r.created_at })), history: rows,
    };
  });
  const sk = computeSkills(target.id);
  const valid = items.filter(i => i.validity.state === 'valid' || i.validity.state === 'soon').length;
  return { user: userCard(target, { includeService: includeReview }), sport_pct: sk.sport.pct, grade: gradeOf(sk.sport.pct), passed: sk.sport.passed, total: sk.sport.total, valid_days: NORM_VALID_DAYS, valid_count: valid, items };
}

export default function register(r) {
  r('GET', '/api/fitcard', async (ctx) => {
    const id = ctx.query.user ? Number(ctx.query.user) : ctx.user.id;
    const target = get('SELECT * FROM users WHERE id = ? AND blocked = 0', id);
    if (!target) throw new HttpError(404, 'Пользователь не найден');
    const me = target.id === ctx.user.id;
    const can_review = canReview(ctx.user, target);
    if (!me && !can_review && !visibilityOf(target).skills) throw new HttpError(403, 'Показатели скрыты настройками приватности');
    return { card: buildCard(target, me || can_review), me, can_review };
  });

  // Записать результат AI-тренировки в карту: сразу (по камере) или на зачёт инструктору (только строгий режим)
  r('POST', '/api/fitcard/record', async (ctx) => {
    const w = get('SELECT * FROM workouts WHERE id = ? AND user_id = ?', Number(ctx.body?.workout_id), ctx.user.id);
    if (!w) throw new HttpError(404, 'Тренировка не найдена');
    if (w.origin === 'video') throw bad('Результаты по записи доступны в истории тренировок');
    const normId = WORKOUT_NORM[w.exercise];
    if (!normId) throw bad('Для этого упражнения нет норматива');
    if (get('SELECT 1 AS x FROM results WHERE workout_id = ?', w.id)) throw new HttpError(409, 'Результат этой тренировки уже записан');
    if (w.reps < 1) throw bad('В тренировке нет засчитанных повторений');
    const ex = EXERCISES[normId];
    if (w.reps > ex.max) throw bad('Результат выше допустимого значения');
    if (w.exercise === 'plank' && w.reps > w.duration_sec + 3) throw bad('Время удержания не совпадает с длительностью тренировки');
    if (Date.now() - Date.parse(w.created_at) > 2 * DAY) throw bad('Результат можно записать в течение двух суток после тренировки');
    const credit = !!ctx.body?.credit;
    if (credit && w.mode !== 'strict') throw bad('На зачёт принимаются только тренировки в строгом режиме');
    const before = computeSkills(ctx.user.id);
    const pct = Math.round(ex.pct(w.reps));
    const id = run('INSERT INTO results (user_id, exercise, value, pct, created_at, source, status, workout_id) VALUES (?,?,?,?,?,?,?,?)',
      ctx.user.id, normId, w.reps, pct, now(), 'ai', credit ? 'pending' : 'accepted', w.id).id;
    if (credit) {
      const text = `Зачёт: ${ctx.user.full_name || ctx.user.login} — «${ex.title}», ${fmtValue(ex, w.reps)}. Нужно подтверждение`;
      for (const u of all("SELECT * FROM users WHERE verified = 1 AND blocked = 0 AND (is_admin = 1 OR role = 'leader')")) if (canReview(u, ctx.user)) notify(u.id, text, '#/credits');
    }
    const after = computeSkills(ctx.user.id);
    return { id, status: credit ? 'pending' : 'accepted', result: { title: ex.title, display: fmtValue(ex, w.reps), pct }, before: before.sport.pct, after: after.sport.pct };
  });

  // Стрельба: очки считаются ПО ГЕОМЕТРИИ на сервере из отметок на фото мишени; фото сохраняется как доказательство для проверяющего
  r('POST', '/api/shooting/record', async (ctx) => {
    const b = ctx.body || {};
    const file = get("SELECT * FROM files WHERE id = ? AND user_id = ? AND kind = 'target_photo'", Number(b.file_id), ctx.user.id);
    if (!file) throw bad('Загрузите фото мишени заново');
    if (get('SELECT 1 AS x FROM shooting_sessions WHERE file_id = ?', file.id)) throw new HttpError(409, 'Это фото уже использовано');
    const sc = scoreSession({ center: b.center, radius: b.radius, shots: b.shots, targetMm: b.target_mm, caliberMm: b.caliber_mm });
    if (!sc.ok) throw bad(sc.error);
    const ex = EXERCISES.pistol, credit = !!b.credit, before = computeSkills(ctx.user.id);
    const pct = Math.round(ex.pct(sc.total));
    const rid = run('INSERT INTO results (user_id, exercise, value, pct, created_at, source, status) VALUES (?,?,?,?,?,?,?)', ctx.user.id, 'pistol', sc.total, pct, now(), 'target', credit ? 'pending' : 'accepted').id;
    const data = { center: b.center, radius: b.radius, target_mm: b.target_mm, caliber_mm: b.caliber_mm, shots: sc.shots, total: sc.total };
    run('INSERT INTO shooting_sessions (user_id, result_id, file_id, data, created_at) VALUES (?,?,?,?,?)', ctx.user.id, rid, file.id, JSON.stringify(data), now());
    if (credit) {
      const text = `Зачёт: ${ctx.user.full_name || ctx.user.login} — «${ex.title}», ${fmtValue(ex, sc.total)} (по фото мишени). Нужно подтверждение`;
      for (const u of all("SELECT * FROM users WHERE verified = 1 AND blocked = 0 AND (is_admin = 1 OR role = 'leader')")) if (canReview(u, ctx.user)) notify(u.id, text, '#/credits');
    }
    const after = computeSkills(ctx.user.id);
    return { id: rid, status: credit ? 'pending' : 'accepted', total: sc.total, max: SHOTS * 10, shots: sc.shots.map(s => s.score), result: { title: ex.title, display: fmtValue(ex, sc.total), pct }, before: before.shooting.pct, after: after.shooting.pct };
  });

  // ---- Очередь зачётов ----
  r('GET', '/api/credits', async (ctx) => {
    if (!isReviewer(ctx.user)) throw new HttpError(403, 'Раздел доступен руководителям и кадровой службе');
    const mk = (row) => {
      const ex = EXERCISES[row.exercise]; const u = get('SELECT * FROM users WHERE id = ?', row.user_id); const w = row.workout_id ? get('SELECT * FROM workouts WHERE id = ?', row.workout_id) : null;
      const ss = row.source === 'target' ? get('SELECT * FROM shooting_sessions WHERE result_id = ?', row.id) : null;
      let target = null; if (ss) { try { const d = JSON.parse(ss.data); target = { photo: ss.file_id ? `/files/${ss.file_id}` : null, ...d }; } catch { /* */ } }
      return { ...rowView(row, ex), exercise: row.exercise, title: ex.title, user: userCard(u, { includeService: true }), workout: w ? { mode: w.mode, attempts: w.attempts, duration_sec: w.duration_sec, started_at: w.started_at } : null, target };
    };
    const inScope = x => {
      const owner = get('SELECT * FROM users WHERE id = ?', x.user_id);
      return owner && canReview(ctx.user, owner);
    };
    const rows = all("SELECT * FROM results WHERE source IN ('ai','target') AND status = 'pending' ORDER BY id").filter(inScope);
    const done = all("SELECT * FROM results WHERE source IN ('ai','target') AND status IN ('accepted','rejected') AND reviewed_by = ? ORDER BY reviewed_at DESC", ctx.user.id).filter(inScope).slice(0, 20);
    return { pending: rows.map(mk), recent: done.map(mk) };
  });

  r('POST', '/api/credits/:id/decide', async (ctx) => {
    const x = get("SELECT * FROM results WHERE id = ? AND status = 'pending'", Number(ctx.params.id));
    const t = x && get('SELECT * FROM users WHERE id = ?', x.user_id);
    if (!x || !t) throw new HttpError(404, 'Заявка на зачёт не найдена или уже рассмотрена');
    if (!canReview(ctx.user, t)) throw new HttpError(403, 'Вы не можете подтверждать результаты этого сотрудника');
    const status = ctx.body?.status;
    if (!['accepted', 'rejected'].includes(status)) throw bad('Неверное решение');
    const note = clean(ctx.body?.note, 300);
    if (status === 'rejected' && !note) throw bad('Укажите причину отказа', 'note');
    tx(() => {
      const changed = run("UPDATE results SET status = ?, reviewed_by = ?, reviewed_at = ?, review_note = ? WHERE id = ? AND status = 'pending'", status, ctx.user.id, now(), note, x.id).changes;
      if (!changed) throw new HttpError(404, 'Заявка на зачёт не найдена или уже рассмотрена');
      audit(ctx.user, status === 'accepted' ? 'credit.approve' : 'credit.reject', t.full_name || t.login, `Результат №${x.id}`, t.id);
    });
    const ex = EXERCISES[x.exercise];
    notify(t.id, status === 'accepted' ? `Зачёт по «${ex.title}» (${fmtValue(ex, x.value)}) подтверждён: ${ctx.user.full_name || ctx.user.login}` : `Зачёт по «${ex.title}» отклонён: ${note}`, '#/fitcard');
    return { ok: true };
  });
}

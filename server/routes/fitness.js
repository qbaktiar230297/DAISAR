// История хранит итог тренировки, без кадров и биометрии.
import { all, get, run, tx, now } from '../db.js';
import { bad, HttpError, intIn } from '../lib.js';

export const WORKOUT_EXERCISES = ['pushups', 'squats', 'pullups', 'dips', 'abs', 'plank', 'rope', 'lunges', 'balance'];
const MODES = ['free', 'standard', 'strict'];
const VARIANTS = ['crunch', 'situp'];
const POSE_MODELS = ['lite', 'full', 'heavy'];
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const FIELDS = ['exercise', 'variant', 'mode', 'reps', 'attempts', 'goal', 'duration_sec', 'started_at', 'pose_model', 'origin', 'vision_stats', 'set_key', 'set_no', 'misses'];
const columns = FIELDS.join(', ');

function row(workout) {
  const { id, created_at, client_workout_id } = workout;
  const summary = Object.fromEntries(FIELDS.map(field => [field, workout[field]]));
  summary.vision_stats = workout.vision_stats ? JSON.parse(workout.vision_stats) : null;
  summary.misses = workout.misses ? JSON.parse(workout.misses) : null;
  return { id, created_at, ...summary, ...(client_workout_id ? { client_workout_id } : {}) };
}

function movementStats(kind, stats, strict) {
  const keys = kind === 'rope' ? { longest: 1000, pace: 600 }
    : ['lunges', 'balance'].includes(kind) ? { left: 1000, right: 1000 } : null;
  if (stats == null || (!strict && !keys)) return null;
  if (strict && (!keys || typeof stats !== 'object' || Array.isArray(stats) || Object.keys(stats).some(key => !Object.hasOwn(keys, key)))) {
    throw bad('Недопустимые показатели тренировки', 'vision_stats');
  }
  return JSON.stringify(Object.fromEntries(Object.entries(keys).map(([key, cap]) =>
    [key, Math.round(intIn(stats[key] ?? 0, 0, cap, key))])));
}

/** Сколько повторов не засчитано по каждой причине: { depth: 2 }. */
function missReasons(value) {
  if (value == null) return null;
  const entries = typeof value === 'object' && !Array.isArray(value) ? Object.entries(value) : null;
  if (!entries || entries.length > 8 || entries.some(([code]) => !/^[a-z-]{2,20}$/.test(code))) throw bad('Недопустимые причины незачёта', 'misses');
  return entries.length ? JSON.stringify(Object.fromEntries(entries.map(([code, count]) => [code, Math.round(intIn(count, 1, 1000, code))]))) : null;
}

function normalize(body, strict) {
  const { exercise } = body;
  if (!WORKOUT_EXERCISES.includes(exercise)) throw bad('Неизвестное упражнение');
  const reps = intIn(body.reps, 0, 1000, 'Повторения');
  const duration = intIn(body.duration_sec ?? 0, 0, 4 * 3600, 'Длительность');
  if (reps === 0 && duration < 5) throw bad('Тренировка без повторений не сохраняется');
  return {
    exercise,
    variant: exercise === 'abs' ? (VARIANTS.includes(body.variant) ? body.variant : 'crunch') : null,
    mode: MODES.includes(body.mode) ? body.mode : 'standard',
    reps,
    attempts: intIn(body.attempts ?? 0, 0, 1000, 'Попытки'),
    goal: body.goal == null || body.goal === '' ? null : intIn(body.goal, 1, 1000, 'Цель'),
    duration_sec: duration,
    started_at: typeof body.started_at === 'string' && Number.isFinite(Date.parse(body.started_at)) ? new Date(body.started_at).toISOString() : null,
    pose_model: POSE_MODELS.includes(body.pose_model) ? body.pose_model : null,
    origin: body.origin === 'video' ? 'video' : 'live',
    vision_stats: movementStats(exercise, body.vision_stats, strict),
    set_key: body.set_key == null ? null : setKey(body.set_key), // общий ключ подходов одной тренировки
    set_no: body.set_key == null ? null : intIn(body.set_no, 1, 20, 'Номер подхода'),
    misses: missReasons(body.misses),
  };
}

function setKey(value) {
  if (typeof value !== 'string' || !UUID_V4.test(value)) throw bad('Недопустимый ключ подходов', 'set_key');
  return value;
}

function checkOwner(ctx, required) {
  const expected = ctx.req.headers['x-arlan-workout-owner'];
  if (expected === undefined) {
    if (required) throw bad('Не указан аккаунт тренировки');
  } else if (expected !== `${ctx.user.id}:${ctx.user.created_at}`) {
    throw new HttpError(403, 'Аккаунт изменился. Войдите в исходный аккаунт.');
  }
}

function save(ctx, versioned) {
  checkOwner(ctx, versioned);
  const body = ctx.body || {};
  const key = body.client_workout_id;
  const keyed = Object.hasOwn(body, 'client_workout_id');
  if (keyed && (!versioned || typeof key !== 'string' || !UUID_V4.test(key))) {
    throw bad('Недопустимый ключ тренировки', 'client_workout_id');
  }
  if (keyed && Object.keys(body).some(field => field !== 'client_workout_id' && !FIELDS.includes(field))) {
    throw bad('Недопустимое поле тренировки');
  }
  const summary = normalize(body, keyed);
  const userId = ctx.user.id;
  const values = FIELDS.map(field => summary[field]);
  const params = ['?', ...FIELDS.map(() => '?'), '?'].join(', ');
  if (!keyed) {
    if (summary.started_at) {
      const existing = get('SELECT * FROM workouts WHERE user_id = ? AND exercise = ? AND started_at = ?', userId, summary.exercise, summary.started_at);
      if (existing) return { workout: row(existing), duplicate: true };
    }
    const { id } = run(`INSERT INTO workouts (user_id, ${columns}, created_at) VALUES (${params})`, userId, ...values, now());
    return { workout: row(get('SELECT * FROM workouts WHERE id = ?', id)) };
  }
  return tx(() => {
    const inserted = run(`INSERT INTO workouts (user_id, ${columns}, created_at, client_workout_id)
      SELECT ${params}, ? WHERE NOT EXISTS (
        SELECT 1 FROM workout_deleted_keys WHERE user_id = ? AND client_workout_id = ?)
      ON CONFLICT (user_id, client_workout_id) WHERE client_workout_id IS NOT NULL DO NOTHING`,
    userId, ...values, now(), key, userId, key);
    const saved = get('SELECT * FROM workouts WHERE user_id = ? AND client_workout_id = ?', userId, key);
    if (!saved) throw new HttpError(410, 'Тренировка удалена.');
    if (FIELDS.some(field => saved[field] !== summary[field])) {
      throw new HttpError(409, 'Итог с этим ключом уже сохранён.');
    }
    return inserted.changes ? { workout: row(saved) } : { workout: row(saved), duplicate: true };
  });
}

function history(ctx, versioned) {
  checkOwner(ctx, versioned);
  const limit = Math.min(Math.max(Math.trunc(Number(ctx.query.limit)) || 300, 1), 1000);
  const items = all('SELECT * FROM workouts WHERE user_id = ? ORDER BY id DESC LIMIT ?', ctx.user.id, limit).map(row);
  return { items };
}

export default function register(r) {
  r('POST', '/api/workouts', ctx => save(ctx, false));
  r('GET', '/api/workouts', ctx => history(ctx, false));
  r('POST', '/api/workouts/keyed', ctx => save(ctx, true));
  r('GET', '/api/workouts/keyed', ctx => history(ctx, true));

  r('DELETE', '/api/workouts/:id', ctx => {
    checkOwner(ctx, false);
    const id = Number(ctx.params.id);
    const user = ctx.user.id;
    return tx(() => {
      run(`INSERT INTO workout_deleted_keys (user_id, client_workout_id)
        SELECT user_id, client_workout_id FROM workouts WHERE id = ? AND user_id = ? AND client_workout_id IS NOT NULL
        ON CONFLICT (user_id, client_workout_id) DO NOTHING`, id, user);
      run('DELETE FROM workouts WHERE id = ? AND user_id = ?', id, user);
      return { ok: true };
    });
  });
}

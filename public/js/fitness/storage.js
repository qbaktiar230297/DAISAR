// В локальной очереди и на сервере сохраняются только итоговые числа.
import { ApiError, get, post, del } from '../api.js';
import { accountKey, confirmAccount, state } from '../state.js';

const ENDPOINT = '/api/workouts/keyed';
const STORE = 'outbox';
const FIELDS = ['exercise', 'variant', 'mode', 'reps', 'attempts', 'goal', 'duration_sec', 'started_at', 'pose_model', 'origin'];
const legacyKey = uid => `arlan_workouts_pending_${uid}`;
const legacyId = item => `${item.exercise}:${item.started_at || item.created_at}`;
const flushing = new Map();
const draftIds = new WeakMap();
let database;

const readLegacy = uid => {
  try {
    const items = JSON.parse(localStorage.getItem(legacyKey(uid)) || '[]');
    return Array.isArray(items) ? items : [];
  } catch { return []; }
};

function account(uid) {
  const user = state.me;
  if (user?.id !== uid || !user.created_at) throw new ApiError('Войдите в исходный аккаунт тренировки.', 403);
  return accountKey(user);
}

function ensureAccount(uid, owner) {
  if (account(uid) !== owner) throw new ApiError('Аккаунт тренировки изменился.', 403);
}

const headers = owner => ({ 'X-ARLAN-Workout-Owner': owner });

function openOutbox() {
  if (!database) {
    database = new Promise((resolve, reject) => {
      const request = indexedDB.open('arlan-workout-queue', 1);
      request.onupgradeneeded = () => {
        const queue = request.result.createObjectStore(STORE, { keyPath: ['owner', 'id'] });
        queue.createIndex('owner', 'owner');
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => { db.close(); database = null; };
        resolve(db);
      };
      request.onerror = () => reject(request.error);
    }).catch(error => { database = null; throw error; });
  }
  return database;
}

async function inOutbox(mode, operation) {
  const db = await openOutbox();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE, mode);
    const request = operation(transaction.objectStore(STORE));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error ?? new Error('Очередь недоступна'));
  });
}

const enqueue = item => inOutbox('readwrite', store => store.add(item));
const forget = ({ owner, id }) => inOutbox('readwrite', store => store.delete([owner, id]));
const readOutbox = owner => inOutbox('readonly', store => store.index('owner').getAll(owner));

function setProblem(item, message) {
  return inOutbox('readwrite', store => {
    const existing = store.get([item.owner, item.id]);
    existing.onsuccess = () => {
      if (existing.result) store.put({ ...existing.result, status: 'needs_attention', message });
    };
    return existing;
  });
}

function summaryFields(summary) {
  const safe = Object.fromEntries(FIELDS.filter(field => summary[field] !== undefined).map(field => [field, summary[field]]));
  if (state.config.features?.includes('workout-sets-v1')) { // прежний сервер лишних полей не принимает
    if (summary.set_key) Object.assign(safe, { set_key: summary.set_key, set_no: summary.set_no });
    if (summary.misses && Object.keys(summary.misses).length) safe.misses = summary.misses;
  }
  const fields = summary.exercise === 'rope' ? ['longest', 'pace']
    : ['lunges', 'balance'].includes(summary.exercise) ? ['left', 'right'] : [];
  if (summary.vision_stats && fields.length) {
    safe.vision_stats = Object.fromEntries(fields.filter(field => typeof summary.vision_stats[field] === 'number')
      .map(field => [field, summary.vision_stats[field]]));
  }
  return safe;
}

async function send(uid, item) {
  ensureAccount(uid, item.owner);
  try {
    const body = { ...item.summary, client_workout_id: item.id };
    const result = await post(ENDPOINT, body, headers(item.owner));
    ensureAccount(uid, item.owner);
    const workout = result?.workout;
    if (!Number.isSafeInteger(workout?.id) || workout.id < 1 || workout.client_workout_id !== item.id) return null;
    await forget(item).catch(() => {});
    return workout;
  } catch (error) {
    if (error.status === 410) {
      await forget(item).catch(() => {});
      throw error;
    }
    if (error.status === 400 || error.status === 409) {
      await setProblem(item, error.message).catch(() => {});
      throw error;
    }
    if (!error.status || error.status === 404 || error.status >= 500) return null;
    throw error;
  }
}

export function flushPending(uid) {
  const owner = account(uid);
  if (flushing.has(owner)) return flushing.get(owner);
  const work = (async () => {
    let sent = 0;
    for (const item of await readOutbox(owner).catch(() => [])) {
      if (item.status === 'needs_attention') continue;
      try { if (!await send(uid, item)) return sent; sent++; }
      catch (error) { if (![400, 409, 410].includes(error.status)) return sent; }
    }
    for (const item of readLegacy(uid)) {
      try {
        ensureAccount(uid, owner);
        const response = await post(ENDPOINT, summaryFields(item), headers(owner));
        ensureAccount(uid, owner);
        if (!Number.isSafeInteger(response?.workout?.id)) break;
        localStorage.setItem(legacyKey(uid), JSON.stringify(readLegacy(uid).filter(row => legacyId(row) !== legacyId(item))));
        sent++;
      } catch { break; }
    }
    return sent;
  })().finally(() => flushing.delete(owner));
  flushing.set(owner, work);
  return work;
}

export async function saveWorkout(uid, summary) {
  const owner = account(uid);
  let draft = draftIds.get(summary);
  if (!draft || draft.owner !== owner) {
    const config = await get('/api/auth/config', undefined, AbortSignal.timeout(2000)).catch(error => {
      if (error.status !== 0) throw error;
      return null;
    });
    ensureAccount(uid, owner);
    if (config) state.config.features = config.features;
    if (!state.config.features?.includes('workout-idempotency-v1')) {
      throw new ApiError('Сохранение новых тренировок временно недоступно. Оставьте итог открытым и повторите позже.', 503);
    }
    draft = draftIds.get(summary);
    if (!draft || draft.owner !== owner) {
      draft = { owner, id: crypto.randomUUID(), summary: summaryFields(summary), status: 'pending', queuedAt: new Date().toISOString() };
      draftIds.set(summary, draft);
    }
  }
  try { await enqueue(draft); }
  catch (error) {
    if (error?.name !== 'ConstraintError') throw new Error('Браузер не смог сохранить тренировку. Оставьте страницу открытой и повторите.');
  }
  const workout = await send(uid, draft);
  if (workout) {
    flushPending(uid).catch(() => {});
    return { saved: 'server', workout };
  }
  return { saved: 'local', workout: pendingRow(draft) };
}

const pendingRow = item => ({
  ...item.summary, client_workout_id: item.id, created_at: item.queuedAt,
  pending: true, needs_attention: item.status === 'needs_attention', message: item.message,
});

export async function loadHistory(uid) {
  const owner = account(uid);
  await flushPending(uid).catch(() => {});
  ensureAccount(uid, owner);
  const queued = (await readOutbox(owner).catch(() => [])).map(pendingRow);
  const legacy = readLegacy(uid).map(item => ({ ...item, created_at: item.started_at, pending: true }));
  let history;
  try {
    let response;
    try {
      response = await get(ENDPOINT + '?limit=500', headers(owner));
    } catch (error) {
      if (error.status !== 404) throw error;
      state.config.features = state.config.features?.filter(feature => feature !== 'workout-idempotency-v1');
      if (!await confirmAccount(owner)) throw new ApiError('Аккаунт тренировки изменился.', 403);
      response = await get('/api/workouts?limit=500', headers(owner));
      if (!await confirmAccount(owner)) throw new ApiError('Аккаунт тренировки изменился.', 403);
    }
    history = response.items;
    if (!Array.isArray(history)) throw new Error('Ответ истории неполный');
  } catch (error) {
    ensureAccount(uid, owner);
    if ((!queued.length && !legacy.length) || [401, 403].includes(error.status)) throw error;
    return [...queued, ...legacy];
  }
  ensureAccount(uid, owner);
  const keyed = new Set(history.map(item => item.client_workout_id));
  const old = new Set(history.map(legacyId));
  return [...queued.filter(item => !keyed.has(item.client_workout_id)), ...legacy.filter(item => !old.has(legacyId(item))), ...history];
}

export function removeWorkout(id) {
  const owner = account(state.me?.id);
  return del(`/api/workouts/${id}`, headers(owner));
}

export async function pendingCount(uid) {
  return readLegacy(uid).length + (await readOutbox(account(uid)).catch(() => [])).length;
}

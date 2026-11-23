import { get, all, run, now, tx } from '../db.js';
import { bad, clean, HttpError } from '../lib.js';

const codeFrom = input => {
  if (typeof input !== 'string') throw bad('Укажите QR-код или номер.');
  const text = input.trim();
  if (text.length < 1 || text.length > 180 || /[\u0000-\u001f\u007f]/.test(text)) throw bad('Укажите код длиной от 1 до 180 знаков.');
  return text;
};

export default function register(r) {
  r('GET', '/api/vision/inventory', async ({ user, query }) => {
    if (!query.code) return { items: all('SELECT id, code, title, holder, created_at FROM vision_equipment WHERE user_id = ? ORDER BY id DESC LIMIT 100', user.id) };
    const item = get('SELECT id, code, title, holder, created_at FROM vision_equipment WHERE user_id = ? AND code = ?', user.id, codeFrom(query.code));
    return { item: item || null, events: item ? all('SELECT action, holder, created_at FROM vision_equipment_ops WHERE equipment_id = ? ORDER BY id DESC LIMIT 50', item.id) : [] };
  });

  r('POST', '/api/vision/inventory', async ({ user, body }) => {
    const code = codeFrom(body.code), title = clean(body.title, 120);
    if (title.length < 2) throw bad('Укажите название оборудования.');
    const result = run('INSERT INTO vision_equipment (user_id, code, title, created_at) VALUES (?,?,?,?) ON CONFLICT (user_id, code) DO NOTHING', user.id, code, title, now());
    if (!result.changes) throw new HttpError(409, 'Оборудование с этим кодом уже добавлено.');
    return { id: result.id };
  });

  r('POST', '/api/vision/inventory/:id/operation', async ({ user, body, params }) => {
    const { action } = body;
    if (action !== 'issue' && action !== 'return') throw bad('Выберите выдачу или возврат.');
    const id = Number(params.id);
    const target = get('SELECT holder FROM vision_equipment WHERE user_id = ? AND id = ?', user.id, id);
    if (!target) throw new HttpError(404, 'Карточка оборудования не найдена.');
    const holder = action === 'issue' ? clean(body.holder, 100) : target.holder;
    if (action === 'issue' && !holder) throw bad('Укажите, кому выдаётся оборудование.');
    tx(() => {
      const changed = action === 'issue'
        ? run('UPDATE vision_equipment SET holder = ? WHERE id = ? AND user_id = ? AND holder IS NULL', holder, id, user.id).changes
        : holder && run('UPDATE vision_equipment SET holder = NULL WHERE id = ? AND user_id = ? AND holder = ?', id, user.id, holder).changes;
      if (!changed) throw new HttpError(409, 'Операция уже выполнена или статус изменился. Откройте карточку заново.');
      run('INSERT INTO vision_equipment_ops (equipment_id, action, holder, created_at) VALUES (?,?,?,?)', id, action, holder, now());
    });
    return { ok: true };
  });

  r('GET', '/api/vision/occupancy', async ({ user }) => ({
    items: all('SELECT id, room, count, reached_limit, created_at FROM vision_room_counts WHERE user_id = ? ORDER BY id DESC LIMIT 100', user.id),
  }));

  r('POST', '/api/vision/occupancy', async ({ user, body }) => {
    const room = clean(body.room, 100), count = body.count;
    if (!room) throw bad('Укажите зал или зону.');
    if (!Number.isInteger(count) || count < 0 || count > 30 || typeof body.reached_limit !== 'boolean') throw bad('Некорректный результат подсчёта.');
    const createdAt = now();
    const id = run('INSERT INTO vision_room_counts (user_id, room, count, reached_limit, created_at) VALUES (?,?,?,?,?)',
      user.id, room, count, Number(body.reached_limit), createdAt).id;
    return { item: { id, room, count, reached_limit: body.reached_limit, created_at: createdAt } };
  });
}

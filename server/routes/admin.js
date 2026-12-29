import { twoFactorOn, twoFactorReset } from '../twofactor.js';
import { get, all, run } from '../db.js';
import { HttpError, bad, clean, notify, userCard, needsVerification, requestedStaffRole, audit, findDepartment, searchUsers } from '../lib.js';
import { tx, now } from '../db.js';
import { EXERCISES, NORMS, NORM_DEFAULTS, THRESHOLDS, THRESHOLD_DEFAULTS, applyNorms } from '../content.js';

const ROLES = ['employee', 'candidate', 'leader', 'veteran'];
const ROLE_RU = { candidate: 'Кандидат', employee: 'Сотрудник', leader: 'Руководитель', veteran: 'Пенсионер' };

/** Загружает нормативы и пороги оценок из БД (вызывается при старте и после изменения). */
export function loadSettings() {
  const read = (k) => { try { return JSON.parse(get('SELECT value FROM settings WHERE key = ?', k)?.value || 'null'); } catch { return null; } };
  applyNorms(read('norms') || {}, read('thresholds'));
}
const save = (k, v) => run('INSERT INTO settings (key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', k, JSON.stringify(v));
const normsView = () => ({
  exercises: Object.values(EXERCISES).map(e => ({ id: e.id, title: e.title, unit: e.unit, input: e.input, category: e.category, lowerBetter: !!e.lowerBetter, min: e.min, max: e.max, best: NORMS[e.id].best, worst: NORMS[e.id].worst, default: NORM_DEFAULTS[e.id] })),
  thresholds: { ...THRESHOLDS }, default_thresholds: THRESHOLD_DEFAULTS,
});

function requireAdmin(u) {
  if (!u.is_admin) throw new HttpError(403, 'Раздел доступен только кадровой службе');
}

function adminView(u, { includeDocuments = false } = {}) {
  const docs = includeDocuments ? all("SELECT d.title, d.category, f.id AS fid, f.mime, f.name FROM documents d JOIN files f ON f.id = d.file_id AND f.user_id = d.user_id AND f.kind = 'document' WHERE d.user_id = ? AND d.share_with_hr = 1 ORDER BY d.id DESC", u.id)
    .map(d => ({ title: d.title, category: d.category, url: `/files/${d.fid}`, mime: d.mime, name: d.name })) : [];
  const verifier = u.verified_by ? get('SELECT full_name, login FROM users WHERE id = ?', u.verified_by) : null;
  return {
    user: userCard(u, { includeService: true }), requested_role: requestedStaffRole(u), pending_role: u.pending_role,
    current_role: u.role, department: u.department, blocked: !!u.blocked, two_factor: twoFactorOn(u.id), iin: u.iin, phone: u.phone, email: u.email, created_at: u.created_at, note: u.verify_note || '', verified: !!u.verified, verified_at: u.verified_at || null,
    verified_by: verifier?.full_name || verifier?.login || '', is_admin: !!u.is_admin, documents: docs,
  };
}

export default function register(r) {
  r('GET', '/api/admin/pending', async (ctx) => {
    requireAdmin(ctx.user);
    const rows = all("SELECT * FROM users WHERE blocked = 0 AND (pending_role IS NOT NULL OR (verified = 0 AND role IN ('employee','leader'))) ORDER BY id");
    return { items: rows.map(u => adminView(u, { includeDocuments: true })) };
  });

  r('POST', '/api/admin/verify/:id', async (ctx) => {
    requireAdmin(ctx.user);
    const u = get('SELECT * FROM users WHERE id = ?', Number(ctx.params.id));
    if (!u || u.blocked) throw new HttpError(404, 'Пользователь не найден');
    const target = requestedStaffRole(u);
    if (!target) throw bad('Нет заявки на подтверждение');
    if (typeof ctx.body.approve !== 'boolean') throw bad('Укажите решение по заявке');
    const comment = clean(ctx.body.comment, 300);
    if (!ctx.body.approve && comment.trim().length < 5) throw bad('Укажите причину отклонения (не менее 5 символов)', 'comment');
    if (ctx.body.approve) {
      const department = findDepartment(u.department);
      if (!department) throw bad('Перед подтверждением назначьте подразделение во вкладке «Пользователи»', 'department');
      tx(() => {
        run('UPDATE users SET role = ?, department = ?, verified = 1, pending_role = NULL, verify_note = ?, verified_by = ?, verified_at = ? WHERE id = ?', target, department.name, comment, ctx.user.id, now(), u.id);
        run('UPDATE documents SET share_with_hr = 0 WHERE user_id = ? AND share_with_hr = 1', u.id);
        audit(ctx.user, 'verify.approve', u.full_name || u.login, `${ROLE_RU[target]}${comment ? ': ' + comment : ''}`, u.id);
      });
      notify(u.id, `Статус «${ROLE_RU[target]}» подтверждён кадровой службой${comment ? `: ${comment}` : ''}`, '#/');
    } else if (u.pending_role) {
      tx(() => {
        run('UPDATE users SET pending_role = NULL, verify_note = ?, verified_by = ?, verified_at = ? WHERE id = ?', comment, ctx.user.id, now(), u.id);
        run('UPDATE documents SET share_with_hr = 0 WHERE user_id = ? AND share_with_hr = 1', u.id);
        audit(ctx.user, 'verify.reject', u.full_name || u.login, ROLE_RU[target] + ': ' + comment, u.id);
      });
      notify(u.id, `Запрос на статус «${ROLE_RU[target]}» отклонён${comment ? `: ${comment}` : ''}`, '#/settings');
    } else {
      tx(() => {
        run("UPDATE users SET role = 'candidate', verified = 1, verify_note = ?, verified_by = ?, verified_at = ? WHERE id = ?", comment, ctx.user.id, now(), u.id);
        run('UPDATE documents SET share_with_hr = 0 WHERE user_id = ? AND share_with_hr = 1', u.id);
        audit(ctx.user, 'verify.reject', u.full_name || u.login, ROLE_RU[target] + ': ' + comment, u.id);
      });
      notify(u.id, `Статус «${ROLE_RU[target]}» не подтверждён, аккаунт переведён в статус «Кандидат»${comment ? `: ${comment}` : ''}`, '#/settings');
    }
    return { ok: true };
  });

  // ---- Подразделения ----
  const depView = (d) => ({
    id: d.id, name: d.name, staff_plan: d.staff_plan, parent_id: d.parent_id ?? null, parent: d.parent_id ? get('SELECT name FROM departments WHERE id = ?', d.parent_id)?.name ?? null : null,
    children: all('SELECT name FROM departments WHERE parent_id = ?', d.id).map(x => x.name),
    employees: get("SELECT COUNT(*) AS n FROM users WHERE department = ? AND role = 'employee' AND verified = 1", d.name).n,
    leaders: all("SELECT full_name FROM users WHERE department = ? AND role = 'leader' AND verified = 1", d.name).map(x => x.full_name),
  });
  /** Вышестоящее подразделение из тела запроса; защита от циклов. Для PATCH без поля parent_id остаётся прежнее. */
  function parentFrom(body, dep) {
    if (!('parent_id' in body)) return dep ? dep.parent_id ?? null : null;
    if (body.parent_id === null || body.parent_id === '' || body.parent_id === undefined) return null;
    const pid = Number(body.parent_id); const p = get('SELECT * FROM departments WHERE id = ?', pid);
    if (!p) throw bad('Вышестоящее подразделение не найдено', 'parent_id');
    if (dep) { for (let cur = p; cur; cur = cur.parent_id ? get('SELECT * FROM departments WHERE id = ?', cur.parent_id) : null) if (cur.id === dep.id) throw bad('Подразделение не может подчиняться самому себе или своему нижестоящему', 'parent_id'); }
    return p.id;
  }
  r('GET', '/api/admin/departments', async (ctx) => { requireAdmin(ctx.user); return { items: all('SELECT * FROM departments ORDER BY name COLLATE NOCASE').map(depView) }; });
  r('POST', '/api/admin/departments', async (ctx) => {
    requireAdmin(ctx.user);
    const name = clean(ctx.body.name, 160); const plan = Math.max(0, Math.min(100000, Math.round(Number(ctx.body.staff_plan) || 0)));
    if (name.length < 3) throw bad('Название слишком короткое', 'name');
    if (findDepartment(name)) throw new HttpError(409, 'Такое подразделение уже есть', 'name');
    const parentId = parentFrom(ctx.body, null);
    const id = run('INSERT INTO departments (name, staff_plan, parent_id, created_at) VALUES (?,?,?,?)', name, plan, parentId, now()).id;
    audit(ctx.user, 'department.create', name);
    return { item: depView(get('SELECT * FROM departments WHERE id = ?', id)) };
  });
  r('PATCH', '/api/admin/departments/:id', async (ctx) => {
    requireAdmin(ctx.user);
    const d = get('SELECT * FROM departments WHERE id = ?', Number(ctx.params.id));
    if (!d) throw new HttpError(404, 'Подразделение не найдено');
    const name = 'name' in ctx.body ? clean(ctx.body.name, 160) : d.name;
    const plan = 'staff_plan' in ctx.body ? Math.max(0, Math.min(100000, Math.round(Number(ctx.body.staff_plan) || 0))) : d.staff_plan;
    if (name.length < 3) throw bad('Название слишком короткое', 'name');
    const parentId = parentFrom(ctx.body, d);
    if (name !== d.name && (findDepartment(name) || d).id !== d.id) throw new HttpError(409, 'Такое подразделение уже есть', 'name');
    tx(() => {
      run('UPDATE departments SET name = ?, staff_plan = ?, parent_id = ? WHERE id = ?', name, plan, parentId, d.id);
      if (name !== d.name) {
        run('UPDATE users SET department = ? WHERE department = ?', name, d.name);
        run('UPDATE metrics SET department = ? WHERE department = ?', name, d.name);
        run('UPDATE metric_series SET department = ? WHERE department = ?', name, d.name);
        run('UPDATE announcements SET department = ? WHERE department = ?', name, d.name);
      }
    });
    audit(ctx.user, 'department.update', d.name, name !== d.name ? `→ ${name}` : `план ${plan}`);
    return { item: depView(get('SELECT * FROM departments WHERE id = ?', d.id)) };
  });
  r('DELETE', '/api/admin/departments/:id', async (ctx) => {
    requireAdmin(ctx.user);
    const d = get('SELECT * FROM departments WHERE id = ?', Number(ctx.params.id));
    if (!d) throw new HttpError(404, 'Подразделение не найдено');
    if (get('SELECT COUNT(*) AS n FROM users WHERE department = ?', d.name).n > 0) throw new HttpError(409, 'В подразделении есть пользователи — сначала переведите их в другое');
    run('DELETE FROM departments WHERE id = ?', d.id);
    audit(ctx.user, 'department.delete', d.name);
    return { ok: true };
  });

  // ---- Блокировка и журнал ----
  r('POST', '/api/admin/users/:id/department', async (ctx) => {
    requireAdmin(ctx.user);
    const u = get('SELECT * FROM users WHERE id = ?', Number(ctx.params.id));
    if (!u) throw new HttpError(404, 'Пользователь не найден');
    const d = findDepartment(ctx.body.department);
    if (!d) throw bad('Подразделение не найдено');
    if (d.name === u.department) return { ok: true };
    tx(() => {
      run('UPDATE users SET department = ? WHERE id = ?', d.name, u.id);
      audit(ctx.user, 'user.department', u.full_name || u.login, `${u.department || '—'} → ${d.name}`, u.id);
    });
    notify(u.id, `Кадровая служба перевела вас в подразделение «${d.name}»`, '#/profile');
    return { ok: true };
  });

  r('POST', '/api/admin/users/:id/block', async (ctx) => {
    requireAdmin(ctx.user);
    const u = get('SELECT * FROM users WHERE id = ?', Number(ctx.params.id));
    if (!u) throw new HttpError(404, 'Пользователь не найден');
    if (u.id === ctx.user.id) throw bad('Нельзя заблокировать себя');
    if (typeof ctx.body.blocked !== 'boolean') throw bad('Укажите, нужно ли заблокировать аккаунт');
    const blocked = Number(ctx.body.blocked);
    if (blocked === u.blocked) return { ok: true };
    tx(() => {
      run('UPDATE users SET blocked = ? WHERE id = ?', blocked, u.id);
      if (blocked) {
        run('DELETE FROM sessions WHERE user_id = ?', u.id);
        run('DELETE FROM sign_in_devices WHERE user_id = ?', u.id);
      }
      audit(ctx.user, blocked ? 'user.block' : 'user.unblock', u.full_name || u.login, clean(ctx.body.reason, 300), u.id);
    });
    return { ok: true };
  });
  r('POST', '/api/admin/users/:id/2fa', async (ctx) => {
    requireAdmin(ctx.user);
    const u = get('SELECT * FROM users WHERE id = ?', Number(ctx.params.id));
    if (!u) throw new HttpError(404, 'Пользователь не найден');
    if (twoFactorOn(u.id)) tx(() => { twoFactorReset(u.id); audit(ctx.user, 'user.2fa_reset', u.full_name || u.login, '', u.id); });
    return { ok: true };
  });
  r('GET', '/api/admin/audit', async (ctx) => {
    requireAdmin(ctx.user);
    const { action, before } = ctx.query;
    const q = clean(ctx.query.q, 80).toLocaleLowerCase('ru');
    const requestedLimit = Number(ctx.query.limit);
    const limit = Number.isSafeInteger(requestedLimit) && requestedLimit > 0 ? Math.min(200, requestedLimit) : 50;
    const where = [], values = [];
    if (action) {
      where.push('action = ?');
      values.push(clean(action, 60));
    }
    if (before !== undefined) {
      if (!/^[1-9]\d*$/.test(before) || !Number.isSafeInteger(Number(before))) throw bad('Неверная страница журнала');
      where.push('id < ?');
      values.push(Number(before));
    }
    if (q) {
      where.push('instr(audit_fold(actor_name), ?) > 0 OR instr(audit_fold(target), ?) > 0');
      values.push(q, q);
    }
    const filter = where.length ? 'WHERE (' + where.join(') AND (') + ')' : '';
    const rows = all(`SELECT * FROM audit_log ${filter} ORDER BY id DESC LIMIT ?`, ...values, limit + 1);
    const items = rows.slice(0, limit);
    return { items, next_before: rows.length > limit ? items.at(-1).id : null };
  });

  r('GET', '/api/admin/norms', async (ctx) => { requireAdmin(ctx.user); return normsView(); });

  r('PUT', '/api/admin/norms', async (ctx) => {
    requireAdmin(ctx.user);
    const out = {};
    for (const e of Object.values(EXERCISES)) {
      const n = ctx.body.norms?.[e.id];
      if (!n) { out[e.id] = { ...NORMS[e.id] }; continue; }
      const best = Number(n.best), worst = Number(n.worst);
      if (!Number.isFinite(best) || !Number.isFinite(worst) || best < 0 || worst < 0 || best > 3600 || worst > 3600) throw bad(`${e.title}: введите числа от 0 до 3600`, e.id);
      if (best === worst) throw bad(`${e.title}: значения «100%» и «0%» не должны совпадать`, e.id);
      if (e.lowerBetter ? best >= worst : best <= worst) throw bad(`${e.title}: ${e.lowerBetter ? 'значение «100%» должно быть меньше значения «0%» (чем меньше, тем лучше)' : 'значение «100%» должно быть больше значения «0%»'}`, e.id);
      out[e.id] = { best, worst };
    }
    let th = { ...THRESHOLDS };
    if (ctx.body.thresholds) {
      th = { excellent: Number(ctx.body.thresholds.excellent), good: Number(ctx.body.thresholds.good), sat: Number(ctx.body.thresholds.sat) };
      if (![th.excellent, th.good, th.sat].every(Number.isInteger) || !(th.sat > 0 && th.sat < th.good && th.good < th.excellent && th.excellent <= 100)) throw bad('Пороги оценок: 0 < «удовл.» < «хорошо» < «отлично» ≤ 100', 'thresholds');
    }
    save('norms', out); save('thresholds', th); loadSettings();
    audit(ctx.user, 'norms.update', 'нормативы', JSON.stringify({ norms: out, thresholds: th }));
    return normsView();
  });

  r('POST', '/api/admin/norms/reset', async (ctx) => {
    requireAdmin(ctx.user);
    run("DELETE FROM settings WHERE key IN ('norms','thresholds')"); loadSettings();
    audit(ctx.user, 'norms.reset', 'нормативы');
    return normsView();
  });

  r('GET', '/api/admin/users', async (ctx) => {
    requireAdmin(ctx.user);
    const q = clean(ctx.query.q, 60);
    const rows = q
      ? searchUsers(q, { limit: 80, fields: ['full_name', 'login', 'iin', 'department', 'email'] })
      : all('SELECT * FROM users ORDER BY id DESC LIMIT 80');
    return { items: rows.map(adminView) };
  });

  r('POST', '/api/admin/users/:id/role', async (ctx) => {
    requireAdmin(ctx.user);
    const u = get('SELECT * FROM users WHERE id = ?', Number(ctx.params.id));
    if (!u) throw new HttpError(404, 'Пользователь не найден');
    if (u.id === ctx.user.id) throw bad('Свой статус менять нельзя');
    const role = ctx.body.role;
    if (!ROLES.includes(role)) throw bad('Неверный статус');
    if (needsVerification(role) && !findDepartment(u.department)) throw bad('Перед назначением сотрудника или руководителя укажите действующее подразделение', 'department');
    tx(() => {
      run('UPDATE users SET role = ?, verified = 1, pending_role = NULL, verified_by = ?, verified_at = ?, verify_note = ? WHERE id = ?', role, ctx.user.id, now(), 'Статус установлен кадровой службой', u.id);
      run('UPDATE documents SET share_with_hr = 0 WHERE user_id = ? AND share_with_hr = 1', u.id);
      audit(ctx.user, 'user.role', u.full_name || u.login, `${ROLE_RU[u.role]} → ${ROLE_RU[role]}`, u.id);
    });
    notify(u.id, `Кадровая служба установила статус «${ROLE_RU[role]}»`, '#/');
    return { ok: true };
  });
}

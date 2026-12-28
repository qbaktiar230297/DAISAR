import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { get, all, run, tx, now, UPLOAD_DIR } from '../db.js';
import {
  HttpError, bad, cleanProfilePatch, buildFullName, userView, userCard, profileOf, visibilityOf, DEFAULT_VISIBILITY,
  validateEmail, normalizePhone, sniffMime, EXT, clean, profileSkills, profileCompleteness, validDate, notify, needsVerification, requestedStaffRole, audit,
} from '../lib.js';
import { AWARD_TYPES, DOC_CATEGORIES } from '../content.js';
import { birthFromIin } from '../iin.js';
import { mailConfigured, sendEmailCode } from '../mail.js';
import { rateLimit, sha256, findDepartment, searchUsers, describeUa, profileMissing, revokeOtherSessions } from '../lib.js';
import { NPA, COURSES } from '../content.js';

const FILE_KINDS = ['avatar', 'award_photo', 'award_scan', 'document', 'post', 'target_photo'];
const IMAGE_ONLY = new Set(['avatar', 'award_photo', 'post']);
const QUOTA = 300 * 1024 * 1024;

function removeFile(fileId, userId) {
  const f = get('SELECT * FROM files WHERE id = ? AND user_id = ?', fileId, userId);
  if (!f) return;
  run('DELETE FROM files WHERE id = ?', f.id);
  fs.rm(path.join(UPLOAD_DIR, path.basename(f.path)), { force: true }, () => {});
}

function ownFile(id, userId, kinds) {
  if (id == null || id === '') return null;
  const f = get('SELECT * FROM files WHERE id = ? AND user_id = ?', Number(id), userId);
  if (!f || !kinds.includes(f.kind)) throw bad('Файл не найден. Загрузите его заново.');
  return f.id;
}

function awardView(a, { includeScan = true } = {}) {
  const photo = a.photo_id ? get("SELECT id FROM files WHERE id = ? AND user_id = ? AND kind = 'award_photo'", a.photo_id, a.user_id) : null;
  const scan = includeScan && a.scan_id ? get("SELECT id, name, mime FROM files WHERE id = ? AND user_id = ? AND kind = 'award_scan'", a.scan_id, a.user_id) : null;
  return {
    id: a.id, user_id: a.user_id, type: a.type, title: a.title, issuer: a.issuer, date: a.date, description: a.description, created_at: a.created_at,
    photo_url: photo ? `/files/${photo.id}` : null,
    scan: scan ? { url: `/files/${scan.id}`, name: scan.name, mime: scan.mime } : null,
  };
}

export default function register(r) {
  // ---- Мой профиль ------------------------------------------------------
  r('PATCH', '/api/me', async (ctx) => {
    const b = ctx.body, u = ctx.user;
    const patch = cleanProfilePatch(b);
    if (patch.birth_date && u.iin && patch.birth_date !== birthFromIin(u.iin)) throw bad('Дата рождения не совпадает с ИИН', 'birth_date');
    const merged = { ...profileOf(u), ...patch };
    const sets = { profile: JSON.stringify(merged) };
    if ('last_name' in patch || 'first_name' in patch || 'middle_name' in patch) {
      if (!merged.last_name || !merged.first_name) throw bad('Фамилия и имя обязательны', merged.last_name ? 'first_name' : 'last_name');
      sets.full_name = buildFullName(merged);
    }
    if ('email' in b) {
      const email = clean(b.email, 120).toLowerCase();
      if (!validateEmail(email)) throw bad('Введите корректный e-mail', 'email');
      if (get('SELECT 1 FROM users WHERE email = ? AND id != ?', email, u.id)) throw new HttpError(409, 'Этот e-mail уже используется', 'email');
      sets.email = email;
      if (email !== u.email) sets.email_verified = 0;
    }
    if ('phone' in b) {
      const phone = normalizePhone(clean(b.phone, 30));
      if (phone === null) throw bad('Телефон: формат +7 700 000 00 00', 'phone');
      sets.phone = phone;
    }
    for (const [k, max] of [['rank', 80], ['position', 120], ['department', 160]]) if (k in b) sets[k] = clean(b[k], max);
    if ('department' in sets && sets.department !== u.department) {
      if (['employee', 'leader'].includes(u.role) && u.verified) throw new HttpError(403, 'Подразделение меняет кадровая служба', 'department');
      if (['employee', 'leader'].includes(u.role) && get('SELECT COUNT(*) AS n FROM departments').n > 0) {
        const d = findDepartment(sets.department);
        if (!d) throw bad('Выберите подразделение из списка', 'department');
        sets.department = d.name;
      }
    }
    const cols = Object.keys(sets);
    tx(() => {
      run(`UPDATE users SET ${cols.map(c => `${c} = ?`).join(', ')} WHERE id = ?`, ...cols.map(c => sets[c]), u.id);
      if (cols.some(c => sets[c] !== u[c])) audit(u, 'profile.update', u.full_name || u.login, '', u.id);
    });
    const fresh = get('SELECT * FROM users WHERE id = ?', u.id);
    return { user: userView(fresh, fresh), completeness: profileCompleteness(fresh) };
  });

  r('PATCH', '/api/me/visibility', async (ctx) => {
    const cur = visibilityOf(ctx.user);
    let changed = false;
    for (const k of Object.keys(DEFAULT_VISIBILITY)) {
      if (!(k in ctx.body)) continue;
      if (typeof ctx.body[k] !== 'boolean') throw bad('Укажите видимость раздела');
      if (cur[k] !== ctx.body[k]) changed = true;
      cur[k] = ctx.body[k];
    }
    if (changed) tx(() => {
      run('UPDATE users SET visibility = ? WHERE id = ?', JSON.stringify(cur), ctx.user.id);
      audit(ctx.user, 'privacy.update', ctx.user.full_name || ctx.user.login, '', ctx.user.id);
    });
    return { visibility: cur };
  });

  r('PATCH', '/api/me/onboarding', async (ctx) => {
    const step = Math.max(1, Math.min(7, Number(ctx.body.step) || 4));
    const done = ctx.body.done ? 1 : 0;
    run('UPDATE users SET onboarding_step = ?, onboarded = ? WHERE id = ?', step, done, ctx.user.id);
    return { ok: true };
  });

  // Смена статуса: кандидат/ветеран — сразу, сотрудник/руководитель — после подтверждения кадровой службой
  r('POST', '/api/me/role', async (ctx) => {
    const u = ctx.user;
    const RU = { candidate: 'Кандидат', employee: 'Сотрудник', leader: 'Руководитель', veteran: 'Пенсионер' };
    const role = ctx.body.role;
    if (!ctx.body.cancel) {
      if (typeof role !== 'string' || !Object.hasOwn(RU, role)) throw bad('Выберите статус', 'role');
      if (role === u.role && !u.pending_role) throw bad(u.verified || !needsVerification(role) ? 'Этот статус уже установлен' : 'Этот статус ожидает подтверждения кадровой службой', 'role');
    }
    tx(() => {
      if (ctx.body.cancel || role === u.role) {
        run('UPDATE users SET pending_role = NULL WHERE id = ?', u.id);
        if (u.pending_role) audit(u, 'verify.withdraw', u.full_name || u.login, RU[u.pending_role], u.id);
      } else if (needsVerification(role)) {
        const note = clean(ctx.body.comment, 300);
        run('UPDATE users SET pending_role = ?, verify_note = ? WHERE id = ?', role, note, u.id);
        if (u.pending_role !== role) audit(u, 'verify.request', u.full_name || u.login, RU[role], u.id);
        for (const a of all('SELECT id FROM users WHERE is_admin = 1')) notify(a.id, `Запрос на статус «${RU[role]}»: ${u.full_name || u.login}`, '#/admin');
      } else {
        run('UPDATE users SET role = ?, verified = 1, pending_role = NULL WHERE id = ?', role, u.id);
        if (requestedStaffRole(u)) audit(u, 'verify.withdraw', u.full_name || u.login, RU[requestedStaffRole(u)], u.id);
      }
      const fresh = get('SELECT * FROM users WHERE id = ?', u.id);
      if (requestedStaffRole(u) !== requestedStaffRole(fresh)) {
        run('UPDATE documents SET share_with_hr = 0 WHERE user_id = ? AND share_with_hr = 1', u.id);
      }
    });
    const fresh = get('SELECT * FROM users WHERE id = ?', u.id);
    return { user: userView(fresh, fresh) };
  });

  // Выгрузка всех данных пользователя (право на получение копии своих данных)
  r('GET', '/api/me/export', async (ctx) => {
    const id = ctx.user.id;
    const u = get('SELECT * FROM users WHERE id = ?', id);
    const { pass_hash, pass_salt, ...safe } = u;
    const data = {
      exported_at: now(), user: { ...safe, profile: profileOf(u), visibility: visibilityOf(u) },
      awards: all('SELECT * FROM awards WHERE user_id = ?', id), documents: all('SELECT d.*, f.name AS file_name, f.mime, f.size FROM documents d LEFT JOIN files f ON f.id = d.file_id WHERE d.user_id = ?', id),
      files: all('SELECT id, kind, name, mime, size, created_at FROM files WHERE user_id = ?', id),
      sport_and_shooting_results: all('SELECT exercise, value, created_at FROM results WHERE user_id = ?', id),
      ai_workouts: all('SELECT exercise, variant, mode, reps, attempts, goal, duration_sec, started_at, pose_model, origin, vision_stats, set_no, misses FROM workouts WHERE user_id = ?', id),
      quiz_attempts: all('SELECT subject, score, total, created_at FROM quiz_attempts WHERE user_id = ?', id),
      equipment: all('SELECT id, code, title, holder, created_at FROM vision_equipment WHERE user_id = ?', id),
      equipment_operations: all('SELECT o.equipment_id, o.action, o.holder, o.created_at FROM vision_equipment_ops o JOIN vision_equipment e ON e.id = o.equipment_id WHERE e.user_id = ?', id),
      room_counts: all('SELECT room, count, reached_limit, created_at FROM vision_room_counts WHERE user_id = ?', id),
      tasks: all('SELECT * FROM tasks WHERE owner_id = ?', id), notes: all('SELECT * FROM notes WHERE user_id = ?', id), plan: all('SELECT * FROM plan_items WHERE user_id = ?', id),
      courses: all('SELECT course_id, done_lessons, updated_at FROM user_courses WHERE user_id = ?', id), extra_skills: all('SELECT name, level FROM user_skills WHERE user_id = ?', id),
      requests: all('SELECT * FROM requests WHERE user_id = ?', id), bookmarks: all('SELECT kind, ref, title FROM bookmarks WHERE user_id = ?', id),
      messages: all('SELECT from_id, to_id, body, created_at FROM messages WHERE from_id = ? OR to_id = ? ORDER BY id', id, id),
      notifications: all('SELECT text, link, created_at FROM notifications WHERE user_id = ?', id), posts: all('SELECT body, created_at FROM posts WHERE user_id = ?', id),
    };
    ctx.headers['Content-Disposition'] = `attachment; filename="arlan-${u.login}-${now().slice(0, 10)}.json"`;
    return data;
  });

  // ---- Подтверждение e-mail (если настроен SMTP) ----
  r('POST', '/api/me/email/send', async (ctx) => {
    if (!mailConfigured()) throw new HttpError(503, 'Отправка почты не настроена на сервере');
    if (ctx.user.email_verified) throw bad('E-mail уже подтверждён');
    rateLimit(`mailv|${ctx.user.id}`, 5, 60 * 60 * 1000);
    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    run(`INSERT INTO email_codes (user_id, email, code_hash, expires_at, attempts) VALUES (?,?,?,?,0)
         ON CONFLICT(user_id) DO UPDATE SET email = excluded.email, code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0`, ctx.user.id, ctx.user.email, sha256(`${ctx.user.id}:${code}`), Date.now() + 15 * 60 * 1000);
    try { await sendEmailCode(ctx.user.email, ctx.user.full_name || ctx.user.login, code); }
    catch (e) { console.error('[DAISAR] Не удалось отправить письмо:', e.message); throw new HttpError(502, 'Не удалось отправить письмо. Попробуйте позже.'); }
    return { ok: true, email: ctx.user.email };
  });
  r('POST', '/api/me/email/confirm', async (ctx) => {
    rateLimit(`mailc|${ctx.user.id}`, 10, 60 * 60 * 1000);
    const row = get('SELECT * FROM email_codes WHERE user_id = ?', ctx.user.id);
    if (!row || row.email !== ctx.user.email || row.expires_at < Date.now()) throw bad('Код недействителен или истёк. Запросите новый.', 'code');
    if (row.attempts >= 5) throw bad('Превышено число попыток. Запросите новый код.', 'code');
    if (row.code_hash !== sha256(`${ctx.user.id}:${clean(ctx.body.code, 10)}`)) { run('UPDATE email_codes SET attempts = attempts + 1 WHERE user_id = ?', ctx.user.id); throw bad('Неверный код', 'code'); }
    run('UPDATE users SET email_verified = 1 WHERE id = ?', ctx.user.id);
    run('DELETE FROM email_codes WHERE user_id = ?', ctx.user.id);
    return { ok: true };
  });

  // ---- Активные сеансы (устройства) ----
  r('GET', '/api/me/sessions', async (ctx) => {
    const cur = sha256(ctx.token);
    const rows = all('SELECT token_hash, ua, ip, created_at, last_seen FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY COALESCE(last_seen, created_at) DESC', ctx.user.id, Date.now());
    return { items: rows.map(s => ({ id: s.token_hash.slice(0, 16), current: s.token_hash === cur, device: describeUa(s.ua), ip: s.ip, created_at: s.created_at, last_seen: s.last_seen || s.created_at })) };
  });
  r('POST', '/api/me/sessions/revoke', async (ctx) => {
    const { id } = ctx.body;
    if (typeof id !== 'string' || !/^[0-9a-f]{16}$/.test(id)) throw bad('Неверный сеанс');
    const userId = ctx.user.id, currentHash = sha256(ctx.token);
    return tx(() => {
      const session = get('DELETE FROM sessions WHERE user_id = ? AND substr(token_hash, 1, 16) = ? AND token_hash != ? RETURNING device_hash',
        userId, id, currentHash);
      if (session?.device_hash) {
        run('DELETE FROM sign_in_devices WHERE user_id = ? AND device_hash = ?', userId, session.device_hash);
      }
      return { ok: !!session };
    });
  });
  r('POST', '/api/me/sessions/revoke-others', async (ctx) => {
    return { closed: tx(() => revokeOtherSessions(ctx.user.id, sha256(ctx.token))) };
  });

  // ---- Глобальный поиск ----
  r('GET', '/api/search', async (ctx) => {
    const q = clean(ctx.query.q, 60).toLowerCase();
    if (q.length < 2) return { people: [], npa: [], courses: [], tasks: [], awards: [], notes: [], vacancies: [] };
    const has = (...v) => v.some(x => String(x || '').toLowerCase().includes(q));
    const me = ctx.user.id;
    return {
      people: searchUsers(q, { limit: 6, directory: true, viewerId: me }).map(u => userCard(u, { includeService: u.id === me })),
      vacancies: all("SELECT id, title, organization, city FROM vacancies WHERE status = 'open' AND (deadline IS NULL OR deadline >= date('now')) ORDER BY id DESC LIMIT 300").filter(v => has(v.title, v.organization, v.city)).slice(0, 5),
      npa: NPA.filter(n => has(n.title, n.desc, n.kind)).slice(0, 5).map(n => ({ id: n.id, title: n.title, kind: n.kind })),
      courses: COURSES.filter(c => has(c.title, c.summary, ...c.lessons.map(l => l[0]))).slice(0, 5).map(c => ({ id: c.id, title: c.title })),
      tasks: all('SELECT id, title, due, status FROM tasks WHERE owner_id = ? ORDER BY id DESC LIMIT 300', me).filter(t => has(t.title)).slice(0, 5),
      awards: all('SELECT id, type, title, date FROM awards WHERE user_id = ? ORDER BY id DESC', me).filter(a => has(a.title)).slice(0, 5),
      notes: all('SELECT id, title, body FROM notes WHERE user_id = ? ORDER BY updated_at DESC LIMIT 300', me).filter(n => has(n.title, n.body)).slice(0, 4).map(n => ({ id: n.id, title: n.title || String(n.body).slice(0, 60) })),
    };
  });

  r('POST', '/api/me/avatar', async (ctx) => {
    const id = ctx.body.file_id == null ? null : ownFile(ctx.body.file_id, ctx.user.id, ['avatar']);
    const old = ctx.user.avatar_id;
    run('UPDATE users SET avatar_id = ? WHERE id = ?', id, ctx.user.id);
    if (old && old !== id) removeFile(old, ctx.user.id);
    return { avatar_url: id ? `/files/${id}` : null };
  });

  // ---- Пользователи ----------------------------------------------------------
  r('GET', '/api/users', async (ctx) => {
    const rows = searchUsers(clean(ctx.query.q, 60), { role: ctx.query.role, limit: 60, directory: true, viewerId: ctx.user.id });
    return { users: rows.map(u => userCard(u, { includeService: u.id === ctx.user.id })) };
  });

  r('GET', '/api/users/:id', async (ctx) => {
    const t = get('SELECT * FROM users WHERE id = ? AND blocked = 0', Number(ctx.params.id));
    if (!t) throw new HttpError(404, 'Профиль не найден');
    const preview = ctx.query.public === '1' && t.id === ctx.user.id; // «как видят другие»
    const viewer = preview ? { id: -1 } : ctx.user;
    const view = userView(t, viewer);
    const vis = visibilityOf(t);
    const canAwards = view.is_me || vis.awards;
    const counts = { medal: 0, prize: 0, badge: 0, certificate: 0 };
    let latest = [];
    if (canAwards) {
      for (const row of all('SELECT type, COUNT(*) AS n FROM awards WHERE user_id = ? GROUP BY type', t.id)) counts[row.type] = row.n;
      latest = all('SELECT * FROM awards WHERE user_id = ? ORDER BY date DESC, id DESC LIMIT 8', t.id)
        .map(a => awardView(a, { includeScan: view.is_me || vis.award_scans }));
    }
    const skills = profileSkills(t, viewer);
    const bookmarked = !!get("SELECT 1 FROM bookmarks WHERE user_id = ? AND kind = 'user' AND ref = ?", ctx.user.id, String(t.id));
    return { user: view, awards: { visible: !!canAwards, counts, latest }, skills, skills_visible: !!skills, bookmarked, completeness: view.is_me ? profileCompleteness(t) : undefined, missing: view.is_me ? profileMissing(t) : undefined };
  });

  // ---- Файлы ------------------------------------------------------------------
  r('POST', '/api/files', async (ctx) => {
    const kind = ctx.query.kind;
    if (!FILE_KINDS.includes(kind)) throw bad('Неизвестный тип файла');
    const buf = ctx.buffer;
    if (!buf || buf.length === 0) throw bad('Файл пустой');
    const mime = sniffMime(buf);
    if (!mime) throw bad('Допустимы изображения (JPG, PNG, WebP, GIF) и PDF');
    if (IMAGE_ONLY.has(kind) && !mime.startsWith('image/')) throw bad('Для этого поля нужно изображение');
    const used = get('SELECT COALESCE(SUM(size),0) AS s FROM files WHERE user_id = ?', ctx.user.id).s;
    if (used + buf.length > QUOTA) throw bad('Превышен лимит хранилища (300 МБ)');
    const name = clean(ctx.query.name, 120).replace(/[\\/:*?"<>|\x00-\x1f]/g, '_') || `file.${EXT[mime]}`;
    const stored = `${crypto.randomUUID()}.${EXT[mime]}`;
    fs.writeFileSync(path.join(UPLOAD_DIR, stored), buf);
    const id = run('INSERT INTO files (user_id, kind, name, mime, size, path, created_at) VALUES (?,?,?,?,?,?,?)', ctx.user.id, kind, name, mime, buf.length, stored, now()).id;
    return { file: { id, url: `/files/${id}`, name, mime, size: buf.length, kind } };
  }, { raw: true });

  r('DELETE', '/api/files/:id', async (ctx) => {
    const id = Number(ctx.params.id);
    const f = get('SELECT * FROM files WHERE id = ? AND user_id = ?', id, ctx.user.id);
    if (!f) throw new HttpError(404, 'Файл не найден');
    if (ctx.user.avatar_id === id) run('UPDATE users SET avatar_id = NULL WHERE id = ?', ctx.user.id);
    removeFile(id, ctx.user.id);
    return { ok: true };
  });

  // ---- Награды ----------------------------------------------------------------
  const awardBody = (b, uid, isNew) => {
    const type = b.type;
    if (!AWARD_TYPES[type]) throw bad('Выберите тип награды', 'type');
    const title = clean(b.title, 160);
    if (title.length < 2) throw bad('Укажите название награды', 'title');
    const date = clean(b.date, 10);
    if (date && !validDate(date)) throw bad('Неверная дата', 'date');
    if (date && date > new Date().toISOString().slice(0, 10)) throw bad('Дата не может быть в будущем', 'date');
    return {
      type, title, issuer: clean(b.issuer, 160), date, description: clean(b.description, 1000),
      photo_id: b.photo_id === undefined && !isNew ? undefined : ownFile(b.photo_id, uid, ['award_photo']),
      scan_id: b.scan_id === undefined && !isNew ? undefined : ownFile(b.scan_id, uid, ['award_scan']),
    };
  };

  r('GET', '/api/awards', async (ctx) => {
    const uid = ctx.query.user ? Number(ctx.query.user) : ctx.user.id;
    const t = get('SELECT * FROM users WHERE id = ? AND blocked = 0', uid);
    if (!t) throw new HttpError(404, 'Профиль не найден');
    const isMe = uid === ctx.user.id;
    const owner = userCard(t, { includeService: isMe });
    const vis = visibilityOf(t);
    if (!isMe && !vis.awards) return { awards: [], hidden: true, owner };
    const type = ctx.query.type;
    const rows = AWARD_TYPES[type]
      ? all('SELECT * FROM awards WHERE user_id = ? AND type = ? ORDER BY date DESC, id DESC', uid, type)
      : all('SELECT * FROM awards WHERE user_id = ? ORDER BY date DESC, id DESC', uid);
    return { awards: rows.map(a => awardView(a, { includeScan: isMe || vis.award_scans })), hidden: false, owner };
  });

  r('POST', '/api/awards', async (ctx) => {
    const a = awardBody(ctx.body, ctx.user.id, true);
    const id = run('INSERT INTO awards (user_id, type, title, issuer, date, description, photo_id, scan_id, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
      ctx.user.id, a.type, a.title, a.issuer, a.date, a.description, a.photo_id, a.scan_id, now()).id;
    notify(ctx.user.id, `Награда «${a.title}» добавлена в ваш профиль.`, `#/awards?type=${a.type}`);
    return { award: awardView(get('SELECT * FROM awards WHERE id = ?', id)) };
  });

  r('PATCH', '/api/awards/:id', async (ctx) => {
    const old = get('SELECT * FROM awards WHERE id = ? AND user_id = ?', Number(ctx.params.id), ctx.user.id);
    if (!old) throw new HttpError(404, 'Награда не найдена');
    const a = awardBody({ ...old, ...ctx.body }, ctx.user.id, false);
    const photo = a.photo_id === undefined ? old.photo_id : a.photo_id;
    const scan = a.scan_id === undefined ? old.scan_id : a.scan_id;
    run('UPDATE awards SET type=?, title=?, issuer=?, date=?, description=?, photo_id=?, scan_id=? WHERE id=?', a.type, a.title, a.issuer, a.date, a.description, photo, scan, old.id);
    if (old.photo_id && old.photo_id !== photo) removeFile(old.photo_id, ctx.user.id);
    if (old.scan_id && old.scan_id !== scan) removeFile(old.scan_id, ctx.user.id);
    return { award: awardView(get('SELECT * FROM awards WHERE id = ?', old.id)) };
  });

  r('DELETE', '/api/awards/:id', async (ctx) => {
    const a = get('SELECT * FROM awards WHERE id = ? AND user_id = ?', Number(ctx.params.id), ctx.user.id);
    if (!a) throw new HttpError(404, 'Награда не найдена');
    run('DELETE FROM awards WHERE id = ?', a.id);
    if (a.photo_id) removeFile(a.photo_id, ctx.user.id);
    if (a.scan_id) removeFile(a.scan_id, ctx.user.id);
    return { ok: true };
  });

  // ---- Документы ----------------------------------------------------------------
  const docView = (d) => {
    const f = d.file_id ? get('SELECT id, name, mime, size FROM files WHERE id = ?', d.file_id) : null;
    return { id: d.id, title: d.title, category: d.category, expires: d.expires, created_at: d.created_at, share_with_hr: !!d.share_with_hr, file: f ? { url: `/files/${f.id}`, name: f.name, mime: f.mime, size: f.size } : null };
  };
  r('GET', '/api/documents', async (ctx) => {
    if (ctx.query.user && Number(ctx.query.user) !== ctx.user.id) return { documents: [], hidden: true };
    return { documents: all('SELECT * FROM documents WHERE user_id = ? ORDER BY id DESC', ctx.user.id).map(docView), categories: DOC_CATEGORIES, review_pending: !!requestedStaffRole(ctx.user) };
  });
  r('POST', '/api/documents', async (ctx) => {
    const title = clean(ctx.body.title, 160);
    if (title.length < 2) throw bad('Укажите название документа', 'title');
    const category = DOC_CATEGORIES.includes(ctx.body.category) ? ctx.body.category : 'Другое';
    const expires = clean(ctx.body.expires, 10);
    if (expires && !validDate(expires)) throw bad('Неверная дата', 'expires');
    const fileId = ownFile(ctx.body.file_id, ctx.user.id, ['document']);
    if (!fileId) throw bad('Прикрепите файл документа', 'file');
    const share = ctx.body.share_with_hr === true;
    if (share && !requestedStaffRole(ctx.user)) throw bad('Сначала подайте заявку на подтверждение статуса');
    const id = tx(() => {
      const id = run('INSERT INTO documents (user_id, title, category, expires, file_id, created_at, share_with_hr) VALUES (?,?,?,?,?,?,?)', ctx.user.id, title, category, expires, fileId, now(), Number(share)).id;
      if (share) audit(ctx.user, 'document.share', ctx.user.full_name || ctx.user.login, `Файл №${fileId}`, ctx.user.id);
      return id;
    });
    return { document: docView(get('SELECT * FROM documents WHERE id = ?', id)) };
  });
  r('PATCH', '/api/documents/:id', async (ctx) => {
    const d = get('SELECT * FROM documents WHERE id = ? AND user_id = ?', Number(ctx.params.id), ctx.user.id);
    if (!d) throw new HttpError(404, 'Документ не найден');
    const share = ctx.body.share_with_hr;
    if (typeof share !== 'boolean') throw bad('Укажите, доступен ли документ кадровой службе');
    if (share && (!d.file_id || !requestedStaffRole(ctx.user))) throw bad(d.file_id ? 'Сначала подайте заявку на подтверждение статуса' : 'У документа нет файла');
    tx(() => {
      const changed = run('UPDATE documents SET share_with_hr = ? WHERE id = ? AND share_with_hr <> ?', Number(share), d.id, Number(share)).changes;
      if (changed) audit(ctx.user, share ? 'document.share' : 'document.revoke', ctx.user.full_name || ctx.user.login, d.file_id ? `Файл №${d.file_id}` : '', ctx.user.id);
    });
    return { ok: true };
  });
  r('DELETE', '/api/documents/:id', async (ctx) => {
    const d = get('SELECT * FROM documents WHERE id = ? AND user_id = ?', Number(ctx.params.id), ctx.user.id);
    if (!d) throw new HttpError(404, 'Документ не найден');
    run('DELETE FROM documents WHERE id = ?', d.id);
    if (d.file_id) removeFile(d.file_id, ctx.user.id);
    return { ok: true };
  });
}

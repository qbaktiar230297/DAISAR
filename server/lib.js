import crypto from 'node:crypto';
import { get, all, run, now, tx } from './db.js';
import { EXERCISES, QUIZ, COURSES, gradeOf, fmtValue, SPORT_IDS } from './content.js';

// ---- Ошибки ---------------------------------------------------------------
export class HttpError extends Error {
  constructor(status, message, field) { super(message); this.status = status; this.field = field; }
}
export const bad = (msg, field) => new HttpError(400, msg, field);

// ---- Пароли и сессии -------------------------------------------------------
export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
export function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}
export function verifyPassword(password, salt, expected) {
  const { hash } = hashPassword(password, salt);
  const a = Buffer.from(hash, 'hex'), b = Buffer.from(expected, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
export function checkPasswordStrength(p) {
  if (typeof p !== 'string' || p.length < 8) return 'Пароль должен содержать не менее 8 символов';
  if (p.length > 100) return 'Пароль слишком длинный';
  if (!/[a-zа-яё]/.test(p)) return 'Добавьте хотя бы одну строчную букву';
  if (!/[A-ZА-ЯЁ]/.test(p)) return 'Добавьте хотя бы одну заглавную букву';
  if (!/\d/.test(p)) return 'Добавьте хотя бы одну цифру';
  return null;
}
const DEVICE_COOKIE = 'arlan_browser';
const DEVICE_TTL = 180 * 24 * 3600;

export function createSession(userId, remember, ctx = null, { notifyNewBrowser = true } = {}) {
  const token = crypto.randomBytes(32).toString('hex');
  const ttl = remember ? 30 * 24 * 3600 : 12 * 3600;
  const ua = String(ctx?.req?.headers?.['user-agent'] || '').slice(0, 300);
  const ip = String(ctx?.ip || '').replace(/^::ffff:/, '');
  const supplied = parseCookies(ctx?.req?.headers?.cookie)[DEVICE_COOKIE];
  const browser = ctx ? (/^[a-f0-9]{64}$/.test(supplied) ? supplied : crypto.randomBytes(32).toString('hex')) : null;
  const deviceHash = browser ? sha256(browser) : null;
  const at = Date.now(), createdAt = new Date(at).toISOString();
  tx(() => {
    run('DELETE FROM sessions WHERE expires_at <= ?', at);
    if (deviceHash) {
      run('DELETE FROM sign_in_devices WHERE user_id = ? AND expires_at <= ?', userId, at);
      const expires = at + DEVICE_TTL * 1000;
      const isNew = run('INSERT OR IGNORE INTO sign_in_devices (user_id, device_hash, expires_at) VALUES (?,?,?)',
        userId, deviceHash, expires).changes > 0;
      if (!isNew) run('UPDATE sign_in_devices SET expires_at = ? WHERE user_id = ? AND device_hash = ?', expires, userId, deviceHash);
      if (isNew && notifyNewBrowser) {
        notify(userId, `Вход из нового браузера (${describeUa(ua).label}). Если это были не вы, завершите незнакомый сеанс и смените пароль.`, '#/settings?section=sessions');
      }
      run('DELETE FROM sessions WHERE user_id = ? AND (device_hash = ? OR token_hash = ?)',
        userId, deviceHash, ctx.token ? sha256(ctx.token) : '');
    }
    run('INSERT INTO sessions (token_hash, user_id, expires_at, created_at, ua, ip, last_seen, device_hash) VALUES (?,?,?,?,?,?,?,?)',
      sha256(token), userId, at + ttl * 1000, createdAt, ua, ip, createdAt, deviceHash);
  });
  return { token, ttl, browser };
}

export function browserCookie(token, secure = false) {
  return `${DEVICE_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}; Max-Age=${DEVICE_TTL}`;
}

export function revokeOtherSessions(userId, currentHash) {
  const current = get('SELECT device_hash FROM sessions WHERE user_id = ? AND token_hash = ?', userId, currentHash);
  run('DELETE FROM sign_in_devices WHERE user_id = ? AND device_hash IS NOT ?', userId, current?.device_hash ?? null);
  return run('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?', userId, currentHash).changes;
}

/** Краткое описание устройства по User-Agent. */
export function describeUa(ua = '') {
  const b = /YaBrowser/.test(ua) ? 'Яндекс Браузер' : /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Браузер';
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  return { label: os ? `${b} · ${os}` : b, mobile: /Android|iPhone|iPad|Mobile/.test(ua) };
}

/** Поиск пользователей без учёта регистра (SQLite LIKE не понижает регистр кириллицы). */
export function searchUsers(q, { role = '', limit = 60, fields = ['full_name', 'login', 'position', 'department'], directory = false, viewerId } = {}) {
  const n = String(q || '').trim().toLowerCase();
  const rows = ['employee', 'candidate', 'leader', 'veteran'].includes(role)
    ? all('SELECT * FROM users WHERE role = ? ORDER BY full_name COLLATE NOCASE', role)
    : all('SELECT * FROM users ORDER BY full_name COLLATE NOCASE');
  return rows.filter(u => {
    if (directory && u.blocked) return false;
    const showService = !directory || u.id === viewerId || visibilityOf(u).service;
    return !n || fields.some(f => (showService || !['position', 'department', 'rank'].includes(f)) && String(u[f] || '').toLowerCase().includes(n));
  }).slice(0, limit);
}
export const SESSION_COOKIE = 'arlan_sid';
export function sessionCookie(token, ttl, remember, secure = false) {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}${remember ? `; Max-Age=${ttl}` : ''}`;
}
export const clearCookie = (secure = false) => `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}; Max-Age=0`;
export function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}
export function userFromToken(token) {
  if (!token) return null;
  const h = sha256(token);
  const s = get('SELECT user_id, expires_at, last_seen FROM sessions WHERE token_hash = ?', h);
  if (!s) return null;
  if (s.expires_at < Date.now()) { run('DELETE FROM sessions WHERE token_hash = ?', h); return null; }
  if (!s.last_seen || Date.now() - Date.parse(s.last_seen) > 5 * 60 * 1000) run('UPDATE sessions SET last_seen = ? WHERE token_hash = ?', now(), h);
  const u = get('SELECT * FROM users WHERE id = ?', s.user_id) || null;
  return u && !u.blocked ? u : null;
}

/** Запись в журнал действий администраторов и важных событий. */
export function audit(actor, action, target = '', detail = '', targetUserId = null) {
  run(
    'INSERT INTO audit_log (actor_id, actor_name, action, target, detail, created_at, target_user_id) VALUES (?,?,?,?,?,?,?)',
    actor?.id ?? null, actor ? (actor.full_name || actor.login) : 'система', action, String(target).slice(0, 200),
    String(detail).slice(0, 500), now(), targetUserId,
  );
}

// ---- Ограничение попыток --------------------------------------------------
const attempts = new Map();
export function rateLimit(key, max = 8, windowMs = 10 * 60 * 1000) {
  const t = Date.now();
  const a = attempts.get(key);
  if (!a || t - a.first > windowMs) { attempts.set(key, { count: 1, first: t }); return; }
  a.count++;
  if (a.count > max) throw new HttpError(429, 'Слишком много попыток. Повторите позже.');
}
export const rateReset = (key) => attempts.delete(key);

// ---- Поля профиля ---------------------------------------------------------
export const PROFILE_GROUPS = {
  personal: ['last_name', 'first_name', 'middle_name', 'birth_date', 'birth_place'],
  contacts: ['address'],
  education: ['education', 'specialty', 'qualification', 'extra_education', 'experience', 'awards_text'],
  service: ['service_start', 'rank_date', 'badge_no', 'unit', 'prev_service', 'retire_date', 'service_years', 'desired_direction'],
  body: ['height', 'weight', 'blood', 'sport_rank', 'hobbies'],
  medical: ['med_status', 'med_date', 'med_notes', 'allergies'],
  about: ['bio'],
};
export const ALL_PROFILE_KEYS = Object.values(PROFILE_GROUPS).flat();
const LONG_KEYS = new Set(['bio', 'med_notes', 'extra_education', 'experience', 'awards_text', 'hobbies', 'prev_service']);
const DATE_KEYS = new Set(['birth_date', 'med_date', 'service_start', 'rank_date', 'retire_date']);
export const DEFAULT_VISIBILITY = { awards: true, award_scans: false, education: true, skills: true, service: true, contacts: false, biometrics: false, medical: false };

export const parseJSON = (s, d = {}) => { try { return JSON.parse(s) ?? d; } catch { return d; } };
export function visibilityOf(u) {
  const stored = parseJSON(u.visibility);
  return Object.fromEntries(Object.entries(DEFAULT_VISIBILITY).map(([key, fallback]) => [
    key, typeof stored[key] === 'boolean' ? stored[key] : fallback,
  ]));
}
export const profileOf = (u) => parseJSON(u.profile);

export function cleanProfilePatch(patch) {
  const out = {};
  for (const k of ALL_PROFILE_KEYS) {
    if (!(k in patch)) continue;
    let v = patch[k];
    if (v == null) v = '';
    v = String(v).trim();
    const max = LONG_KEYS.has(k) ? 1500 : 200;
    if (v.length > max) throw bad(`Слишком длинное значение (макс. ${max} символов)`, k);
    if (DATE_KEYS.has(k) && v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw bad('Неверный формат даты', k);
    if (k === 'height' && v && !(Number(v) >= 80 && Number(v) <= 250)) throw bad('Рост — от 80 до 250 см', k);
    if (k === 'weight' && v && !(Number(v) >= 25 && Number(v) <= 300)) throw bad('Вес — от 25 до 300 кг', k);
    out[k] = v;
  }
  return out;
}

export const buildFullName = (p) => [p.last_name, p.first_name, p.middle_name].filter(Boolean).join(' ');

export function validateEmail(e) {
  return typeof e === 'string' && e.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);
}
export function normalizePhone(p) {
  if (!p) return '';
  const digits = String(p).replace(/\D/g, '');
  if (digits.length === 11 && (digits[0] === '7' || digits[0] === '8')) return `+7${digits.slice(1)}`;
  if (digits.length === 10) return `+7${digits}`;
  return null;
}

// ---- Представление пользователя ------------------------------------------
export const STAFF_ROLES = ['employee', 'leader']; // статусы, которые подтверждает кадровая служба
export const needsVerification = (role) => STAFF_ROLES.includes(role);
export const requestedStaffRole = (u) => u.pending_role || (needsVerification(u.role) && !u.verified ? u.role : null);

export const avatarUrl = (u) => (u.avatar_id ? `/files/${u.avatar_id}` : null);

export function userCard(u, { includeService = false } = {}) {
  const showService = includeService || visibilityOf(u).service;
  return {
    id: u.id, role: u.role, full_name: u.full_name || u.login, login: u.login,
    rank: showService ? u.rank : '', position: showService ? u.position : '', department: showService ? u.department : '',
    avatar_url: avatarUrl(u), verified: !needsVerification(u.role) || !!u.verified,
  };
}

export function userView(target, viewer) {
  const isMe = viewer && viewer.id === target.id;
  const vis = visibilityOf(target);
  const p = profileOf(target);
  const pick = (keys) => Object.fromEntries(keys.map(k => [k, p[k] ?? '']));
  const profile = { ...pick(PROFILE_GROUPS.about), hobbies: p.hobbies ?? '' };
  const hidden = [];
  const section = (flag, name, keys) => {
    if (isMe || vis[flag]) Object.assign(profile, pick(keys));
    else hidden.push(name);
  };
  section('education', 'education', PROFILE_GROUPS.education);
  if (!isMe && !vis.awards) delete profile.awards_text;
  section('service', 'service', ['service_start', 'rank_date', 'unit', 'prev_service', 'retire_date', 'service_years', 'desired_direction']);
  section('biometrics', 'biometrics', ['height', 'weight', 'blood', 'sport_rank']);
  section('medical', 'medical', PROFILE_GROUPS.medical);
  if (isMe || vis.contacts) { profile.address = isMe ? (p.address ?? '') : ''; } else hidden.push('contacts');
  const view = {
    ...userCard(target, { includeService: isMe }),
    is_me: !!isMe,
    created_at: target.created_at,
    profile,
    hidden,
    show_contacts: !!(isMe || vis.contacts),
    email: (isMe || vis.contacts) ? target.email : null,
    phone: (isMe || vis.contacts) ? target.phone : null,
  };
  if (isMe) {
    Object.assign(view, { email_verified: !!target.email_verified, is_admin: !!target.is_admin, pending_role: target.pending_role || null, verify_note: target.verify_note || '', iin: target.iin, visibility: vis, onboarded: !!target.onboarded, onboarding_step: target.onboarding_step, is_demo: !!target.is_demo });
    Object.assign(view.profile, pick([...PROFILE_GROUPS.personal, ...PROFILE_GROUPS.service, ...PROFILE_GROUPS.contacts]));
  }
  return view;
}

function profileChecks(u) {
  const p = profileOf(u);
  return [
    [u.full_name, 'ФИО'], [u.email, 'E-mail'], [u.phone, 'Телефон'], [u.iin, 'ИИН'], [u.avatar_id, 'Фото профиля', '#/profile'],
    [p.birth_date, 'Дата рождения'], [p.birth_place, 'Место рождения'], [p.address, 'Адрес проживания'], [p.education, 'Образование'],
    [p.specialty, 'Специальность'], [p.height, 'Рост'], [p.weight, 'Вес'], [p.blood, 'Группа крови'], [u.position || u.department, 'Должность / подразделение'],
  ];
}
export function profileCompleteness(u) {
  const checks = profileChecks(u);
  return Math.round(checks.filter(c => c[0]).length / checks.length * 100);
}
/** Что осталось заполнить (для подсказки в профиле). */
export function profileMissing(u) {
  return profileChecks(u).filter(c => !c[0]).map(c => ({ label: c[1], link: c[2] || '#/profile/edit' }));
}

// ---- Уведомления -----------------------------------------------------------
export function notify(userId, text, link = '') {
  run('INSERT INTO notifications (user_id, text, link, read, created_at) VALUES (?,?,?,0,?)', userId, text, link, now());
}

// ---- Расчёт показателей -----------------------------------------------------
const avg = (arr) => (arr.length ? Math.round(arr.reduce((a, b) => a + b, 0) / arr.length) : 0);

export function computeSkills(userId) {
  const u = get('SELECT interview_score, interview_note FROM users WHERE id = ?', userId);
  const latest = (ex) => get('SELECT value, pct, created_at FROM results WHERE user_id = ? AND exercise = ? AND status = \'accepted\' ORDER BY id DESC LIMIT 1', userId, ex);
  const exItem = (id) => {
    const ex = EXERCISES[id], r = latest(id);
    return { id, title: ex.title, unit: ex.unit, target: ex.target, input: ex.input, lowerBetter: !!ex.lowerBetter, value: r ? r.value : null, display: r ? fmtValue(ex, r.value) : null, pct: r ? Math.round(ex.pct(r.value)) : null, grade: r ? gradeOf(Math.round(ex.pct(r.value))) : null, date: r ? r.created_at : null, hint: ex.hint, min: ex.min, max: ex.max };
  };
  const sportItems = SPORT_IDS.map(exItem);
  const sport = { pct: avg(sportItems.map(i => i.pct ?? 0)), items: sportItems, passed: sportItems.filter(i => i.pct != null).length, total: sportItems.length };

  const testItems = Object.entries(QUIZ).map(([subject, q]) => {
    const a = get('SELECT score, total, created_at FROM quiz_attempts WHERE user_id = ? AND subject = ? ORDER BY id DESC LIMIT 1', userId, subject);
    const pct = a ? Math.round(a.score / a.total * 100) : null;
    return { subject, title: q.title, score: a ? a.score : null, total: a ? a.total : q.questions.length, pct, grade: a ? gradeOf(pct) : null, date: a ? a.created_at : null };
  });
  const tests = { pct: avg(testItems.map(i => i.pct ?? 0)), items: testItems, passed: testItems.filter(i => i.pct != null).length, total: testItems.length };

  const sh = exItem('pistol');
  const shooting = { pct: sh.pct ?? 0, items: [sh], passed: sh.pct != null ? 1 : 0, total: 1 };

  const interview = { pct: u.interview_score ?? null, grade: u.interview_score == null ? null : (u.interview_score >= 85 ? 'Высокая' : u.interview_score >= 60 ? 'Средняя' : 'Низкая'), note: u.interview_note || '' };

  const professional = avg([sport.pct, tests.pct, shooting.pct, interview.pct ?? 0]);

  const t = get("SELECT COUNT(*) AS total, SUM(CASE WHEN status='done' THEN 1 ELSE 0 END) AS done FROM tasks WHERE owner_id = ?", userId);
  const service = { pct: t.total ? Math.round((t.done || 0) / t.total * 100) : null, tasks: { done: t.done || 0, total: t.total } };

  const skills = all('SELECT id, name, level FROM user_skills WHERE user_id = ? ORDER BY id', userId);
  const courses = courseProgress(userId);
  const extraParts = [];
  if (skills.length) extraParts.push(avg(skills.map(s => s.level)));
  const started = courses.filter(c => c.started);
  if (started.length) extraParts.push(avg(started.map(c => c.pct)));
  const extra = { pct: extraParts.length ? avg(extraParts) : 0, skills, courses_started: started.length, courses_total: courses.length };

  const parts = [professional, service.pct, extra.pct].filter(v => v != null);
  const level = Math.round(avg(parts)) / 10;
  return { sport, tests, shooting, interview, professional, service, extra, level };
}

export function profileSkills(target, viewer) {
  if (viewer.id === target.id) return computeSkills(target.id);
  if (!visibilityOf(target).skills) return null;
  const skills = computeSkills(target.id);
  delete skills.interview.note;
  return skills;
}

export function courseProgress(userId) {
  const rows = all('SELECT course_id, done_lessons FROM user_courses WHERE user_id = ?', userId);
  const map = new Map(rows.map(r => [r.course_id, parseJSON(r.done_lessons, [])]));
  return COURSES.map(c => {
    const done = map.get(c.id) || [];
    return { id: c.id, started: map.has(c.id), done, pct: Math.round(done.length / c.lessons.length * 100) };
  });
}

export function candidateReadiness(userId, user) {
  const s = computeSkills(userId);
  const courses = courseProgress(userId);
  const coursePct = avg(courses.map(c => c.pct));
  const docs = get('SELECT COUNT(*) AS n FROM documents WHERE user_id = ?', userId).n;
  const parts = { profile: profileCompleteness(user), tests: s.tests.pct, sport: s.sport.pct, courses: coursePct, documents: Math.min(100, docs * 50) };
  const pct = avg(Object.values(parts));
  return { pct, parts, skills: s };
}

// ---- Файлы: проверка типа по сигнатуре -------------------------------------
export function sniffMime(buf) {
  if (buf.length < 12) return null;
  if (buf[0] === 0x89 && buf.toString('ascii', 1, 4) === 'PNG') return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  if (buf.toString('ascii', 0, 3) === 'GIF') return 'image/gif';
  if (buf.toString('ascii', 0, 5) === '%PDF-') return 'application/pdf';
  return null;
}
export const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'application/pdf': 'pdf' };

/** Дополнительные правила доступа к файлам (подключаются модулями: фото мишеней видят проверяющие). */
export const FILE_HOOKS = [];

export function canViewFile(viewer, f) {
  if (!viewer) return false;
  if (viewer.id === f.user_id) return true;
  const owner = get('SELECT * FROM users WHERE id = ?', f.user_id);
  if (!owner || owner.blocked) return false;
  if (f.kind === 'avatar') return owner.avatar_id === f.id;
  if (f.kind === 'post') return !!get('SELECT 1 FROM posts WHERE file_id = ? AND user_id = ?', f.id, owner.id);
  if (FILE_HOOKS.some(h => h(viewer, f, owner))) return true;
  if (f.kind === 'document') {
    return !!(viewer.is_admin && requestedStaffRole(owner) && get(
      'SELECT 1 FROM documents WHERE file_id = ? AND user_id = ? AND share_with_hr = 1', f.id, owner.id,
    ));
  }
  const vis = visibilityOf(owner);
  if (f.kind === 'award_photo') {
    return vis.awards && !!get('SELECT 1 FROM awards WHERE photo_id = ? AND user_id = ?', f.id, owner.id);
  }
  if (f.kind === 'award_scan') {
    return vis.awards && vis.award_scans && !!get('SELECT 1 FROM awards WHERE scan_id = ? AND user_id = ?', f.id, owner.id);
  }
  return false;
}

/** Поиск подразделения без учёта регистра (SQLite NOCASE не работает с кириллицей). */
export function findDepartment(name) {
  const n = String(name || '').trim().toLowerCase();
  if (!n) return null;
  return all('SELECT * FROM departments').find(d => d.name.toLowerCase() === n) || null;
}

/** Названия всех подчинённых подразделений (дети, внуки…) без самого подразделения. */
export function descendantDepartments(name) {
  const root = findDepartment(name); if (!root) return [];
  const all_ = all('SELECT id, name, parent_id FROM departments');
  const out = []; const queue = [root.id]; const seen = new Set([root.id]);
  while (queue.length) { const id = queue.shift(); for (const d of all_) if (d.parent_id === id && !seen.has(d.id)) { seen.add(d.id); out.push(d.name); queue.push(d.id); } }
  return out;
}

export const clean = (v, max = 200) => String(v ?? '').trim().slice(0, max);
export const intIn = (v, min, max, name = 'Значение') => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw bad(`${name}: допустимо от ${min} до ${max}`);
  return n;
};
export const validDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));

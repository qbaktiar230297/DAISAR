import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { get, all, run, now, tx, UPLOAD_DIR } from '../db.js';
import {
  HttpError, bad, hashPassword, verifyPassword, checkPasswordStrength, createSession, sessionCookie, browserCookie, clearCookie, revokeOtherSessions,
  rateLimit, rateReset, sha256, validateEmail, normalizePhone, cleanProfilePatch, buildFullName, userView, notify,
  DEFAULT_VISIBILITY, clean, needsVerification,
} from '../lib.js';
import { mailConfigured, sendResetCode } from '../mail.js';
import { validateIin, birthFromIin } from '../iin.js';
import { audit, findDepartment } from '../lib.js';
import { demoMode, setupCode } from '../mode.js';
import { aiEnabled } from '../ai.js';
import { twoFactorDisable, twoFactorEnable, twoFactorOn, twoFactorRedeem, twoFactorSetup, twoFactorStatus, twoFactorTicket } from '../twofactor.js';
import { edsEnabled, newChallenge, takeChallenge, verifyChallengeSignature, issueTicket, consumeTicket } from '../eds.js';

const ROLES = ['employee', 'candidate', 'leader', 'veteran'];
const ROLE_RU = { candidate: 'Кандидат', employee: 'Сотрудник', leader: 'Руководитель', veteran: 'Пенсионер' };

function signIn(ctx, userId, remember, notifyNewBrowser = true) {
  const s = createSession(userId, remember, ctx, { notifyNewBrowser });
  ctx.headers['Set-Cookie'] = [
    sessionCookie(s.token, s.ttl, remember, ctx.secure),
    browserCookie(s.browser, ctx.secure),
  ];
}

function findByIdentifier(id) {
  const v = String(id || '').trim();
  if (!v) return null;
  return get('SELECT * FROM users WHERE login = ? OR email = ? OR (iin IS NOT NULL AND iin = ?)', v, v, v);
}

const maskEmail = (e) => e.replace(/^(.{2}).*(@.*)$/, '$1***$2');

export default function register(r) {
  // Публичные настройки для интерфейса
  r('GET', '/api/auth/config', async () => ({
    demo: demoMode(), setup_required: get('SELECT COUNT(*) AS n FROM users').n === 0, eds: edsEnabled(), mail: mailConfigured(), ai: aiEnabled(),
    org: process.env.ORG_NAME || 'МВД Республики Казахстан',
    features: ['fitness', 'vacancies', 'subordination', 'plank', 'fitcard', 'readiness', 'shooting', ...(process.env.ARLAN_NEW_WORKOUT_KEYS === '0' ? [] : ['workout-idempotency-v1', 'workout-sets-v1'])], // клиент по этому списку понимает, что сервер не перезапущен после обновления
  }), { auth: false });

  // Первичная настройка: создаёт первого администратора (кадровую службу). Доступна только при пустой базе и по коду из консоли сервера.
  r('POST', '/api/setup', async (ctx) => {
    rateLimit(`setup|${ctx.ip}`, 10, 60 * 60 * 1000);
    if (get('SELECT COUNT(*) AS n FROM users').n > 0) throw new HttpError(409, 'Первичная настройка уже выполнена');
    if (String(ctx.body.code || '').trim() !== setupCode()) throw bad('Неверный код настройки. Он напечатан в консоли сервера при запуске.', 'code');
    const b = ctx.body;
    const login = clean(b.login, 40);
    if (!/^[a-z0-9._-]{3,32}$/i.test(login)) throw bad('Логин: 3–32 символа, латиница, цифры, точка, дефис, подчёркивание', 'login');
    const email = clean(b.email, 120).toLowerCase();
    if (!validateEmail(email)) throw bad('Введите корректный e-mail', 'email');
    const last = clean(b.last_name, 80), first = clean(b.first_name, 80);
    if (!last || !first) throw bad('Укажите фамилию и имя', last ? 'first_name' : 'last_name');
    const pwdErr = checkPasswordStrength(b.password);
    if (pwdErr) throw bad(pwdErr, 'password');
    const dept = clean(b.department, 160) || 'Кадровая служба';
    const profile = { last_name: last, first_name: first, middle_name: clean(b.middle_name, 80) };
    const { salt, hash } = hashPassword(b.password);
    const id = tx(() => {
      const uid = run(`INSERT INTO users (login, email, phone, pass_hash, pass_salt, role, full_name, position, department, profile, visibility, onboarding_step, onboarded, verified, is_admin, email_verified, created_at)
        VALUES (?,?,?,?,?,'employee',?,?,?,?,?,7,1,1,1,0,?)`, login, email, '', hash, salt, buildFullName(profile), 'Администратор системы', dept, JSON.stringify(profile), JSON.stringify(DEFAULT_VISIBILITY), now()).id;
      run('INSERT OR IGNORE INTO departments (name, staff_plan, created_at) VALUES (?,?,?)', dept, 0, now());
      return uid;
    });
    const user = get('SELECT * FROM users WHERE id = ?', id);
    audit(user, 'setup', login, 'Создан первый администратор');
    signIn(ctx, id, true, false);
    return { user: userView(user, user) };
  }, { auth: false });

  r('POST', '/api/auth/register', async (ctx) => {
    const b = ctx.body;
    rateLimit(`reg|${ctx.ip}`, 10, 60 * 60 * 1000);
    if (!ROLES.includes(b.role)) throw bad('Выберите статус', 'role');
    const login = clean(b.login, 40);
    if (!/^[a-z0-9._-]{3,32}$/i.test(login)) throw bad('Логин: 3–32 символа, латиница, цифры, точка, дефис, подчёркивание', 'login');
    const email = clean(b.email, 120).toLowerCase();
    if (!validateEmail(email)) throw bad('Введите корректный e-mail', 'email');
    const phone = normalizePhone(clean(b.phone, 30));
    if (phone === null) throw bad('Телефон: формат +7 700 000 00 00', 'phone');
    const iin = clean(b.iin, 20);
    const iinErr = validateIin(iin);
    if (iinErr) throw bad(iinErr, 'iin');
    const pwdErr = checkPasswordStrength(b.password);
    if (pwdErr) throw bad(pwdErr, 'password');
    const profile = cleanProfilePatch(b.profile || {});
    if (!profile.last_name) throw bad('Укажите фамилию', 'last_name');
    if (!profile.first_name) throw bad('Укажите имя', 'first_name');
    if (profile.birth_date && profile.birth_date !== birthFromIin(iin)) throw bad('Дата рождения не совпадает с ИИН', 'birth_date');
    if (!profile.birth_date) profile.birth_date = birthFromIin(iin);
    if (get('SELECT 1 FROM users WHERE login = ?', login)) throw new HttpError(409, 'Этот логин уже занят', 'login');
    if (get('SELECT 1 FROM users WHERE email = ?', email)) throw new HttpError(409, 'Этот e-mail уже зарегистрирован', 'email');
    if (get('SELECT 1 FROM users WHERE iin = ?', iin)) throw new HttpError(409, 'Пользователь с таким ИИН уже зарегистрирован', 'iin');
    let edsIin = '';
    if (b.eds_ticket) {
      if (!consumeTicket(b.eds_ticket, iin)) throw bad('Подтверждение ЭЦП устарело. Повторите вход через ЭЦП.', 'iin');
      edsIin = iin;
    }
    let deptName = clean(b.department, 160);
    if (['employee', 'leader'].includes(b.role) && get('SELECT COUNT(*) AS n FROM departments').n > 0) {
      const d = findDepartment(deptName);
      if (!d) throw bad('Выберите подразделение из списка', 'department');
      deptName = d.name;
    }
    const { salt, hash } = hashPassword(b.password);
    const fullName = buildFullName(profile);
    const staff = needsVerification(b.role);
    const id = tx(() => {
      const id = run(
        `INSERT INTO users (login, email, iin, phone, pass_hash, pass_salt, role, full_name, rank, position, department, profile, visibility, onboarding_step, onboarded, verified, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,4,0,?,?)`,
        login, email, iin, phone, hash, salt, b.role, fullName, clean(b.rank, 80), clean(b.position, 120), deptName,
        JSON.stringify(profile), JSON.stringify(DEFAULT_VISIBILITY), staff ? 0 : 1, now()).id;
      if (edsIin) run('UPDATE users SET auth_eds = ? WHERE id = ?', edsIin, id);
      if (staff) audit({ id, login, full_name: fullName }, 'verify.request', fullName, ROLE_RU[b.role], id);
      return id;
    });
    if (staff) {
      for (const a of all('SELECT id FROM users WHERE is_admin = 1')) notify(a.id, `Новая заявка на подтверждение статуса «${ROLE_RU[b.role]}»: ${fullName}`, '#/admin');
    }
    notify(id, 'Добро пожаловать в DAISAR! Завершите заполнение профиля, чтобы открыть все возможности.', '#/profile');
    const user = get('SELECT * FROM users WHERE id = ?', id);
    signIn(ctx, id, true, false);
    return { user: userView(user, user) };
  }, { auth: false });

  r('POST', '/api/auth/login', async (ctx) => {
    const ident = clean(ctx.body.login, 120);
    const password = String(ctx.body.password ?? '');
    if (!ident || !password) throw bad('Введите логин и пароль');
    const key = `login|${ctx.ip}|${ident.toLowerCase()}`;
    rateLimit(key);
    const u = findByIdentifier(ident);
    if (!u || !verifyPassword(password, u.pass_salt, u.pass_hash)) throw new HttpError(401, 'Неверный логин или пароль');
    if (u.blocked) throw new HttpError(403, 'Аккаунт заблокирован. Обратитесь в кадровую службу.');
    if (ctx.body.role && ROLES.includes(ctx.body.role) && ctx.body.role !== u.role) {
      throw new HttpError(403, `Этот аккаунт зарегистрирован со статусом «${ROLE_RU[u.role]}». Выберите этот статус на предыдущем экране.`);
    }
    rateReset(key);
    const remember = !!ctx.body.remember;
    if (twoFactorOn(u.id)) return { two_factor: true, ticket: twoFactorTicket(u.id, remember) };
    run('UPDATE users SET last_login = ? WHERE id = ?', now(), u.id);
    signIn(ctx, u.id, remember);
    return { user: userView(u, u) };
  }, { auth: false });

  // ---- Второй шаг входа: код из приложения ----
  r('POST', '/api/auth/2fa', async (ctx) => {
    rateLimit(`2fa-ip|${ctx.ip}`, 30, 10 * 60 * 1000);
    const { userId, remember } = twoFactorRedeem(ctx.body), u = get('SELECT * FROM users WHERE id = ?', userId);
    if (!u || u.blocked) throw new HttpError(403, 'Аккаунт заблокирован. Обратитесь в кадровую службу.');
    run('UPDATE users SET last_login = ? WHERE id = ?', now(), u.id); signIn(ctx, u.id, remember);
    return { user: userView(u, u) };
  }, { auth: false });
  r('GET', '/api/me/2fa', async (ctx) => twoFactorStatus(ctx.user));
  r('POST', '/api/me/2fa/setup', async (ctx) => twoFactorSetup(ctx.user));
  r('POST', '/api/me/2fa/enable', async (ctx) => twoFactorEnable(ctx.user, ctx.body));
  r('POST', '/api/me/2fa/disable', async (ctx) => twoFactorDisable(ctx.user, ctx.body));

  // ---- Вход через ЭЦП (NCALayer) ----
  r('GET', '/api/auth/eds/status', async () => ({ enabled: edsEnabled() }), { auth: false });

  r('POST', '/api/auth/eds/challenge', async (ctx) => {
    if (!edsEnabled()) throw new HttpError(503, 'Вход через ЭЦП не настроен на сервере');
    rateLimit(`edsc|${ctx.ip}`, 30, 10 * 60 * 1000);
    const { id, data } = newChallenge();
    return { id, data };
  }, { auth: false });

  r('POST', '/api/auth/eds/login', async (ctx) => {
    if (!edsEnabled()) throw new HttpError(503, 'Вход через ЭЦП не настроен на сервере');
    rateLimit(`eds|${ctx.ip}`, 15, 10 * 60 * 1000);
    const bytes = takeChallenge(ctx.body.id);
    if (!bytes) throw bad('Запрос устарел. Повторите вход через ЭЦП.');
    let who;
    try { who = await verifyChallengeSignature(ctx.body.signature, bytes); }
    catch (e) { throw new HttpError(401, e.message || 'Не удалось проверить подпись'); }
    const u = get('SELECT * FROM users WHERE iin = ?', who.iin);
    if (!u) {
      return { registered: false, identity: { iin: who.iin, last_name: who.last_name, first_name: who.first_name, middle_name: who.middle_name }, ticket: issueTicket(who) };
    }
    if (ctx.body.role && ROLES.includes(ctx.body.role) && ctx.body.role !== u.role) {
      throw new HttpError(403, `Этот аккаунт зарегистрирован со статусом «${ROLE_RU[u.role]}». Выберите этот статус на предыдущем экране.`);
    }
    if (u.blocked) throw new HttpError(403, 'Аккаунт заблокирован. Обратитесь в кадровую службу.');
    if (!u.auth_eds) run('UPDATE users SET auth_eds = ? WHERE id = ?', who.iin, u.id);
    run('UPDATE users SET last_login = ? WHERE id = ?', now(), u.id);
    const remember = !!ctx.body.remember;
    signIn(ctx, u.id, remember);
    return { registered: true, user: userView(u, u) };
  }, { auth: false });

  r('POST', '/api/auth/logout', async (ctx) => {
    if (ctx.token) run('DELETE FROM sessions WHERE token_hash = ?', sha256(ctx.token));
    ctx.headers['Set-Cookie'] = clearCookie(ctx.secure);
    return { ok: true };
  }, { auth: false });

  r('GET', '/api/departments', async () => {
    const list = all('SELECT name FROM departments ORDER BY name COLLATE NOCASE').map(x => x.name);
    return { departments: list, strict: list.length > 0 };
  }, { auth: false });

  r('GET', '/api/auth/me', async (ctx) => ({ user: ctx.user ? userView(ctx.user, ctx.user) : null }), { auth: false });

  // Восстановление пароля. Без почтового сервиса код показывается на экране (демо-режим) и в консоли сервера.
  r('POST', '/api/auth/forgot', async (ctx) => {
    const ident = clean(ctx.body.login, 120);
    rateLimit(`forgot|${ctx.ip}`, 6, 60 * 60 * 1000);
    const u = findByIdentifier(ident);
    const out = { ok: true, message: 'Если аккаунт существует, код подтверждения отправлен.' };
    if (!u) return out;
    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    run('UPDATE reset_codes SET used = 1 WHERE user_id = ?', u.id);
    run('INSERT INTO reset_codes (user_id, code_hash, expires_at) VALUES (?,?,?)', u.id, sha256(`${u.id}:${code}`), Date.now() + 15 * 60 * 1000);
    if (mailConfigured()) {
      try { await sendResetCode(u.email, u.full_name || u.login, code); }
      catch (e) { console.error('[DAISAR] Не удалось отправить письмо:', e.message); throw new HttpError(502, 'Не удалось отправить письмо. Попробуйте позже или обратитесь в кадровую службу.'); }
      out.message = `Код отправлен на ${maskEmail(u.email)}. Он действует 15 минут.`;
      return out;
    }
    console.log(`[DAISAR] Код восстановления для ${u.login}: ${code} (действует 15 минут)`);
    if (process.env.ARLAN_DEMO_RESET !== '0') { out.demo_code = code; out.message = 'Демо-режим: SMTP не настроен (см. .env.example), код показан ниже.'; }
    else out.message = 'Отправка почты не настроена. Обратитесь в кадровую службу.';
    return out;
  }, { auth: false });

  r('POST', '/api/auth/reset', async (ctx) => {
    const ident = clean(ctx.body.login, 120);
    const code = clean(ctx.body.code, 12);
    rateLimit(`reset|${ctx.ip}|${ident}`, 8, 15 * 60 * 1000);
    const pwdErr = checkPasswordStrength(ctx.body.password);
    if (pwdErr) throw bad(pwdErr, 'password');
    const u = findByIdentifier(ident);
    const rc = u && get('SELECT * FROM reset_codes WHERE user_id = ? AND used = 0 ORDER BY id DESC LIMIT 1', u.id);
    if (!u || !rc || rc.expires_at < Date.now()) throw bad('Код недействителен или истёк. Запросите новый.', 'code');
    if (rc.attempts >= 5) throw bad('Превышено число попыток. Запросите новый код.', 'code');
    if (rc.code_hash !== sha256(`${u.id}:${code}`)) {
      run('UPDATE reset_codes SET attempts = attempts + 1 WHERE id = ?', rc.id);
      throw bad('Неверный код', 'code');
    }
    const { salt, hash } = hashPassword(ctx.body.password);
    tx(() => {
      run('UPDATE users SET pass_hash = ?, pass_salt = ? WHERE id = ?', hash, salt, u.id);
      run('UPDATE reset_codes SET used = 1 WHERE id = ?', rc.id);
      run('DELETE FROM sessions WHERE user_id = ?', u.id);
      run('DELETE FROM sign_in_devices WHERE user_id = ?', u.id);
    });
    notify(u.id, 'Пароль был изменён. Если это были не вы — срочно смените пароль.', '#/settings');
    return { ok: true };
  }, { auth: false });

  r('POST', '/api/auth/password', async (ctx) => {
    const { current, next } = ctx.body;
    rateLimit(`pwd|${ctx.user.id}`, 6, 15 * 60 * 1000);
    if (!verifyPassword(String(current ?? ''), ctx.user.pass_salt, ctx.user.pass_hash)) throw bad('Текущий пароль указан неверно', 'current');
    const err = checkPasswordStrength(next);
    if (err) throw bad(err, 'next');
    const { salt, hash } = hashPassword(next);
    tx(() => {
      run('UPDATE users SET pass_hash = ?, pass_salt = ? WHERE id = ?', hash, salt, ctx.user.id);
      revokeOtherSessions(ctx.user.id, sha256(ctx.token));
    });
    notify(ctx.user.id, 'Пароль успешно изменён.', '#/settings');
    return { ok: true };
  });

  r('POST', '/api/auth/delete', async (ctx) => {
    rateLimit(`del|${ctx.user.id}`, 5, 15 * 60 * 1000);
    if (ctx.user.is_demo) throw new HttpError(403, 'Демо-аккаунты удалять нельзя');
    if (!verifyPassword(String(ctx.body.password ?? ''), ctx.user.pass_salt, ctx.user.pass_hash)) throw bad('Неверный пароль', 'password');
    const files = all('SELECT path FROM files WHERE user_id = ?', ctx.user.id);
    run('DELETE FROM users WHERE id = ?', ctx.user.id);
    for (const f of files) fs.rm(path.join(UPLOAD_DIR, path.basename(f.path)), { force: true }, () => {});
    ctx.headers['Set-Cookie'] = clearCookie(ctx.secure);
    return { ok: true };
  });
}

// Двухфакторный вход: одноразовые коды из приложения (RFC 6238: SHA-1, 6 цифр, 30 секунд) и резервные коды на случай потери телефона.
// Те же таблицы и правила в server-php/TwoFactor.php.
import crypto from 'node:crypto';
import { get, run, now } from './db.js';
import { HttpError, bad, rateLimit, rateReset, sha256, verifyPassword, notify } from './lib.js';

const ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', STEP = 30, TICKET_MS = 5 * 60 * 1000, TRIES = 5;
const base32 = bytes => { let bits = '', out = ''; for (const b of bytes) bits += b.toString(2).padStart(8, '0'); for (let i = 0; i + 5 <= bits.length; i += 5) out += ABC[parseInt(bits.slice(i, i + 5), 2)]; return out; };
const unbase32 = text => { let bits = ''; for (const c of text) bits += ABC.indexOf(c).toString(2).padStart(5, '0'); return Buffer.from(bits.match(/.{8}/g).map(b => parseInt(b, 2))); };
function codeAt(secret, step) {
  const counter = Buffer.alloc(8); counter.writeBigUInt64BE(BigInt(step));
  const mac = crypto.createHmac('sha1', unbase32(secret)).update(counter).digest(), at = mac[19] & 15;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1000000).padStart(6, '0');
}
const record = id => get('SELECT * FROM two_factor WHERE user_id = ?', id);
export const twoFactorOn = id => !!record(id)?.enabled;

/** Подходит ли код. Один и тот же код дважды не принимается, резервный код после входа сгорает. */
function accept(row, input) {
  const value = String(input ?? '').toUpperCase().replace(/[^A-Z0-9]/g, ''), step = Math.floor(Date.now() / 1000 / STEP);
  if (/^\d{6}$/.test(value)) {
    for (const at of [step, step - 1, step + 1]) if (at > row.last_step && crypto.timingSafeEqual(Buffer.from(codeAt(row.secret, at)), Buffer.from(value))) { run('UPDATE two_factor SET last_step = ? WHERE user_id = ?', at, row.user_id); return true; }
    return false;
  }
  const left = JSON.parse(row.recovery), hash = sha256(value); if (value.length !== 10 || !left.includes(hash)) return false;
  run('UPDATE two_factor SET recovery = ? WHERE user_id = ?', JSON.stringify(left.filter(item => item !== hash)), row.user_id); return true;
}
const WRONG = 'Код не подошёл. Проверьте время на телефоне и введите новый код.';

export function twoFactorStatus(user) { const row = record(user.id); return { enabled: !!row?.enabled, recovery_left: row?.enabled ? JSON.parse(row.recovery).length : 0 }; }
export function twoFactorSetup(user) {
  if (twoFactorOn(user.id)) throw bad('Двухфакторный вход уже включён');
  const secret = base32(crypto.randomBytes(20));
  run("INSERT INTO two_factor (user_id, secret, enabled, recovery, last_step, created_at) VALUES (?, ?, 0, '[]', 0, ?) ON CONFLICT(user_id) DO UPDATE SET secret = excluded.secret, enabled = 0, recovery = '[]', last_step = 0, created_at = excluded.created_at", user.id, secret, now());
  return { secret, uri: `otpauth://totp/DAISAR:${encodeURIComponent(user.login)}?secret=${secret}&issuer=DAISAR` };
}
export function twoFactorEnable(user, body) {
  rateLimit(`2fa|${user.id}`, 8); const row = record(user.id); if (!row || row.enabled) throw bad('Начните подключение заново');
  if (!accept(row, body.code)) throw bad(WRONG, 'code');
  const codes = Array.from({ length: 10 }, () => base32(crypto.randomBytes(7)).slice(0, 10));
  run('UPDATE two_factor SET enabled = 1, recovery = ? WHERE user_id = ?', JSON.stringify(codes.map(sha256)), user.id); rateReset(`2fa|${user.id}`);
  notify(user.id, 'Двухфакторный вход включён.', '#/settings');
  return { recovery: codes.map(code => `${code.slice(0, 5)}-${code.slice(5)}`) };
}
export function twoFactorDisable(user, body) {
  rateLimit(`2fa|${user.id}`, 8); const row = record(user.id); if (!row?.enabled) return { ok: true };
  if (!verifyPassword(String(body.password ?? ''), user.pass_salt, user.pass_hash)) throw bad('Пароль указан неверно', 'password');
  if (!accept(row, body.code)) throw bad(WRONG, 'code');
  run('DELETE FROM two_factor WHERE user_id = ?', user.id); rateReset(`2fa|${user.id}`); notify(user.id, 'Двухфакторный вход выключен.', '#/settings');
  return { ok: true };
}
/** Пароль верный, но нужен код: вместо сеанса выдаём пропуск на пять минут. */
export function twoFactorTicket(userId, remember) {
  const token = crypto.randomBytes(32).toString('hex'); run('DELETE FROM two_factor_tickets WHERE expires_at <= ?', Date.now());
  run('INSERT INTO two_factor_tickets (token_hash, user_id, remember, expires_at, attempts) VALUES (?, ?, ?, ?, 0)', sha256(token), userId, remember ? 1 : 0, Date.now() + TICKET_MS);
  return token;
}
export function twoFactorRedeem(body) {
  const hash = sha256(String(body.ticket ?? '')), ticket = get('SELECT * FROM two_factor_tickets WHERE token_hash = ?', hash);
  if (!ticket || ticket.expires_at <= Date.now() || ticket.attempts >= TRIES) { run('DELETE FROM two_factor_tickets WHERE token_hash = ?', hash); throw new HttpError(401, 'Время на ввод кода вышло. Войдите ещё раз.'); }
  run('UPDATE two_factor_tickets SET attempts = attempts + 1 WHERE token_hash = ?', hash); rateLimit(`2fa|${ticket.user_id}`, 12);
  const row = record(ticket.user_id); if (row?.enabled && !accept(row, body.code)) throw bad(WRONG, 'code');
  run('DELETE FROM two_factor_tickets WHERE token_hash = ?', hash); rateReset(`2fa|${ticket.user_id}`);
  return { userId: ticket.user_id, remember: !!ticket.remember };
}
/** Кадровая служба снимает второй шаг, если человек потерял и телефон, и резервные коды. */
export function twoFactorReset(userId) { run('DELETE FROM two_factor WHERE user_id = ?', userId); notify(userId, 'Кадровая служба сбросила двухфакторный вход. Подключите его заново в настройках.', '#/settings'); }

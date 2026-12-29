// Двухфакторный вход: коды RFC 6238, повтор кода, резервные коды, сброс кадровой службой. TWOFACTOR_PHP="php …" проверяет PHP-сервер.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const key = text => Buffer.from([...text].map(c => ABC.indexOf(c).toString(2).padStart(5, '0')).join('').match(/.{8}/g).map(b => parseInt(b, 2)));
const hotp = (secret, step) => { const c = Buffer.alloc(8); c.writeBigUInt64BE(BigInt(step)); const m = crypto.createHmac('sha1', secret).update(c).digest(), at = m[19] & 15; return String((m.readUInt32BE(at) & 0x7fffffff) % 1e6).padStart(6, '0'); };
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) { fails++; process.exitCode = 1; } };
ok(hotp(Buffer.from('12345678901234567890'), 1) === '287082' && hotp(Buffer.from('12345678901234567890'), 37037036) === '081804', 'контрольные примеры RFC 6238');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'daisar-2fa-')), PORT = 3064, B = `http://127.0.0.1:${PORT}`, env = { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', ARLAN_DATA: path.join(tmp, 'data'), ARLAN_SETUP_CODE: 'sc123456', ARLAN_DEMO: '0', BACKUP_EVERY_HOURS: '0' };
fs.mkdirSync(env.ARLAN_DATA, { recursive: true });
const php = process.env.TWOFACTOR_PHP?.split('|'), srv = php ? spawn(php[0], [...php.slice(1), '-S', `127.0.0.1:${PORT}`, '-t', 'public', 'server-php/router.php'], { env, stdio: 'ignore' }) : spawn(process.execPath, ['--no-warnings', 'server/index.js'], { env, stdio: 'ignore' });
class Client {
  cookie = new Map();
  async req(method, url, body) {
    const r = await fetch(B + url, { method, headers: { 'X-Requested-With': 'arlan', 'Content-Type': 'application/json', Cookie: [...this.cookie].map(([k, v]) => `${k}=${v}`).join('; ') }, body: body ? JSON.stringify(body) : undefined });
    for (const line of r.headers.getSetCookie()) { const [k, v] = line.split(';')[0].split('='); this.cookie.set(k, v); }
    const text = await r.text(); let data; try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 200) }; } return { status: r.status, data };
  }
}
try {
  for (let i = 0; i < 60; i++) { try { await fetch(B + '/api/auth/config'); break; } catch { await new Promise(r => setTimeout(r, 200)); } }
  const me = new Client(), password = 'Strong123x', login = 'hr.second';
  let r = await me.req('POST', '/api/setup', { code: 'sc123456', login, email: 'hr2@example.kz', password, last_name: 'Иванов', first_name: 'Иван', department: 'Департамент кадров' });
  ok(r.status === 200, 'первый администратор создан'); r = await me.req('GET', '/api/me/2fa'); ok(r.status === 200 && r.data.enabled === false, 'сначала второй шаг выключен');
  r = await me.req('POST', '/api/me/2fa/setup'); const secret = key(r.data.secret), step = () => Math.floor(Date.now() / 30000);
  ok(r.data.secret?.length === 32 && r.data.uri.startsWith('otpauth://totp/DAISAR:hr.second?secret='), 'секрет и ссылка для приложения выданы');
  r = await new Client().req('POST', '/api/auth/login', { login, password }); ok(!!r.data.user && !r.data.two_factor, 'пока код не подтверждён, вход обычный');
  r = await me.req('POST', '/api/me/2fa/enable', { code: hotp(secret, step() + 40) }); ok(r.status === 400, 'неверный код не включает второй шаг');
  const used = hotp(secret, step()); r = await me.req('POST', '/api/me/2fa/enable', { code: used }); const recovery = r.data.recovery ?? []; ok(recovery.length === 10 && new Set(recovery).size === 10, 'второй шаг включён, выданы 10 разных резервных кодов');
  const other = new Client(); r = await other.req('POST', '/api/auth/login', { login, password }); const ticket = r.data.ticket;
  ok(r.data.two_factor === true && !r.data.user && ticket && !other.cookie.has('arlan_sid'), 'верный пароль без кода сеанс не открывает'); ok((await other.req('GET', '/api/auth/me')).data.user == null, 'до ввода кода человек не вошёл');
  r = await other.req('POST', '/api/auth/2fa', { ticket, code: used }); ok(r.status === 400, 'использованный код второй раз не подходит');
  r = await other.req('POST', '/api/auth/2fa', { ticket, code: hotp(secret, step() + 1) }); ok(r.status === 200 && r.data.user?.login === login, 'следующий код открывает вход');
  r = await other.req('POST', '/api/auth/2fa', { ticket, code: hotp(secret, step() + 1) }); ok(r.status === 401, 'пропуск одноразовый');
  const third = new Client(); let t = (await third.req('POST', '/api/auth/login', { login, password })).data.ticket; r = await third.req('POST', '/api/auth/2fa', { ticket: t, code: recovery[0].toLowerCase() }); ok(r.status === 200, 'резервный код подходит, регистр не важен');
  t = (await third.req('POST', '/api/auth/login', { login, password })).data.ticket; r = await third.req('POST', '/api/auth/2fa', { ticket: t, code: recovery[0] }); ok(r.status === 400, 'резервный код срабатывает один раз'); ok((await me.req('GET', '/api/me/2fa')).data.recovery_left === 9, 'осталось девять резервных кодов');
  let last; for (let i = 0; i < 6; i++) last = await third.req('POST', '/api/auth/2fa', { ticket: t, code: '000000' }); ok([401, 429].includes(last.status), 'перебор кодов останавливается');
  r = await me.req('POST', '/api/me/2fa/disable', { password: 'wrong', code: recovery[1] }); ok(r.status === 400, 'без пароля второй шаг не выключить');
  r = await me.req('POST', '/api/me/2fa/disable', { password, code: recovery[1] }); ok(r.status === 200 && (await me.req('GET', '/api/me/2fa')).data.enabled === false, 'пароль и код выключают второй шаг');
  r = await new Client().req('GET', '/api/me/2fa'); ok(r.status === 401, 'без входа состояние не видно'); r = await new Client().req('POST', '/api/admin/users/1/2fa'); ok(r.status === 401 || r.status === 403, 'сбросить чужой код без прав нельзя'); r = await me.req('POST', '/api/admin/users/1/2fa'); ok(r.status === 200, 'кадровая служба может сбросить код');
} finally { srv.kill(); await new Promise(r => setTimeout(r, 600)); try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* временная папка */ } }
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');

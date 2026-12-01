// Проверка отправки кода восстановления по SMTP: поднимается поддельный SMTP-сервер и отдельный экземпляр приложения.
import net from 'node:net';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'arlan-mail-'));
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) { fails++; process.exitCode = 1; } };

const mails = [];
const smtp = net.createServer((sock) => {
  let data = '', inData = false, cur = { to: [], body: '' };
  sock.write('220 fake.smtp ESMTP\r\n');
  sock.on('data', (chunk) => {
    data += chunk.toString('utf8');
    let idx;
    while (true) {
      if (inData) {
        idx = data.indexOf('\r\n.\r\n');
        if (idx === -1) return;
        cur.body = data.slice(0, idx); data = data.slice(idx + 5); inData = false; mails.push(cur); cur = { to: [], body: '' };
        sock.write('250 OK queued\r\n'); continue;
      }
      idx = data.indexOf('\r\n');
      if (idx === -1) return;
      const line = data.slice(0, idx); data = data.slice(idx + 2);
      const up = line.toUpperCase();
      if (up.startsWith('EHLO') || up.startsWith('HELO')) sock.write('250-fake.smtp\r\n250 8BITMIME\r\n');
      else if (up.startsWith('MAIL FROM')) sock.write('250 OK\r\n');
      else if (up.startsWith('RCPT TO')) { cur.to.push(line.slice(8)); sock.write('250 OK\r\n'); }
      else if (up === 'DATA') { inData = true; sock.write('354 go\r\n'); }
      else if (up === 'QUIT') { sock.write('221 bye\r\n'); sock.end(); return; }
      else sock.write('250 OK\r\n');
    }
  });
  sock.on('error', () => {});
});
await new Promise(r => smtp.listen(2525, '127.0.0.1', r));

const decode = (raw) => {
  let out = raw;
  for (const m of raw.matchAll(/\r\n\r\n([A-Za-z0-9+/=\r\n]{40,})/g)) { try { out += '\n' + Buffer.from(m[1].replace(/\s+/g, ''), 'base64').toString('utf8'); } catch { /* */ } }
  out += '\n' + raw.replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
  return out;
};

const PORT = 3056, B = `http://localhost:${PORT}`;
const srv = spawn(process.execPath, ['--no-warnings', 'server/index.js'], {
  env: { ...process.env, ARLAN_DEMO: '1', PORT: String(PORT), ARLAN_DATA: path.join(tmp, 'data'), SMTP_HOST: '127.0.0.1', SMTP_PORT: '2525', SMTP_INSECURE: 'true', MAIL_FROM: 'DAISAR <noreply@arlan.test>' }, stdio: 'ignore',
});
const call = async (url, body) => { const r = await fetch(B + url, { method: 'POST', headers: { 'X-Requested-With': 'arlan', 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, data: await r.json() }; };
try {
  for (let i = 0; i < 40; i++) { try { await fetch(B + '/api/meta'); break; } catch { await new Promise(r => setTimeout(r, 250)); } }
  let r = await call('/api/auth/forgot', { login: 'batyrov.me' });
  ok(r.status === 200 && !r.data.demo_code, 'code is NOT returned in the response when SMTP is configured');
  ok(/batyrov\.me@demo\.arlan\.kz/.test(mails[0]?.to?.join(' ') || ''), 'mail addressed to the account e-mail');
  const text = decode(mails[0]?.body || '');
  const code = (text.match(/пароля:\s*(\d{6})/) || [])[1];
  ok(!!code, 'mail contains a 6-digit code');
  r = await call('/api/auth/reset', { login: 'batyrov.me', code: '000000', password: 'Another123' });
  ok(r.status === 400, 'wrong code rejected');
  r = await call('/api/auth/reset', { login: 'batyrov.me', code, password: 'Another123' });
  ok(r.status === 200, 'reset with the emailed code works');
  r = await call('/api/auth/login', { login: 'batyrov.me', password: 'Another123' });
  ok(r.status === 200, 'login with new password');
  const before = mails.length;
  r = await call('/api/auth/forgot', { login: 'nobody.exists' });
  ok(r.status === 200 && mails.length === before, 'unknown account: same response, no mail');
} finally {
  srv.kill(); smtp.close();
  await new Promise(r => setTimeout(r, 700));
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* временная папка */ }
}
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');

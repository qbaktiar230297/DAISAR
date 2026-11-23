// Проверка серверной части входа через ЭЦП на тестовой PKI (openssl). Запускает отдельный сервер на :3055.
// Реальный NCALayer и сертификаты НУЦ здесь не участвуют — проверяется только логика проверки подписи и цепочки.
import { spawn, spawnSync } from 'node:child_process';
import { makeIin } from '../server/iin.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'arlan-eds-'));
const dirTrust = path.join(tmp, 'trust'); fs.mkdirSync(dirTrust);
const ssl = (args, opts = {}) => {
  const r = spawnSync('openssl', args, { cwd: tmp, encoding: 'utf8', ...opts });
  if (r.status !== 0) throw new Error(`openssl ${args.join(' ')} -> ${r.stderr}`);
  return r;
};
const w = (n, c) => fs.writeFileSync(path.join(tmp, n), c);

function makePki(prefix, rootDir) {
  w(`${prefix}ca.ext`, 'basicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\n');
  w(`${prefix}leaf.ext`, 'basicConstraints=CA:FALSE\nkeyUsage=critical,digitalSignature\n');
  ssl(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${prefix}root.key`, '-out', `${prefix}root.pem`, '-days', '30', '-subj', `/CN=${prefix}TEST ROOT/C=KZ`, '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign,cRLSign']);
  ssl(['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${prefix}ca.key`, '-out', `${prefix}ca.csr`, '-subj', `/CN=${prefix}TEST CA/C=KZ`]);
  ssl(['x509', '-req', '-in', `${prefix}ca.csr`, '-CA', `${prefix}root.pem`, '-CAkey', `${prefix}root.key`, '-CAcreateserial', '-out', `${prefix}ca.pem`, '-days', '30', '-extfile', `${prefix}ca.ext`]);
  if (rootDir) { fs.copyFileSync(path.join(tmp, `${prefix}root.pem`), path.join(rootDir, `${prefix}root.pem`)); fs.copyFileSync(path.join(tmp, `${prefix}ca.pem`), path.join(rootDir, `${prefix}ca.pem`)); }
}
function makeLeaf(prefix, name, iin, days = 30) {
  ssl(['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${name}.key`, '-out', `${name}.csr`, '-subj', `/C=KZ/CN=${name.toUpperCase()} TESTOV/SN=${name.toUpperCase()}/GN=TESTOVICH/serialNumber=IIN${iin}`]);
  ssl(['x509', '-req', '-in', `${name}.csr`, '-CA', `${prefix}ca.pem`, '-CAkey', `${prefix}ca.key`, '-CAcreateserial', '-out', `${name}.pem`, '-days', String(days), '-extfile', `${prefix}leaf.ext`]);
}
function sign(name, prefix, text, detached = false) {
  w('data.txt', text);
  ssl(['cms', '-sign', '-in', 'data.txt', '-signer', `${name}.pem`, '-inkey', `${name}.key`, '-certfile', `${prefix}ca.pem`, '-outform', 'DER', ...(detached ? [] : ['-nodetach']), '-binary', '-out', 'sig.der']);
  return fs.readFileSync(path.join(tmp, 'sig.der')).toString('base64');
}

makePki('t_', dirTrust);
makePki('evil_', null); // чужая PKI, не добавлена в доверенные
const BAT_IIN = makeIin('1990-03-14'), NEW_IIN = makeIin('2001-01-01', true, 500);
makeLeaf('t_', 'batyrov', BAT_IIN);      // ИИН демо-сотрудника
makeLeaf('t_', 'newperson', NEW_IIN);    // ИИН, которого нет в базе
makeLeaf('evil_', 'attacker', BAT_IIN);  // тот же ИИН, но сертификат из недоверенной цепочки

const PORT = 3055, B = `http://localhost:${PORT}`;
const srv = spawn(process.execPath, ['--no-warnings', 'server/index.js'], { env: { ...process.env, ARLAN_DEMO: '1', PORT: String(PORT), ARLAN_DATA: path.join(tmp, 'data'), EDS_ROOTS_DIR: dirTrust }, stdio: 'ignore' });
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) { fails++; process.exitCode = 1; } };
const call = async (method, url, body, cookie) => {
  const r = await fetch(B + url, { method, headers: { 'X-Requested-With': 'arlan', 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json(), cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
};
try {
  for (let i = 0; i < 40; i++) { try { await fetch(B + '/api/auth/eds/status'); break; } catch { await new Promise(r => setTimeout(r, 250)); } }
  let r = await call('GET', '/api/auth/eds/status');
  ok(r.data.enabled === true, 'EDS enabled with trust dir');

  const challenge = async () => { const c = await call('POST', '/api/auth/eds/challenge'); return { id: c.data.id, text: Buffer.from(c.data.data, 'base64').toString() }; };

  let c = await challenge();
  r = await call('POST', '/api/auth/eds/login', { id: c.id, signature: sign('batyrov', 't_', c.text), role: 'employee' });
  ok(r.status === 200 && r.data.registered && r.data.user.login === 'batyrov.me', 'attached CMS: login as owner of IIN');
  ok(!!r.cookie, 'session cookie issued');
  r = await call('POST', '/api/auth/eds/login', { id: c.id, signature: sign('batyrov', 't_', c.text) });
  ok(r.status === 400, 'challenge is single-use');

  c = await challenge();
  r = await call('POST', '/api/auth/eds/login', { id: c.id, signature: sign('batyrov', 't_', c.text, true) });
  ok(r.status === 200 && r.data.registered, 'detached CMS accepted');

  c = await challenge();
  r = await call('POST', '/api/auth/eds/login', { id: c.id, signature: sign('batyrov', 't_', 'other data', true) });
  ok(r.status === 401, 'detached signature over different data rejected: ' + r.data.error);

  c = await challenge();
  r = await call('POST', '/api/auth/eds/login', { id: c.id, signature: sign('batyrov', 't_', 'another data') });
  ok(r.status === 401, 'signature over different data rejected: ' + r.data.error);

  c = await challenge();
  r = await call('POST', '/api/auth/eds/login', { id: c.id, signature: sign('attacker', 'evil_', c.text) });
  ok(r.status === 401, 'certificate from untrusted chain rejected: ' + r.data.error);

  c = await challenge();
  r = await call('POST', '/api/auth/eds/login', { id: c.id, signature: sign('batyrov', 't_', c.text), role: 'leader' });
  ok(r.status === 403, 'wrong status selected rejected');

  c = await challenge();
  const bad = Buffer.from(sign('batyrov', 't_', c.text), 'base64'); bad[bad.length - 40] ^= 0xff;
  r = await call('POST', '/api/auth/eds/login', { id: c.id, signature: bad.toString('base64') });
  ok(r.status === 401, 'tampered CMS rejected');

  c = await challenge();
  r = await call('POST', '/api/auth/eds/login', { id: c.id, signature: 'AAAA' });
  ok(r.status === 401, 'garbage rejected');

  c = await challenge();
  r = await call('POST', '/api/auth/eds/login', { id: c.id, signature: sign('newperson', 't_', c.text) });
  ok(r.status === 200 && r.data.registered === false && r.data.identity.iin === NEW_IIN && !!r.data.ticket, 'unknown IIN -> registration ticket with identity');
  const ticket = r.data.ticket;
  const reg = { role: 'candidate', login: 'eds.user', password: 'Passw0rdX', email: 'eds@example.kz', phone: '+7 701 000 00 02', iin: NEW_IIN, profile: { last_name: 'Testov', first_name: 'Newperson' } };
  r = await call('POST', '/api/auth/register', { ...reg, eds_ticket: 'bogus' });
  ok(r.status === 400, 'registration with bogus ticket rejected');
  r = await call('POST', '/api/auth/register', { ...reg, eds_ticket: ticket });
  ok(r.status === 200, 'registration with valid ticket ok');
  r = await call('POST', '/api/auth/register', { ...reg, login: 'eds.user2', email: 'e2@example.kz', iin: makeIin('2001-01-01', true, 900), eds_ticket: ticket });
  ok(r.status === 400, 'ticket cannot be reused / for other IIN');
  c = await challenge();
  r = await call('POST', '/api/auth/eds/login', { id: c.id, signature: sign('newperson', 't_', c.text) });
  ok(r.status === 200 && r.data.registered && r.data.user.login === 'eds.user', 'next EDS login finds the new account');
} finally {
  srv.kill();
  await new Promise(r => setTimeout(r, 700));
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* временная папка */ }
}
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');

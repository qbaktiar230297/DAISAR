import { spawn } from 'node:child_process';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const root = path.resolve(import.meta.dirname, '..');
const port = 3011;
const host = '127.0.0.1';
const url = `http://${host}:${port}`;

async function probe() {
  try {
    const response = await fetch(url + '/api/auth/config', { signal: AbortSignal.timeout(1000) });
    if (response.ok && (await response.json()).demo === true) return 'demo';
    return 'occupied';
  } catch (error) {
    return error.cause?.code === 'ECONNREFUSED' ? 'free' : 'occupied';
  }
}

function ready() {
  console.log(`Демоверсия DAISAR: ${url}/#/login`);
  console.log('Статус «Сотрудник», логин batyrov.me, пароль Arlan2026.');
  if (process.platform === 'win32' && process.argv.includes('--open')) {
    const launch = spawn('cmd.exe', ['/d', '/c', 'start', '', url + '/#/login'], { windowsHide: true, stdio: 'ignore' });
    launch.on('error', () => {});
    launch.unref();
  }
}

const initial = await probe();
if (initial === 'demo') {
  ready();
} else if (initial === 'occupied') {
  console.error(`Порт ${port} занят другой программой. Закройте её и повторите запуск демоверсии.`);
  process.exitCode = 1;
} else {
  const server = spawn(process.execPath, ['--no-warnings', 'server/index.js', '--demo'], {
    cwd: root,
    stdio: 'inherit',
    env: {
      ...process.env,
      PORT: String(port),
      HOST: host,
      ARLAN_DATA: path.join(root, 'data-demo'),
      BACKUP_EVERY_HOURS: '0',
      HTTPS_KEY: '',
      HTTPS_CERT: '',
    },
  });
  let done = false;
  server.once('error', e => { done = true; console.error(e.message); process.exitCode = 1; });
  server.once('exit', code => { done = true; process.exitCode = code || 0; });
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { if (!done) server.kill(); });
  let started = false;
  for (let i = 0; i < 60 && !done; i++) {
    await delay(200);
    if (!done && await probe() === 'demo') { started = true; ready(); break; }
  }
  if (!started && !done) {
    console.error('Демоверсия не запустилась. Проверьте сообщение сервера.');
    server.kill();
    process.exitCode = 1;
  }
}

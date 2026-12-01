// Открыть DAISAR с телефона из любой сети (мобильный интернет, другой Wi-Fi).
// Запускает сервер (если он ещё не запущен) и временный туннель Cloudflare: выдаёт адрес https://….trycloudflare.com
// и QR-код (в окне и в самом приложении на компьютере). Если туннель обрывается — поднимает его заново.
// Закрыли окно — доступ из интернета пропал.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import qrcode from 'qrcode-terminal';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = process.env.ARLAN_DATA || path.join(ROOT, 'data');
const URL_FILE = path.join(DATA_DIR, 'public-url.json');
const PORT = Number(process.env.PORT || 3001);
const LOCAL = `http://127.0.0.1:${PORT}`;
const NO_BROWSER = process.argv.includes('--no-browser');
const serverArgs = process.argv.slice(2).filter(a => a !== '--no-browser');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const say = (s = '') => console.log(s);
let server = null, tunnel = null, stopping = false;

function findCloudflared() {
  const candidates = [
    process.env.CLOUDFLARED,
    'C:\\Program Files (x86)\\cloudflared\\cloudflared.exe',
    'C:\\Program Files\\cloudflared\\cloudflared.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Links', 'cloudflared.exe'),
  ].filter(Boolean);
  for (const c of candidates) if (fs.existsSync(c)) return c;
  for (const d of (process.env.PATH || '').split(path.delimiter)) for (const n of ['cloudflared.exe', 'cloudflared']) if (d && fs.existsSync(path.join(d, n))) return path.join(d, n);
  return null;
}

async function up(url, ms = 4000) {
  try { const r = await fetch(url + '/api/auth/config', { signal: AbortSignal.timeout(ms) }); return r.ok; } catch { return false; }
}

const clearUrl = () => { try { fs.unlinkSync(URL_FILE); } catch { /* */ } };
function stopAll(code = 0) {
  if (stopping) return; stopping = true;
  clearUrl();
  for (const c of [tunnel, server]) { try { c?.kill(); } catch { /* */ } }
  process.exit(code);
}
process.on('SIGINT', () => stopAll(0));
process.on('SIGTERM', () => stopAll(0));
process.on('SIGHUP', () => stopAll(0));
process.on('exit', clearUrl);

function openBrowser(url) {
  if (NO_BROWSER || process.platform !== 'win32') return;
  spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
}

// ---- 0. cloudflared ----
const cf = findCloudflared();
if (!cf) {
  say('Не найдена программа cloudflared (туннель Cloudflare).');
  say('Установите её одной командой в PowerShell:  winget install --id Cloudflare.cloudflared');
  say('и запустите этот файл снова.');
  process.exit(1);
}

// ---- 1. Сервер ----
if (await up(LOCAL)) {
  say(`Сервер DAISAR уже работает (порт ${PORT}) — использую его.`);
} else {
  say('Запускаю сервер DAISAR…');
  server = spawn(process.execPath, ['--no-warnings', path.join(ROOT, 'server', 'index.js'), ...serverArgs], { cwd: ROOT, stdio: 'inherit', env: process.env });
  server.on('exit', (code) => { if (!stopping) { say(`\nСервер остановился (код ${code}).`); stopAll(code || 1); } });
  let ok = false;
  for (let i = 0; i < 60 && !ok; i++) { await sleep(500); ok = await up(LOCAL); }
  if (!ok) { say('Сервер не отвечает. Проверьте сообщения выше.'); stopAll(1); }
}

// ---- 2. Туннель (с автоматическим перезапуском) ----
let attempt = 0, lastUrl = null, browserOpened = false;

function startTunnel() {
  attempt++;
  say(attempt === 1 ? 'Открываю доступ из интернета (Cloudflare)…' : `Переподключаю доступ из интернета (попытка ${attempt})…`);
  const t = spawn(cf, ['tunnel', '--no-autoupdate', '--url', LOCAL], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  tunnel = t;
  const log = [];
  let found = false;
  const onData = (buf) => {
    const text = buf.toString();
    log.push(text); if (log.length > 40) log.shift();
    const m = !found && text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
    if (m && !m[0].startsWith('https://api.')) { found = true; ready(m[0], t); }
  };
  t.stdout.on('data', onData);
  t.stderr.on('data', onData);
  const slow = setTimeout(() => { if (!found) say('Cloudflare долго не отвечает — проверьте интернет на компьютере. Продолжаю попытки…'); }, 30000);
  t.on('exit', async (code) => {
    clearTimeout(slow);
    if (stopping) return;
    clearUrl();
    if (!found) say('Сообщения cloudflared:\n' + log.join('').split('\n').filter(Boolean).slice(-6).join('\n'));
    say(`\nДоступ из интернета прервался. Через 5 секунд подключусь снова — ссылка будет новой.`);
    await sleep(5000);
    if (!stopping) startTunnel();
  });
}

async function ready(url, t) {
  // новому адресу нужно 10–60 секунд, чтобы заработать в интернете; до этого телефон может «запомнить», что адреса нет
  say('Ссылка получена, жду, пока она заработает в интернете (до минуты)…');
  let ok = false;
  for (let i = 0; i < 45 && !ok && tunnel === t; i++) { ok = await up(url); if (!ok) await sleep(2000); }
  if (tunnel !== t || stopping) return;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(URL_FILE, JSON.stringify({ url, pid: process.pid, at: new Date().toISOString() }));
  const line = '='.repeat(66);
  say(`\n${line}\n  ${lastUrl ? 'НОВАЯ ССЫЛКА' : 'ГОТОВО'} — откройте на телефоне (мобильный интернет или любой Wi-Fi):\n\n     ${url}\n`);
  qrcode.generate(url, { small: true }, (q) => say(q.split('\n').map(s => '     ' + s).join('\n')));
  say(`  Наведите камеру телефона на QR-код. Тот же QR есть в приложении на компьютере:\n  кнопка «На телефон» в меню (или на странице входа).${ok ? '' : '\n  Ссылка пока отвечает медленно — если не открылась, подождите минуту и обновите страницу.'}`);
  say(`\n  Ссылка работает, пока открыто это окно. Ссылку не публикуйте: по ней открывается вход в кабинет.\n  Чтобы выключить доступ — закройте окно или нажмите Ctrl+C.\n${line}\n`);
  lastUrl = url;
  if (!browserOpened) { browserOpened = true; openBrowser(`http://localhost:${PORT}/`); }
}

startTunnel();

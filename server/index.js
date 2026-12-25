import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import { scheduleReminders } from './reminders.js';
import { ROOT, UPLOAD_DIR, get } from './db.js';
import { HttpError, parseCookies, userFromToken, SESSION_COOKIE, canViewFile, clean, audit } from './lib.js';
import { seedIfEmpty, applyAdmins } from './seed.js';
import registerAuth from './routes/auth.js';
import registerProfile from './routes/profile.js';
import registerTraining from './routes/training.js';
import registerWork from './routes/work.js';
import registerTeam from './routes/team.js';
import registerAdmin, { loadSettings } from './routes/admin.js';
import registerNews from './routes/news.js';
import registerAi, { aiGuard } from './routes/ai.js';
import { stream as aiStream, systemPrompt, cleanHistory, AiError } from './ai.js';
import { demoMode, setupCode } from './mode.js';
import { scheduleBackups } from './backup.js';
import registerPhone from './phone.js';
import registerFitness from './routes/fitness.js';
import registerVision from './routes/vision.js';
import registerVacancies from './routes/vacancies.js';
import registerFitcard from './routes/fitcard.js';
import registerReadiness from './routes/readiness.js';

const PUBLIC_DIR = path.join(ROOT, 'public');
const MAX_JSON = 1_000_000;
const MAX_FILE = 12 * 1024 * 1024;

const routes = [];
function r(method, pattern, handler, opts = {}) {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:([a-z_]+)/gi, (_, k) => { keys.push(k); return '([^/]+)'; }) + '/?$');
  routes.push({ method, re, keys, handler, auth: opts.auth !== false, raw: !!opts.raw });
}
[registerAuth, registerProfile, registerTraining, registerWork, registerTeam, registerAdmin, registerNews, registerAi, registerPhone, registerFitness, registerVision, registerVacancies, registerFitcard, registerReadiness].forEach(fn => fn(r));

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json',
  '.mjs': 'text/javascript; charset=utf-8', '.wasm': 'application/wasm', '.task': 'application/octet-stream', '.onnx': 'application/octet-stream',
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' wss://127.0.0.1:13579 wss://localhost:13579 http://127.0.0.1:1984; object-src 'none'; worker-src 'self'; manifest-src 'self'; base-uri 'self'; form-action 'self'",
};

const COMPRESSIBLE = /json|text|javascript|svg|manifest|wasm/;
const acceptsGzip = (req) => /\bgzip\b/.test(req?.headers?.['accept-encoding'] || '');
function send(res, status, body, headers = {}) {
  const h = { ...SECURITY_HEADERS, ...(res.req?.socket?.encrypted ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}), ...headers };
  if (body && body.length > 1024 && COMPRESSIBLE.test(h['Content-Type'] || '') && acceptsGzip(res.req)) {
    body = zlib.gzipSync(body); h['Content-Encoding'] = 'gzip'; h.Vary = 'Accept-Encoding';
  }
  res.writeHead(status, h);
  res.end(body);
}
const gzCache = new Map(); // сжатые статические файлы: путь -> { etag, buf }
function sendJSON(res, status, data, headers = {}) {
  send(res, status, JSON.stringify(data), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new HttpError(413, 'Файл или запрос слишком большой')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function handleApi(req, res, url) {
  const method = req.method;
  const route = routes.find(rt => rt.method === method && rt.re.test(url.pathname));
  if (!route) {
    if (routes.some(rt => rt.re.test(url.pathname))) throw new HttpError(405, 'Метод не поддерживается');
    throw new HttpError(404, 'Не найдено');
  }
  if (method !== 'GET' && req.headers['x-requested-with'] !== 'arlan') throw new HttpError(403, 'Запрос отклонён');
  const m = url.pathname.match(route.re);
  const params = {};
  route.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
  const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
  const user = userFromToken(token);
  if (route.auth && !user) throw new HttpError(401, 'Требуется вход в систему');
  // Туннель Cloudflare (npm run phone) работает на этом же компьютере: его заголовкам верим только для запросов с 127.0.0.1
  const tunnel = /^(127\.|::1$|::ffff:127\.)/.test(req.socket.remoteAddress || '') && req.headers['cf-connecting-ip'];
  const secure = !!req.socket.encrypted || process.env.COOKIE_SECURE === 'true' || ((process.env.TRUST_PROXY === 'true' || tunnel) && req.headers['x-forwarded-proto'] === 'https');
  const ctx = { secure, req, res, user, params, token, query: Object.fromEntries(url.searchParams), body: {}, buffer: null, ip: tunnel ? String(tunnel) : req.socket.remoteAddress || '', headers: {} };
  if (method !== 'GET' && method !== 'HEAD') {
    if (route.raw) ctx.buffer = await readBody(req, MAX_FILE);
    else {
      const buf = await readBody(req, MAX_JSON);
      if (buf.length) {
        try { ctx.body = JSON.parse(buf.toString('utf8')); } catch { throw new HttpError(400, 'Некорректный JSON'); }
        if (typeof ctx.body !== 'object' || ctx.body === null || Array.isArray(ctx.body)) throw new HttpError(400, 'Некорректный запрос');
      }
    }
  }
  const result = await route.handler(ctx);
  sendJSON(res, 200, result ?? { ok: true }, ctx.headers);
}

// Потоковый чат с ИИ (NDJSON: {"d":"фрагмент"} ... {"done":true})
async function handleAiChat(req, res) {
  if (req.headers['x-requested-with'] !== 'arlan') throw new HttpError(403, 'Запрос отклонён');
  const user = userFromToken(parseCookies(req.headers.cookie)[SESSION_COOKIE]);
  if (!user) throw new HttpError(401, 'Требуется вход в систему');
  let body = {};
  try { body = JSON.parse((await readBody(req, MAX_JSON)).toString('utf8') || '{}'); } catch { throw new HttpError(400, 'Некорректный JSON'); }
  const message = clean(body.message, 800);
  if (!message) throw new HttpError(400, 'Введите вопрос');
  aiGuard(user);
  const ctl = new AbortController();
  res.on('close', () => ctl.abort());
  res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
  try {
    await aiStream([{ role: 'system', content: systemPrompt(user) }, ...cleanHistory(body.history, message)], (d) => res.write(JSON.stringify({ d }) + '\n'), { signal: ctl.signal });
    res.write('{"done":true}\n');
  } catch (e) {
    if (!ctl.signal.aborted) res.write(JSON.stringify({ error: e instanceof AiError ? e.message : 'Не удалось получить ответ ИИ.' }) + '\n');
    if (!(e instanceof AiError) && !ctl.signal.aborted) console.error(e);
  }
  res.end();
}

function serveFile(req, res, url) {
  const m = url.pathname.match(/^\/files\/(\d+)$/);
  const f = get('SELECT * FROM files WHERE id = ?', Number(m[1]));
  const user = userFromToken(parseCookies(req.headers.cookie)[SESSION_COOKIE]);
  if (!f || !canViewFile(user, f)) return send(res, user ? 404 : 401, 'Not found', { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
  const full = path.join(UPLOAD_DIR, path.basename(f.path));
  if (!fs.existsSync(full)) return send(res, 404, 'Not found', { 'Cache-Control': 'no-store' });
  const stat = fs.statSync(full);
  if (f.kind === 'document' && user.id !== f.user_id) {
    const owner = get('SELECT full_name, login FROM users WHERE id = ?', f.user_id);
    audit(user, 'document.access', owner.full_name || owner.login, `Файл №${f.id}`, f.user_id);
  }
  // для PDF не ставим CSP: он ломает встроенный просмотрщик браузера; тип файла проверен по сигнатуре при загрузке
  const { 'Content-Security-Policy': csp, ...headersNoCsp } = SECURITY_HEADERS;
  res.writeHead(200, {
    ...(f.mime === 'application/pdf' ? headersNoCsp : { ...SECURITY_HEADERS, 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" }),
    'Content-Type': f.mime,
    'Content-Length': stat.size,
    'Cache-Control': 'private, no-store',
    'Content-Disposition': `${url.searchParams.has('download') ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(f.name)}`,
  });
  fs.createReadStream(full).pipe(res);
}

function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/') rel = '/index.html';
  const full = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!full.startsWith(PUBLIC_DIR + path.sep) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    return send(res, 404, 'Not found', { 'Content-Type': 'text/plain; charset=utf-8' });
  }
  const ext = path.extname(full).toLowerCase();
  const stat = fs.statSync(full);
  const etag = `W/"${stat.size}-${Math.round(stat.mtimeMs)}"`;
  if (req.headers['if-none-match'] === etag) return send(res, 304, '');
  const type = MIME[ext] || 'application/octet-stream';
  const cache = /\.(webp|png|jpg|jpeg|svg|ico|wasm|task|onnx)$/.test(ext) ? 'public, max-age=86400' : 'no-cache';
  if (COMPRESSIBLE.test(type) && stat.size > 1024 && acceptsGzip(req)) {
    let c = gzCache.get(full);
    if (!c || c.etag !== etag) { c = { etag, buf: zlib.gzipSync(fs.readFileSync(full), { level: 9 }) }; gzCache.set(full, c); }
    res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': type, 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding', 'Content-Length': c.buf.length, 'Cache-Control': cache, ETag: etag });
    return res.end(req.method === 'HEAD' ? undefined : c.buf);
  }
  res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': type, 'Content-Length': stat.size, 'Cache-Control': cache, ETag: etag });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(full).pipe(res);
}

const handler = async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/api/ai/chat' && req.method === 'POST') return await handleAiChat(req, res);
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    if (/^\/files\/\d+$/.test(url.pathname) && req.method === 'GET') return serveFile(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
    return serveStatic(req, res, url);
  } catch (e) {
    if (e instanceof HttpError) {
      if (!res.headersSent) sendJSON(res, e.status, { error: e.message, field: e.field });
    } else {
      console.error(e);
      if (!res.headersSent) sendJSON(res, 500, { error: 'Внутренняя ошибка сервера' });
    }
  }
};
// HTTPS напрямую: HTTPS_KEY и HTTPS_CERT — пути к ключу и сертификату (иначе — HTTP, TLS обычно делает прокси)
const useTls = !!(process.env.HTTPS_KEY && process.env.HTTPS_CERT);
const server = useTls
  ? https.createServer({ key: fs.readFileSync(process.env.HTTPS_KEY), cert: fs.readFileSync(process.env.HTTPS_CERT) }, handler)
  : http.createServer(handler);

seedIfEmpty(demoMode());
applyAdmins();
loadSettings();
scheduleBackups();
scheduleReminders();
const PORT = Number(process.env.PORT) || 3001;
const HOST = process.env.HOST || '0.0.0.0';
server.on('error', (e) => {
  if (e.code !== 'EADDRINUSE') throw e;
  console.log(`\n  Порт ${PORT} уже занят: сервер DAISAR (или другая программа) уже запущен.\n  Откройте http://localhost:${PORT} — сайт работает.\n  Чтобы перезапустить сервер, закройте окно, где он запущен (или перезагрузите компьютер), и запустите снова.\n`);
  process.exit(1);
});
server.listen(PORT, HOST, () => {
  const proto = useTls ? 'https' : 'http';
  console.log(`\n  DAISAR — цифровой кабинет МВД\n  Локально:  ${proto}://localhost:${PORT}   <- открывайте этот адрес на этом компьютере (вход через ЭЦП работает только так или по HTTPS)`);
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) if (i.family === 'IPv4' && !i.internal) console.log(`  В сети:    ${proto}://${i.address}:${PORT}  (для телефона и других устройств; вход через ЭЦП — только по HTTPS)`);
  }
  if (demoMode()) console.log('  РЕЖИМ ДЕМО: тестовые аккаунты и данные (пароль Arlan2026).\n');
  else if (get('SELECT COUNT(*) AS n FROM users').n === 0) console.log(`  ПЕРВИЧНАЯ НАСТРОЙКА: откройте сайт и введите код настройки: ${setupCode()}\n`);
  else console.log('');
});

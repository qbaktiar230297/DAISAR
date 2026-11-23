// Доступ с телефона: адрес временного туннеля (его записывает scripts/phone.mjs) и QR-код в виде SVG.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { DATA_DIR } from './db.js';

const require = createRequire(import.meta.url);
const QRCode = require('qrcode-terminal/vendor/QRCode');
const QRErrorCorrectLevel = require('qrcode-terminal/vendor/QRCode/QRErrorCorrectLevel');

export const PUBLIC_URL_FILE = path.join(DATA_DIR, 'public-url.json');

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

/** Текущий адрес туннеля или null, если туннель не запущен. */
export function publicUrl() {
  try {
    const { url, pid } = JSON.parse(fs.readFileSync(PUBLIC_URL_FILE, 'utf8'));
    if (!/^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/.test(url) || !alive(pid)) return null;
    return url;
  } catch { return null; }
}

/** QR-код как SVG (чёрные модули на белом, с полями). */
export function qrSvg(text) {
  const qr = new QRCode(-1, QRErrorCorrectLevel.M);
  qr.addData(text); qr.make();
  const n = qr.getModuleCount(), q = 4, size = n + q * 2;
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.modules[y][x]) d += `M${x + q} ${y + q}h1v1h-1z`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}

const isLocal = (ip) => /^(127\.|::1$|::ffff:127\.)/.test(ip || '');

export default function register(r) {
  // Ссылку видят компьютер, на котором запущен сервер, и вошедшие пользователи
  r('GET', '/api/public-url', async (ctx) => {
    if (!ctx.user && !(isLocal(ctx.req.socket.remoteAddress) && !ctx.req.headers['cf-connecting-ip'])) return { url: null };
    const url = publicUrl();
    return { url, qr: url ? qrSvg(url) : null };
  }, { auth: false });
}

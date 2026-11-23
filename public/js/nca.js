// Клиент NCALayer (локальная программа НУЦ РК, WebSocket wss://127.0.0.1:13579).
// Подключение и формат ошибок проверены на NCALayer 1.4 (приветствие {"result":{"version":"1.4"}}, метод
// commonUtils.createCMSSignatureFromBase64). Сам процесс подписания требует личный ключ — проверяется вручную (см. README).
const ENDPOINTS = ['wss://127.0.0.1:13579/', 'wss://localhost:13579/'];

export const STORAGES = [
  ['PKCS12', 'Файл ключа (.p12)'], ['AKKZIDCardStore', 'Удостоверение личности РК'], ['AKKaztokenStore', 'Казтокен'],
  ['AKEToken305Store', 'eToken'], ['AKJaCartaStore', 'JaCarta'],
];
export const KEY_TYPES = [['AUTHENTICATION', 'Ключ аутентификации (AUTH)'], ['SIGNATURE', 'Ключ подписи (RSA)']];

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]', '::1'];
/** Браузер пускает страницу к NCALayer (127.0.0.1) только с localhost или по HTTPS. */
export const pageIsLocal = () => LOCAL_HOSTS.includes(location.hostname);
export const edsOriginOk = () => pageIsLocal() || window.isSecureContext;
export const localUrl = (hash = '#/login') => `${location.protocol}//localhost${location.port ? ':' + location.port : ''}/${hash}`;

export class NcaError extends Error {
  constructor(message, code = 'error') { super(message); this.code = code; }
}

export function connect(timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    let idx = 0;
    const tryNext = () => {
      if (idx >= ENDPOINTS.length) {
        return reject(new NcaError(pageIsLocal()
          ? 'NCALayer не отвечает. Убедитесь, что NCALayer запущен (значок в трее), и повторите. Если не помогает — откройте https://127.0.0.1:13579 в новой вкладке, разрешите соединение и вернитесь.'
          : 'Браузер не разрешил странице подключиться к NCALayer. Разрешите «Доступ к локальной сети» для этого сайта в настройках браузера (значок замка в адресной строке) и повторите.', 'not-running'));
      }
      let ws;
      try { ws = new WebSocket(ENDPOINTS[idx++]); } catch { return tryNext(); }
      const timer = setTimeout(() => { try { ws.close(); } catch { /* */ } tryNext(); }, timeoutMs);
      ws.onopen = () => { clearTimeout(timer); ws.onerror = null; resolve(ws); };
      ws.onerror = () => { clearTimeout(timer); tryNext(); };
    };
    tryNext();
  });
}

function parseReply(raw) {
  let m;
  try { m = JSON.parse(raw); } catch { return null; }
  if (!m || typeof m !== 'object') return null;
  if (m.result && typeof m.result === 'object' && m.result.version) return null; // приветствие NCALayer при подключении: {"result":{"version":"1.4"}}
  const code = String(m.code ?? m.errorCode ?? '');
  const msg = String(m.message ?? m.errorMessage ?? '');
  const pick = m.responseObject ?? m.result ?? m.body?.result ?? m.body ?? null;
  const val = Array.isArray(pick) ? pick[0] : pick;
  const failed = m.status === false || (code && !['200', 'NONE', '0'].includes(code) && !val) || (!val && msg);
  if (failed || !val) {
    if (/cancel|отмен/i.test(msg + code)) return { error: new NcaError('Подписание отменено', 'cancelled') };
    if (/password|парол/i.test(msg)) return { error: new NcaError('Неверный пароль к ключу', 'password') };
    if (/storage\.unknown/i.test(msg)) return { error: new NcaError('NCALayer не знает такое хранилище ключей. Выберите другой вариант.', 'nca') };
    return { error: new NcaError(msg || 'NCALayer вернул ошибку' + (code ? ` (${code})` : ''), 'nca') };
  }
  return { value: typeof val === 'string' ? val : JSON.stringify(val) };
}

/** Подписывает base64-данные в формате CMS через NCALayer. Возвращает base64 CMS. */
export function signCms(ws, base64Data, { storage = 'PKCS12', keyType = 'AUTHENTICATION' } = {}) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { ws.onmessage = null; reject(new NcaError('Время ожидания истекло. Повторите попытку.', 'timeout')); }, 180000);
    ws.onmessage = (ev) => {
      const r = parseReply(ev.data);
      if (!r) return;
      clearTimeout(timer); ws.onmessage = null;
      if (r.error) reject(r.error); else resolve(r.value);
    };
    ws.onclose = () => { clearTimeout(timer); reject(new NcaError('Соединение с NCALayer закрыто', 'closed')); };
    ws.send(JSON.stringify({ module: 'kz.gov.pki.knca.commonUtils', method: 'createCMSSignatureFromBase64', args: [storage, keyType, base64Data, true] }));
  });
}

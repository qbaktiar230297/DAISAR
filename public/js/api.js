export class ApiError extends Error {
  constructor(message, status = 0, field = null) { super(message); this.status = status; this.field = field; }
}

export const sessionChangeKey = 'arlan-session-change';
let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn) => { onUnauthorized = fn; };

export async function api(method, url, body, headers = {}, signal) {
  const opts = { method, signal, headers: { ...headers, 'X-Requested-With': 'arlan' }, credentials: 'same-origin' };
  if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
  let res;
  try { res = await fetch(url, opts); }
  catch { window.dispatchEvent(new Event('arlan:net-down')); throw new ApiError('Нет соединения с сервером. Проверьте интернет и повторите.', 0); }
  window.dispatchEvent(new Event('arlan:net-up'));
  let data = null;
  try { data = await res.json(); } catch { /* пустой ответ */ }
  if (!res.ok) {
    if (res.status === 401 && !url.startsWith('/api/auth/')) onUnauthorized();
    throw new ApiError(data?.error || 'Не удалось выполнить запрос', res.status, data?.field || null);
  }
  if (method === 'POST' && ['/api/auth/login', '/api/auth/eds/login', '/api/auth/register', '/api/auth/logout', '/api/auth/delete', '/api/setup'].includes(url)) {
    try { localStorage.setItem(sessionChangeKey, String(Date.now()) + Math.random()); } catch { /* Storage may be blocked. */ }
  }
  return data;
}
export const get = (u, headers, signal) => api('GET', u, undefined, headers, signal);
export const post = (u, b = {}, headers) => api('POST', u, b, headers);
export const patch = (u, b = {}) => api('PATCH', u, b);
export const put = (u, b = {}) => api('PUT', u, b);
export const del = (u, headers) => api('DELETE', u, undefined, headers);

/** Загрузка файла (сырое тело запроса). Возвращает { id, url, name, mime, size } */
export async function uploadRaw(file, kind) {
  let res;
  try {
    res = await fetch(`/api/files?kind=${encodeURIComponent(kind)}&name=${encodeURIComponent(file.name || 'file')}`, {
      method: 'POST', credentials: 'same-origin', headers: { 'X-Requested-With': 'arlan', 'Content-Type': file.type || 'application/octet-stream' }, body: file,
    });
  } catch { throw new ApiError('Не удалось загрузить файл: нет соединения', 0); }
  let data = null;
  try { data = await res.json(); } catch { /* */ }
  if (!res.ok) throw new ApiError(data?.error || 'Не удалось загрузить файл', res.status);
  return data.file;
}

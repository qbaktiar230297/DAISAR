import { poseOverlay } from './photo-poses.js';
import { icon } from './icons.js';
export { icon };

export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const sleep = (ms) => new Promise(r => setTimeout(r, ms));
export const debounce = (fn, ms = 300) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

export const ROLE_RU = { candidate: 'Кандидат', employee: 'Сотрудник', leader: 'Руководитель', veteran: 'Пенсионер' };
export const ROLE_TONE = { employee: 'blue', candidate: 'cyan', leader: 'gold', veteran: 'green' };
export const AWARD_RU = { medal: 'Медали', prize: 'Призы', badge: 'Знаки отличия', certificate: 'Аттестаты' };
export const AWARD_ONE = { medal: 'Медаль', prize: 'Приз', badge: 'Знак отличия', certificate: 'Аттестат' };
export const AWARD_ICON = { medal: 'medal', prize: 'trophy', badge: 'badge-check', certificate: 'file-badge' };

// ---- Даты и числа ---------------------------------------------------------
const parseDate = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T00:00:00`) : new Date(s));
export function fmtDate(s, withYear = true) {
  if (!s) return '';
  const d = parseDate(s);
  if (Number.isNaN(+d)) return '';
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}) }).replace(' г.', '');
}
export function fmtTime(s) { const d = new Date(s); return d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }); }
export function timeAgo(s) {
  const d = new Date(s), diff = (Date.now() - d.getTime()) / 1000;
  if (diff < 60) return 'только что';
  if (diff < 3600) return `${Math.floor(diff / 60)} мин. назад`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} ч. назад`;
  if (diff < 86400 * 2) return 'вчера';
  return fmtDate(s);
}
export const fmtBytes = (n) => (n < 1024 ? `${n} Б` : n < 1048576 ? `${(n / 1024).toFixed(0)} КБ` : `${(n / 1048576).toFixed(1)} МБ`);
export const today = () => new Date().toISOString().slice(0, 10);
export const gradeClass = (g) => ({ 'Отлично': 'grade-ex', 'Высокая': 'grade-ex', 'Хорошо': 'grade-good', 'Средняя': 'grade-sat', 'Удовлетворительно': 'grade-sat', 'Не сдан': 'grade-bad', 'Низкая': 'grade-bad' }[g] || 'grade-none');
export const pctColor = (p) => (p >= 90 ? 'green' : p >= 70 ? 'blue' : p >= 50 ? 'gold' : 'red');
export function plural(n, one, few, many) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20)) return few;
  return many;
}

// ---- Компоненты (HTML-строки) -----------------------------------------------
/** Фото или цветной кружок с инициалами; цвет закреплён за человеком. */
export function avatar(u, size = '') {
  if (u?.avatar_url) return `<span class="avatar ${size}"><img src="${esc(u.avatar_url)}" alt="" loading="lazy"></span>`;
  const name = String(u?.full_name ?? '').trim();
  const letters = name.split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase();
  const tone = toneAt([...name].reduce((sum, char) => (sum * 31 + char.codePointAt(0)) % 9973, 7));
  return `<span class="avatar ${size} tone-${tone}">${letters ? `<b aria-hidden="true">${esc(letters)}</b>` : icon('user-round', size === 'lg' || size === 'xl' ? 40 : 22)}</span>`;
}
export function progress(pct, color = '', lg = false, label = 'Прогресс') {
  const value = Math.max(0, Math.min(100, Number(pct) || 0));
  return `<div class="progress ${color} ${lg ? 'lg' : ''}" role="progressbar" aria-label="${esc(label)}" aria-valuenow="${value}" aria-valuemin="0" aria-valuemax="100"><i style="width:${value}%"></i></div>`;
}
/** Снимок из набора проекта (public/img/art). Он украшает, поэтому для чтения с экрана пустой. */
const ART_TONE = Object.fromEntries(Object.entries({
  sky: 'folder tasks test rope gear lock camera chat idcard loupe star employee veteran plank squat pushup_up people building pullup cuffs radio faceid blur',
  sun: 'dumbbell calendar target course briefcase bell box key timer bars kettlebell candidate pushup medkit tripod',
  tulip: 'certificate law megaphone heart medal trophy abs balance blocks chart question badge mail leader cap gavel',
}).flatMap(([tone, names]) => names.split(' ').map(name => [name, tone])));
/** Цвет фона, на котором снят предмет или человек: небо, охра или терракота. */
export const toneOf = name => ART_TONE[name] ?? 'sky';
export const art = (name, cls = '') => `<img class="art3d p-${toneOf(name)} ${cls}" src="/img/art/${name}.webp" alt="" width="960" height="720" loading="lazy" decoding="async">`;
/** Награда без фона. При наведении на карточку она поворачивается (см. motion.js). */
export const award = (name, cls = '') => `<img class="award-art ${cls}" src="/img/award/${name}.webp" data-turn="/img/award/${name}-turn.webp" alt="" width="400" height="400" loading="lazy" decoding="async">`;
/** Снимок упражнения, на котором видно, как камера находит суставы и угол. */
export const scan = (name, cls = '') => `<span class="as-scan p-${toneOf(name)} ${cls}">${art(name)}${poseOverlay(name)}</span>`;
/** Картинка упражнения (public/img/art). */
export const EX_ART = {
  pushups: 'pushup', plank: 'plank', pullups: 'pullup', squats: 'squat', dips: 'bars', abs: 'abs', crunch: 'abs', situp: 'abs',
  rope: 'rope', lunges: 'kettlebell', balance: 'balance', circuit: 'dumbbell', sprint100: 'blocks', run1000: 'timer', pistol: 'target',
};
const TONES = ['sky', 'sun', 'tulip'];
/** Цвет по порядку: небо, солнце, тюльпан. */
export const toneAt = index => TONES[index % TONES.length];
/** Плитка-ссылка с картинкой: заголовок, пояснение и, если есть, доля выполнения. */
export function picTile({ href, picture, title, text = '', pct = null, tone = 'sky', cls = '', size = 320 }) {
  return `<a class="as-pic tone-${tone} ${cls}" href="${esc(href)}">
    <span class="as-pic-copy"><strong>${esc(title)}</strong>${text ? `<small>${esc(text)}</small>` : ''}
      ${pct == null ? '' : `<span class="as-pic-pct"><b>${pct}%</b><span class="as-pic-bar" aria-hidden="true"><i style="width:${Math.max(0, Math.min(100, pct))}%"></i></span></span>`}</span>
    ${art(picture, '', size)}</a>`;
}
/** Вкладки раздела с картинками: [адрес, подпись, картинка, выбрана ли, счётчик]. */
export const picTabs = (items, label) => `<nav class="as-tabs" aria-label="${esc(label)}">${items.map(([href, text, picture, on, count]) => `<a href="${esc(href)}" ${on ? 'aria-current="page"' : ''}>${art(picture)}<span>${esc(text)}</span>${count ? `<span class="badge-dot">${count}</span>` : ''}</a>`).join('')}</nav>`;
/** Число и месяц цветным квадратом. */
export function dateTile(iso, late = false) {
  const date = new Date(`${String(iso).slice(0, 10)}T00:00:00`);
  if (Number.isNaN(date.getTime())) return '';
  return `<time class="as-date ${late ? 'is-late' : ''}" datetime="${esc(String(iso).slice(0, 10))}"><strong>${date.getDate()}</strong><span>${date.toLocaleDateString('ru-RU', { month: 'short' }).replace('.', '')}</span></time>`;
}
/** Заголовок карточки с картинкой. */
export const cardHead = (picture, title, extra = '', id = '') => `<header class="as-card-head">${art(picture)}<h2 ${id ? `id="${id}"` : ''}>${title}</h2>${extra}</header>`;
const EMPTY_ART = {
  'circle-check': 'badge', bell: 'bell', 'calendar-days': 'calendar', calendar: 'calendar', 'file-text': 'folder', files: 'folder', folder: 'folder', 'file-check': 'test', inbox: 'mail', mail: 'mail',
  'message-square': 'chat', 'message-circle': 'chat', 'messages-square': 'chat', medal: 'medal', trophy: 'trophy', award: 'badge', briefcase: 'briefcase', users: 'people', 'users-round': 'people', 'user-check': 'people',
  search: 'loupe', 'triangle-alert': 'loupe', 'scroll-text': 'certificate', 'trending-up': 'chart', star: 'star', 'notebook-pen': 'test', 'list-checks': 'tasks', 'folder-check': 'folder', 'file-plus': 'folder', 'check-check': 'badge', 'building-2': 'building', 'badge-check': 'badge',
  scale: 'law', gavel: 'law', handshake: 'chat', languages: 'megaphone', hospital: 'medkit', 'heart-handshake': 'heart', house: 'building', wallet: 'briefcase', 'badge-info': 'question', 'circle-question-mark': 'question', shield: 'badge', settings: 'gear', 'key-round': 'key', wrench: 'gear',
  target: 'target', crosshair: 'target', dumbbell: 'dumbbell', activity: 'timer', timer: 'timer', 'chart-column': 'chart', newspaper: 'megaphone', megaphone: 'megaphone', package: 'box', 'graduation-cap': 'course', 'book-open': 'course', 'heart-pulse': 'medkit', 'hand-heart': 'certificate', 'file-badge': 'idcard', lock: 'lock', 'shield-check': 'badge', camera: 'camera',
};
/** Картинка вместо значка: по имени значка из базы или из кода. */
export const artFor = (ic, fallback = 'loupe') => EMPTY_ART[ic] ?? fallback;
const NEXT_ART = { calendar: 'tasks', tasks: 'timer', timer: 'tripod', briefcase: 'loupe', loupe: 'question', question: 'mail', badge: 'certificate', certificate: 'folder', folder: 'mail', mail: 'chat', chat: 'people', people: 'idcard', star: 'loupe', medal: 'star', trophy: 'medal', bell: 'mail', chart: 'timer', target: 'loupe', course: 'law', law: 'gavel', dumbbell: 'tripod', heart: 'timer', medkit: 'heart', megaphone: 'mail', building: 'people', gear: 'key', key: 'lock', lock: 'key', box: 'radio', camera: 'tripod', test: 'course' };
let artCheck = 0;
/** Картинка пустого блока не должна повторять шапку страницы и соседний блок: повтор заменяется следующей по смыслу. */
function varyEmptyArt() {
  artCheck = 0; const head = document.querySelector('.phead'), used = new Set([head && getComputedStyle(head).getPropertyValue('--art').match(/art\/([a-z_]+)\.webp/)?.[1]]);
  for (const image of document.querySelectorAll('.empty-art[data-name]')) {
    let name = image.dataset.name; const seen = new Set();
    while (used.has(name) && NEXT_ART[name] && !seen.has(name)) { seen.add(name); name = NEXT_ART[name]; }
    used.add(name); if (name === image.dataset.name) continue;
    image.classList.replace(`p-${toneOf(image.dataset.name)}`, `p-${toneOf(name)}`); image.dataset.name = name; image.src = `/img/art/${name}.webp`;
  }
}
export function empty(ic, text, extra = '') {
  const name = EMPTY_ART[ic] ?? 'loupe'; artCheck ||= requestAnimationFrame(varyEmptyArt);
  return `<div class="empty">${art(name, 'empty-art').replace('<img ', `<img data-name="${name}" `)}<div>${text}</div>${extra}</div>`;
}
export function skeleton(rows = 3, h = 70) {
  return `<div class="col" role="status"><span class="sr">Загрузка</span>${Array.from({ length: rows }, () => `<div class="skel" aria-hidden="true" style="height:${h}px"></div>`).join('')}</div>`;
}
/** Снимки с человеком в полный рост: цвет левого края кадра, чтобы фигура не растворялась в шапке. */
const FIGURE = { pushup: '#b67c2b', pushup_up: '#143358', plank: '#173859', squat: '#0b2745', pullup: '#1a2836', faceid: '#345d96' };
/** Шапка страницы. picture меняет снимок раздела, заданный в aspan.css; цвет берётся по снимку. */
export function pageHeader({ title, sub = '', back = null, right = '', centered = false, picture = '' }) {
  const look = picture ? `--art:url('/img/art/${picture}.webp');--deep:${FIGURE[picture] ?? `var(--deep-${toneOf(picture)})`}` : '';
  return `<div class="phead ${centered ? 'centered' : ''} ${FIGURE[picture] ? `is-figure is-${picture}` : ''}" ${look ? `style="${look}"` : ''}>
    ${back ? `<a class="iconbtn" href="${esc(back)}" aria-label="Назад">${icon('arrow-left', 20)}</a>` : ''}
    <div class="titles"><h1>${esc(title)}</h1>${sub ? `<div class="sub">${esc(sub)}</div>` : ''}</div>
    ${right ? `<div class="topbar-actions">${right}</div>` : ''}
  </div>`;
}
let fieldSequence = 0;

/** Поле выбора файла внутри label становится площадкой: файл можно перетащить, видно имя и миниатюру. Само поле остаётся на месте. */
export function dropzones(root) {
  for (const input of root.querySelectorAll('label > input[type=file]:not([data-drop], [hidden])')) {
    const label = input.closest('label'), face = document.createElement('span'); input.dataset.drop = ''; label.classList.add('as-drop'); face.className = 'as-drop-face'; face.setAttribute('aria-hidden', 'true');
    const kind = input.accept.includes('video') ? 'видео' : input.accept.includes('pdf') ? 'фото или PDF' : 'фото'; let shown = '';
    const paint = () => {
      const files = [...input.files]; if (shown) { URL.revokeObjectURL(shown); shown = ''; } label.classList.toggle('has-file', files.length > 0);
      if (files.length === 1 && files[0].type.startsWith('image/')) shown = URL.createObjectURL(files[0]);
      const size = files.reduce((sum, file) => sum + file.size, 0) / 1048576, note = files.length ? `${size < .1 ? 'меньше 0,1' : size.toFixed(1).replace('.', ',')} МБ, нажмите, чтобы заменить` : 'или перетащите сюда';
      face.innerHTML = `${shown ? `<img src="${shown}" alt="">` : icon(files.length ? 'check' : 'upload', 22)}<span><b>${files.length > 1 ? `Выбрано файлов: ${files.length}` : files.length ? esc(files[0].name) : `Выберите ${kind}`}</b><small>${note}</small></span>`;
    };
    input.after(face); input.addEventListener('change', paint); paint();
    for (const type of ['dragenter', 'dragover']) label.addEventListener(type, event => { if (event.dataTransfer?.types.includes('Files')) { event.preventDefault(); label.classList.add('is-over'); } });
    for (const type of ['dragleave', 'drop']) label.addEventListener(type, event => { if (type === 'drop' || !label.contains(event.relatedTarget)) label.classList.remove('is-over'); });
    label.addEventListener('drop', event => { const files = event.dataTransfer?.files; if (!files?.length) return; event.preventDefault(); const box = new DataTransfer(); for (const file of input.multiple ? files : [files[0]]) box.items.add(file); input.files = box.files; input.dispatchEvent(new Event('change', { bubbles: true })); });
  }
}

export function field({ name, label = '', type = 'text', icon: ic = '', placeholder = '', value = '', options = null, required = false, autocomplete = '', max = null, min = null, inputmode = '', area = false, hint = '', rows = 3, maxlength = null, disabled = false, list = '' }) {
  const id = `arlan-field-${++fieldSequence}`;
  const fieldName = esc(name);
  const title = label || placeholder;
  const fieldAttrs = `id="${id}" name="${fieldName}" aria-errormessage="${id}-error"${hint ? ` aria-describedby="${id}-hint"` : ''}`;
  const v = esc(value);
  let control;
  if (options) {
    control = `<select ${fieldAttrs} ${required ? 'required' : ''}><option value="">${esc(placeholder || 'Выберите')}</option>${options.map(o => {
      const val = typeof o === 'object' ? o.value : o, lab = typeof o === 'object' ? o.label : o;
      return `<option value="${esc(val)}" ${String(val) === String(value) ? 'selected' : ''}>${esc(lab)}</option>`;
    }).join('')}</select>`;
  } else if (area) {
    control = `<textarea ${fieldAttrs} rows="${rows}" placeholder="${esc(placeholder)}" ${maxlength ? `maxlength="${maxlength}"` : ''}>${v}</textarea>`;
  } else {
    control = `<input ${fieldAttrs} type="${type}" value="${v}" placeholder="${esc(placeholder)}" ${required ? 'required' : ''} ${autocomplete ? `autocomplete="${autocomplete}"` : ''} ${max != null ? `max="${max}"` : ''} ${min != null ? `min="${min}"` : ''} ${inputmode ? `inputmode="${inputmode}"` : ''} ${maxlength ? `maxlength="${maxlength}"` : ''} ${disabled ? 'disabled' : ''} ${list ? `list="${list}"` : ''}>`;
  }
  return `<div class="fgroup" data-field="${fieldName}">
    ${title ? `<label for="${id}">${esc(title)}</label>` : ''}
    <div class="inp ${options ? 'sel' : ''} ${area ? 'area' : ''}">${ic ? icon(ic, 18) : ''}${control}${type === 'password' ? `<button type="button" class="end" data-eye aria-label="Показать пароль">${icon('eye-off', 18)}</button>` : ''}</div>
    ${hint ? `<div class="fhint" id="${id}-hint">${esc(hint)}</div>` : ''}<div class="ferr hidden" id="${id}-error" aria-live="polite"></div>
  </div>`;
}
export function chk(name, label, checked = false) {
  return `<label class="check"><input type="checkbox" name="${name}" ${checked ? 'checked' : ''}><span class="box">${icon('check', 14)}</span><span>${label}</span></label>`;
}
export function toggleRow(name, title, desc, checked) {
  return `<label class="row between" style="padding:12px 0;border-bottom:1px solid var(--line);cursor:pointer"><span><b style="font-weight:600">${esc(title)}</b><br><span class="muted small">${esc(desc)}</span></span><span class="switch"><input type="checkbox" name="${name}" ${checked ? 'checked' : ''}><i></i></span></label>`;
}

export function readForm(root) {
  const out = {};
  for (const el of root.querySelectorAll('[name]')) {
    if (el.type === 'checkbox') out[el.name] = el.checked;
    else if (el.type === 'radio') { if (el.checked) out[el.name] = el.value; }
    else out[el.name] = el.value;
  }
  return out;
}
export function clearErrors(root) {
  root.querySelectorAll('.inp.err').forEach(e => e.classList.remove('err'));
  root.querySelectorAll('[aria-invalid="true"]').forEach(e => e.removeAttribute('aria-invalid'));
  root.querySelectorAll('.ferr').forEach(e => { e.classList.add('hidden'); e.textContent = ''; });
}
export function showFieldError(root, field, msg) {
  const g = root.querySelector(`[data-field="${field}"]`);
  if (!g) return false;
  g.querySelector('.inp')?.classList.add('err');
  g.querySelector('input, select, textarea')?.setAttribute('aria-invalid', 'true');
  const e = g.querySelector('.ferr');
  if (e) { e.textContent = msg; e.classList.remove('hidden'); }
  g.scrollIntoView({ block: 'center' });
  return true;
}
export function bindClearOnInput(root) {
  root.addEventListener('input', (e) => {
    const g = e.target.closest('[data-field]');
    if (!g) return;
    g.querySelector('.inp')?.classList.remove('err');
    e.target.removeAttribute('aria-invalid');
    const er = g.querySelector('.ferr'); if (er) { er.classList.add('hidden'); er.textContent = ''; }
  });
}

/** Делегирование: <button data-act="name">; handlers = { name: (el, event) => ... } */
export function actions(root, handlers) {
  root.__acts = { ...(root.__acts || {}), ...handlers }; // повторный вызов дополняет/обновляет обработчики, не дублируя слушатель
  if (root.__actsBound) return;
  root.__actsBound = true;
  root.addEventListener('click', async (e) => {
    const el = e.target.closest('[data-act]');
    if (!el || !root.contains(el)) return;
    const fn = root.__acts[el.dataset.act];
    if (!fn) return;
    if (el.tagName === 'A' && el.getAttribute('href') === '#') e.preventDefault();
    try { await fn(el, e); } catch (err) { if (err?.message) toast(err.message, 'err'); }
  });
}

/** Пауза, чтобы человек увидел отметку до обновления списка. При уменьшенном движении её нет. */
export const pause = ms => (matchMedia('(prefers-reduced-motion: reduce)').matches ? Promise.resolve() : new Promise(done => setTimeout(done, ms)));

export async function withLoading(btn, fn) {
  if (!btn) return fn();
  const old = btn.innerHTML;
  btn.disabled = true; btn.innerHTML = '<span class="spin"></span>';
  try { return await fn(); } finally { btn.disabled = false; btn.innerHTML = old; }
}

// ---- Toast / Modal -----------------------------------------------------------------
export function toast(msg, kind = 'info') {
  const box = document.getElementById('toasts');
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.setAttribute('role', 'status');
  el.innerHTML = `${icon(kind === 'ok' ? 'circle-check' : kind === 'err' ? 'circle-x' : 'info', 20)}<span>${esc(msg)}</span>`;
  box.appendChild(el);
  setTimeout(() => { el.style.transition = '.3s'; el.style.opacity = '0'; setTimeout(() => el.remove(), 300); }, kind === 'err' ? 5000 : 3000);
}

export function keepDialogFocus(event, dialog) {
  if (event.key !== 'Tab') return;
  const focusable = [...dialog.querySelectorAll('a[href], button, input:not([type="hidden"]), select, textarea, [tabindex], [contenteditable="true"]')]
    .filter(el => el.tabIndex >= 0 && !el.matches(':disabled, [inert] *') && el.getClientRects().length && getComputedStyle(el).visibility === 'visible');
  const first = focusable[0];
  const last = focusable.at(-1);
  if (!first) { event.preventDefault(); dialog.focus(); return; }
  const active = document.activeElement;
  if (!focusable.includes(active) || active === (event.shiftKey ? first : last)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
}

export function modal({ title = '', html = '', buttons = [], onMount = null, onClose = null }) {
  const opener = document.activeElement;
  const ov = document.createElement('div');
  ov.className = 'overlay';
  ov.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(title || 'Диалог')}" tabindex="-1">
    <div class="sh-head"><h3>${esc(title)}</h3><button class="iconbtn" data-close aria-label="Закрыть">${icon('x', 18)}</button></div>
    <div class="sh-body">${html}</div>
    ${buttons.length ? `<div class="sh-foot">${buttons.map((b, i) => `<button class="btn ${b.cls || ''}" data-btn="${i}">${b.label}</button>`).join('')}</div>` : ''}
  </div>`;
  document.body.appendChild(ov);
  document.body.style.overflow = 'hidden';
  const dialog = ov.firstElementChild;
  const body = ov.querySelector('.sh-body');
  const close = () => {
    if (!ov.isConnected) return;
    ov.remove();
    if (!document.querySelector('.overlay')) document.body.style.overflow = '';
    document.removeEventListener('keydown', onKey);
    onClose?.();
    if (opener?.isConnected && (document.activeElement === document.body || document.activeElement === opener)) opener.focus({ preventScroll: true });
  };
  const onKey = (event) => {
    if (event.defaultPrevented || [...document.querySelectorAll('.overlay')].at(-1) !== ov) return;
    if (event.key === 'Escape') { event.preventDefault(); close(); }
    else keepDialogFocus(event, dialog);
  };
  document.addEventListener('keydown', onKey);
  ov.addEventListener('mousedown', (e) => { if (e.target === ov) close(); });
  ov.querySelector('[data-close]').addEventListener('click', close);
  buttons.forEach((b, i) => {
    ov.querySelector(`[data-btn="${i}"]`).addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      if (!b.onClick) { close(); return; }
      const old = btn.innerHTML; btn.disabled = true; btn.innerHTML = '<span class="spin"></span>';
      try { const r = await b.onClick({ body, close, btn }); if (r !== false) close(); }
      catch (err) { if (err?.message) toast(err.message, 'err'); }
      finally { if (btn.isConnected) { btn.disabled = false; btn.innerHTML = old; } }
    });
  });
  ov.querySelector('[data-close]').focus({ preventScroll: true });
  onMount?.({ body, close });
  return { el: ov, body, close };
}

export function confirmDialog(message, { okLabel = 'Подтвердить', danger = false, title = 'Подтверждение' } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    modal({
      title, html: `<p>${esc(message)}</p>`,
      buttons: [{ label: 'Отмена', cls: 'ghost' }, { label: okLabel, cls: danger ? 'danger' : 'primary', onClick: () => { finish(true); } }],
      onClose: () => finish(false),
    });
  });
}

// ---- Файлы -------------------------------------------------------------------------------
export async function prepareImage(file, maxDim = 1800, quality = 0.86) {
  if (!file.type.startsWith('image/') || file.type === 'image/gif') return file;
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
    if (scale === 1 && file.size < 2_500_000) return file;
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', quality));
    if (!blob) return file;
    return new File([blob], (file.name || 'image').replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' });
  } catch { return file; }
}

/**
 * Зона загрузки файла. Возвращает объект { el, getFile(), getExisting(), isRemoved() }.
 * Хранит выбранный File до сохранения формы (загрузка на сервер — при сохранении).
 */
export function uploadZone(container, { accept = 'image/*', label = 'Добавить файл', hint = '', existingUrl = null, existingName = '', existingMime = '', image = true, maxMB = 10, onPick = null }) {
  const state = { file: null, removed: false, existing: existingUrl ? { url: existingUrl, name: existingName, mime: existingMime } : null };
  container.innerHTML = `<div class="upload-zone" tabindex="0" role="button"></div><input type="file" accept="${accept}" class="sr" tabindex="-1">`;
  const zone = container.firstElementChild, input = container.querySelector('input');
  let objUrl = null;
  const draw = () => {
    if (objUrl) { URL.revokeObjectURL(objUrl); objUrl = null; }
    const f = state.file;
    const showImg = f ? f.type.startsWith('image/') : state.existing && (state.existing.mime || '').startsWith('image/');
    if (f && showImg) objUrl = URL.createObjectURL(f);
    const src = f ? objUrl : (state.existing && !state.removed ? state.existing.url : null);
    if (src && showImg) {
      zone.innerHTML = `<img src="${esc(src)}" alt=""><button type="button" class="btn sm icon danger rm" data-rm aria-label="Убрать">${icon('x', 16)}</button>`;
    } else if (f || (state.existing && !state.removed)) {
      const nm = f ? f.name : state.existing.name;
      zone.innerHTML = `<div class="filebadge">${icon('file-text', 26)}<span>${esc(nm)}</span></div><button type="button" class="btn sm icon danger rm" data-rm aria-label="Убрать">${icon('x', 16)}</button>`;
    } else {
      zone.innerHTML = `${icon(image ? 'camera' : 'upload', 26)}<b style="font-weight:600;color:var(--text)">${esc(label)}</b>${hint ? `<span class="tiny">${esc(hint)}</span>` : ''}`;
    }
  };
  const pick = async (file) => {
    if (!file) return;
    if (file.size > maxMB * 1024 * 1024 * (file.type.startsWith('image/') ? 3 : 1)) { toast(`Файл слишком большой (макс. ${maxMB} МБ)`, 'err'); return; }
    state.file = file.type.startsWith('image/') ? await prepareImage(file, 1800) : file;
    state.removed = false; draw();
    try { onPick?.(state.file); } catch { /* */ }
  };
  zone.addEventListener('click', (e) => {
    if (e.target.closest('[data-rm]')) { state.file = null; state.removed = true; input.value = ''; draw(); return; }
    input.click();
  });
  zone.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
  input.addEventListener('change', () => pick(input.files[0]));
  ['dragenter', 'dragover'].forEach(ev => zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.add('drag'); }));
  ['dragleave', 'drop'].forEach(ev => zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.remove('drag'); }));
  zone.addEventListener('drop', (e) => pick(e.dataTransfer.files[0]));
  draw();
  return { getFile: () => state.file, isRemoved: () => state.removed, hasExisting: () => !!state.existing && !state.removed, setFile: pick };
}

// ---- Маска телефона / пр. -----------------------------------------------------------------------
export function maskPhone(input) {
  const fmt = () => {
    let d = input.value.replace(/\D/g, '');
    if (d.startsWith('8')) d = '7' + d.slice(1);
    if (!d.startsWith('7')) d = '7' + d;
    d = d.slice(0, 11);
    const p = [d.slice(1, 4), d.slice(4, 7), d.slice(7, 9), d.slice(9, 11)];
    input.value = '+7' + (p[0] ? ' ' + p[0] : '') + (p[1] ? ' ' + p[1] : '') + (p[2] ? ' ' + p[2] : '') + (p[3] ? ' ' + p[3] : '');
  };
  input.addEventListener('input', fmt);
  input.addEventListener('focus', () => { if (!input.value) input.value = '+7 '; });
  input.addEventListener('blur', () => { if (input.value.replace(/\D/g, '').length <= 1) input.value = ''; });
  if (input.value) fmt();
}
export function maskDigits(input, len) {
  input.addEventListener('input', () => { input.value = input.value.replace(/\D/g, '').slice(0, len); });
}

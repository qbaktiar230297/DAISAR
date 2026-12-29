import { get, post, patch, uploadRaw, del } from '../api.js';
import { state, go, loadMeta } from '../state.js';
import { icon, esc, field, chk, toggleRow, readForm, clearErrors, showFieldError, bindClearOnInput, toast, modal, actions, withLoading, ROLE_RU, avatar, progress, fmtDate, uploadZone, maskPhone, confirmDialog, art, scan, empty } from '../ui.js';
import { STORAGES, KEY_TYPES, connect, signCms, NcaError, edsOriginOk, localUrl } from '../nca.js';
import { openPrivacy } from '../components.js';
import { mountPhoneButton } from '../phone.js';
import { uniform, boards } from '../insignia.js';
import { personalFormHTML, bindPersonalForm, validatePersonal, openAwardForm, openDocForm, awardThumb, docRowHTML, changeDocumentSharing, serviceFieldsHTML } from '../components.js';

const ROLES = [
  { id: 'candidate', title: 'Кандидат', icon: 'clipboard-check', desc: 'Подготовка к поступлению и вакансии' },
  { id: 'employee', title: 'Сотрудник', icon: 'briefcase', desc: 'Задачи, подготовка и служебные заявки' },
  { id: 'leader', title: 'Руководитель', icon: 'users', desc: 'Готовность и показатели подразделения' },
  { id: 'veteran', title: 'Пенсионер', icon: 'medal', desc: 'Сообщество, мероприятия и архив наград' },
];

export const getRole = () => sessionStorage.getItem('arlan_role') || 'employee';
const setRole = (r) => sessionStorage.setItem('arlan_role', r);

const DEMO = [
  ['candidate.demo', 'candidate', 'Кандидат'], ['batyrov.me', 'employee', 'Сотрудник'], ['leader.demo', 'leader', 'Руководитель'], ['veteran.demo', 'veteran', 'Пенсионер'],
];


function authMasthead(action = '') {
  return `<header class="as-gate-top">
    <a class="as-brand" href="#/start" aria-label="DAISAR, выбор статуса"><span>DAISAR</span></a>
    ${action}
  </header>`;
}

function authUtilityLink(href, label) {
  return `<a class="as-gate-link" href="${href}">${icon('briefcase', 20)}<span>${label}</span></a>`;
}

// =============================================================================================
// 1. Выбор статуса
// =============================================================================================
export async function start({ root }) {
  root.innerHTML = `<div class="as-gate"><div class="as-gate-in">
    <a class="skip-view" href="#access-main">К содержимому</a>
    ${authMasthead(authUtilityLink('#/vacancies', 'Вакансии'))}
    <main id="access-main" tabindex="-1">
      <section class="as-city" data-living="astana" data-crop-narrow="0.52 0.4" aria-labelledby="access-title">
        <img class="as-hero-scene" src="/img/photo/astana.webp" alt="" width="1920" height="1080" fetchpriority="high"><canvas aria-hidden="true"></canvas>
        <div class="as-city-copy"><h1 id="access-title">Цифровой кабинет МВД РК</h1>
          <p>Задачи, документы, обучение и тренировки по камере в одном месте.</p>
          <div data-entry-phone></div></div>
      </section>
      <section class="as-roles" aria-labelledby="entry-role-title">
        <h2 class="as-h2" id="entry-role-title">Кто вы?</h2>
        <div class="as-role-list">${ROLES.map(role => `<button type="button" class="as-role" data-act="pick" data-id="${role.id}">
          <span class="as-role-text"><strong>${role.title}</strong><small>${role.desc}</small></span>
          ${uniform(role.id)}
        </button>`).join('')}</div>
      </section>
      <section class="as-showcase" data-showcase aria-labelledby="showcase-title">
        ${scan('squat')}<div class="as-showcase-view" role="img" aria-label="Манекен показывает выбранное упражнение"></div>
        <div class="as-showcase-copy"><h2 id="showcase-title">Камера считает повторы и следит за техникой</h2><p>Выберите упражнение и посмотрите, как его выполнять. На тренировке камера считает только полные повторы. Видео остаётся на вашем устройстве.</p>
          <div class="as-showcase-list" role="group" aria-label="Упражнения">${[['squats', 'Приседания'], ['pushups', 'Отжимания'], ['pullups', 'Подтягивания'], ['dips', 'Брусья'], ['situp', 'Пресс'], ['plank', 'Планка']].map(([id, title], index) => `<button type="button" data-demo="${id}" aria-pressed="${!index}">${title}</button>`).join('')}</div></div>
        <p class="as-demo-angle" aria-hidden="true"></p></section>
      <section class="as-gate-tiles" aria-label="Что внутри">
        <div class="as-photo"><div><h3>Учёба рядом</h3><p>Курсы, тесты и библиотека законов с подсказками.</p></div>${art('course')}</div>
        <div class="as-photo"><div><h3>Документы под рукой</h3><p>Справки, рапорты и сроки в одном календаре.</p></div>${art('certificate')}</div>
      </section>
    </main>
  </div></div>`;
  actions(root, { pick: (element) => {
    setRole(element.dataset.id);
    go('#/login');
  } });
  root.querySelector('.skip-view').addEventListener('click', (event) => {
    event.preventDefault();
    root.querySelector('#access-main').focus();
  });
  mountPhoneButton(root.querySelector('[data-entry-phone]'), 'btn ghost sm');
}

// =============================================================================================
// 2. Вход
// =============================================================================================
// ---- Вход через ЭЦП (NCALayer) ----------------------------------------------------------------------------------
async function openEds({ remember }) {
  let enabled = false;
  try { enabled = (await get('/api/auth/eds/status')).enabled; } catch { /* */ }
  if (!enabled) {
    modal({ title: 'Вход через ЭЦП', html: `<div class="alert info">${icon('info', 18)}<span>На сервере не настроены корневые сертификаты НУЦ РК. Администратор должен положить их в папку <code>certs/nuc</code> (см. README).</span></div><p class="mt12 muted">Пока используйте вход по логину, e-mail или ИИН и паролю.</p>`, buttons: [{ label: 'Понятно', cls: 'primary' }] });
    return;
  }
  if (!edsOriginOk()) {
    // страница открыта по сетевому адресу по http — браузер заблокирует доступ к NCALayer на 127.0.0.1
    modal({
      title: 'Вход через ЭЦП',
      html: `<div class="alert info">${icon('info', 18)}<span>Сайт открыт по адресу <b>${esc(location.host)}</b>. С такого адреса браузер не пускает страницу к программе NCALayer на вашем компьютере.</span></div>
        <p class="mt12">Если сервер работает <b>на этом компьютере</b>, откройте сайт через localhost — вход через ЭЦП заработает.</p>
        <p class="muted small mt8">Для входа с других компьютеров сайт нужно открыть по HTTPS (см. README, раздел HTTPS).</p>`,
      buttons: [{ label: 'Отмена', cls: 'ghost' }, { label: `${icon('external-link', 16)} Открыть через localhost`, cls: 'primary', onClick: () => { location.href = localUrl('#/login'); } }],
    });
    return;
  }
  modal({
    title: 'Вход через ЭЦП',
    html: `<div class="alert info mb12">${icon('shield-check', 18)}<span>Нужна запущенная программа NCALayer и RSA-ключ НУЦ РК. Пароль от ключа вводится только в NCALayer и на сервер не передаётся.</span></div>
      <form class="form" novalidate>${field({ name: 'storage', label: 'Где хранится ключ', options: STORAGES.map(([value, label]) => ({ value, label })), value: 'PKCS12' })}
      ${field({ name: 'keyType', label: 'Тип ключа', options: KEY_TYPES.map(([value, label]) => ({ value, label })), value: 'AUTHENTICATION' })}
      <div class="alert err hidden" data-err role="alert"></div></form>`,
    buttons: [{ label: 'Отмена', cls: 'ghost' }, { label: `${icon('key-round', 16)} Подписать и войти`, cls: 'primary', onClick: async ({ body }) => {
      const v = readForm(body), err = body.querySelector('[data-err]');
      err.classList.add('hidden');
      let ws;
      try {
        ws = await connect();
        const ch = await post('/api/auth/eds/challenge');
        toast('Выберите ключ и введите пароль в окне NCALayer', 'info');
        const signature = await signCms(ws, ch.data, { storage: v.storage, keyType: v.keyType });
        const r = await post('/api/auth/eds/login', { id: ch.id, signature, remember, role: getRole() });
        if (r.registered) {
          state.me = r.user; toast('Вход выполнен', 'ok');
          go(r.user.onboarded ? '#/' : '#/register'); return;
        }
        // ИИН подтверждён подписью, но аккаунта нет — продолжаем регистрацию с предзаполненными данными
        sessionStorage.setItem('arlan_wiz', JSON.stringify({ role: getRole(), data: { ...r.identity } }));
        sessionStorage.setItem('arlan_eds_ticket', r.ticket);
        toast('ИИН подтверждён ЭЦП. Завершите регистрацию.', 'ok'); go('#/register');
      } catch (e) {
        if (e instanceof NcaError && e.code === 'cancelled') return false;
        err.innerHTML = `${icon('circle-x', 18)}<span>${esc(e.message)}</span>`; err.classList.remove('hidden');
        return false;
      } finally { try { ws?.close(); } catch { /* */ } }
    } }],
  });
}

export async function login({ root }) {
  const role = getRole();
  root.innerHTML = `<div class="as-gate as-gate-login"><div class="as-gate-in">
    ${authMasthead(authUtilityLink('#/vacancies', 'Вакансии'))}
    <main class="as-login">
      <aside class="as-login-art" aria-hidden="true">${art({ candidate: 'course', leader: 'megaphone', veteran: 'medal' }[role] ?? 'certificate')}</aside>
      <section class="as-login-panel access-auth-panel" aria-labelledby="access-login-title">
        <div class="access-login-role"><span>Статус <strong data-current-role>${ROLE_RU[role]}</strong></span><a href="#/start">Изменить</a></div>
        <h1 id="access-login-title">Вход в DAISAR</h1>
        <form class="form" id="lf" novalidate autocomplete="on">
          <div class="alert err hidden" data-err role="alert"></div>
          <div class="fgroup" data-field="login"><div class="inp lbl-in"><span class="stack"><label for="access-login-field">Логин, e-mail или ИИН</label><input id="access-login-field" name="login" autocomplete="username" autocapitalize="none" spellcheck="false" required></span></div><div class="ferr hidden"></div></div>
          <div class="fgroup" data-field="password"><div class="inp lbl-in"><span class="stack"><label for="access-password">Пароль</label><input id="access-password" name="password" type="password" autocomplete="current-password" required></span><button type="button" class="end" data-act="eye" aria-label="Показать пароль">${icon('eye-off', 20)}</button></div><div class="ferr hidden"></div></div>
          <div class="access-form-options">${chk('remember', 'Запомнить меня', true)}<a href="#/forgot" class="linkbtn">Забыли пароль?</a></div>
          <button class="btn primary block" type="submit">Войти</button>
          <button type="button" class="btn block" data-act="eds">${icon('key-round', 18)} Войти через ЭЦП</button>
        </form>
        <div class="access-form-links"><a href="#/register">Создать аккаунт</a><span data-login-phone></span></div>
        ${state.config.demo ? `<div class="demo-box"><strong>Демо-доступ</strong><small>Пароль для всех: <code>Arlan2026</code></small>
          <div class="chips">${DEMO.map(([l, r, t]) => `<button type="button" data-act="demo" data-login="${l}" data-role="${r}">${t}</button>`).join('')}</div></div>` : ''}
      </section>
    </main>
  </div></div>`;
  mountPhoneButton(root.querySelector('[data-login-phone]'), 'btn ghost sm');
  const form = root.querySelector('#lf');
  bindClearOnInput(form);
  const errBox = root.querySelector('[data-err]');
  const showErr = (m) => { errBox.innerHTML = `${icon('circle-x', 18)}<span>${esc(m)}</span>`; errBox.classList.remove('hidden'); };
  actions(root, {
    eye: (el) => {
      const i = form.password; const show = i.type === 'password';
      i.type = show ? 'text' : 'password';
      el.innerHTML = icon(show ? 'eye' : 'eye-off', 20);
      el.setAttribute('aria-label', show ? 'Скрыть пароль' : 'Показать пароль');
    },
    eds: () => openEds({ remember: form.remember.checked }),
    demo: (el) => {
      setRole(el.dataset.role);
      form.login.value = el.dataset.login; form.password.value = 'Arlan2026';
      root.querySelector('[data-current-role]').textContent = ROLE_RU[el.dataset.role];
      errBox.classList.add('hidden');
    },
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearErrors(form); errBox.classList.add('hidden');
    const v = readForm(form);
    if (!v.login.trim()) return showFieldError(form, 'login', 'Введите логин');
    if (!v.password) return showFieldError(form, 'password', 'Введите пароль');
    const btn = form.querySelector('button[type=submit]');
    await withLoading(btn, async () => {
      try {
        const r = await post('/api/auth/login', { login: v.login.trim(), password: v.password, remember: v.remember, role: getRole() });
        if (r.two_factor) secondStep(root, r.ticket); else entered(r.user);
      } catch (err) { showErr(err.message); }
    });
  });
}

function entered(user) {
  state.me = user; toast('Вход выполнен', 'ok');
  const ret = sessionStorage.getItem('arlan_return'); sessionStorage.removeItem('arlan_return');
  go(user.onboarded ? (ret && ret !== '/' ? '#' + ret : '#/') : '#/register');
}

/** Второй шаг: код из приложения. Пропуск живёт пять минут. */
function secondStep(root, ticket) {
  const panel = root.querySelector('.as-login-panel');
  panel.innerHTML = `<h1>Код из приложения</h1><p class="lead">Откройте приложение для кодов на телефоне и введите шесть цифр. Нет телефона? Подойдёт резервный код.</p>
    <form class="form" novalidate>${field({ name: 'code', label: 'Код', autocomplete: 'one-time-code', maxlength: 14, required: true })}<div class="alert err hidden" role="alert" data-code-error></div>
      <button class="btn primary block" type="submit">Войти</button><button class="btn ghost block" type="button" data-again>Войти под другим именем</button></form>`;
  const form = panel.querySelector('form'), input = form.elements.code, error = form.querySelector('[data-code-error]'); input.focus();
  const send = () => withLoading(form.querySelector('[type=submit]'), async () => { try { const r = await post('/api/auth/2fa', { ticket, code: input.value }); entered(r.user); } catch (err) { error.textContent = err.message; error.classList.remove('hidden'); input.select(); } });
  form.addEventListener('submit', event => { event.preventDefault(); if (input.value.trim()) send(); });
  input.addEventListener('input', () => { error.classList.add('hidden'); if (/^\d{6}$/.test(input.value.trim())) send(); });
  form.querySelector('[data-again]').addEventListener('click', () => location.reload());
}

// =============================================================================================
// 3. Восстановление пароля
// =============================================================================================
export async function forgot({ root }) {
  let step = 1, ident = '';
  const draw = (msg = '', demoCode = '') => {
    root.innerHTML = `<div class="as-gate as-gate-login"><div class="as-gate-in">
      ${authMasthead()}
      <main class="as-login">
      <aside class="as-login-art" aria-hidden="true">${art('patrol')}</aside>
      <section class="as-login-panel access-auth-panel">
      <a class="access-back" href="#/login">${icon('arrow-left', 18)} Вернуться ко входу</a>
      <h1>Восстановление пароля</h1>
      <p class="lead">${step === 1 ? 'Введите логин или e-mail — мы отправим код подтверждения' : 'Введите код и придумайте новый пароль'}</p>
      <form class="form" novalidate>
        <div class="alert err hidden" data-err></div>
        ${msg ? `<div class="alert info">${icon('info', 18)}<span>${esc(msg)}${demoCode ? `<br>Код: <b style="font-size:20px;letter-spacing:.2em">${esc(demoCode)}</b>` : ''}</span></div>` : ''}
        ${step === 1
          ? field({ name: 'login', label: 'Логин или e-mail', icon: 'user', required: true, value: ident })
          : `${field({ name: 'code', label: 'Код из 6 цифр', icon: 'key-round', inputmode: 'numeric', maxlength: 6 })}${field({ name: 'password', label: 'Новый пароль', icon: 'lock', type: 'password', hint: 'Не менее 8 символов, заглавная и строчная буквы, цифра' })}`}
        <button class="btn primary block" type="submit">${step === 1 ? 'Получить код' : 'Сменить пароль'}</button>
      </form></section></main></div></div>`;
    const form = root.querySelector('form');
    bindClearOnInput(form);
    const errBox = form.querySelector('[data-err]');
    form.addEventListener('submit', async (e) => {
      e.preventDefault(); clearErrors(form); errBox.classList.add('hidden');
      const v = readForm(form);
      await withLoading(form.querySelector('button[type=submit]'), async () => {
        try {
          if (step === 1) {
            if (!v.login.trim()) return showFieldError(form, 'login', 'Введите логин или e-mail');
            ident = v.login.trim();
            const r = await post('/api/auth/forgot', { login: ident });
            step = 2; draw(r.message, r.demo_code);
          } else {
            await post('/api/auth/reset', { login: ident, code: v.code.trim(), password: v.password });
            toast('Пароль изменён. Войдите с новым паролем.', 'ok'); go('#/login');
          }
        } catch (err) { if (!(err.field && showFieldError(form, err.field, err.message))) { errBox.textContent = err.message; errBox.classList.remove('hidden'); } }
      });
    });
  };
  draw();
}

// =============================================================================================
// 4. Регистрация — мастер из 7 шагов
// =============================================================================================
const STEPS = 7;
const SHARE = { role: null, data: {}, avatar: null };
const loadDraft = () => { try { Object.assign(SHARE, JSON.parse(sessionStorage.getItem('arlan_wiz') || '{}')); } catch { /* */ } };
const saveDraft = () => sessionStorage.setItem('arlan_wiz', JSON.stringify({ role: SHARE.role, data: SHARE.data }));

export async function register({ root }) {
  const meta = await loadMeta();
  loadDraft();
  const logged = !!state.me;
  SHARE.role = logged ? state.me.role : (SHARE.role || getRole());
  let step = logged ? Math.max(4, state.me.onboarding_step || 4) : 1;
  let departments = [], strict = false;
  try { const dd = await get('/api/departments'); departments = dd.departments; strict = dd.strict; } catch { /* */ }

  const dots = () => `<div class="dots">${Array.from({ length: STEPS }, (_, i) => `<i class="${i + 1 < step ? 'done' : ''} ${i + 1 === step ? 'on' : ''}"></i>`).join('')}</div>`;
  const shell = (title, sub, inner, { right = '', back = true } = {}) => {
    const stageNames = ['Личные данные', 'Служба', 'Аккаунт', 'Документы', 'Награды', 'Приватность', 'Завершение'];
    root.innerHTML = `<div class="as-gate as-gate-login"><div class="as-gate-in">
    ${authMasthead()}
    <main class="as-login as-register"><aside class="access-register-side">
      ${uniform(SHARE.role, 'as-register-art')}
      <h2>Регистрация</h2>
      <p>${ROLE_RU[SHARE.role]}</p>
      <ol class="access-step-list">${stageNames.map((label, i) => `<li ${i + 1 === step ? 'aria-current="step"' : ''} class="${i + 1 < step ? 'is-done' : ''}"><span>${i + 1 < step ? icon('check', 14) : i + 1}</span>${label}</li>`).join('')}</ol>
    </aside><div class="as-login-panel access-auth-panel access-register-form">
      <div class="wiz-head">${back && (step > 1 && !(state.me && step === 4)) ? `<button class="iconbtn" data-act="back" aria-label="Назад">${icon('arrow-left', 20)}</button>` : step === 1 ? `<a class="iconbtn" href="#/login" aria-label="Назад">${icon('arrow-left', 20)}</a>` : '<span style="width:42px"></span>'}${dots()}<span class="tiny muted nowrap">${step}/${STEPS}</span></div>
      <div class="wiz-title"><div><h1>${title}</h1><p>${sub}</p></div>${right}</div>
      ${inner}</div></main></div></div>`;
  };

  const saveStep = (n, done = false) => patch('/api/me/onboarding', { step: n, done }).then(() => { if (state.me) { state.me.onboarding_step = n; if (done) state.me.onboarded = true; } });

  // ---------- Шаг 1: первичные данные ----------
  const step1 = () => {
    const d = SHARE.data;
    shell('Первичные данные', 'Заполните основную информацию', `
      <form class="form" id="wf" novalidate>${personalFormHTML(d, meta, { lockIin: !!sessionStorage.getItem('arlan_eds_ticket') })}
        <div class="wiz-foot"><button class="btn primary block" type="submit">Продолжить</button></div>
      </form>`, {
      right: `<div class="avatar-pick"><span class="avatar" data-act="avatar" id="avprev">${SHARE.avatar ? `<img src="${esc(URL.createObjectURL(SHARE.avatar))}" alt="">` : icon('user-round', 40)}</span><span class="cam" data-act="avatar">${icon('camera', 15)}</span><input type="file" accept="image/*" class="sr" id="avfile" tabindex="-1"></div>`,
    });
    const form = root.querySelector('#wf');
    bindPersonalForm(form);
    const file = root.querySelector('#avfile');
    file.addEventListener('change', async () => {
      const f = file.files[0]; if (!f) return;
      const { prepareImage } = await import('../ui.js');
      SHARE.avatar = await prepareImage(f, 800);
      root.querySelector('#avprev').innerHTML = `<img src="${URL.createObjectURL(SHARE.avatar)}" alt="">`;
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const v = validatePersonal(form);
      if (!v) { toast('Проверьте выделенные поля', 'err'); return; }
      SHARE.data = { ...SHARE.data, ...v }; saveDraft(); step = 2; render();
    });
  };

  // ---------- Шаг 2: служба ----------
  const step2 = () => {
    const d = SHARE.data, role = SHARE.role;
    const body = serviceFieldsHTML(role, d, meta, departments, { strict });
    shell('Служба', role === 'candidate' ? 'Расскажите о планах на службу' : role === 'veteran' ? 'Информация о вашей службе' : 'Место службы и звание', `
      <form class="form" id="wf" novalidate>${body}
        <div class="wiz-foot"><button class="btn primary block" type="submit">Продолжить</button></div></form>`);
    const form = root.querySelector('#wf'); bindClearOnInput(form);
    form.addEventListener('submit', (e) => {
      e.preventDefault(); clearErrors(form);
      const v = readForm(form);
      if ((role === 'employee' || role === 'leader') && !v.department.trim()) return showFieldError(form, 'department', 'Укажите подразделение');
      SHARE.data = { ...SHARE.data, ...v }; saveDraft(); step = 3; render();
    });
  };

  // ---------- Шаг 3: аккаунт ----------
  const strength = (p) => {
    let s = 0; if (p.length >= 8) s++; if (/[a-zа-яё]/.test(p) && /[A-ZА-ЯЁ]/.test(p)) s++; if (/\d/.test(p)) s++; if (/[^\w]/.test(p) || p.length >= 12) s++;
    return s;
  };
  const step3 = () => {
    const d = SHARE.data;
    const suggested = d.login || ((d.last_name || '') && (d.first_name || '') ? `${d.last_name}.${d.first_name[0]}`.toLowerCase().replace(/[^a-z0-9._-]/g, '') : '');
    shell('Создание аккаунта', `Статус: ${ROLE_RU[SHARE.role]}`, `
      <form class="form" id="wf" novalidate autocomplete="on">
        <div class="alert err hidden" data-err></div>
        ${field({ name: 'login', label: 'Логин', icon: 'user', value: suggested, autocomplete: 'username', hint: 'Латиница, цифры, точка, дефис, подчёркивание (3–32 символа)', required: true })}
        ${field({ name: 'password', label: 'Пароль', icon: 'lock', type: 'password', autocomplete: 'new-password', required: true })}
        <div class="row gap6" aria-hidden="true" id="meter">${[0, 1, 2, 3].map(() => '<div class="progress grow" style="height:5px"><i style="width:0"></i></div>').join('')}</div>
        <div class="fhint" id="meterlbl">Не менее 8 символов, заглавная и строчная буквы, цифра</div>
        ${field({ name: 'password2', label: 'Повторите пароль', icon: 'lock', type: 'password', autocomplete: 'new-password', required: true })}
        <label class="check" data-field="agree"><input type="checkbox" name="agree"><span class="box">${icon('check', 14)}</span><span>Даю согласие на обработку персональных данных (<a href="#" data-act="privacy">политика</a>)</span></label><div class="ferr hidden" data-for="agree"></div>
        <div class="wiz-foot"><button class="btn primary block" type="submit">Создать аккаунт</button></div>
      </form>`);
    const form = root.querySelector('#wf'); bindClearOnInput(form);
    const errBox = form.querySelector('[data-err]');
    form.password.addEventListener('input', () => {
      const s = strength(form.password.value);
      root.querySelectorAll('#meter .progress').forEach((b, i) => { const bar = b.firstElementChild; bar.style.width = i < s ? '100%' : '0'; bar.style.background = ['var(--alert)', 'var(--sun-deep)', 'var(--sky)', '#17b07a'][Math.max(0, s - 1)]; });
      root.querySelector('#meterlbl').textContent = ['Слишком простой', 'Слабый', 'Средний', 'Хороший', 'Надёжный'][s];
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault(); clearErrors(form); errBox.classList.add('hidden');
      const v = readForm(form);
      if (!/^[a-z0-9._-]{3,32}$/i.test(v.login)) return showFieldError(form, 'login', 'Логин: 3–32 символа, латиница, цифры, . _ -');
      if (v.password.length < 8 || !/[a-zа-яё]/.test(v.password) || !/[A-ZА-ЯЁ]/.test(v.password) || !/\d/.test(v.password)) return showFieldError(form, 'password', 'Не менее 8 символов, заглавная и строчная буквы, цифра');
      if (v.password !== v.password2) return showFieldError(form, 'password2', 'Пароли не совпадают');
      if (!v.agree) { const er = form.querySelector('[data-for=agree]'); er.textContent = 'Необходимо согласие'; er.classList.remove('hidden'); return; }
      const d = SHARE.data;
      const { login, email, phone, iin, rank, position, department, ...profile } = d;
      const edsTicket = sessionStorage.getItem('arlan_eds_ticket');
      const payload = { ...(edsTicket ? { eds_ticket: edsTicket } : {}), role: SHARE.role, login: v.login, password: v.password, email, phone, iin, rank: rank || '', position: position || '', department: department || '', profile };
      await withLoading(form.querySelector('button[type=submit]'), async () => {
        try {
          const r = await post('/api/auth/register', payload);
          state.me = r.user;
          if (SHARE.avatar) {
            try { const f = await uploadRaw(SHARE.avatar, 'avatar'); const a = await post('/api/me/avatar', { file_id: f.id }); state.me.avatar_url = a.avatar_url; } catch { toast('Фото не загрузилось — добавьте его позже в профиле', 'err'); }
          }
          sessionStorage.removeItem('arlan_wiz'); sessionStorage.removeItem('arlan_eds_ticket'); SHARE.data = {}; SHARE.avatar = null;
          await saveStep(4);
          toast('Аккаунт создан', 'ok');
          step = 4; render();
        } catch (err) {
          if (err.field === 'login' || err.field === 'password') showFieldError(form, err.field, err.message);
          else if (['email', 'iin', 'phone', 'last_name', 'first_name'].includes(err.field)) { toast(err.message, 'err'); step = 1; render(); setTimeout(() => showFieldError(root, err.field, err.message), 50); }
          else { errBox.textContent = err.message; errBox.classList.remove('hidden'); }
        }
      });
    });
  };

  // ---------- Шаг 4: документы ----------
  let reviewPending = false;
  const step4 = async () => {
    const { documents: docs, review_pending } = await get('/api/documents');
    reviewPending = review_pending;
    shell('Документы', reviewPending ? 'Добавьте подтверждающий документ и передайте его кадровой службе' : 'Загруженные сканы видны только вам', `
      <div class="card">${docs.length ? docs.map(d => docRowHTML(d, reviewPending)).join('') : empty('file-plus', 'Документов пока нет')}</div>
      <button class="btn block mt12" data-act="add-doc">${icon('plus', 18)} Добавить документ</button>
      <div class="wiz-foot row"><button class="btn ghost grow" data-act="next">Пропустить</button><button class="btn primary grow" data-act="next">Продолжить</button></div>`);
  };
  // ---------- Шаг 5: награды ----------
  const step5 = async () => {
    const awards = (await get('/api/awards')).awards;
    shell('Награды и достижения', 'Медали, призы, знаки отличия, аттестаты', `
      ${awards.length ? `<div class="awards-grid">${awards.map(a => `<div class="card award-card" style="cursor:default">${awardThumb(a)}<div class="body"><span class="ttl">${esc(a.title)}</span><span class="muted tiny">${a.date ? fmtDate(a.date) : ''}</span></div></div>`).join('')}</div>` : `<div class="card empty">${icon('medal', 36)}<div>Наград пока нет. Добавьте медаль, приз или аттестат с фото и сканом документа.</div></div>`}
      <button class="btn block mt12" data-act="add-award">${icon('plus', 18)} Добавить награду</button>
      <div class="wiz-foot row"><button class="btn ghost grow" data-act="next">Пропустить</button><button class="btn primary grow" data-act="next">Продолжить</button></div>`);
  };
  // ---------- Шаг 6: приватность ----------
  const step6 = () => {
    const v = state.me.visibility;
    shell('Приватность', 'Выберите, что смогут видеть другие пользователи', `
      <form class="card" id="wf">${toggleRow('awards', 'Награды и достижения', 'Карточки медалей, знаков отличия и других наград с фото', v.awards)}
        ${toggleRow('award_scans', 'Сканы к наградам', 'Доступны другим пользователям, когда открыты награды', v.award_scans)}
        ${toggleRow('education', 'Образование и карьера', 'Специальность, квалификация, опыт', v.education)}
        ${toggleRow('skills', 'Профессиональные показатели', 'Спорт, тесты, стрельба, собеседование', v.skills)}
        ${toggleRow('service', 'Данные о службе', 'Подразделение, дата начала службы', v.service)}
        ${toggleRow('contacts', 'Контакты', 'Телефон и e-mail', v.contacts)}
        ${toggleRow('biometrics', 'Биометрия', 'Рост, вес, группа крови, разряд', v.biometrics)}
        ${toggleRow('medical', 'Медицина', 'Заключение ВВК и данные о здоровье', v.medical)}
      </form>
      <p class="muted small mt8">Это можно изменить в любой момент в разделе «Настройки».</p>
      <div class="wiz-foot"><button class="btn primary block" data-act="save-priv">Продолжить</button></div>`);
  };
  // ---------- Шаг 7: готово ----------
  const step7 = async () => {
    const r = await get(`/api/users/${state.me.id}`);
    const pct = r.completeness;
    shell('Регистрация завершена', 'Профиль создан', `
      <div class="card center" style="padding:26px 16px">
        ${boards(state.me.rank, { kind: 'parade' }) || uniform(state.me.role, 'as-done-art')}
        <h2>${esc(state.me.full_name)}</h2><p class="muted mt8">${ROLE_RU[state.me.role]}</p>
        ${['employee', 'leader'].includes(state.me.role) ? `<div class="alert info mt12" style="text-align:left">${icon('shield-check', 18)}<span>Статус «${ROLE_RU[state.me.role]}» подтверждает кадровая служба. До подтверждения служебные сервисы${state.me.role === 'leader' ? ' и аналитика подразделения' : ''} недоступны. Вы получите уведомление о решении.</span></div>` : ''}
        <div class="mt16 left" style="text-align:left"><div class="row between small muted mb8"><span>Заполненность профиля</span><b style="color:var(--text)">${pct}%</b></div>${progress(pct, pct >= 80 ? 'green' : '', true)}</div>
        <p class="muted small mt12">Добавить недостающие данные можно в разделе «Профиль → Редактировать».</p>
      </div>
      <div class="wiz-foot"><button class="btn primary block" data-act="finish">Перейти в кабинет</button></div>`, { back: true });
  };

  const handlers = {
    back: async () => { if (step > 1) { step--; render(); } },
    privacy: (el, e) => { e.preventDefault(); e.stopPropagation(); openPrivacy(); },
    avatar: () => root.querySelector('#avfile')?.click(),
    next: async () => { await saveStep(step + 1); step++; render(); },
    'add-doc': () => openDocForm({ onSaved: render, reviewPending }),
    'share-doc': (b) => changeDocumentSharing(b, render),
    'add-award': () => openAwardForm({ onSaved: render }),
    'del-doc': async (el) => { await del(`/api/documents/${el.dataset.id}`); render(); },
    'save-priv': async (el) => {
      await withLoading(el, async () => {
        const v = readForm(root.querySelector('#wf'));
        const r = await patch('/api/me/visibility', v); state.me.visibility = r.visibility;
        await saveStep(7); step = 7; render();
      });
    },
    finish: async (el) => { await withLoading(el, async () => { await saveStep(7, true); toast('Регистрация завершена', 'ok'); go('#/'); }); },
  };
  actions(root, handlers);

  const render = async () => {
    window.scrollTo(0, 0);
    if (step === 1) return step1();
    if (step === 2) return step2();
    if (step === 3) return step3();
    if (!state.me) { step = 1; return step1(); }
    if (step === 4) return step4();
    if (step === 5) return step5();
    if (step === 6) return step6();
    return step7();
  };
  render();
}

// =============================================================================================
// Первичная настройка: создание первого администратора на пустой базе
// =============================================================================================
export async function setup({ root }) {
  const source = state.config.setup_code_source;
  const codeHint = source === 'private-file'
    ? 'Код хранится в файле setup-code.txt в приватной папке данных. На хостинге откройте его через файловый менеджер панели управления.'
    : source === 'configured'
      ? 'Используйте код первичной настройки, заданный владельцем сервера.'
      : 'Код настройки напечатан в консоли сервера при запуске.';
  root.innerHTML = `<div class="as-gate as-gate-login"><div class="as-gate-in">
    ${authMasthead()}
    <main class="as-login"><aside class="as-login-art" aria-hidden="true">${art('duty')}</aside><section class="as-login-panel access-auth-panel">
    <h1>Первичная настройка</h1><p class="lead">Создайте аккаунт администратора (кадровой службы). ${codeHint}</p>
    <form class="form" id="sf" novalidate>
      <div class="alert err hidden" data-err role="alert"></div>
      ${field({ name: 'code', label: 'Код настройки', icon: 'key-round', autocomplete: 'off', required: true })}
      <div class="grid2">${field({ name: 'last_name', label: 'Фамилия', required: true })}${field({ name: 'first_name', label: 'Имя', required: true })}</div>
      ${field({ name: 'middle_name', label: 'Отчество' })}
      ${field({ name: 'department', label: 'Организация / подразделение', icon: 'building-2', placeholder: 'Например: Департамент кадровой работы', hint: 'Будет создано как первое подразделение' })}
      ${field({ name: 'login', label: 'Логин', icon: 'user', autocomplete: 'username', required: true })}
      ${field({ name: 'email', label: 'E-mail', icon: 'mail', type: 'email', autocomplete: 'email', required: true })}
      ${field({ name: 'password', label: 'Пароль', icon: 'lock', type: 'password', autocomplete: 'new-password', hint: 'Не менее 8 символов, заглавная и строчная буквы, цифра', required: true })}
      <button class="btn primary block" type="submit">Создать администратора</button>
    </form></section></main></div></div>`;
  const form = root.querySelector('#sf');
  bindClearOnInput(form);
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); clearErrors(form);
    const v = readForm(form);
    await withLoading(form.querySelector('button[type=submit]'), async () => {
      try {
        const r = await post('/api/setup', v);
        state.config.setup_required = false; state.me = r.user;
        toast('Система настроена. Добавьте подразделения и нормативы.', 'ok'); go('#/admin');
      } catch (err) {
        if (!(err.field && showFieldError(form, err.field, err.message))) { const b = form.querySelector('[data-err]'); b.textContent = err.message; b.classList.remove('hidden'); }
      }
    });
  });
}

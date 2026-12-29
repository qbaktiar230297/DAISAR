import { get, post, patch, del, uploadRaw } from '../api.js';
import { state, go, loadMeta } from '../state.js';
import { icon, esc, avatar, progress, field, readForm, clearErrors, showFieldError, bindClearOnInput, toast, modal, confirmDialog, actions, withLoading, empty, pageHeader, prepareImage, fmtDate, timeAgo, today, ROLE_RU, AWARD_RU, AWARD_ONE, skeleton, art, glyph } from '../ui.js';
import {
  personalFormHTML, bindPersonalForm, validatePersonal, serviceFieldsHTML, openAwardForm, openAwardViewer, awardThumb,
} from '../components.js';
import { refreshShellUser } from '../app.js';
import { awardArt } from '../fx.js';
import { LAW, board, boards, nextRank, patchImg, patchOf, rankOf, rankTerm, termText } from '../insignia.js';
import { mountDocs } from './activity.js';
import { mountNpa, mountCourses } from './prep.js';

const RAIL = [
  ['npa', 'НПА', 'law'], ['plan', 'План', 'tasks'], ['notes', 'Заметки', 'test'],
  ['courses', 'Курсы', 'course'], ['favs', 'Избранное', 'star'], ['docs', 'Документы', 'folder'],
];
const PANEL_TITLE = { npa: 'Нормативные правовые акты', plan: 'Личный план', notes: 'Заметки', courses: 'Курсы', favs: 'Избранное', docs: 'Документы' };
const iso = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const decimal = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

const lockedCard = (what, mine) => `<div class="card locked">${icon('lock', 30)}<div>${mine ? `Раздел «${what}» скрыт от других пользователей` : `Пользователь скрыл раздел «${what}»`}</div></div>`;

// =====================================================================================
// Профиль: мой / чужой
// =====================================================================================
export const renderMe = (ctx) => drawProfile(ctx, state.me.id, ctx.params.panel || null);
export async function renderOther(ctx) {
  const id = Number(ctx.params.id);
  if (id === state.me.id && !ctx.query.preview) return go('#/profile');
  return drawProfile(ctx, id, null, { preview: id === state.me.id });
}

async function drawProfile(ctx, id, panel, { preview = false } = {}) {
  const { root } = ctx;
  const isMe = id === state.me.id && !preview;
  if (panel && !PANEL_TITLE[panel]) return go('#/profile');
  const data = await get(`/api/users/${id}${preview ? '?public=1' : ''}`);
  if (!ctx.alive()) return;
  const u = data.user;
  if (isMe) { state.me = { ...state.me, ...u }; }

  const tabs = [['education', 'Образование'], ['medical', 'Медицина'], ['biometrics', 'Биометрия']];
  const savedTab = sessionStorage.getItem('arlan_proftab');
  let tab = tabs.some(([key]) => key === savedTab) ? savedTab : 'education';

  const rail = isMe ? `<nav class="as-quick" aria-label="Разделы профиля">${RAIL.map(([k, l, picture]) => `<a href="#/profile/${k}" ${panel === k ? 'aria-current="page"' : ''}>${glyph(picture)}<span>${l}</span></a>`).join('')}</nav>` : '';

  const verified = ['employee', 'leader'].includes(u.role) ? `<span class="${u.verified ? 'is-ok' : 'is-wait'}">${icon(u.verified ? 'badge-check' : 'clock', 16)} ${u.verified ? 'Статус подтверждён' : 'Статус не подтверждён'}</span>` : '';
  const hero = `<div class="as-id">
    <div class="as-id-photo">${u.avatar_url ? `<img src="${esc(u.avatar_url)}" alt="">` : avatar(u, 'xl')}${isMe ? `<button class="iconbtn" data-act="avatar" aria-label="Сменить фото">${icon('camera', 20)}</button><input type="file" accept="image/*" class="sr" id="avf" aria-label="Выбрать фото профиля" tabindex="-1">` : ''}</div>
    <div class="as-id-text"><h1>${esc(u.full_name)}</h1>
      <p><strong>${esc(u.rank || ROLE_RU[u.role])}</strong>${u.position ? `, ${esc(u.position.charAt(0).toLowerCase() + u.position.slice(1))}` : ''}</p>
      ${u.department ? `<p>${esc(u.department)}</p>` : ''}<div class="as-id-tags"><span>${ROLE_RU[u.role]}</span>${verified}</div></div>${rankOf(u.rank) ? `<a class="as-id-rank" href="#/insignia/${rankOf(u.rank).id}" aria-label="${esc(u.rank)}: погоны и знаки различия">${boards(u.rank, { kind: 'parade' })}</a>` : ''}`;

  const visIcon = (k) => (isMe && !u.visibility[k] ? ` ${icon('lock', 11)}` : '');
  const segHTML = () => `<div class="seg mt12 profile-detail-tabs" role="tablist" aria-label="Сведения профиля">${tabs.map(([k, l]) => `<button type="button" role="tab" id="profile-tab-${k}" aria-controls="tabbody" aria-selected="${k === tab}" tabindex="${k === tab ? 0 : -1}" data-act="tab" data-tab="${k}" class="${k === tab ? 'on' : ''}">${l}${visIcon(k)}</button>`).join('')}</div>`;

  const kv = (k, v, full) => `<div class="${full ? 'full' : ''}"><div class="k">${k}</div><div class="v">${v ? esc(v) : '<span class="dim">—</span>'}</div></div>`;
  const panelBody = () => {
    const p = u.profile;
    if (tab === 'education') {
      if (u.hidden.includes('education')) return lockedCard('Образование', false);
      return `<div class="card mt8"><div class="info-grid">${kv('Образование', p.education)}${kv('Специальность', p.specialty)}${kv('Квалификация / степень', p.qualification)}${kv('Опыт работы', p.experience)}
        ${kv('Доп. образование, курсы', p.extra_education, true)}${u.hidden.includes('service') ? '' : kv('Подразделение', u.department) + kv('На службе с', p.service_start ? fmtDate(p.service_start) : '')}
        ${p.prev_service ? kv('Последнее место службы', p.prev_service, true) : ''}${p.awards_text ? kv('Награды (кратко)', p.awards_text, true) : ''}${p.bio ? kv('О себе', p.bio, true) : ''}${p.hobbies ? kv('Увлечения', p.hobbies, true) : ''}</div>
        ${isMe ? `<a class="btn sm mt12" href="#/profile/edit">${icon('pencil', 15)} Редактировать</a>` : ''}</div>`;
    }
    if (tab === 'medical') {
      if (u.hidden.includes('medical')) return lockedCard('Медицина', false);
      const st = p.med_status;
      return `<div class="card mt8"><div class="info-grid">${kv('Заключение ВВК', st)}${kv('Дата прохождения', p.med_date ? fmtDate(p.med_date) : '')}${kv('Аллергии', p.allergies)}${kv('Группа крови', p.blood)}${kv('Примечания', p.med_notes, true)}</div>
        ${isMe ? `<button class="btn sm mt12" data-act="edit-med">${icon('pencil', 15)} Редактировать</button><div class="tiny dim mt8">${u.visibility.medical ? 'Раздел открыт другим пользователям.' : 'Раздел виден только вам.'}</div>` : ''}</div>`;
    }
    if (u.hidden.includes('biometrics')) return lockedCard('Биометрия', false);
    const h = Number(p.height), w = Number(p.weight);
    const bmi = h && w ? decimal.format(w / ((h / 100) ** 2)) : '';
    return `<div class="card mt8"><div class="info-grid">${kv('Рост', p.height ? `${p.height} см` : '')}${kv('Вес', p.weight ? `${p.weight} кг` : '')}${kv('Индекс массы тела', bmi)}${kv('Группа крови', p.blood)}${kv('Спортивный разряд / звание', p.sport_rank, true)}</div>
      ${isMe ? `<a class="btn sm mt12" href="#/profile/edit">${icon('pencil', 15)} Редактировать</a>` : ''}</div>`;
  };

  const counts = data.awards.counts;
  const awardsSection = !data.awards.visible ? lockedCard('Награды и достижения', false) : `
    <div class="as-award-types">${['medal', 'prize', 'badge', 'certificate'].map(t => `<a href="#/awards?type=${t}&user=${u.id}">${awardArt(t)}<strong>${counts[t]}</strong><span>${AWARD_RU[t]}</span></a>`).join('')}</div>
    ${data.awards.latest.length ? `<div class="award-strip profile-recent-awards mt12">${data.awards.latest.map(a => `<button class="mini" data-act="open-award" data-id="${a.id}" title="${esc(a.title)}">${awardThumb(a)}<span>${esc(a.title)}</span></button>`).join('')}</div>` : (isMe ? empty('medal', 'Добавьте награды — их увидят другие пользователи') : '')}`;

  const sk = data.skills;
  const bar = (label, pct, color) => `<a class="as-profile-bar" href="#/skills?user=${u.id}"><span>${label}</span><b>${pct == null ? '—' : `${pct}%`}</b>${progress(pct ?? 0, color)}</a>`;
  const barsSection = !data.skills_visible ? lockedCard('Показатели', false) : `<div class="card as-profile-bars">
    ${bar('Профессиональные навыки', sk.professional, '')}${bar('Служебные показатели', sk.service.pct, 'gold')}${bar('Доп. навыки', sk.extra.pct, 'kant')}</div>`;

  const tips = [];
  if (isMe && sk) {
    const cats = [['спортивные нормативы', sk.sport.pct, '#/prep/sport'], ['тесты', sk.tests.pct, '#/prep/tests'], ['стрельбу', sk.shooting.pct, '#/prep/shooting']].sort((a, b) => a[1] - b[1]);
    tips.push(`Слабее всего показатель «${cats[0][0]}» — ${cats[0][1]}%. <a href="${cats[0][2]}">Пройти сейчас</a>`);
    if (!Object.values(counts).some(Boolean)) tips.push('Добавьте награды и достижения, чтобы профиль выглядел полнее.');
    if ((data.completeness ?? 100) < 80) tips.push(`Профиль заполнен на ${data.completeness}% — <a href="#/profile/edit">дополните данные</a>.`);
    if (sk.extra.skills.length === 0) tips.push('Укажите дополнительные навыки (языки, вождение и др.) в «Отчёте».');
  }
  const analytics = isMe && sk ? `<section class="as-card as-photo as-advice"><div><h2>Что подтянуть</h2><ul>${tips.slice(0, 3).map(t => `<li>${t}</li>`).join('')}</ul>
      <a class="btn" href="#/skills">Посмотреть отчёт</a></div>${art('pushup')}</section>` : '';

  const actionsRow = isMe ? '' : `<div class="row wrap mt12">
    <a class="btn primary grow" href="#/messages/${u.id}">${icon('message-square', 18)} Написать</a>
    <button class="btn" data-act="bookmark">${icon('star', 18)} <span id="bm">${data.bookmarked ? 'В избранном' : 'В избранное'}</span></button>
    <button class="btn icon" data-act="share" aria-label="Скопировать ссылку">${icon('share-2', 18)}</button></div>
    ${u.show_contacts && (u.email || u.phone) ? `<div class="card tight mt12"><div class="info-grid">${u.phone ? kv('Телефон', u.phone) : ''}${u.email ? kv('E-mail', u.email) : ''}</div></div>` : ''}`;

  // Звание и выслуга: срок считается по статье 24 закона «О правоохранительной службе»
  const rank = rankOf(u.rank), after = nextRank(rank), term = rank && !['veteran', 'candidate'].includes(u.role) ? rankTerm(rank, u.profile.rank_date) : null, region = patchOf(u.department);
  const rankCard = !rank || u.role === 'veteran' ? '' : `<section class="card rank-card mt12" aria-labelledby="rank-title"><h2 id="rank-title">Звание и выслуга</h2>
      <div class="rank-path"><span>${board(rank, { small: true })}<b>${esc(rank.name)}</b></span>${after ? `<i aria-hidden="true">${icon('arrow-right', 22)}</i><span class="is-next">${board(after, { small: true })}<b>${esc(after.name)}</b></span>` : ''}
        <div class="rank-info">${term ? `<p class="rank-left">${term.ready ? 'Срок выслуги истёк' : `Осталось ${termText(term.left)}`}</p>${progress(term.pct, '', true, 'Выслуга в звании')}<p class="muted small">${term.ready ? 'Представление к следующему званию готовит кадровая служба.' : `Срок истекает ${fmtDate(iso(term.due))}.`} Полный срок в звании: ${termText(rank.months)}.</p>`
          : after ? `<p>До звания «${esc(after.name.toLowerCase())}» нужно прослужить ${termText(rank.months)}.</p>${isMe ? '<a class="btn sm mt8" href="#/profile/edit">Указать дату присвоения</a>' : ''}` : `<p>Срок выслуги в этом звании законом не установлен.</p>`}</div></div>
      ${region ? `<div class="rank-region">${patchImg(region.id, region.name)}<div><b>${esc(region.name)}</b><small>Нарукавный знак департамента полиции</small></div></div>` : ''}
      <p class="muted small"><a href="#/insignia">Все звания, форма и награды</a> · <a href="${LAW.service.url}" target="_blank" rel="noopener">${esc(LAW.service.name)}</a></p></section>`;

  const awardsTotal = Object.values(counts).reduce((a, b) => a + b, 0);
  const statRow = (data.awards.visible || data.skills_visible) ? `<dl class="as-id-nums">
    <div class="as-fill-sky"><dt>Уровень</dt><dd>${data.skills_visible ? decimal.format(sk.level) : '—'}</dd></div>
    <div class="as-fill-sun"><dt>Награды</dt><dd>${data.awards.visible ? awardsTotal : '—'}</dd></div>
    <div class="as-fill-kant"><dt>Навыки</dt><dd>${data.skills_visible ? sk.professional + '%' : '—'}</dd></div></dl>` : '';
  const compl = isMe && data.completeness < 100 ? `<div class="card compl mt12"><div class="row between"><b>Профиль заполнен на ${data.completeness}%</b><a class="small" href="#/profile/edit">Заполнить</a></div>${progress(data.completeness, data.completeness >= 80 ? 'green' : 'gold')}
    <div class="row wrap mt8" style="gap:6px">${(data.missing || []).slice(0, 8).map(m => `<a class="chip blue" href="${esc(m.link)}">${icon('plus', 12)} ${esc(m.label)}</a>`).join('')}</div></div>` : '';
  const overview = `<div class="profile-detail-card"><h2>Сведения</h2>${segHTML()}<div id="tabbody" role="tabpanel" aria-labelledby="profile-tab-${tab}">${panelBody()}</div></div>${rankCard}${actionsRow}`;
  const right = `<div class="panel-title"><span>Награды и достижения</span>${isMe ? `<button class="btn sm" data-act="add-award" aria-label="Добавить награду">${icon('plus', 16)}<span class="hide-m">Добавить</span></button>` : ''}</div>${awardsSection}
    <div class="panel-title"><span>Показатели</span></div>${barsSection}`;

  const head = panel
    ? pageHeader({ title: PANEL_TITLE[panel], back: '#/profile', picture: RAIL.find(([key]) => key === panel)[2] })
    : `<header class="as-cover" data-sky="day" data-living="almaty" data-crop-narrow="0.50 0.4"><img class="as-hero-scene" src="/img/photo/almaty.webp" alt="" width="1920" height="1080"><canvas aria-hidden="true"></canvas>
      <div class="as-cover-tools"><a class="iconbtn" href="${isMe ? '#/' : preview ? '#/settings' : '#/people'}" aria-label="Назад">${icon('arrow-left', 20)}</a><span></span><button class="iconbtn" data-act="print" aria-label="Личное дело (печать / PDF)" title="Личное дело (печать / PDF)">${icon('printer', 20)}</button>${isMe ? `<a class="iconbtn" href="#/settings" aria-label="Настройки">${icon('settings', 22)}</a>` : ''}</div></header>`;

  root.innerHTML = `<div class="page work-page profile-page">${head}
    ${preview ? `<div class="alert info mb12">${icon('eye', 18)}<span class="grow">Режим просмотра: так ваш профиль видят другие пользователи.</span><a class="btn sm" href="#/settings">Настройки</a></div>` : ''}
    ${panel ? '' : `${hero}${statRow}</div>`}
    <div class="prof ${isMe ? '' : 'norail'}">${rail}<div class="prof-main">
      ${panel ? `<div id="panel">${skeleton(3)}</div>` : `<div class="prof-body"><div class="lcol">${overview}${compl}</div><div class="rcol">${right}${analytics}</div></div>`}
    </div></div></div>`;

  const refresh = () => drawProfile(ctx, id, panel, { preview });
  const selectTab = (el) => {
    tab = el.dataset.tab;
    sessionStorage.setItem('arlan_proftab', tab);
    root.querySelectorAll('[role=tab][data-tab]').forEach(button => {
      const active = button === el;
      button.classList.toggle('on', active);
      button.setAttribute('aria-selected', active);
      button.tabIndex = active ? 0 : -1;
    });
    const details = root.querySelector('#tabbody');
    details.setAttribute('aria-labelledby', el.id);
    details.innerHTML = panelBody();
  };
  root.querySelector('.profile-detail-tabs')?.addEventListener('keydown', event => {
    const choices = [...event.currentTarget.querySelectorAll('[role=tab]')];
    const current = choices.indexOf(event.target);
    if (current < 0 || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? choices.length - 1
      : (current + (event.key === 'ArrowRight' ? 1 : -1) + choices.length) % choices.length;
    selectTab(choices[next]);
    choices[next].focus();
  });
  const h = {
    tab: selectTab,
    avatar: () => {
      if (!u.avatar_url) return root.querySelector('#avf').click();
      modal({ title: 'Фото профиля', html: `<div class="col"><button class="btn block" data-pick>${icon('camera', 18)} Загрузить новое фото</button><button class="btn danger block" data-rm>${icon('trash-2', 18)} Удалить фото</button></div>`,
        onMount: ({ body, close }) => {
          body.querySelector('[data-pick]').addEventListener('click', () => { close(); root.querySelector('#avf').click(); });
          body.querySelector('[data-rm]').addEventListener('click', async () => {
            try { await post('/api/me/avatar', { file_id: null }); state.me.avatar_url = null; refreshShellUser(); close(); toast('Фото удалено', 'ok'); refresh(); } catch (e) { toast(e.message, 'err'); }
          });
        } });
    },
    'add-award': () => openAwardForm({ onSaved: refresh }),
    'open-award': (el) => { const a = data.awards.latest.find(x => x.id === Number(el.dataset.id)); if (a) openAwardViewer(a, { canEdit: isMe, onChange: refresh }); },
    share: async () => { try { await navigator.clipboard.writeText(`${location.origin}/#/u/${u.id}`); toast('Ссылка на профиль скопирована', 'ok'); } catch { toast(`${location.origin}/#/u/${u.id}`); } },
    bookmark: async () => { const r = await post('/api/bookmarks', { kind: 'user', ref: String(u.id) }); root.querySelector('#bm').textContent = r.bookmarked ? 'В избранном' : 'В избранное'; },
    'edit-med': () => openMedForm(u.profile, refresh),
    print: () => printDossier(u, data),
  };
  actions(root, h);
  const avf = root.querySelector('#avf');
  if (avf) avf.addEventListener('change', async () => {
    const f = avf.files[0]; if (!f) return;
    try {
      const img = await prepareImage(f, 900);
      const up = await uploadRaw(img, 'avatar');
      const r = await post('/api/me/avatar', { file_id: up.id });
      state.me.avatar_url = r.avatar_url; refreshShellUser(); toast('Фото обновлено', 'ok'); refresh();
    } catch (e) { toast(e.message, 'err'); }
  });

  if (panel) mountPanel(ctx, root.querySelector('#panel'), panel);
}

// ---- Личное дело: версия для печати / сохранения в PDF ----
async function printDossier(u, data) {
  const w = window.open('', '_blank');
  if (!w) { toast('Разрешите всплывающие окна, чтобы распечатать личное дело', 'err'); return; }
  w.document.write('<p style="font-family:sans-serif;padding:24px">Формируем личное дело…</p>');
  let awards = [];
  try { if (data.awards.visible) awards = (await get(`/api/awards?user=${u.id}`)).awards; } catch { /* */ }
  const p = u.profile, sk = data.skills, o = location.origin;
  const row = (k, v) => (v ? `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>` : '');
  const dt = (s) => (s ? fmtDate(s) : '');
  const html = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Личное дело — ${esc(u.full_name)}</title><style>
    *{box-sizing:border-box} body{font-family:system-ui,sans-serif;color:#182936;margin:0;padding:28px 34px;font-size:12.5px;line-height:1.45}
    header{display:flex;align-items:center;gap:16px;border-bottom:1px solid #a9bac8;padding-bottom:12px;margin-bottom:16px}
    h1{font:600 24px/1.15 Georgia,serif;margin:0;color:#182936} .org{color:#415769;font-size:12px}
    h2{font-size:14px;color:#182936;border-bottom:1px solid #c9d3e6;padding-bottom:4px;margin:18px 0 8px}
    .top{display:flex;gap:18px} .photo{width:120px;height:150px;object-fit:cover;border:1px solid #aab;border-radius:4px;flex:none} .nophoto{width:120px;height:150px;border:1px dashed #aab;display:flex;align-items:center;justify-content:center;color:#889;font-size:11px}
    .name{font-size:18px;font-weight:bold} table{border-collapse:collapse;width:100%} th{text-align:left;color:#444;font-weight:normal;width:38%;padding:3px 8px 3px 0;vertical-align:top} td{padding:3px 0}
    .grid th,.grid td{border:1px solid #c9d3e6;padding:5px 7px;width:auto} .grid th{background:#eef2f9;font-weight:bold}
    footer{margin-top:22px;color:#666;font-size:11px;border-top:1px solid #c9d3e6;padding-top:8px;display:flex;justify-content:space-between}
    @page{size:A4;margin:14mm} @media print{body{padding:0}}</style></head><body>
    <header>${rankOf(u.rank) ? `<img src="${o}/img/mvd/rank/${rankOf(u.rank).id}-parade.webp" alt="" width="30" height="78" style="object-fit:contain">` : ''}<div><h1>Личное дело</h1><div class="org">${esc(state.config.org || 'DAISAR — цифровой кабинет')}</div></div></header>
    <div class="top">${u.avatar_url ? `<img class="photo" src="${o}${esc(u.avatar_url)}" alt="">` : '<div class="nophoto">фото</div>'}
      <div style="flex:1"><div class="name">${esc(u.full_name)}</div><table>${row('Статус', ROLE_RU[u.role] + (['employee', 'leader'].includes(u.role) ? (u.verified ? ' (подтверждён)' : ' (не подтверждён)') : ''))}${row('Звание', u.rank)}${row('Должность', u.position)}${row('Подразделение', u.department)}
        ${row('Дата рождения', dt(p.birth_date))}${row('Место рождения', p.birth_place)}${row('На службе с', dt(p.service_start))}${row('Годы службы', p.service_years)}${u.show_contacts ? row('Телефон', u.phone) + row('E-mail', u.email) : ''}</table></div></div>
    ${u.hidden.includes('education') ? '' : `<h2>Образование и опыт</h2><table>${row('Образование', p.education)}${row('Специальность', p.specialty)}${row('Квалификация / степень', p.qualification)}${row('Доп. образование', p.extra_education)}${row('Опыт работы', p.experience)}${row('Последнее место службы', p.prev_service)}</table>`}
    ${u.hidden.includes('biometrics') ? '' : `<h2>Физические данные</h2><table>${row('Рост', p.height ? p.height + ' см' : '')}${row('Вес', p.weight ? p.weight + ' кг' : '')}${row('Группа крови', p.blood)}${row('Спортивный разряд', p.sport_rank)}</table>`}
    ${sk ? `<h2>Профессиональные показатели</h2><table class="grid"><tr><th>Уровень</th><th>Проф. навыки</th><th>Спорт</th><th>Тесты</th><th>Стрельба</th><th>Собеседование</th><th>Служебные</th></tr>
      <tr><td>${sk.level.toFixed(1)} / 10</td><td>${sk.professional}%</td><td>${sk.sport.pct}%</td><td>${sk.tests.pct}%</td><td>${sk.shooting.pct}%</td><td>${sk.interview.pct ?? '—'}${sk.interview.pct == null ? '' : '%'}</td><td>${sk.service.pct ?? '—'}${sk.service.pct == null ? '' : '%'}</td></tr></table>
      <table class="grid" style="margin-top:8px"><tr><th>Норматив</th><th>Результат</th><th>Оценка</th></tr>${[...sk.sport.items, ...sk.shooting.items].map(i => `<tr><td>${esc(i.title)}</td><td>${esc(i.display || '—')}</td><td>${esc(i.grade || 'не сдавал(а)')}</td></tr>`).join('')}</table>` : ''}
    ${data.awards.visible ? `<h2>Награды и достижения (${awards.length})</h2>${awards.length ? `<table class="grid"><tr><th>Вид</th><th>Наименование</th><th>Кем выдано</th><th>Дата</th></tr>${awards.map(a => `<tr><td>${esc(AWARD_ONE[a.type])}</td><td>${esc(a.title)}</td><td>${esc(a.issuer || '')}</td><td>${dt(a.date)}</td></tr>`).join('')}</table>` : '<p>Нет сведений.</p>'}` : ''}
    <footer><span>Сформировано ${new Date().toLocaleString('ru-RU')} в системе DAISAR</span><span>${esc(state.me.full_name)}</span></footer></body></html>`;
  w.document.open(); w.document.write(html); w.document.close();
  const go = () => { w.focus(); w.print(); };
  const imgs = [...w.document.images];
  Promise.all(imgs.map(i => (i.complete ? 1 : new Promise(r => { i.onload = i.onerror = r; })))).then(() => setTimeout(go, 150));
}

function openMedForm(p, onSaved) {
  modal({
    title: 'Медицина',
    html: `<form class="form" novalidate>${field({ name: 'med_status', label: 'Заключение ВВК', options: ['Годен к службе', 'Годен с ограничениями', 'Не годен', 'Не проходил(а)'], value: p.med_status || '' })}
      ${field({ name: 'med_date', label: 'Дата прохождения', type: 'date', value: p.med_date || '', max: today() })}
      ${field({ name: 'allergies', label: 'Аллергии', value: p.allergies || '' })}
      ${field({ name: 'med_notes', label: 'Примечания', area: true, value: p.med_notes || '', rows: 3 })}</form>`,
    buttons: [{ label: 'Отмена', cls: 'ghost' }, { label: 'Сохранить', cls: 'primary', onClick: async ({ body }) => { await patch('/api/me', readForm(body)); toast('Сохранено', 'ok'); onSaved(); } }],
    onMount: ({ body }) => bindClearOnInput(body),
  });
}

// =====================================================================================
// Панели боковой рейки
// =====================================================================================
async function mountPanel(ctx, el, panel) {
  if (panel === 'npa') return mountNpa(el);
  if (panel === 'courses') return mountCourses(el);
  if (panel === 'docs') return mountDocs(el, true);
  if (panel === 'plan') return mountPlan(el);
  if (panel === 'notes') return mountNotes(el);
  if (panel === 'favs') return mountFavs(el);
}

async function mountPlan(el) {
  const draw = async () => {
    const { items } = await get('/api/plan');
    const done = items.filter(i => i.done).length;
    el.innerHTML = `<div class="card"><div class="row between small muted mb8"><span>Выполнено ${done} из ${items.length}</span><b style="color:var(--text)">${items.length ? Math.round(done / items.length * 100) : 0}%</b></div>${progress(items.length ? done / items.length * 100 : 0, 'green')}</div>
      <form class="card mt12 as-plan-form" id="pf" novalidate>${field({ name: 'title', label: 'Новая цель или шаг плана', placeholder: 'Например, пробежать 1000 м за 3:45', maxlength: 160 })}${field({ name: 'due', label: 'Срок', type: 'date', value: '' })}<button class="btn primary" type="submit">${icon('plus', 18)} Добавить</button></form>
      <div class="card mt12 tight">${items.length ? items.map(i => `<div class="li"><button type="button" class="as-check ${i.done ? 'is-done' : ''}" data-act="toggle" data-id="${i.id}" data-done="${i.done ? 0 : 1}" aria-pressed="${Boolean(i.done)}" aria-label="Цель «${esc(i.title)}» выполнена">${icon('check', 18)}</button>
        <div class="grow"><div style="${i.done ? 'text-decoration:line-through;color:var(--muted)' : ''}">${esc(i.title)}</div>${i.due ? `<div class="tiny ${!i.done && i.due < today() ? 'grade-bad' : 'muted'}">до ${fmtDate(i.due)}</div>` : ''}</div>
        <button class="btn sm icon danger" data-act="del" data-id="${i.id}" aria-label="Удалить">${icon('trash-2', 16)}</button></div>`).join('') : empty('folder-check', 'План пуст. Добавьте первую цель.')}</div>`;
    const f = el.querySelector('#pf'); bindClearOnInput(f);
    f.addEventListener('submit', async (e) => {
      e.preventDefault(); clearErrors(f);
      const v = readForm(f);
      if (v.title.trim().length < 2) return showFieldError(f, 'title', 'Опишите цель');
      try { await post('/api/plan', { title: v.title, due: v.due }); draw(); } catch (err) { toast(err.message, 'err'); }
    });
  };
  actions(el, {
    toggle: async (b) => { await patch(`/api/plan/${b.dataset.id}`, { done: b.dataset.done === '1' }); draw(); },
    del: async (b) => { await del(`/api/plan/${b.dataset.id}`); draw(); },
  });
  draw();
}

async function mountNotes(el) {
  let notes = [];
  const draw = async () => {
    notes = (await get('/api/notes')).notes;
    el.innerHTML = `<div class="work-panel-head"><h2>Мои заметки${notes.length ? ` <span class="as-count">${notes.length}</span>` : ''}</h2><button class="btn primary" data-act="new">${icon('plus', 18)} Новая заметка</button></div>
      <div class="mt12">${notes.length ? `<div class="notes-grid">${notes.map(n => `<button class="note ${n.color}" data-act="edit" data-id="${n.id}"><div class="nt">${esc(n.title || 'Без названия')}</div><div class="nb">${esc(n.body)}</div><div class="tiny dim mt8">${timeAgo(n.updated_at)}</div></button>`).join('')}</div>` : `<div class="card">${empty('notebook-pen', 'Заметок пока нет')}</div>`}</div>`;
  };
  const edit = (n) => {
    let color = n?.color || 'orange';
    modal({
      title: n ? 'Заметка' : 'Новая заметка',
      html: `<form class="form" novalidate>${field({ name: 'title', placeholder: 'Заголовок', value: n?.title || '', maxlength: 120 })}${field({ name: 'body', placeholder: 'Текст заметки', value: n?.body || '', area: true, rows: 7, maxlength: 5000 })}
        <div class="color-pick" id="cp">${['orange', 'blue', 'green', 'purple', 'gold'].map(c => `<button type="button" class="${c} ${c === color ? 'on' : ''}" data-c="${c}" aria-label="${c}"></button>`).join('')}</div></form>`,
      buttons: [
        ...(n ? [{ label: icon('trash-2', 16), cls: 'danger', onClick: async () => { await del(`/api/notes/${n.id}`); draw(); } }] : []),
        { label: 'Отмена', cls: 'ghost' },
        { label: 'Сохранить', cls: 'primary', onClick: async ({ body }) => {
          const v = readForm(body);
          if (!v.title.trim() && !v.body.trim()) { toast('Заметка пустая', 'err'); return false; }
          if (n) await patch(`/api/notes/${n.id}`, { ...v, color }); else await post('/api/notes', { ...v, color });
          draw();
        } },
      ],
      onMount: ({ body }) => body.querySelector('#cp').addEventListener('click', (e) => { const b = e.target.closest('[data-c]'); if (!b) return; color = b.dataset.c; body.querySelectorAll('#cp button').forEach(x => x.classList.toggle('on', x === b)); }),
    });
  };
  actions(el, { new: () => edit(null), edit: (b) => edit(notes.find(n => n.id === Number(b.dataset.id))) });
  draw();
}

async function mountFavs(el) {
  const draw = async () => {
    const { items } = await get('/api/bookmarks');
    const picture = { user: 'idcard', npa: 'law', course: 'course' }, lab = { user: 'Профиль', npa: 'НПА', course: 'Курс' };
    el.innerHTML = `<div class="card tight">${items.length ? items.map(b => `<div class="li">${glyph(picture[b.kind], 'as-row-pic')}
      <a class="grow" href="${esc(b.link)}" style="color:inherit"><div style="font-weight:600">${esc(b.title)}</div><div class="tiny muted">${lab[b.kind]}</div></a>
      <button class="btn sm icon" data-act="rm" data-kind="${b.kind}" data-ref="${esc(b.ref)}" aria-label="Убрать">${icon('x', 16)}</button></div>`).join('') : empty('star', 'Здесь появятся сохранённые профили, курсы и документы НПА')}</div>`;
  };
  actions(el, { rm: async (b) => { await post('/api/bookmarks', { kind: b.dataset.kind, ref: b.dataset.ref }); draw(); } });
  draw();
}

// =====================================================================================
// Редактирование профиля
// =====================================================================================
export async function edit(ctx) {
  const { root } = ctx;
  const [meta, me, deps] = await Promise.all([loadMeta(), get(`/api/users/${state.me.id}`), get('/api/departments')]);
  const lockDept = ['employee', 'leader'].includes(me.user.role) && me.user.verified;
  const u = me.user;
  const vals = { ...u.profile, phone: u.phone || '', email: u.email || '', iin: u.iin || '', position: u.position || '', rank: u.rank, department: u.department };
  root.innerHTML = `<div class="page work-page profile-form-page">${pageHeader({ title: 'Редактировать профиль', back: '#/profile' })}
    <form class="form card" id="ef" novalidate><div class="alert err hidden" data-err></div>
      ${personalFormHTML(vals, meta, { edit: true })}
      <div class="wiz-section">${icon('shield-check', 18)} Служба</div>
      ${serviceFieldsHTML(u.role, vals, meta, deps.departments, { strict: deps.strict, lockDept })}
      <div class="wiz-section">${icon('user', 18)} О себе</div>
      ${field({ name: 'bio', placeholder: 'Коротко о себе, специализации, интересах', value: vals.bio || '', area: true, rows: 4, maxlength: 1500 })}
      <div class="wiz-foot row"><a class="btn ghost grow" href="#/profile">Отмена</a><button class="btn primary grow" type="submit">Сохранить</button></div>
    </form></div>`;
  const form = root.querySelector('#ef');
  bindPersonalForm(form);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = validatePersonal(form, { needIin: false });
    if (!v) { toast('Проверьте выделенные поля', 'err'); return; }
    const { iin, ...payload } = readForm(form);
    if (lockDept) delete payload.department;
    await withLoading(form.querySelector('button[type=submit]'), async () => {
      try {
        const r = await patch('/api/me', payload);
        state.me = { ...state.me, ...r.user }; refreshShellUser();
        toast('Профиль сохранён', 'ok'); go('#/profile');
      } catch (err) { if (!(err.field && showFieldError(form, err.field, err.message))) toast(err.message, 'err'); }
    });
  });
}

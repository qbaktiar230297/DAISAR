import { get, post, patch, del, uploadRaw } from './api.js';
import { validateIin, birthFromIin } from './iin.js';
import { awardArt } from './fx.js';
import { AWARDS, LAW, awardImg, awardOf } from './insignia.js';
import { state, loadMeta } from './state.js';
import { icon, esc, field, chk, modal, confirmDialog, toast, uploadZone, readForm, clearErrors, showFieldError, bindClearOnInput, maskPhone, maskDigits, AWARD_RU, AWARD_ONE, AWARD_ICON, fmtDate, today, fmtBytes, actions, glyph } from './ui.js';

// ---------------------------------------------------------------------------------------------
// Форма «Первичные данные» (используется и в регистрации, и в редактировании профиля)
// ---------------------------------------------------------------------------------------------
export function personalFormHTML(v = {}, meta, { edit = false, lockIin = false } = {}) {
  const f = (name, label, o = {}) => field({ name, label, value: v[name] ?? '', ...o });
  return `
    <div class="wiz-section">${icon('user', 18)} Личные данные</div>
    <div class="grid2">${f('last_name', 'Фамилия', { required: true, autocomplete: 'family-name' })}${f('first_name', 'Имя', { required: true, autocomplete: 'given-name' })}</div>
    <div class="mt8">${f('middle_name', 'Отчество', { autocomplete: 'additional-name' })}</div>
    <div class="grid2 mt8">${f('birth_date', 'Дата рождения', { type: 'date', icon: 'calendar', max: today() })}${f('birth_place', 'Место рождения', { icon: 'map-pin' })}</div>
    <div class="mt8">${f('iin', 'ИИН (12 цифр)', { icon: 'id-card', inputmode: 'numeric', maxlength: 12, disabled: edit || lockIin, hint: edit ? 'ИИН изменить нельзя' : lockIin ? 'ИИН подтверждён электронной подписью' : '' })}</div>

    <div class="wiz-section">${icon('phone', 18)} Контактная информация</div>
    <div class="grid2">${f('phone', 'Номер телефона', { icon: 'phone', type: 'tel', autocomplete: 'tel' })}${f('email', 'Email', { icon: 'mail', type: 'email', autocomplete: 'email' })}</div>
    <div class="mt8">${f('address', 'Адрес проживания', { icon: 'map-pin' })}</div>

    <div class="wiz-section">${icon('graduation-cap', 18)} Образование и карьера</div>
    ${f('education', 'Образование', { options: meta.education })}
    <div class="grid2 mt8">${f('specialty', 'Специальность')}${f('qualification', 'Квалификация / Учёная степень')}</div>
    <div class="mt8">${f('extra_education', 'Дополнительное образование, курсы')}</div>
    <div class="grid2 mt8">${f('experience', 'Опыт работы')}${f('position', 'Текущая должность')}</div>
    <div class="mt8">${f('awards_text', 'Награды и достижения (кратко)')}</div>

    <div class="wiz-section">${icon('activity', 18)} Физические данные и увлечения</div>
    <div class="grid3">${f('height', 'Рост (см)', { type: 'number', inputmode: 'numeric', min: 80, max: 250 })}${f('weight', 'Вес (кг)', { type: 'number', inputmode: 'numeric', min: 25, max: 300 })}${f('blood', 'Группа крови', { options: meta.blood })}</div>
    <div class="grid2 mt8">${f('sport_rank', 'Спортивный разряд / звание', { options: meta.sport_ranks })}${f('hobbies', 'Увлечения / хобби')}</div>`;
}

export function bindPersonalForm(root) {
  const phone = root.querySelector('[name=phone]'); if (phone) maskPhone(phone);
  const iin = root.querySelector('[name=iin]');
  if (iin && !iin.disabled) {
    maskDigits(iin, 12);
    iin.addEventListener('input', () => { // дата рождения подставляется из ИИН
      const bd = root.querySelector('[name=birth_date]');
      if (bd && !bd.value && iin.value.length === 12 && !validateIin(iin.value)) bd.value = birthFromIin(iin.value);
    });
  }
  bindClearOnInput(root);
}

export function validatePersonal(root, { needIin = true } = {}) {
  clearErrors(root);
  const v = readForm(root);
  const errs = [];
  if (!v.last_name?.trim()) errs.push(['last_name', 'Укажите фамилию']);
  if (!v.first_name?.trim()) errs.push(['first_name', 'Укажите имя']);
  if (needIin) { const e = validateIin(v.iin || ''); if (e) errs.push(['iin', e]); else if (v.birth_date && v.birth_date !== birthFromIin(v.iin)) errs.push(['birth_date', 'Дата рождения не совпадает с ИИН']); }
  if (!/^\+7 ?\d{3} ?\d{3} ?\d{2} ?\d{2}$/.test(v.phone || '')) errs.push(['phone', 'Введите телефон полностью: +7 700 000 00 00']);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.email || '')) errs.push(['email', 'Введите корректный e-mail']);
  if (v.birth_date && v.birth_date > today()) errs.push(['birth_date', 'Дата рождения не может быть в будущем']);
  if (v.height && !(v.height >= 80 && v.height <= 250)) errs.push(['height', 'Рост: 80–250']);
  if (v.weight && !(v.weight >= 25 && v.weight <= 300)) errs.push(['weight', 'Вес: 25–300']);
  errs.forEach(([k, m], i) => { if (i === 0) showFieldError(root, k, m); else { const g = root.querySelector(`[data-field="${k}"]`); g?.querySelector('.inp')?.classList.add('err'); const e = g?.querySelector('.ferr'); if (e) { e.textContent = m; e.classList.remove('hidden'); } } });
  return errs.length ? null : v;
}

// ---------------------------------------------------------------------------------------------
// Награды
// ---------------------------------------------------------------------------------------------
export function awardThumb(a, cls = '') {
  return `<div class="thumb t-${a.type} ${cls}">${a.photo_url ? `<img src="${esc(a.photo_url)}" alt="" loading="lazy">` : awardArt(a.type, a.title)}</div>`;
}

export function awardCardHTML(a) {
  return `<button class="card award-card" data-act="open-award" data-id="${a.id}">
    ${awardThumb(a)}
    <div class="body"><span class="ttl">${esc(a.title)}</span>
      <span class="muted tiny">${esc(AWARD_ONE[a.type])}${a.date ? ' · ' + fmtDate(a.date) : ''}</span>
      ${a.scan ? `<span class="chip green" style="align-self:flex-start">${icon('paperclip', 12)} скан</span>` : ''}
    </div></button>`;
}

/** Награда, которую можно повернуть обратной стороной. */
export const medal3d = (id, name, back = true) => `<button type="button" class="medal3d" ${back ? 'data-flip' : 'disabled'} aria-label="${esc(name)}${back ? ': показать обратную сторону' : ''}"><span class="medal3d-in"><img src="/img/mvd/award/${id}.webp" alt="">${back ? `<img class="is-reverse" src="/img/mvd/award/${id}-back.webp" alt="" loading="lazy">` : ''}</span></button>`;
/** Что известно о настоящей награде: за что дают, как выглядит, каким документом установлена. */
export const awardFacts = known => (known?.reason ? `<div class="award-facts"><strong lang="kk">«${esc(known.kk.replace(/^I+ дәрежелі /, '').replace(/[«»]/g, ''))}»</strong><p>${esc(known.reason)}</p><p class="muted small">${esc(known.look)} <a href="${LAW.awards.url}" target="_blank" rel="noopener">${esc(LAW.awards.name)}</a>, пункт ${known.point}, приложение ${known.app}.</p></div>` : '');

export function openAwardViewer(a, { canEdit = false, onChange = () => {} } = {}) {
  const isImg = a.scan && a.scan.mime.startsWith('image/'), known = awardOf(a.title);
  modal({
    title: AWARD_ONE[a.type],
    html: `
      ${a.photo_url ? `<img class="viewer-img" src="${esc(a.photo_url)}" alt="">` : known ? `<div class="award-stage">${medal3d(known.id, known.name, !!known.reason)}</div>` : awardThumb(a, 'mb12 is-tall')}
      <h2 class="mt12">${esc(a.title)}</h2>
      <div class="row wrap mt8"><span class="chip gold">${icon(AWARD_ICON[a.type], 14)} ${esc(AWARD_ONE[a.type])}</span>${a.date ? `<span class="chip">${icon('calendar', 14)} ${fmtDate(a.date)}</span>` : ''}</div>
      ${a.issuer ? `<div class="mt12"><div class="lbl">Кем выдано</div><div>${esc(a.issuer)}</div></div>` : ''}
      ${a.description ? `<div class="mt12"><div class="lbl">Описание</div><div style="white-space:pre-wrap">${esc(a.description)}</div></div>` : ''}
      ${awardFacts(known)}
      ${a.scan ? `<div class="mt16"><div class="lbl">Подтверждающий документ</div>
        ${isImg ? `<img class="viewer-img mt8" src="${esc(a.scan.url)}" alt="Скан документа">` : ''}
        <div class="row mt8 wrap"><a class="btn sm" href="${esc(a.scan.url)}" target="_blank" rel="noopener">${icon('external-link', 16)} Открыть</a><a class="btn sm" href="${esc(a.scan.url)}?download=1">${icon('download', 16)} Скачать</a></div></div>` : ''}`,
    buttons: canEdit ? [
      { label: `${icon('trash-2', 16)} Удалить`, cls: 'danger', onClick: async ({ close }) => {
        close();
        if (!(await confirmDialog(`Удалить «${a.title}»? Файлы будут удалены.`, { okLabel: 'Удалить', danger: true }))) return false;
        await del(`/api/awards/${a.id}`); toast('Награда удалена', 'ok'); onChange(); return false;
      } },
      { label: `${icon('pencil', 16)} Изменить`, cls: 'primary', onClick: async ({ close }) => { close(); openAwardForm({ award: a, onSaved: onChange }); return false; } },
    ] : [],
  });
}

export function openAwardForm({ award = null, type = 'medal', draft = null, onSaved = () => {} } = {}) {
  let curType = award?.type || type;
  let photoZone, scanZone;
  const typeBtns = () => Object.entries(AWARD_ONE).map(([k, l]) => `<button type="button" data-type="${k}" class="${k === curType ? 'on' : ''}">${awardArt(k)}<span>${l}</span></button>`).join('');
  const m = modal({
    title: award ? 'Изменить награду' : 'Добавить награду',
    html: `<form class="form" novalidate>
      <div><div class="lbl mb8">Тип</div><div class="type-pick">${typeBtns()}</div></div>
      <div class="award-pick" data-pick aria-label="Ведомственные награды"></div>
      ${field({ name: 'title', label: 'Название', placeholder: 'Выберите из ряда выше или напишите своё', value: award?.title || draft?.title || '', required: true, maxlength: 160 })}
      <div class="grid2">${field({ name: 'issuer', label: 'Кем выдано', placeholder: 'МВД РК', value: award?.issuer || '', maxlength: 160 })}${field({ name: 'date', label: 'Дата', type: 'date', value: award?.date || draft?.date || '', max: today() })}</div>
      ${field({ name: 'description', label: 'Описание', placeholder: 'За что получена награда', value: award?.description || '', area: true, maxlength: 1000 })}
      <div class="fgroup"><label>Фото награды</label><div data-zone="photo"></div></div>
      <div class="fgroup"><label>Скан документа (удостоверение, приказ)</label><div data-zone="scan"></div></div>
      <div class="ferr hidden" data-formerr></div>
    </form>`,
    buttons: [
      { label: 'Отмена', cls: 'ghost' },
      { label: award ? 'Сохранить' : 'Добавить', cls: 'primary', onClick: async ({ body }) => {
        clearErrors(body);
        const v = readForm(body);
        if (!v.title.trim() || v.title.trim().length < 2) { showFieldError(body, 'title', 'Укажите название награды'); return false; }
        if (v.date && v.date > today()) { showFieldError(body, 'date', 'Дата не может быть в будущем'); return false; }
        const payload = { type: curType, title: v.title, issuer: v.issuer, date: v.date, description: v.description };
        const uploaded = [];
        try {
          if (photoZone.getFile()) { const f = await uploadRaw(photoZone.getFile(), 'award_photo'); payload.photo_id = f.id; uploaded.push(f.id); }
          else if (photoZone.isRemoved()) payload.photo_id = null;
          if (scanZone.getFile()) { const f = await uploadRaw(scanZone.getFile(), 'award_scan'); payload.scan_id = f.id; uploaded.push(f.id); }
          else if (scanZone.isRemoved()) payload.scan_id = null;
          if (award) await patch(`/api/awards/${award.id}`, payload); else await post('/api/awards', payload);
        } catch (e) {
          for (const id of uploaded) del(`/api/files/${id}`).catch(() => {});
          if (e.field && showFieldError(body, e.field, e.message)) return false;
          throw e;
        }
        toast(award ? 'Награда обновлена' : 'Награда добавлена в профиль', 'ok');
        onSaved();
      } },
    ],
    onMount: ({ body }) => {
      bindClearOnInput(body);
      photoZone = uploadZone(body.querySelector('[data-zone=photo]'), { accept: 'image/*', label: 'Загрузить фото', hint: 'JPG, PNG, WebP', existingUrl: award?.photo_url, existingMime: award?.photo_url ? 'image/jpeg' : '' });
      scanZone = uploadZone(body.querySelector('[data-zone=scan]'), { accept: 'image/*,application/pdf', label: 'Прикрепить скан', hint: 'PDF или изображение, до 10 МБ', image: false, existingUrl: award?.scan?.url, existingName: award?.scan?.name, existingMime: award?.scan?.mime });
      if (draft?.file) photoZone.setFile(draft.file).catch(() => toast('Не удалось прикрепить фото. Выберите файл вручную.', 'err'));
      if (draft?.scan) scanZone.setFile(draft.scan).catch(() => toast('Не удалось прикрепить скан. Выберите файл вручную.', 'err'));
      body.querySelector('.type-pick').addEventListener('click', (e) => {
        const b = e.target.closest('[data-type]'); if (!b) return;
        curType = b.dataset.type;
        body.querySelectorAll('.type-pick button').forEach(x => x.classList.toggle('on', x === b)); offer();
      });
      // Настоящие награды своего вида: одно нажатие заполняет название и того, кто награждает
      const pick = body.querySelector('[data-pick]'), title = body.querySelector('[name=title]'), issuer = body.querySelector('[name=issuer]');
      const mark = () => { const now = awardOf(title.value)?.id; for (const b of pick.children) b.setAttribute('aria-pressed', String(b.dataset.id === now)); };
      const offer = () => { const list = AWARDS.filter(item => item.type === curType); pick.hidden = !list.length; pick.innerHTML = list.map(item => `<button type="button" data-id="${item.id}" aria-pressed="false" title="${esc(item.name)}">${awardImg(item.id)}<span>${esc(item.name)}</span></button>`).join(''); mark(); };
      pick.addEventListener('click', event => { const b = event.target.closest('[data-id]'); if (!b) return; const item = AWARDS.find(x => x.id === b.dataset.id); title.value = `${item.type === 'medal' ? 'Медаль' : 'Нагрудный знак'} «${item.kk.replace(/^(I+) дәрежелі «(.+)»$/, '$2').replace(/[«»]/g, '')}»${/^I+ /.test(item.kk) ? ` ${item.kk.match(/^I+/)[0]} степени` : ''}`; if (!issuer.value) issuer.value = 'МВД РК'; title.dispatchEvent(new Event('input', { bubbles: true })); mark(); });
      title.addEventListener('input', mark); offer();
    },
  });
  return m;
}

// ---------------------------------------------------------------------------------------------
// Документы
// ---------------------------------------------------------------------------------------------
export function openDocForm({ onSaved = () => {}, reviewPending = false, draftFile = null } = {}) {
  let zone;
  return loadMeta().then(meta => modal({
    title: 'Добавить документ',
    html: `<form class="form" novalidate>
      ${field({ name: 'title', label: 'Название', placeholder: 'Например: Диплом о высшем образовании', required: true, maxlength: 160 })}
      <div class="grid2">${field({ name: 'category', label: 'Категория', options: meta.doc_categories, value: 'Другое' })}${field({ name: 'expires', label: 'Срок действия', type: 'date' })}</div>
      <div class="fgroup" data-field="file"><label>Файл</label><div data-zone></div><div class="ferr hidden"></div></div>
      ${reviewPending ? chk('share_with_hr', 'Показать этот документ кадровой службе на время проверки статуса') : ''}
      <div class="scan-note hidden" id="scanNote" role="status"></div>
      <p class="small muted">При загрузке снимка DAISAR попробует заполнить название, категорию и срок на вашем устройстве. Проверьте поля перед сохранением.</p>
    </form>`,
    buttons: [
      { label: 'Отмена', cls: 'ghost' },
      { label: 'Сохранить', cls: 'primary', onClick: async ({ body }) => {
        clearErrors(body);
        const v = readForm(body);
        if (v.title.trim().length < 2) { showFieldError(body, 'title', 'Укажите название'); return false; }
        if (!zone.getFile()) { showFieldError(body, 'file', 'Прикрепите файл (PDF или изображение)'); return false; }
        const f = await uploadRaw(zone.getFile(), 'document');
        try { await post('/api/documents', { title: v.title, category: v.category || 'Другое', expires: v.expires, file_id: f.id, share_with_hr: !!v.share_with_hr }); }
        catch (e) { del(`/api/files/${f.id}`).catch(() => {}); throw e; }
        toast('Документ сохранён', 'ok'); onSaved();
      } },
    ],
    onMount: ({ body }) => {
      bindClearOnInput(body);
      zone = uploadZone(body.querySelector('[data-zone]'), { accept: 'image/*,application/pdf', label: 'Сфотографировать или выбрать файл', hint: 'PDF, JPG, PNG, WebP — до 10 МБ', image: false, onPick: (f) => scanIntoForm(f, body) });
      if (draftFile) zone.setFile(draftFile).catch(() => toast('Не удалось прикрепить копию. Выберите файл вручную.', 'err'));
    },
  }));
}

export function docRowHTML(d, reviewPending = false) {
  const soon = d.expires && new Date(d.expires) < new Date(Date.now() + 60 * 86400000);
  const expired = d.expires && new Date(d.expires) < new Date();
  return `<div class="li">
    ${glyph(d.file?.mime === 'application/pdf' ? 'certificate' : 'folder', 'as-row-pic')}
    <div class="grow"><div style="font-weight:600" class="ellipsis">${esc(d.title)}</div>
      <div class="muted tiny">${esc(d.category)}${d.file ? ' · ' + fmtBytes(d.file.size) : ''}${d.expires ? ` · до ${fmtDate(d.expires)}` : ''}</div>
      ${expired ? '<span class="doc-expiry is-expired tiny">Срок истёк</span>' : soon ? '<span class="doc-expiry tiny">Срок скоро истечёт</span>' : ''}
      ${reviewPending && d.file ? `<div class="mt8"><button type="button" class="btn sm ${d.share_with_hr ? 'ghost' : ''}" data-act="share-doc" data-id="${d.id}" data-share="${d.share_with_hr ? '0' : '1'}">${d.share_with_hr ? 'Отозвать у кадровой службы' : 'Передать кадровой службе'}</button></div>` : ''}</div>
    ${d.file ? `<a class="btn sm icon" href="${esc(d.file.url)}" target="_blank" rel="noopener" aria-label="Открыть">${icon('external-link', 16)}</a>` : ''}
    <button class="btn sm icon danger" data-act="del-doc" data-id="${d.id}" aria-label="Удалить">${icon('trash-2', 16)}</button>
  </div>`;
}

export async function changeDocumentSharing(button, reload) {
  const share = button.dataset.share === '1';
  if (share && !(await confirmDialog('Показать этот документ кадровой службе на время проверки статуса?', { okLabel: 'Передать' }))) return;
  await patch(`/api/documents/${button.dataset.id}`, { share_with_hr: share });
  toast(share ? 'Документ передан кадровой службе' : 'Доступ к документу отозван', 'ok');
  await reload();
}

/** Звание, сохранённое раньше под другим названием, не теряется из списка. */
const ranksWith = (ranks, current) => (current && !ranks.includes(current) ? [current, ...ranks] : ranks);

export function serviceFieldsHTML(role, d, meta, departments = [], { strict = false, lockDept = false } = {}) {
  const dl = `<datalist id="deps">${departments.map(x => `<option value="${esc(x)}">`).join('')}</datalist>`;
  if (role === 'employee' || role === 'leader') {
    const deptField = lockDept
      ? field({ name: 'department', label: 'Подразделение', icon: 'building-2', value: d.department || '', disabled: true, hint: 'Подразделение меняет кадровая служба' })
      : strict
        ? field({ name: 'department', label: 'Подразделение', options: departments, value: d.department || '', required: true, placeholder: 'Выберите подразделение', hint: role === 'leader' ? 'Вы увидите в аналитике сотрудников этого подразделения' : '' })
        : field({ name: 'department', label: 'Подразделение', icon: 'building-2', value: d.department || '', placeholder: 'Название подразделения', list: 'deps', required: true, hint: role === 'leader' ? 'Вы увидите в аналитике сотрудников с таким же названием подразделения' : 'Начните вводить — подскажем существующие' });
    return `${dl}${deptField}
      <div class="grid2">${field({ name: 'rank', label: 'Звание', options: ranksWith(meta.ranks, d.rank), value: d.rank || '' })}${field({ name: 'rank_date', label: 'Дата присвоения звания', type: 'date', value: d.rank_date || '', max: today(), hint: 'По ней считается срок до следующего звания' })}</div>
      <div class="grid2">${field({ name: 'unit', label: 'Отдел / служба', value: d.unit || '' })}${field({ name: 'badge_no', label: '№ служебного удостоверения', value: d.badge_no || '' })}</div>
      ${field({ name: 'service_start', label: 'Дата начала службы', type: 'date', value: d.service_start || '' })}`;
  }
  if (role === 'candidate') {
    return `${dl}${field({ name: 'desired_direction', label: 'Желаемое направление службы', options: ['Патрульная полиция', 'Уголовный розыск', 'Следствие', 'Кибер-полиция', 'Миграционная служба', 'Подразделения охраны', 'Пока не определился(лась)'], value: d.desired_direction || '' })}
      ${field({ name: 'department', label: 'Желаемый регион / подразделение', icon: 'map-pin', value: d.department || '', placeholder: 'Например: ДП г. Астана' })}`;
  }
  return `${dl}${field({ name: 'rank', label: 'Звание (в отставке)', options: ranksWith(meta.ranks, d.rank), value: d.rank || '' })}
    <div class="grid2">${field({ name: 'service_years', label: 'Годы службы', value: d.service_years || '', placeholder: '1985–2013' })}${field({ name: 'retire_date', label: 'Дата выхода в отставку', type: 'date', value: d.retire_date || '' })}</div>
    ${field({ name: 'prev_service', label: 'Последняя должность / место службы', value: d.prev_service || '', area: true, rows: 2 })}
    ${field({ name: 'department', label: 'Совет ветеранов / подразделение', icon: 'building-2', value: d.department || '' })}`;
}

/** Политика обработки персональных данных (текст берётся с сервера). */
export async function openPrivacy() {
  const r = await get('/api/legal');
  modal({ title: 'Политика конфиденциальности', html: `<div style="white-space:pre-wrap;font-size:14px;line-height:1.55;color:#cfdcf5">${esc(r.privacy)}</div>${r.org || r.contact ? `<div class="divider"></div><div class="small muted">${esc(r.org)}${r.contact ? ` · <a href="mailto:${esc(r.contact)}">${esc(r.contact)}</a>` : ''}</div>` : ''}`, buttons: [{ label: 'Закрыть', cls: 'primary' }] });
}

/** Подтверждение e-mail кодом (работает, когда на сервере настроен SMTP). */
export async function openEmailVerify(onDone = () => {}) {
  try { await post('/api/me/email/send'); } catch (e) { toast(e.message, 'err'); return; }
  modal({
    title: 'Подтверждение e-mail',
    html: `<p class="muted small mb12">Мы отправили код на <b style="color:var(--text)">${esc(state.me.email)}</b>. Он действует 15 минут.</p><form class="form" novalidate>${field({ name: 'code', label: 'Код из письма', icon: 'key-round', inputmode: 'numeric', maxlength: 6 })}</form>`,
    buttons: [{ label: 'Отмена', cls: 'ghost' }, { label: 'Подтвердить', cls: 'primary', onClick: async ({ body }) => {
      clearErrors(body);
      try { await post('/api/me/email/confirm', { code: readForm(body).code.trim() }); } catch (e) { if (e.field && showFieldError(body, e.field, e.message)) return false; throw e; }
      state.me.email_verified = true; toast('E-mail подтверждён', 'ok'); onDone();
    } }],
    onMount: ({ body }) => { bindClearOnInput(body); maskDigits(body.querySelector('[name=code]'), 6); },
  });
}

export { actions };

/** Распознаёт снимок документа и подставляет найденное в форму (введённое пользователем не затирается). */
async function scanIntoForm(file, body) {
  const note = body.querySelector('#scanNote'); if (!note) return;
  const show = (html, cls = '') => { note.className = `scan-note ${cls}`; note.innerHTML = html; };
  if (!file || !file.type?.startsWith('image/')) { show('', 'hidden'); return; }
  try {
    const [{ recognizeFile }, { parseDocument }] = await Promise.all([import('./docscan/ocr.js'), import('./docscan/parse.js')]);
    show(`<span class="spin"></span> <span id="scanTxt">Подготовка снимка…</span>`);
    const label = { prepare: 'Подготовка снимка…', load: 'Подготовка модели распознавания…', recognize: 'Распознаю текст' };
    const { text, confidence, engine } = await recognizeFile(file, ({ stage, pct }) => { const t = body.querySelector('#scanTxt'); if (t) t.textContent = `${label[stage]}${stage === 'prepare' ? '' : ` ${pct}%`}`; });
    if (!body.isConnected) return;
    const p = parseDocument(text);
    const set = (name, v) => { const el = body.querySelector(`[name=${name}]`); if (el && v && !el.value.trim()) { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); return true; } return false; };
    const catEl = body.querySelector('[name=category]');
    if (p.category && catEl && (!catEl.value || catEl.value === 'Другое') && [...catEl.options].some(o => o.value === p.category)) catEl.value = p.category;
    set('title', p.title); set('expires', p.expires);
    const got = [p.kind && esc(p.kind), p.number && `№ ${esc(p.number)}`, p.issued && `выдан ${fmtDate(p.issued)}`, p.expires && `действует до ${fmtDate(p.expires)}`].filter(Boolean);
    show(got.length
      ? `${icon('file-check', 16)} <span><b>Данные со снимка</b><br>${got.join(' · ')}<br><span class="muted">${esc(engine)} · уверенность ${confidence}%. Проверьте название и срок.</span></span>`
      : `${icon('info', 14)} <span>Данные на снимке распознать не удалось (уверенность ${confidence}%). Попробуйте снять ровнее и при хорошем свете или заполните поля вручную.</span>`, got.length ? 'ok' : 'warn');
  } catch (e) { show(`${icon('triangle-alert', 14)} <span>${esc(e.message || 'Не удалось распознать снимок')}. Заполните поля вручную.</span>`, 'warn'); }
}

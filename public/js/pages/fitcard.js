// Физическая карта: итоговые результаты нормативов с источником и сроком годности, подсказка «что нужно до следующей оценки»,
// и очередь зачётов для руководителей и кадровой службы.
import { get, post, del } from '../api.js';
import { state } from '../state.js';
import { icon, esc, pageHeader, actions, modal, toast, empty, progress, field, readForm, showFieldError, clearErrors, confirmDialog, fmtDate, timeAgo, avatar, gradeClass, pctColor } from '../ui.js';
import { ring } from '../fx.js';
import { drawTarget } from '../shoot/draw.js';

const VALID_TXT = (v) => (v.state === 'none' ? '' : v.state === 'expired' ? `Устарел ${Math.abs(v.days_left)} дн. назад` : v.state === 'soon' ? `Истекает через ${v.days_left} дн.` : `Действует ещё ${v.days_left} дн.`);
const VALID_CLS = { valid: 'green', soon: 'gold', expired: 'red', none: '' };
const AI_ID = { pullups: 'pullups', pushups: 'pushups', plank: 'plank' };
const STATUS_LABEL = { accepted: '', pending: 'На зачёте', rejected: 'Отклонён' };

const sourceChip = (r) => (r.source === 'target' && !r.verified ? `<span class="chip blue">${icon('crosshair', 12)} По фото мишени</span>` : r.verified ? `<span class="chip green">${icon('badge-check', 12)} Подтверждено инструктором</span>` : r.source === 'ai' ? `<span class="chip blue">${icon('camera', 12)} По камере</span>` : `<span class="chip">Вручную</span>`);

/** Мини-график динамики результатов (в процентах от нормы). */
function spark(trend) {
  if (trend.length < 2) return '';
  const w = 120, h = 34, n = trend.length;
  const pts = trend.map((t, i) => `${(i / (n - 1) * (w - 6) + 3).toFixed(1)},${(h - 4 - t.pct / 100 * (h - 8)).toFixed(1)}`).join(' ');
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-label="Динамика"><polyline points="${pts}" fill="none" stroke="#4a8bff" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
}

export async function render({ root, params, alive }) {
  const id = params.id ? Number(params.id) : null;
  let r;
  try { r = await get(`/api/fitcard${id ? `?user=${id}` : ''}`); }
  catch (e) { root.innerHTML = `<div class="page">${pageHeader({ title: 'Физическая карта', back: '#/profile' })}<div class="card">${empty('shield-check', esc(e.message))}</div></div>`; return; }
  if (!alive()) return;
  const c = r.card, mine = r.me;
  const total = c.items.length;
  const gradeTxt = c.grade || '';
  const itemHTML = (i) => {
    const cur = i.current;
    return `<div class="card fc-item">
      <div class="row between"><div><b class="fc-title">${esc(i.title)}</b><div class="tiny muted">${esc(i.hint || '')}</div></div>${cur ? `<span class="${gradeClass(cur.grade)}" style="font-weight:700">${esc(cur.grade || '—')}</span>` : '<span class="muted">Не сдавалось</span>'}</div>
      ${cur ? `<div class="fc-main"><b class="fc-val">${esc(cur.display)}</b><div class="fc-meta">${sourceChip(cur)}<span class="tiny muted">${fmtDate(cur.created_at)}</span>${i.validity.state !== 'none' ? `<span class="chip ${VALID_CLS[i.validity.state]}">${icon('clock', 12)} ${VALID_TXT(i.validity)}</span>` : ''}</div>${spark(i.trend)}</div>
      <div class="mt8">${progress(cur.pct, pctColor(cur.pct))}</div>` : ''}
      ${i.pending ? `<div class="alert info mt12">${icon('hourglass', 16)}<span>На зачёте: <b>${esc(i.pending.display)}</b> — ждёт подтверждения инструктора</span></div>` : ''}
      ${i.need ? `<div class="fc-need small mt12">${icon('target', 14)} ${cur ? `До оценки «${esc(i.need.grade)}»` : `Для оценки «${esc(i.need.grade)}»`}: <b>${esc(i.need.display)}</b>${cur && i.need.delta != null ? ` <span class="muted">(ещё ${i.lowerBetter ? '' : '+'}${i.input === 'mmss' ? `${Math.round(i.need.delta)} с` : Number.isInteger(i.need.delta) ? i.need.delta : i.need.delta.toFixed(1)}${i.input === 'time' && !i.lowerBetter ? ' с' : ''})</span>` : ''}</div>` : (cur ? `<div class="fc-need small mt12 c-green">${icon('check', 14)} Максимальная оценка достигнута</div>` : '')}
      ${mine ? `<div class="row wrap mt12" style="gap:8px">${i.ai ? `<a class="btn sm primary" href="#/fitness/${AI_ID[i.id]}">${icon('camera', 14)} AI-счётчик</a>` : ''}${i.scan ? `<a class="btn sm primary" href="#/shooting/scan">${icon('crosshair', 14)} Подсчёт по мишени</a>` : ''}<a class="btn sm" href="#/prep/${i.scan ? 'shooting' : `sport/${i.id}`}">Ввести результат</a>${i.history.length ? `<button class="btn sm ghost" data-act="hist" data-id="${i.id}">История (${i.history.length})</button>` : ''}</div>`
        : (i.history.length ? `<button class="btn sm ghost mt12" data-act="hist" data-id="${i.id}">История (${i.history.length})</button>` : '')}
      <div class="fc-hist hidden" id="h-${i.id}">${i.history.map(h => `<div class="fc-row"><span class="grow"><b>${esc(h.display)}</b> <span class="tiny muted">${fmtDate(h.created_at)}</span></span>${sourceChip(h)}${h.status !== 'accepted' ? `<span class="chip ${h.status === 'pending' ? 'gold' : 'red'}">${STATUS_LABEL[h.status]}</span>` : ''}${h.review_note ? `<span class="tiny muted" title="${esc(h.review_note)}">${icon('info', 12)}</span>` : ''}${mine && !h.verified ? `<button class="iconbtn" data-act="rm" data-rid="${h.id}" aria-label="Удалить">${icon('trash-2', 14)}</button>` : ''}</div>`).join('')}</div></div>`;
  };
  root.innerHTML = `<div class="page wide">${pageHeader({ title: mine ? 'Физическая карта' : `Физическая карта: ${c.user.full_name}`, sub: 'Нормативы, источник и срок действия результатов', back: mine ? '#/profile' : `#/u/${c.user.id}`,
    right: mine ? `<a class="btn sm primary" href="#/fitness">${icon('camera', 15)} AI Тренировки</a>` : '' })}
    <div class="card fc-sum"><div class="row" style="gap:18px;flex-wrap:wrap">${ring({ pct: c.sport_pct, size: 104, stroke: 10, value: c.sport_pct + '%', sub: 'спорт' })}
      <div class="grow" style="min-width:200px"><div class="muted small">Общая оценка</div><div class="fc-grade ${gradeClass(gradeTxt)}">${esc(gradeTxt || '—')}</div>
        <div class="small mt8">Нормативов сдано: <b>${c.passed}</b> из ${total}</div><div class="small">Действующих результатов: <b>${c.valid_count}</b> (срок годности ${c.valid_days} дн.)</div></div></div>
      <p class="tiny muted mt12">${icon('info', 12)} Результат «по камере» — оценка по видео на вашем устройстве. Статус «Подтверждено инструктором» получают результаты, принятые руководителем или кадровой службой.${r.can_review ? ' Вы можете подтверждать результаты этого сотрудника в разделе «Зачёты».' : ''}</p></div>
    <div class="fit-grid mt16">${c.items.map(itemHTML).join('')}</div></div>`;
  actions(root, {
    hist: (b) => root.querySelector(`#h-${b.dataset.id}`).classList.toggle('hidden'),
    rm: async (b) => { if (!(await confirmDialog('Результат исчезнет из карты, шкала «Спорт» пересчитается.', { title: 'Удалить результат?', okLabel: 'Удалить', danger: true }))) return; await del(`/api/results/${b.dataset.rid}`); toast('Удалено', 'ok'); render({ root, params, alive }); },
  });
}

// =====================================================================================
// Зачёты (для руководителей и кадровой службы)
// =====================================================================================
export async function credits({ root, alive }) {
  let r;
  try { r = await get('/api/credits'); } catch (e) { root.innerHTML = `<div class="page">${pageHeader({ title: 'Зачёты', back: '#/' })}<div class="card">${empty('shield-check', esc(e.message))}</div></div>`; return; }
  if (!alive()) return;
  const card = (x, withBtns) => `<div class="card"><div class="row" style="align-items:flex-start;gap:12px"><a href="#/fitcard/${x.user.id}" class="row grow" style="color:inherit;gap:12px;min-width:0">${avatar(x.user, 'lg')}<div class="grow" style="min-width:0"><b>${esc(x.user.full_name)}</b><div class="small muted">${esc(x.user.rank || '')}${x.user.department ? ' · ' + esc(x.user.department) : ''}</div></div></a>
      <div class="right"><b class="fit-big sm">${esc(x.display)}</b><div class="tiny muted">${esc(x.title)}</div></div></div>
    ${x.target?.photo ? `<div class="mt12 sc-proof"><canvas data-proof="${x.id}" width="600" height="400"></canvas><div class="tiny muted">Фото мишени с отметками сотрудника: проверьте центр, край и пробоины. Очки пересчитаны сервером.</div></div>` : ''}
    <div class="row wrap mt12" style="gap:6px"><span class="chip ${gradeClass(x.grade) ? '' : ''}">${esc(x.grade || '')} · ${x.pct}%</span>${x.workout ? `<span class="chip blue">${icon('camera', 12)} ${x.workout.mode === 'strict' ? 'Строгий режим' : 'Стандартный'}</span><span class="chip">не засчитано: ${x.workout.attempts}</span><span class="chip">${x.workout.duration_sec} с</span>` : ''}<span class="tiny muted">${timeAgo(x.created_at)}</span></div>
    ${withBtns ? `<div class="row mt12" style="gap:8px"><button class="btn primary grow" data-act="ok" data-id="${x.id}">${icon('check', 16)} Подтвердить</button><button class="btn danger" data-act="no" data-id="${x.id}">Отклонить</button></div>`
      : `<div class="small mt12"><span class="chip ${x.status === 'accepted' ? 'green' : 'red'}">${x.status === 'accepted' ? 'Подтверждено' : 'Отклонено'}</span> ${x.review_note ? esc(x.review_note) : ''}</div>`}</div>`;
  root.innerHTML = `<div class="page wide">${pageHeader({ title: 'Зачёты', sub: 'Результаты по камере, ожидающие подтверждения', back: '#/' })}
    <div class="alert info mb12">${icon('info', 18)}<span>Проверьте, что результат правдоподобен: строгий режим, число не засчитанных попыток, длительность. Подтверждённый результат отмечается как «подтверждено инструктором» и не может быть удалён сотрудником.</span></div>
    ${r.pending.length ? `<div class="fit-grid">${r.pending.map(x => card(x, true)).join('')}</div>` : `<div class="card">${empty('badge-check', 'Заявок на зачёт нет')}</div>`}
    ${r.recent.length ? `<div class="sect-title"><span>Недавние решения</span></div><div class="fit-grid">${r.recent.map(x => card(x, false)).join('')}</div>` : ''}</div>`;
  // фото мишеней с отметками сотрудника (для проверки)
  root.querySelectorAll('canvas[data-proof]').forEach((cv) => {
    const x = [...r.pending, ...r.recent].find(i => String(i.id) === cv.dataset.proof); if (!x?.target?.photo) return;
    const im = new Image(); im.onload = () => { const w = 640, h = Math.round(w * im.height / im.width); cv.width = w; cv.height = h; const c = cv.getContext('2d'); c.drawImage(im, 0, 0, w, h); drawTarget(c, w, h, x.target); cv.style.width = '100%'; cv.style.height = 'auto'; };
    im.src = x.target.photo;
  });
  actions(root, {
    ok: async (b) => { await post(`/api/credits/${b.dataset.id}/decide`, { status: 'accepted' }); toast('Результат подтверждён', 'ok'); credits({ root, alive }); },
    no: (b) => modal({
      title: 'Отклонить зачёт', html: `<form class="form" novalidate>${field({ name: 'note', label: 'Причина отказа', area: true, rows: 3, maxlength: 300, placeholder: 'Например: не соблюдена техника' })}</form>`,
      buttons: [{ label: 'Отмена', cls: 'ghost' }, { label: 'Отклонить', cls: 'danger', onClick: async ({ body }) => {
        clearErrors(body);
        try { await post(`/api/credits/${b.dataset.id}/decide`, { status: 'rejected', note: readForm(body).note }); }
        catch (e) { if (e.field && showFieldError(body, e.field, e.message)) return false; throw e; }
        toast('Зачёт отклонён', 'ok'); credits({ root, alive });
      } }],
    }),
  });
}

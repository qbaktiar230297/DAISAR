// Тренировки по камере: план на неделю, выбор упражнения и история. Сам тренировочный экран — в fitness.js,
// он загружается отдельно, чтобы этот раздел открывался быстро.
import { toolSection } from '../work-tools.js';
import { state } from '../state.js';
import { icon, esc, pageHeader, actions, empty, confirmDialog, art, scan, plural, toast, EX_ART } from '../ui.js';
import { valueChart } from '../fx.js';
import { MODES } from '../fitness/config.js';
import { EXERCISES, ORDER, VARIANT_RU, isSec, amount, exName, duration, setsText } from '../fitness/labels.js';
import { computeStats, groupSets, stamp } from '../fitness/stats.js';
import { weekPlan, nextInPlan } from '../fitness/plan.js';
import { loadHistory, removeWorkout, pendingCount } from '../fitness/storage.js';

const MODEL_LABELS = { lite: 'Быстрая', full: 'Точная', heavy: 'Heavy' };
const PAGE = 12; // сколько тренировок показать сразу

const fmtTime = iso => { const d = new Date(iso); return Number.isNaN(+d) ? '' : d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }); };
const fmtDay = iso => { const d = new Date(iso); return Number.isNaN(+d) ? '' : d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }) + ', ' + fmtTime(iso); };
export const workouts = async () => { try { return await loadHistory(state.me.id); } catch { return null; } };

// ---- план на неделю ----
const PREFS_KEY = 'arlan_fit_prefs'; // общие с тренировочным экраном настройки этого браузера
const prefs = () => { try { return JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') ?? {}; } catch { return {}; } };
const planFor = items => weekPlan(items ?? [], Date.now(), { bar: prefs().noBar !== true });
const planPicture = item => EX_ART[item.variant] ?? EX_ART[item.exercise];
const planName = item => (item.variant ? VARIANT_RU[item.variant] : EXERCISES[item.exercise].title);
const planLoad = item => (item.test ? `Один подход на максимум, цель ${amount(item.exercise, item.goal)}` : setsText(item.exercise, item.sets, item.goal));
const ticks = item => `<span class="as-ticks" aria-hidden="true">${Array.from({ length: item.sets }, (_, i) => `<i class="${i < item.done ? 'is-on' : ''}"></i>`).join('')}</span>`;

function planDay(day, index, plan) {
  const now = index === plan.current, over = day.done === day.total, next = now ? day.items.find(item => item.done < item.sets) : null;
  const open = now || !matchMedia('(max-width: 759px)').matches; // на телефоне раскрыта только текущая тренировка
  return `<details class="as-plan-day ${now ? 'is-now' : ''} ${over ? 'is-over' : ''}" ${open ? 'open' : ''}>
    <summary><span class="as-plan-no">${over ? icon('check', 20) : index + 1}</span><h3>${day.title}</h3><small>${over ? 'Выполнено' : `${day.done} из ${day.total}`}</small>${icon('chevron-down', 18)}</summary>
    <ul>${day.items.map(item => `<li class="${item.done >= item.sets ? 'is-done' : ''}"><a href="${esc(item.href)}">
      ${art(planPicture(item), '', true)}<span><b>${esc(planName(item))}</b><small>${esc(planLoad(item))}</small></span>${ticks(item)}<span class="sr">Выполнено подходов: ${item.done} из ${item.sets}</span></a></li>`).join('')}</ul>
    ${next ? `<a class="btn" href="${esc(next.href)}">${icon('play', 18)} ${day.done || next.done ? 'Продолжить' : 'Начать'}: ${esc(planName(next).toLowerCase())}</a>` : ''}
  </details>`;
}

function planSection(items) {
  const plan = planFor(items), noBar = prefs().noBar === true, next = nextInPlan(plan), begun = next?.day.items.some(item => item.done), left = next ? next.day.items.filter(item => item.done < item.sets).length : 0;
  const note = plan.fresh ? 'Начните с любого упражнения: после первого подхода план подстроится под ваш результат.'
    : !next ? 'План недели выполнен. Новый откроется в понедельник.'
      : begun ? `Тренировка ${next.number} начата, осталось ${left} ${plural(left, 'упражнение', 'упражнения', 'упражнений')}. Нагрузка рассчитана по вашим лучшим подходам.`
        : plan.trainedToday ? 'Сегодня вы уже занимались. Между тренировками плана нужен день отдыха.'
        : 'Нагрузка рассчитана по вашим лучшим подходам за два месяца. Заниматься можно в любые дни, с днём отдыха между тренировками.';
  return `<section class="as-plan" aria-labelledby="plan-title"><div class="as-plan-head"><h2 id="plan-title">План на неделю</h2><p>${note}</p><button type="button" class="btn sm" data-act="bar" aria-pressed="${noBar}">${noBar ? 'Вернуть подтягивания' : 'Нет перекладины'}</button></div>
    <div class="as-plan-days">${plan.days.map((day, index) => planDay(day, index, plan)).join('')}</div></section>`;
}

/** Карточка для главной: следующее упражнение плана. */
export function planCard(items, cls = '') {
  const plan = planFor(items), next = nextInPlan(plan);
  if (!next) return '';
  const { item, number, day } = next;
  return `<section class="as-card as-photo is-stacked ${cls}" aria-labelledby="home-train">
    <div><h2 id="home-train">${esc(planName(item))}</h2><p>${esc(planLoad(item))}. Тренировка ${number} из 3 на этой неделе: ${esc(day.title.toLowerCase())}.</p>
    <div class="as-hero-links"><a class="btn primary" href="${esc(item.href)}">${icon('camera', 18)} ${item.done ? 'Продолжить' : 'Начать'}</a><a class="btn" href="#/fitness">План недели</a></div></div>
    ${scan(planPicture(item))}
  </section>`;
}

// =====================================================================================
// Выбор упражнения
// =====================================================================================
export async function hub({ root, alive }) {
  const items = await workouts();
  if (!alive()) return;
  const st = computeStats(items || []);
  const card = id => {
    const d = EXERCISES[id], e = st.byExercise[id];
    const start = id === 'abs'
      ? `<a class="btn sm primary" href="#/fitness/abs?variant=crunch">Скручивания</a><a class="btn sm" href="#/fitness/abs?variant=situp">Подъёмы корпуса</a>`
      : `<a class="btn sm primary" href="#/fitness/${id}" aria-label="Начать упражнение «${esc(d.title)}»">${icon('play', 16)} Начать</a>`;
    return `<article class="as-ex">
      <a class="as-ex-pic" href="#/fitness/${id}" tabindex="-1" aria-hidden="true">${scan(EX_ART[id])}</a>
      <div class="as-ex-copy"><div class="as-ex-head"><h3>${esc(d.title)}</h3></div><p>${esc(d.short)}</p>
        <dl class="as-ex-nums"><div><dt>Лучший</dt><dd>${e.workouts ? amount(id, e.best) : '—'}</dd></div><div><dt>${isSec(id) ? 'Всего секунд' : 'Всего'}</dt><dd>${items ? e.reps : '—'}</dd></div></dl>
        <div class="as-ex-foot">${start}</div></div></article>`;
  };
  const week = !items ? 'История сейчас недоступна.' : st.week.workouts ? `За 7 дней: ${st.week.workouts} ${plural(st.week.workouts, 'тренировка', 'тренировки', 'тренировок')}, ${st.week.reps} ${plural(st.week.reps, 'повторение', 'повторения', 'повторений')}` : 'Подсчёт повторений и времени удержания';
  root.innerHTML = `<div class="page fit-hub training-workspace">
    ${pageHeader({ picture: 'pushup', title: 'Тренировки по камере', sub: week, back: '#/prep/sport', right: `<a class="btn sm" href="#/fitness/history">${icon('chart-column', 18)} История</a>` })}
    ${planSection(items)}
    <h2 class="as-h2" id="fitness-ex-title">Все упражнения</h2>
    <div class="as-exs">${ORDER.map(card).join('')}</div>
    ${toolSection('Дополнительные тренировки', ['balance', 'circuit'])}
    ${toolSection('Работа с видео', ['video', 'demo'])}
    <p class="muted small mt16">Кадры обрабатываются на вашем устройстве. Счёт по камере — предварительная оценка; отжимания, подтягивания и планку после тренировки можно записать в физическую карту.</p></div>`;
  actions(root, {
    bar: () => {
      const saved = prefs();
      try { localStorage.setItem(PREFS_KEY, JSON.stringify({ ...saved, noBar: saved.noBar !== true })); } catch { /* останется план с перекладиной */ }
      root.querySelector('.as-plan').outerHTML = planSection(items);
      root.querySelector('[data-act=bar]').focus({ preventScroll: true });
    },
  });
}

// =====================================================================================
// История
// =====================================================================================
const summaryTiles = st => `<div class="as-stats"><div class="as-stat as-fill-sky"><strong>${st.total.workouts}</strong><span>${plural(st.total.workouts, 'Тренировка', 'Тренировки', 'Тренировок')} за всё время</span></div>
  <div class="as-stat as-fill-sun"><strong>${st.total.reps}</strong><span>${plural(st.total.reps, 'Повторение', 'Повторения', 'Повторений')} за всё время</span></div>
  <div class="as-stat as-fill-kant"><strong>${st.week.reps}</strong><span>${plural(st.week.reps, 'Повторение', 'Повторения', 'Повторений')} за 7 дней<small class="as-stat-more">Занимались ${st.week.activeDays} ${plural(st.week.activeDays, 'день', 'дня', 'дней')}</small></span></div>
  <div class="as-stat as-fill-pale"><strong>${st.month.reps}</strong><span>${plural(st.month.reps, 'Повторение', 'Повторения', 'Повторений')} за 30 дней<small class="as-stat-more">Занимались ${st.month.activeDays} ${plural(st.month.activeDays, 'день', 'дня', 'дней')}</small></span></div></div>`;

/** Лучший подход каждого дня: по нему видно, растёт ли результат. */
function progressPoints(list) {
  const days = new Map();
  for (const w of list) { const key = new Date(stamp(w)).toDateString(), known = days.get(key); if (!known || w.reps > known.reps) days.set(key, w); }
  return [...days.values()].sort((a, b) => stamp(a) - stamp(b)).slice(-20).map(w => ({ value: w.reps, display: amount(w.exercise, w.reps), created_at: w.started_at || w.created_at }));
}

function progressPanel(st, id) {
  const e = st.byExercise[id], points = progressPoints(st.list.filter(w => w.exercise === id)), first = points[0]?.value, change = points.length > 1 ? points.at(-1).value - first : null;
  return `<section class="training-frame as-progress" aria-labelledby="progress-title"><div class="as-progress-copy"><h2 id="progress-title">${esc(EXERCISES[id].title)}</h2>
      <dl><div><dt>Лучший подход</dt><dd>${amount(id, e.best)}</dd></div><div><dt>Тренировок</dt><dd>${e.workouts}</dd></div><div><dt>${isSec(id) ? 'Всего секунд' : 'Всего повторений'}</dt><dd>${e.reps}</dd></div></dl>
      <p>${change === null ? 'График появится после тренировок в разные дни.' : change > 0 ? `Последний результат выше первого на ${amount(id, change)}.` : change < 0 ? `Последний результат ниже первого на ${amount(id, -change)}.` : 'Последний результат такой же, как первый.'}</p>
      <a class="btn sm" href="#/fitness/${id in EXERCISES && ORDER.includes(id) ? id : `practice/${id}`}">${icon('play', 16)} Тренироваться</a></div>
    ${valueChart(points)}</section>`;
}

const weekBars = st => { const max = Math.max(1, ...st.perDay.map(d => d.reps)); return `<section class="training-frame training-activity-chart"><h2>Повторения за 7 дней</h2><div class="fit-bars">${st.perDay.map(d => `<div class="fb ${d.reps ? '' : 'is-zero'}" style="--h:${Math.round(d.reps / max * 100)}"><i></i><span>${d.day.slice(8)}</span><b>${d.reps || ''}</b></div>`).join('')}</div></section>`; };

function sessionRow({ first: w, sets, reps }) {
  const many = sets.length > 1, seconds = sets.reduce((sum, set) => sum + (set.duration_sec || 0), 0), missed = sets.reduce((sum, set) => sum + (set.attempts || 0), 0), ids = sets.map(set => set.id).filter(Boolean);
  const facts = [fmtDay(w.started_at || w.created_at), duration(seconds), MODES[w.mode], w.origin === 'video' && 'по записи', !many && w.goal && `цель ${amount(w.exercise, w.goal)}`, w.pose_model && MODEL_LABELS[w.pose_model],
    sets.some(set => set.needs_attention) ? 'требуется внимание' : sets.some(set => set.pending) && 'не отправлено'].filter(Boolean);
  return `<div class="row fit-row">${art(EX_ART[w.variant] ?? EX_ART[w.exercise], 'as-row-pic', true)}<div class="grow"><b>${esc(exName(w))}</b>
      <div class="muted small">${facts.map(esc).join(' · ')}</div>
      ${many ? `<div class="as-setline" aria-label="Подходы: ${sets.map(set => set.reps).join(', ')}">${sets.map(set => `<span aria-hidden="true">${set.reps}</span>`).join('')}</div>` : ''}
      ${w.vision_stats ? `<div class="muted small">${w.exercise === 'rope' ? `Лучшая серия: ${esc(w.vision_stats.longest)} · темп: ${esc(w.vision_stats.pace || '—')}` : `Левая: ${amount(w.exercise, esc(w.vision_stats.left))} · правая: ${amount(w.exercise, esc(w.vision_stats.right))}`}</div>` : ''}</div>
    <div class="right"><b class="fit-big sm">${amount(w.exercise, reps)}</b><div class="small muted">${missed && !isSec(w.exercise) ? `не засчитано: ${missed}` : isSec(w.exercise) ? 'удержание' : plural(reps, 'повторение', 'повторения', 'повторений')}</div></div>
    ${ids.length ? `<button class="iconbtn" data-act="rm" data-ids="${ids.join(',')}" aria-label="Удалить тренировку: ${esc(exName(w))}, ${fmtDay(w.started_at || w.created_at)}">${icon('trash-2', 18)}</button>` : ''}</div>`;
}

export async function historyPage({ root, alive, query = {} }) {
  const items = await workouts();
  if (!alive()) return;
  const head = right => pageHeader({ title: 'История тренировок', sub: 'Тренировки по камере', back: '#/fitness', right });
  if (items === null) { root.innerHTML = `<div class="page training-workspace training-history">${head('')}<div class="card">${empty('triangle-alert', 'Не удалось загрузить историю. Проверьте соединение и обновите страницу.')}</div></div>`; return; }
  const st = computeStats(items), known = Object.keys(EXERCISES).filter(id => st.byExercise[id].workouts).sort((a, b) => stamp(st.byExercise[b].last) - stamp(st.byExercise[a].last));
  const pend = await pendingCount(state.me.id);
  if (!alive()) return;
  let chosen = known.includes(query.ex) ? query.ex : null, shown = PAGE;
  root.innerHTML = `<div class="page training-workspace training-history">${head(`<a class="btn primary sm" href="#/fitness">${icon('plus', 16)} Тренировка</a>`)}
    ${pend ? `<div class="alert info mb12">${icon('info', 18)}<span>На устройстве ждут отправки: ${pend}. Они отправятся сами, когда появится связь.</span></div>` : ''}
    ${st.list.length ? `${known.length > 1 ? `<div class="as-pills" role="group" aria-label="Упражнение"><button type="button" data-act="pick" data-id="">Все</button>${known.map(id => `<button type="button" data-act="pick" data-id="${id}">${esc(EXERCISES[id].title)}</button>`).join('')}</div>` : ''}<div id="histBody"></div>`
    : `<section class="as-card as-photo as-first" aria-labelledby="first-workout">${art('tripod')}<div><h2 id="first-workout">Здесь появятся ваши тренировки</h2><p>Поставьте телефон на штатив или стол, выберите упражнение и начните. Итог, лучший результат и активность по дням сохранятся сами.</p><a class="btn" href="#/fitness">Выбрать упражнение ${icon('arrow-right', 18)}</a></div></section>`}</div>`;
  const body = root.querySelector('#histBody');
  const paint = () => {
    if (!body) return;
    root.querySelectorAll('[data-act=pick]').forEach(b => { const on = (b.dataset.id || null) === chosen; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
    const rows = groupSets(chosen ? st.list.filter(w => w.exercise === chosen) : st.list);
    body.innerHTML = `${chosen ? progressPanel(st, chosen) : `${summaryTiles(st)}<div class="as-hist-two">${weekBars(st)}${progressPanel(st, known[0])}</div>`}
      <h2 class="as-h2">${chosen ? 'Тренировки' : 'Все тренировки'}</h2>
      <div class="training-frame training-workout-rows">${rows.slice(0, shown).map(sessionRow).join('')}</div>
      ${rows.length > shown ? `<button type="button" class="btn as-show-more" data-act="more">Показать ещё ${Math.min(PAGE, rows.length - shown)}</button>` : ''}`;
  };
  paint();
  actions(root, {
    pick: b => { chosen = b.dataset.id || null; shown = PAGE; paint(); },
    more: () => { shown += PAGE; paint(); },
    rm: async b => {
      const ids = b.dataset.ids.split(',');
      if (!(await confirmDialog(ids.length > 1 ? `Все подходы (${ids.length}) исчезнут из истории и статистики.` : 'Запись исчезнет из истории и статистики.', { title: 'Удалить тренировку?', danger: true, okLabel: 'Удалить' }))) return;
      try { for (const id of ids) await removeWorkout(id); } catch (e) { toast(e.message || 'Не удалось удалить', 'err'); }
      historyPage({ root, alive, query: { ex: chosen } });
    },
  });
}

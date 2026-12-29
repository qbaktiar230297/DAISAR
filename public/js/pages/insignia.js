// «Форма и знаки»: погоны и звания, награды, нарукавные знаки, форма одежды и проверка знаний. Сведения — в insignia.js.
import { state } from '../state.js';
import { icon, esc, pageHeader, actions, plural } from '../ui.js';
import { medal3d } from '../components.js';
import { AWARDS, LAW, OLD_AWARDS, PATCHES, RANKS, SERVICES, UNIFORMS, board, boards, nextRank, patchImg, patchOf, rankOf, termText } from '../insignia.js';

const TABS = [['ranks', 'Погоны и звания', 'shield'], ['awards', 'Награды', 'medal'], ['patches', 'Нашивки', 'badge-check'], ['uniform', 'Форма', 'user-round']];
const source = law => `<p class="ins-source">${icon('landmark', 17)}<span>Источник: <a href="${law.url}" target="_blank" rel="noopener">${esc(law.name)}</a>, ${esc(law.about)}.</span></p>`;
const head = tab => `${pageHeader({ title: 'Форма и знаки', sub: 'Погоны, награды, нашивки и форма полиции Казахстана по действующим документам', extra: '<span class="ins-emblem" data-tilt><img src="/img/mvd/ministry.webp" alt="Эмблема Министерства внутренних дел Республики Казахстан" width="560" height="560"></span>' })}
  <nav class="as-tabs" aria-label="Форма и знаки">${TABS.map(([key, label, ic]) => `<a href="#/insignia${key === 'ranks' ? '' : `/${key}`}" ${key === tab ? 'aria-current="page"' : ''}><span class="as-glyph" aria-hidden="true">${icon(ic, 22)}</span><span>${label}</span></a>`).join('')}</nav>`;

// ---------- погоны ----------
let kind = 'parade';
function ranksView(root, startId) {
  let current = RANKS.find(rank => rank.id === startId) ?? rankOf(state.me.rank) ?? RANKS[8]; const mine = rankOf(state.me.rank);
  const groups = [...new Set(RANKS.map(rank => rank.group))];
  const stage = () => { const next = nextRank(current), at = RANKS.indexOf(current); return `
    <div class="ins-stage-view">${boards(current, { kind, eager: true })}</div>
    <div class="ins-stage-text"><p class="ins-group">${esc(current.group)}</p><h2 aria-live="polite">${esc(current.name)} полиции</h2><p class="ins-kk" lang="kk">${esc(current.kk)}</p>
      <p>${esc(current.marks)}</p>
      <dl><div><dt>Срок выслуги в звании</dt><dd>${current.months ? termText(current.months) : 'не установлен'}</dd></div>${next ? `<div><dt>Следующее звание</dt><dd>${esc(next.name.toLowerCase())}</dd></div>` : ''}</dl>
      <div class="ins-controls"><div class="seg" role="group" aria-label="Вид погон"><button type="button" class="${kind === 'parade' ? 'on' : ''}" aria-pressed="${kind === 'parade'}" data-act="kind" data-k="parade">Парадные</button><button type="button" class="${kind === 'daily' ? 'on' : ''}" aria-pressed="${kind === 'daily'}" data-act="kind" data-k="daily">Повседневные</button></div>
        <span class="ins-step"><button type="button" class="iconbtn" data-act="step" data-d="-1" aria-label="Предыдущее звание" ${at ? '' : 'disabled'}>${icon('chevron-left', 20)}</button><button type="button" class="iconbtn" data-act="step" data-d="1" aria-label="Следующее звание" ${at < RANKS.length - 1 ? '' : 'disabled'}>${icon('chevron-right', 20)}</button></span></div></div>`; };
  root.innerHTML = `<div class="page insignia-page">${head('ranks')}
    <section class="ins-stage" aria-label="Выбранное звание">${stage()}</section>
    <section aria-labelledby="ins-all"><h2 class="as-h2" id="ins-all">Все звания по возрастанию</h2>
      <div class="ins-ladder">${groups.map(group => `<div class="ins-ladder-group"><h3>${esc(group)}</h3><div>${RANKS.filter(rank => rank.group === group).map(rank => `<button type="button" data-act="rank" data-id="${rank.id}" aria-pressed="${rank === current}">${board(rank, { kind, small: true })}<span>${esc(rank.name)}</span>${rank === mine ? '<em>Ваше звание</em>' : ''}</button>`).join('')}</div></div>`).join('')}</div></section>
    <a class="ins-quiz-link" href="#/insignia/quiz"><span class="boards" aria-hidden="true">${board('Старший лейтенант', { small: true })}${board('Подполковник', { small: true, kind: 'parade' })}</span><span><strong>Проверьте себя</strong><small>Десять погон и наград: назовите каждую</small></span>${icon('arrow-right', 22)}</a>
    ${source(LAW.form)}${source(LAW.service)}</div>`;
  const box = root.querySelector('.ins-stage');
  const show = (rank, move = 0) => { current = rank; box.innerHTML = stage(); if (move) { box.classList.remove('is-left', 'is-right'); void box.offsetWidth; box.classList.add(move > 0 ? 'is-right' : 'is-left'); }
    for (const button of root.querySelectorAll('.ins-ladder [data-id]')) button.setAttribute('aria-pressed', String(button.dataset.id === rank.id)); history.replaceState(null, '', `#/insignia/${rank.id}`); };
  actions(root, {
    rank: button => { const rank = RANKS.find(item => item.id === button.dataset.id); show(rank, RANKS.indexOf(rank) - RANKS.indexOf(current)); box.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); },
    step: button => { const move = Number(button.dataset.d), rank = RANKS[RANKS.indexOf(current) + move]; if (!rank) return; show(rank, move); (box.querySelector(`[data-act=step][data-d="${move}"]:not(:disabled)`) ?? box.querySelector('[data-act=step]:not(:disabled)'))?.focus(); },
    kind: button => { kind = button.dataset.k; show(current); box.querySelector(`[data-k=${kind}]`).focus(); for (const image of root.querySelectorAll('.ins-ladder img')) image.src = image.src.replace(/-(parade|daily)-s/, `-${kind}-s`); },
  });
}

// ---------- награды ----------
function awardsView(root) {
  root.innerHTML = `<div class="page insignia-page">${head('awards')}
    <p class="ins-lead">Десять наград, которыми сегодня отмечают сотрудников органов внутренних дел. Нажмите на награду, чтобы увидеть обратную сторону.</p>
    <div class="ins-awards">${AWARDS.map(item => `<article class="ins-award"><div class="award-stage">${medal3d(item.id, item.name)}</div>
      <div class="ins-award-text"><p class="ins-group">${item.type === 'medal' ? 'Медаль' : 'Нагрудный знак'}${item.term ? `, ${item.term} службы` : ''}</p><h2 lang="kk">${esc(item.kk)}</h2><p class="ins-ru">${esc(item.name)}</p><p>${esc(item.reason)}</p><p class="muted small">${esc(item.look)}</p><p class="muted small">Пункт ${item.point} правил, приложение ${item.app}</p></div></article>`).join('')}</div>
    <h2 class="as-h2">Юбилейные награды и прежние образцы</h2>
    <div class="ins-old">${OLD_AWARDS.map(item => `<figure><div class="award-stage">${medal3d(item.id, item.name, false)}</div><figcaption><strong>${esc(item.name)}</strong><small>${esc(item.note)}</small></figcaption></figure>`).join('')}</div>
    ${source(LAW.awards)}<p class="ins-source">${icon('image', 17)}<span>Фотографии прежних образцов: Викисклад, общественное достояние. <a href="#/sources">Все источники</a></span></p></div>`;
}

// ---------- нашивки ----------
function patchesView(root) {
  const mine = patchOf(state.me.department), regions = mine ? [mine, ...PATCHES.filter(item => item !== mine)] : PATCHES;
  root.innerHTML = `<div class="page insignia-page">${head('patches')}
    <h2 class="as-h2">Шеврон МВД и знаки служб</h2>
    <div class="ins-patches is-large">${[['chevron-parade', 'Шеврон для парадной формы'], ['chevron-daily', 'Шеврон для повседневной формы'], ...SERVICES.map(item => [item.id, item.name])].map(([id, name]) => `<figure data-tilt>${patchImg(id, name)}<figcaption>${esc(name)}</figcaption></figure>`).join('')}</div>
    <h2 class="as-h2">Департаменты полиции регионов</h2>
    <div class="ins-patches">${regions.map(item => `<figure data-tilt class="${item === mine ? 'is-mine' : ''}">${patchImg(item.id, item.name)}<figcaption>${esc(item.name)}${item === mine ? '<em>Ваш департамент</em>' : ''}</figcaption></figure>`).join('')}</div>
    <h2 class="as-h2">Кокарда и пуговицы</h2>
    <div class="ins-patches is-large">${[['cockade', 'Кокарда на фуражку, папаху и шапку-ушанку'], ['cap', 'Нашивка на кепи'], ['button-gold', 'Пуговица парадной формы'], ['button-silver', 'Пуговица повседневной формы']].map(([id, name]) => `<figure data-tilt>${patchImg(id, name)}<figcaption>${esc(name)}</figcaption></figure>`).join('')}</div>
    ${source(LAW.form)}</div>`;
}

// ---------- форма ----------
let wear = 'parade';
function uniformView(root) {
  const list = () => UNIFORMS.find(group => group.id === wear).items.map(([file, figure, name]) => `<figure><img src="/img/mvd/uniform/${file}.webp" alt="${esc(name)}" loading="lazy" decoding="async"><figcaption><strong>${esc(name)}</strong><small>Рисунок ${figure}</small></figcaption></figure>`).join('');
  root.innerHTML = `<div class="page insignia-page">${head('uniform')}
    <div class="as-pills ins-wear" role="group" aria-label="Вид формы">${UNIFORMS.map(group => `<button type="button" aria-pressed="${group.id === wear}" data-act="wear" data-id="${group.id}">${esc(group.name)}</button>`).join('')}</div>
    <div class="ins-uniforms">${list()}</div>${source(LAW.form)}</div>`;
  actions(root, { wear: button => { wear = button.dataset.id; for (const item of root.querySelectorAll('.ins-wear button')) item.setAttribute('aria-pressed', String(item === button)); root.querySelector('.ins-uniforms').innerHTML = list(); } });
}

export async function render({ root, params }) {
  const view = params.view ?? 'ranks';
  if (view === 'awards') awardsView(root); else if (view === 'patches') patchesView(root); else if (view === 'uniform') uniformView(root); else ranksView(root, view);
}

// ---------- источники фотографий ----------
export async function sources({ root, alive }) {
  const list = await fetch('/img/photo/sources.json').then(answer => answer.json()); if (!alive()) return;
  root.innerHTML = `<div class="page insignia-page">${pageHeader({ title: 'Источники', sub: 'Откуда взяты знаки и фотографии', back: '#/insignia', picture: 'patch' })}
    <section class="card"><h2>Официальные документы</h2>${source(LAW.form)}${source(LAW.awards)}${source(LAW.service)}<p class="ins-source">${icon('image', 17)}<span>Эмблема МВД и фотографии медалей: Викисклад, общественное достояние.</span></p></section>
    <h2 class="as-h2">Фотографии</h2><div class="ins-sources">${Object.entries(list).map(([name, item]) => `<figure><img src="/img/photo/${name}-s.webp" alt="" width="240" height="180" loading="lazy"><figcaption><strong>${esc(item.title)}</strong><small>${esc(item.by)}</small><a href="${esc(item.page)}" target="_blank" rel="noopener">${esc(item.licence)}</a></figcaption></figure>`).join('')}</div></div>`;
}

// ---------- проверка знаний ----------
const shuffle = list => { const out = [...list]; for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; } return out; };
/** Неверные ответы берутся рядом по званию: так вопрос проверяет знание знаков, а не догадку. */
function question(rank) { const at = RANKS.indexOf(rank), near = shuffle(RANKS.filter((item, index) => item !== rank && Math.abs(index - at) <= 4)).slice(0, 3); return { picture: board(rank, { kind: Math.random() < .5 ? 'parade' : 'daily', eager: true }).replace(/alt="[^"]*"/, 'alt="Погон"'), ask: 'Какое это звание?', right: rank.name, options: shuffle([rank, ...near]).map(item => item.name), note: rank.marks }; }
function awardQuestion(item) { const others = shuffle(AWARDS.filter(other => other !== item && other.name !== item.name && !(item.id.startsWith('minsiz') && other.id.startsWith('minsiz')))).slice(0, 3); return { picture: `<img class="mvd-award" src="/img/mvd/award/${item.id}.webp" alt="Награда">`, ask: 'Как называется эта награда?', right: item.name, options: shuffle([item, ...others]).map(other => other.name), note: item.reason }; }

export async function quiz({ root }) {
  const tasks = shuffle([...shuffle(RANKS).slice(0, 7).map(question), ...shuffle(AWARDS).slice(0, 3).map(awardQuestion)]); let step = 0, right = 0; const missed = [];
  const page = body => { root.innerHTML = `<div class="page insignia-page">${pageHeader({ title: 'Проверьте себя', sub: 'Погоны и награды полиции Казахстана', back: '#/insignia', picture: 'patch' })}${body}</div>`; };
  const ask = () => { const task = tasks[step]; page(`<section class="ins-quiz" aria-labelledby="ins-ask"><div class="ins-quiz-view">${task.picture}</div>
      <div><p class="ins-group">Вопрос ${step + 1} из ${tasks.length}</p><h2 id="ins-ask" tabindex="-1">${task.ask}</h2><div class="ins-options">${task.options.map(option => `<button type="button" class="q-opt" data-act="answer" data-v="${esc(option)}">${esc(option)}</button>`).join('')}</div><div class="ins-verdict" aria-live="polite"></div></div></section>`); root.querySelector('#ins-ask').focus({ preventScroll: true }); };
  const finish = () => page(`<section class="card ins-result"><p class="result-pop"><span class="big">${right}</span> из ${tasks.length}</p><h2>${right === tasks.length ? 'Все знаки названы верно' : right >= 7 ? 'Хороший результат' : 'Стоит повторить'}</h2>
      ${missed.length ? `<p>Повторите ${missed.length} ${plural(missed.length, 'знак', 'знака', 'знаков')}:</p><div class="ins-missed">${missed.map(task => `<figure>${task.picture}<figcaption>${esc(task.right)}</figcaption></figure>`).join('')}</div>` : ''}
      <div class="row wrap" style="justify-content:center;gap:10px"><button type="button" class="btn primary" data-act="again">Ещё раз</button><a class="btn" href="#/insignia">К погонам</a></div></section>`);
  actions(root, {
    answer: button => { const task = tasks[step], ok = button.dataset.v === task.right; if (ok) right++; else missed.push(task);
      for (const option of root.querySelectorAll('.q-opt')) { option.disabled = true; if (option.dataset.v === task.right) option.classList.add('is-right'); else if (option === button) option.classList.add('is-wrong'); }
      root.querySelector('.ins-verdict').innerHTML = `<p><b>${ok ? 'Верно.' : `Правильный ответ: ${esc(task.right.toLowerCase())}.`}</b> ${esc(task.note)}</p><button type="button" class="btn primary" data-act="next">${step + 1 < tasks.length ? 'Дальше' : 'Результат'}</button>`; root.querySelector('[data-act=next]').focus(); },
    next: () => { step++; if (step < tasks.length) ask(); else finish(); }, again: () => quiz({ root }),
  });
  ask();
}

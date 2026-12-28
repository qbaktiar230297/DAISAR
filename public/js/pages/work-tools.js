import { dropzones, esc, icon, pageHeader, toneOf } from '../ui.js';
import { state } from '../state.js';
import { EXERCISES } from '../fitness/config.js';
import { TOOLS, TOOL_ROLES, TRAINING_ROLES, toolSection } from '../work-tools.js';

const ENGINES = {
  sport: () => import('../vision/sport.js'),
  documents: () => import('../vision/documents.js'),
  camera: () => import('../vision/camera-tools.js'),
};

export async function render({ root, path, query, alive }) {
  const [id, tool] = Object.entries(TOOLS).find(([, entry]) => entry.path === path.replace(/\/$/, ''));
  let back = tool.parent;
  const canTrain = TRAINING_ROLES.includes(state.me.role);
  if (tool.nav === 'prep' && !canTrain) back = '#/profile';
  if (tool.nav === 'community' && state.me.role === 'candidate') back = '#/';
  if (tool.nav === 'activity' && query.from === 'profile') back = '#/profile/docs';
  if (id === 'redact' && query.from === 'awards') back = '#/awards';
  const exercise = canTrain && id === 'face' && Object.hasOwn(EXERCISES, query.exercise) ? EXERCISES[query.exercise] : null;
  const variant = exercise?.variants && Object.hasOwn(exercise.variants, query.variant) ? query.variant : '';
  const workoutQuery = exercise ? `&exercise=${exercise.id}${variant ? `&variant=${encodeURIComponent(variant)}` : ''}` : '';
  if (exercise) back = `#/fitness/${exercise.id}${variant ? `?variant=${encodeURIComponent(variant)}` : ''}`;
  if (id === 'photo' && query.code) back = `#/equipment?code=${encodeURIComponent(query.code)}`;
  root.innerHTML = `<div class="page wide workspace-secondary vision-page workflow-page" style="--art:url('/img/art/${tool.art}.webp');--deep:var(--deep-${toneOf(tool.art)})">
    ${pageHeader({ title: tool.title, sub: tool.description, back: back || '#/', picture: tool.art })}
    ${id === 'face' && canTrain ? `<p class="mb12"><a class="btn" href="#/fitness/face?from=camera${workoutQuery}">${icon('scan-face', 16)} Сверить со своим шаблоном</a></p>` : ''}
    <div class="as-tool"><div class="workflow-body"><p class="muted" role="status">Загрузка…</p></div>
      <details class="as-howto" ${matchMedia('(min-width: 1040px)').matches ? 'open' : ''}><summary>Порядок действий ${icon('chevron-down', 20)}</summary><ol>${tool.steps.map(step => `<li>${esc(step)}</li>`).join('')}</ol><p>${icon('info', 18)}<span>${esc(tool.note)}</span></p></details></div>
    ${id === 'inventory' ? toolSection('Состояние и осмотр', ['photo', 'uniform']) : ''}
  </div>`;
  const mod = await ENGINES[tool.engine]();
  if (!alive()) return;
  const body = root.querySelector('.workflow-body');
  await mod.mount(body, id, { alive, query });
  if (alive()) dropzones(body);
}

export function legacy({ params, query }) {
  const id = Object.hasOwn(TOOLS, query.tool) ? query.tool : null;
  const role = state.me?.role;
  const canTrain = TRAINING_ROLES.includes(role);
  const tool = id && TOOL_ROLES.includes(role) ? TOOLS[id] : null;
  const context = new URLSearchParams();
  if (id === 'face' && canTrain && Object.hasOwn(EXERCISES, query.exercise)) {
    const exercise = EXERCISES[query.exercise];
    context.set('exercise', exercise.id);
    if (exercise.variants && Object.hasOwn(exercise.variants, query.variant)) context.set('variant', query.variant);
  }
  if (tool?.nav === 'activity' && query.from === 'profile') context.set('from', 'profile');
  if (id === 'redact' && query.from === 'awards') context.set('from', 'awards');
  if (id === 'photo' && query.code) context.set('code', query.code);
  const target = tool ? '#' + tool.path + (context.size ? '?' + context : '') : null;
  const fallback = { sport: canTrain ? '#/fitness' : '#/profile', documents: '#/activity/docs', camera: '#/equipment' };
  location.replace(target || (Object.hasOwn(fallback, params.group) ? fallback[params.group] : canTrain ? '#/prep' : '#/equipment'));
}

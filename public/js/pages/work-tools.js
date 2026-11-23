import { esc, icon, pageHeader } from '../ui.js';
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
  let back = tool.parent, section = tool.section;
  const canTrain = TRAINING_ROLES.includes(state.me.role);
  if (tool.nav === 'prep' && !canTrain) back = '#/profile';
  if (tool.nav === 'community' && state.me.role === 'candidate') back = '#/';
  if (tool.nav === 'activity' && query.from === 'profile') {
    back = '#/profile/docs';
    section = 'Документы профиля';
  }
  if (id === 'redact' && query.from === 'awards') {
    back = '#/awards';
    section = 'Награды';
  }
  const exercise = canTrain && id === 'face' && Object.hasOwn(EXERCISES, query.exercise) ? EXERCISES[query.exercise] : null;
  const variant = exercise?.variants && Object.hasOwn(exercise.variants, query.variant) ? query.variant : '';
  const workoutQuery = exercise ? `&exercise=${exercise.id}${variant ? `&variant=${encodeURIComponent(variant)}` : ''}` : '';
  if (exercise) back = `#/fitness/${exercise.id}${variant ? `?variant=${encodeURIComponent(variant)}` : ''}`;
  if (id === 'photo' && query.code) back = `#/equipment?code=${encodeURIComponent(query.code)}`;
  root.innerHTML = `<div class="page wide vision-page workflow-page">
    ${pageHeader({ title: tool.title, sub: section, back: back || '#/' })}
    <div class="workflow-intro" data-engine="${tool.engine}">
      <span class="workflow-icon">${icon(tool.icon, 24)}</span><p>${esc(tool.description)}</p>
      ${id === 'face' && canTrain ? `<a class="btn" href="#/fitness/face?from=camera${workoutQuery}">${icon('scan-face', 16)} Сверить со своим шаблоном</a>` : ''}
    </div>
    <div class="workflow-body"><p class="muted" role="status">Загрузка…</p></div>
    ${id === 'inventory' ? toolSection('Состояние и осмотр', ['photo', 'uniform']) : ''}
  </div>`;
  const mod = await ENGINES[tool.engine]();
  if (alive()) await mod.mount(root.querySelector('.workflow-body'), id, { alive, query });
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

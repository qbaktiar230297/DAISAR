// Проверка готовности камеры перед тренировкой: виден ли человек, помещаются ли нужные части тела, достаточна ли уверенность.
import { Pose, LM, pickSide, sideGroup } from './pose.js';
import { distance } from './math.js';
import { EXERCISES, TRACKING } from './config.js';

const NEED = {
  arms: { label: 'Руки', ids: sideGroup('shoulder', 'elbow', 'wrist'), miss: 'Покажите руки полностью' },
  legs: { label: 'Ноги', ids: sideGroup('hip', 'knee', 'ankle'), miss: 'Покажите ноги полностью' },
  knees: { label: 'Колени', ids: sideGroup('shoulder', 'hip', 'knee'), miss: 'Покажите плечи, таз и колени' },
  body: { label: 'Тело', ids: sideGroup('shoulder', 'hip', 'ankle'), miss: 'Покажите всё тело: плечи, таз и лодыжки' },
  torso: { label: 'Корпус', ids: sideGroup('shoulder', 'hip'), miss: 'Покажите корпус от плеч до таза' },
};
const EDGE = 0.015;

/** Человек повёрнут к камере лицом или по диагонали: плечи на картинке широкие по сравнению с корпусом. */
function facesCamera(pose) {
  const left = pose.pt(LM.L_SHOULDER), right = pose.pt(LM.R_SHOULDER), torso = pose.torsoLength(0.3);
  return !!left && !!right && !!torso && distance({ x: left.x, y: left.y }, { x: right.x, y: right.y }) >= 0.5 * torso;
}

/** frame — как у анализаторов. Возвращает { person, ready, items:[{id,label,ok}], message, level }. */
export function checkReadiness(frame, exerciseId, { minVis = TRACKING.minVisibility } = {}) {
  const def = EXERCISES[exerciseId];
  if (frame?.candidates > 1) return { person: true, ready: false, items: [], message: 'В кадре несколько человек. Останьтесь в зоне упражнения один.', level: 'warn' };
  if (!frame?.lm) return { person: false, ready: false, items: [], message: 'Человек не обнаружен — встаньте в кадр', level: 'warn' };
  const pose = new Pose(frame, minVis);
  const items = [];
  let outOfFrame = false, confSum = 0, confN = 0;
  for (const key of def.needFacing && facesCamera(pose) ? def.needFacing : def.need) {
    if (key === 'head') { const ok = pose.inFrame(LM.NOSE); items.push({ id: key, label: 'Голова', ok, miss: 'Покажите голову' }); continue; }
    const n = NEED[key]; const side = pickSide(pose, n.ids, minVis);
    items.push({ id: key, label: n.label, ok: !!side, miss: n.miss });
    const ids = side ? (side === 'both' ? [...n.ids.left, ...n.ids.right] : n.ids[side]) : [];
    for (const i of ids) {
      const p = frame.lm[i]; confSum += pose.vis(i); confN++;
      if (p && (p.x < EDGE || p.x > 1 - EDGE || p.y < EDGE || p.y > 1 - EDGE)) outOfFrame = true;
    }
  }
  const conf = confN ? confSum / confN : 0;
  const missing = items.find(i => !i.ok);
  if (missing) return { person: true, ready: false, items, conf, message: missing.miss, level: 'warn' };
  if (outOfFrame) return { person: true, ready: false, items, conf, message: 'Встаньте дальше — часть тела у края кадра', level: 'warn' };
  if (conf < 0.62) return { person: true, ready: false, items, conf, message: 'Улучшите освещение — суставы определяются неуверенно', level: 'warn' };
  return { person: true, ready: true, items, conf, message: 'Камера готова', level: 'ok' };
}

// Подтягивания. Фазы: DEAD_HANG → PULLING_UP → TOP → LOWERING → DEAD_HANG.
// Сигнал — насколько плечи ниже кистей, в долях виса самого человека: 1 — вис, 0 — плечи поднялись до кистей.
// Кисти держат перекладину и стоят на месте: если движутся они, а не тело, это не подтягивание. Поэтому у перекладины, где кисти
// закрыты головой и плечами, хватает их места, запомненного в висе.
// ВАЖНО: MediaPipe не видит перекладину. Без отметки (setBar, setBarLine) подбородок сравнивается с линией кистей. Граница
// подобрана по размеченным видео: scripts/labels/pullups.csv, точность — в docs/AI_FITNESS.md. Точнее — отметить перекладину
// и не двигать камеру.
import { LEVEL } from './base.js';
import { RangeAnalyzer } from './range.js';
import { sideGroup, SIDE_IDS, LM } from '../pose.js';
import { TimeWindow, clamp, distance, isNum, mean } from '../math.js';

const SIDES = ['left', 'right'];
const ARM = sideGroup('shoulder', 'elbow', 'wrist');
const MIN_BAR_SPAN = 0.06;
const NOSE_TO_MOUTH = 0.08;    // рот ниже носа, доля виса
const WRIST_BELOW_BAR = 0.12;  // MediaPipe ставит кисть ниже перекладины, доля виса
const OWN_CHIN_MAX = 0.12;     // более низкую верхнюю точку калибровка не разрешает
const SPREAD = 0.06;           // насколько плавно меняется уверенность возле границы

function barPoint(point) {
  return point && [point.x, point.y].every(value => isNum(value) && value >= 0 && value <= 1);
}

export class PullupAnalyzer extends RangeAnalyzer {
  constructor(opts = {}) {
    super('pullups', opts);
    this.barY = isNum(opts.barY) ? opts.barY : null; // нормализованная y перекладины на кадре (0..1) или null
    this.barLine = null;
    if (opts.barLine) this.setBarLine(opts.barLine.start, opts.barLine.end);
  }
  get phases() { return ['DEAD_HANG', 'PULLING_UP', 'TOP', 'LOWERING']; }
  get texts() {
    return {
      ready: 'Готово. Подтягивайтесь', start: 'Начни с полного виса', unfinished: 'Выпрямляй руки полностью',
      height: 'Поднимись выше', sway: 'Не раскачивайся', 'head-missing': 'В верхней точке не видно голову', 'bar-coverage': 'Займите место между отметками перекладины',
    };
  }
  onResetCycle() { super.onResetCycle(); this.sway = Object.fromEntries(SIDES.map(s => [s, new TimeWindow(this.cfg.swayWindowMs)])); this.handsT = null; }

  /** Отметка перекладины пользователем: y на кадре в нормализованных координатах (0 — верх кадра). Камера после этого не должна двигаться. */
  setBar(y) {
    this.barY = isNum(y) ? Math.min(Math.max(y, 0), 1) : null;
    this.barLine = null;
    this.resetCycle();
  }

  setBarLine(first, second) {
    if (!barPoint(first) || !barPoint(second) || Math.abs(first.x - second.x) < MIN_BAR_SPAN) return false;
    const [start, end] = first.x < second.x ? [first, second] : [second, first];
    this.barLine = { start: { ...start }, end: { ...end } };
    this.barY = null;
    this.resetCycle();
    return true;
  }

  get barCalibrated() { return !!this.barLine || isNum(this.barY); }

  barHeightAt(x) {
    if (!this.barLine) return this.barY;
    const { start, end } = this.barLine;
    if (!isNum(x) || x < start.x || x > end.x) return null;
    return start.y + (end.y - start.y) * (x - start.x) / (end.x - start.x);
  }

  update(frame, options) {
    const result = super.update(frame, options);
    if (result.tracking !== 'tracking' && this.holdStart) this.holdStart.start = null;
    return result;
  }

  visibility(pose) {
    const seen = SIDES.some(s => (this.base ? [SIDE_IDS.shoulder[s]] : ARM[s]).every(id => pose.inFrame(id)));
    return seen ? { ok: true } : { ok: false, hint: 'Кисти и плечи должны быть видны' };
  }

  measure(pose, t) {
    const [left, right] = SIDES.map(s => this.measureArm(pose, s)), arms = [left, right].filter(a => a?.wrist);
    const elbow = arms.length ? mean(arms.map(a => a.elbow)) : null, height = arms.length ? mean(arms.map(a => a.shoulderY - a.wrist.y)) : null;
    const torso = pose.torsoLength(0.3), gap = torso && isNum(height) ? height / torso : null; // >0 — плечи ниже кистей (вис)
    const head = ids => { const seen = ids.filter(id => pose.inFrame(id, 0.35)).map(id => pose.pt(id, 0.35)); return seen.length ? { x: mean(seen.map(p => p.x)) / pose.aspect, y: mean(seen.map(p => p.y)) } : null; };
    const mouth = head([LM.MOUTH_L, LM.MOUTH_R]), nose = head([LM.NOSE]), swayRange = this.measureSway(pose, t, torso);
    const metrics = { elbow, gap, chinAbove: null, swayRange, torso, barCalibrated: this.barCalibrated, criterion: this.barCalibrated ? 'bar' : 'wrists' };
    this.highlight = [LM.L_ELBOW, LM.R_ELBOW, LM.L_SHOULDER, LM.R_SHOULDER, LM.NOSE];
    if (this.phase === 'SEARCHING' && !(height > 0)) return { valid: false, hint: 'Кисти должны быть выше плеч — возьмитесь за перекладину', metrics };
    const m = { valid: true, primary: elbow, left, right, elbow, height, gap, mouth, nose, swayRange, metrics };
    const chin = this.base ? this.compare(m)?.chin : null;
    if (isNum(chin)) metrics.chinAbove = chin <= this.chinLimit;
    return m;
  }
  /** Одна рука на картинке, единица — высота кадра. У перекладины может быть видно только плечо. */
  measureArm(pose, s) {
    if (!pose.inFrame(SIDE_IDS.shoulder[s])) return null;
    const shoulderY = pose.pt(SIDE_IDS.shoulder[s]).y, wrist = pose.pt(SIDE_IDS.wrist[s]);
    if (!ARM[s].every(id => pose.inFrame(id))) return { shoulderY, wrist: null, elbow: null };
    return { shoulderY, wrist: { x: wrist.x, y: wrist.y }, elbow: Math.max(pose.angle2d(...ARM[s]) ?? 0, pose.angle(...ARM[s]) ?? 0) };
  }
  /** Раскачивание — размах наклона корпуса: насколько таз уходит вбок относительно плеч, в длинах торса. */
  measureSway(pose, t, torso) {
    if (!torso) return 0;
    const ranges = SIDES.flatMap(s => {
      if (!pose.inFrame(SIDE_IDS.hip[s], 0.3) || !pose.inFrame(SIDE_IDS.shoulder[s])) return [];
      this.sway[s].push(t, (pose.pt(SIDE_IDS.hip[s], 0.3).x - pose.pt(SIDE_IDS.shoulder[s]).x) / torso);
      return this.sway[s].span > 400 ? [this.sway[s].range(0.1)] : [];
    });
    return mean(ranges) ?? 0;
  }

  isStart(m, loose = false) {
    const { cfg } = this;
    return m.height > 0 && m.elbow >= (loose ? cfg.hangElbowExit : cfg.hangElbow) && (!isNum(m.gap) || m.gap >= cfg.hangGapMin) && (loose || m.swayRange <= cfg.swayMax);
  }

  hand(m, s) { return { height: m[s].shoulderY - m[s].wrist.y, wrist: { ...m[s].wrist } }; }
  stance(m) { return { ...Object.fromEntries(SIDES.filter(s => m[s]?.wrist).map(s => [s, this.hand(m, s)])), height: m.height, elbow: m.elbow }; }
  /**
   * Поза в долях виса. null — хват отпущен. chin — насколько рот ниже (больше нуля) или выше линии хвата. Линия — посередине между
   * местом кистей сейчас и в висе: кисть, закрытую головой, MediaPipe рисует ниже настоящей, и по ней одной верх казался бы выше.
   */
  compare(m) {
    const { base, cfg } = this, known = SIDES.filter(s => base[s]?.height > 0), seen = known.filter(s => m[s]?.wrist);
    const held = seen.filter(s => distance(m[s].wrist, base[s].wrist) <= cfg.handShift * base.height);
    if (seen.length && !held.length) return null;
    const shift = held.length ? mean(held.map(s => m[s].wrist.y - base[s].wrist.y)) : 0, grip = Object.fromEntries(known.map(s => [s, held.includes(s) ? m[s].wrist.y : base[s].wrist.y + shift]));
    const sides = held.length ? held : known.filter(s => m[s]);
    if (!sides.length) return null;
    const head = m.mouth ?? (m.nose && { x: m.nose.x, y: m.nose.y + NOSE_TO_MOUTH * base.height });
    const bar = this.barCalibrated && head ? this.barHeightAt(head.x) : null, line = !this.barCalibrated ? mean(known.flatMap(s => [grip[s], base[s].wrist.y])) : isNum(bar) ? bar + WRIST_BELOW_BAR * base.height : null;
    return {
      height: mean(sides.map(s => (m[s].shoulderY - grip[s]) / base[s].height)), elbow: held.length ? mean(held.map(s => m[s].elbow)) : null, sway: m.swayRange,
      chin: head && isNum(line) ? (head.y - line) / base.height : null, headSeen: head ? 1 : 0,
    };
  }
  follow(m, tau, dt = 33) {
    const k = 1 - Math.exp(-dt / tau), { base } = this, blend = (from, to) => from + k * (to - from);
    for (const s of SIDES) {
      if (!m[s]?.wrist) continue;
      const hand = this.hand(m, s);
      if (!base[s]) { base[s] = hand; continue; } // вторая рука показалась позже
      base[s].height = blend(base[s].height, hand.height);
      for (const key of ['x', 'y']) base[s].wrist[key] = blend(base[s].wrist[key], hand.wrist[key]);
    }
    for (const key of ['height', 'elbow']) if (isNum(m[key])) base[key] = blend(base[key], m[key]);
  }

  /** Личная граница из калибровки может быть только мягче общей. */
  get chinLimit() { const { chin, ownChin } = this.cfg; return isNum(ownChin) ? clamp(ownChin, chin, Math.max(chin, OWN_CHIN_MAX)) : chin; }
  judge(r) {
    const { cfg } = this, top = this.extreme(r), limit = this.chinLimit;
    if (!isNum(top.chin)) return { ok: false, reason: top.headSeen ? 'bar-coverage' : 'head-missing' };
    const p = 1 / (1 + Math.exp((top.chin - limit) / SPREAD));
    if (top.chin > limit) return { ok: false, reason: 'height', chin: top.chin, p };
    if (cfg.swayBlocksCount && Math.max(...r.samples.map(s => s.sway)) > cfg.swayMax) return { ok: false, reason: 'sway', chin: top.chin, p };
    return { ok: true, chin: top.chin, p };
  }
  summary(r) { return { ...super.summary(r), sway: Number(Math.max(...r.samples.map(s => s.sway)).toFixed(2)) }; }

  watch(m, t) {
    if (!this.base || m.left?.wrist || m.right?.wrist) this.handsT = t;
    else if (t - this.handsT > this.cfg.handsLostMs) this.resetCycle(); // хвата не видно слишком долго
    this.warning = this.phase !== 'SEARCHING' && m.swayRange > this.cfg.swayMax;
    if (this.warning) this.say('sway', this.texts.sway, LEVEL.warn, { cooldownMs: 3500, priority: 2 });
  }

  /** Пробное подтягивание задаёт личную верхнюю точку: кто пока не достаёт подбородком, тренируется в своём диапазоне. */
  adapt(rom, poses) {
    const heights = poses.map(m => m.height), hang = Math.max(...heights), top = Math.min(...heights);
    if (top > (1 - 1.2 * this.cfg.minDrop) * hang) return { applied: false, reason: 'Слишком малая амплитуда — оставлены стандартные пороги' };
    this.base = null;
    for (const m of poses.filter(m => m.height >= top + 0.95 * (hang - top))) if (this.base) this.follow(m, 150); else this.base = this.stance(m);
    const samples = poses.filter(m => m.height <= top + 0.08 * (hang - top)).map(m => this.compare(m)).filter(Boolean), chin = samples.length ? this.typical(samples).chin : null;
    if (!isNum(chin)) return { applied: false, reason: 'В верхней точке не видно головы или кистей — оставлены стандартные пороги' };
    this.overrides = { ...this.overrides, ownChin: chin + 0.04 };
    this.cfg = this.buildConfig();
    return { applied: true, low: Math.round(rom.min), high: Math.round(rom.max) };
  }
}

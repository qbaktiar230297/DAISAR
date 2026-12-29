// Отжимания. Фазы: TOP → DESCENDING → BOTTOM → ASCENDING → TOP.
// Сигнал — высота плеч над кистями в долях верхней точки самого человека. Фиксированные углы локтей не подходят: сбоку
// MediaPipe видит прямую руку согнутой до 130°, поэтому счётчик по углам пропускал почти все повторы.
// Кисти в упоре стоят на месте: рука, чья кисть «уехала», распознана неверно и в этом кадре не учитывается.
// Достаточно ли низко опустился человек, решает обученная модель (pushup-model.js).
import { LEVEL } from './base.js';
import { RangeAnalyzer } from './range.js';
import { pickSide, sideGroup, SIDE_IDS, LM } from '../pose.js';
import { inclinationFromVertical, calculateBodyAlignment, distance, isNum, mean } from '../math.js';
import { pushupFeatures, armAngle, judgePushup } from '../pushup-model.js';

const SIDES = ['left', 'right'];
const ARM = sideGroup('shoulder', 'elbow', 'wrist');
const TORSO = sideGroup('shoulder', 'hip');
const flat = p => ({ x: p.x, y: p.y });

export class PushupAnalyzer extends RangeAnalyzer {
  constructor(opts = {}) {
    // У самого пола MediaPipe теряет человека дольше, чем в других упражнениях. Повтор продолжится, только если кисти на месте.
    super('pushups', { ...opts, tracking: { cycleInvalidateMs: 1500, ...opts.tracking } });
  }
  get phases() { return ['TOP', 'DESCENDING', 'BOTTOM', 'ASCENDING']; }
  get texts() { return { ready: 'Готово. Начинайте', start: 'Прими упор лёжа, руки прямые', depth: 'Опустись ниже' }; }
  /** Пробное отжимание задаёт личную глубину: кто не может опуститься ниже, тренируется в своём диапазоне. */
  adapt(rom, poses) {
    const heights = poses.map(m => m.height), top = Math.max(...heights), low = Math.min(...heights);
    if (low > (1 - 1.5 * this.cfg.minDrop) * top) return { applied: false, reason: 'Слишком малая амплитуда — оставлены стандартные пороги' };
    this.base = null;
    for (const m of poses.filter(m => m.height >= low + 0.95 * (top - low))) if (this.base) this.follow(m, 150); else this.base = this.stance(m);
    const samples = poses.filter(m => m.height <= low + 0.08 * (top - low)).map(m => this.compare(m)).filter(Boolean);
    if (!samples.length) return { applied: false, reason: 'Кисти сдвинулись с места — оставлены стандартные пороги' };
    this.overrides = { ...this.overrides, depth: armAngle(pushupFeatures(this.base, this.typical(samples))) + 3 };
    this.cfg = this.buildConfig();
    return { applied: true, low: Math.round(rom.min), high: Math.round(rom.max) };
  }
  onResetCycle() { super.onResetCycle(); this.bodyBadSince = null; }

  visibility(pose) {
    if (!pickSide(pose, ARM)) return { ok: false, hint: 'Покажите руки полностью: плечи, локти и кисти' };
    if (!pickSide(pose, TORSO, 0.3)) return { ok: false, hint: 'Покажите всё тело: плечи, таз и лодыжки' };
    return { ok: true };
  }

  measure(pose) {
    const { cfg } = this;
    const center = (name, minVis) => { const seen = SIDES.map(s => pose.pt(SIDE_IDS[name][s], minVis)).filter(Boolean); return seen.length ? { x: mean(seen.map(p => p.x)), y: mean(seen.map(p => p.y)) } : null; };
    const [left, right] = SIDES.map(s => this.measureArm(pose, s)), arms = [left, right].filter(Boolean);
    const shoulder = center('shoulder', 0.3), hip = center('hip', 0.3), ankle = center('ankle', 0.35);
    if (!arms.length || !shoulder || !hip) return { valid: false, hint: 'Не удаётся уверенно определить положение тела' };
    const own = key => mean(arms.map(a => a[key])), reach = own('reach'), wristY = mean(arms.map(a => a.wrist.y));
    const incl = ankle ? inclinationFromVertical(shoulder, ankle) : null, align = ankle ? calculateBodyAlignment(shoulder, hip, ankle) : null, torso = pose.torsoLength(0.3);
    const metrics = { elbow: own('elbow'), incl, bodyAngle: align?.angle ?? null, deviation: align?.deviation ?? null, torso };
    // Упор лёжа с любой стороны: стопы не ниже кистей, а если ног не видно (съёмка спереди) — таз не ниже плеч на длину руки
    const lying = ankle ? ankle.y - wristY <= cfg.maxFeetDrop * reach : hip.y - shoulder.y <= cfg.maxHipDrop * reach;
    if (!lying) return { valid: false, hint: 'Прими упор лёжа боком или лицом к камере', metrics };
    this.highlight = [LM.L_ELBOW, LM.R_ELBOW, LM.L_SHOULDER, LM.R_SHOULDER];
    const l = pose.pt(LM.L_SHOULDER, 0.3), r = pose.pt(LM.R_SHOULDER, 0.3);
    return { valid: true, primary: metrics.elbow, left, right, height: own('height'), elbow: metrics.elbow, width: l && r ? Math.abs(l.x - r.x) : null, ankleY: ankle?.y ?? null, side: incl !== null && incl >= cfg.plankMinInclination, align, metrics };
  }
  /** Одна рука на картинке, единица — высота кадра. */
  measureArm(pose, s) {
    const [shoulder, elbow, wrist] = ['shoulder', 'elbow', 'wrist'].map(name => pose.pt(SIDE_IDS[name][s]));
    if (!shoulder || !elbow || !wrist) return null;
    return {
      height: wrist.y - shoulder.y, upper: elbow.y - shoulder.y, reach: distance(flat(shoulder), flat(elbow)) + distance(flat(elbow), flat(wrist)),
      elbow: Math.max(pose.angle2d(...ARM[s]) ?? 0, pose.angle(...ARM[s]) ?? 0), wrist: flat(wrist), seen: Math.min(shoulder.v, elbow.v, wrist.v),
    };
  }

  isStart(m, loose = false) { return m.height > 0 && m.elbow >= (loose ? this.cfg.topElbowExit : this.cfg.topElbow); }

  /** Исходное положение: рука сбоку — та, что ближе к камере, спереди — обе. */
  stance(m) {
    const width = m.width ?? 0, sides = SIDES.filter(s => m[s]?.height > 0), best = Math.max(...sides.map(s => m[s].seen));
    const used = width < 0.35 * m.height ? sides.filter(s => m[s].seen === best) : sides;
    return { ...Object.fromEntries(used.map(s => [s, { height: m[s].height, upper: m[s].upper, wrist: { ...m[s].wrist } }])), height: m.height, elbow: m.elbow, width: m.width, ankleY: m.ankleY };
  }
  /** Поза в долях исходного положения. null — ни одна рука не стоит на своём месте. */
  compare(m) {
    const { base, cfg } = this, sides = SIDES.filter(s => m[s] && base[s] && distance(m[s].wrist, base[s].wrist) <= cfg.handShift * base[s].height);
    if (!sides.length) return null;
    const part = key => mean(sides.map(s => m[s][key] / base[s].height));
    return { height: part('height'), upper: part('upper'), elbow: mean(sides.map(s => m[s].elbow)) };
  }
  follow(m, tau, dt = 33) {
    const k = 1 - Math.exp(-dt / tau), { base } = this, blend = (from, to) => isNum(to) ? isNum(from) ? from + k * (to - from) : to : from;
    for (const s of SIDES) if (base[s] && m[s]) { for (const key of ['height', 'upper']) base[s][key] = blend(base[s][key], m[s][key]); for (const key of ['x', 'y']) base[s].wrist[key] = blend(base[s].wrist[key], m[s].wrist[key]); }
    for (const key of ['height', 'elbow', 'width', 'ankleY']) base[key] = blend(base[key], m[key]);
  }
  judge(r) { return judgePushup(pushupFeatures(this.base, this.extreme(r)), this.mode, this.cfg.depth); }

  /** Провисание и «домик» видны только сбоку. */
  watch(m, t) {
    const { cfg, moving } = this;
    const dev = m.side ? m.align?.deviation : null, ang = m.align?.angle;
    let bad = null;
    if (moving && isNum(dev) && isNum(ang) && ang < cfg.bodyLineMin) { if (dev > cfg.sagDeviation) bad = 'sag'; else if (dev < -cfg.pikeDeviation) bad = 'pike'; }
    if (bad) { this.bodyBadSince = this.bodyBadSince ?? t; if (t - this.bodyBadSince >= cfg.bodyWarnMs) { this.warning = true; this.say('body', 'Держи корпус ровно', LEVEL.warn, { cooldownMs: 3000, priority: 2 }); } }
    else { this.bodyBadSince = null; this.warning = false; }
  }
}

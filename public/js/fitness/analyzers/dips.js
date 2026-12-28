// Брусья. Фазы: TOP_SUPPORT → DESCENDING → BOTTOM → ASCENDING → TOP_SUPPORT.
// Сигнал — высота плеч над кистями в долях упора самого человека: 1 — упор на прямых руках. Кисти держат брусья и стоят на месте.
// Глубина — наклон плечевой кости к полу: в упоре она почти отвесна, в нижней точке должна стать параллельной полу. Угол считается
// по высоте плеча над локтем: высоты не зависят от того, сбоку стоит камера или спереди.
// От отжиманий брусья отличает вертикальный корпус. ВАЖНО: открытых видео с размеченными подходами на брусьях нет, поэтому границы
// заданы геометрией и на реальных подходах не измерены (см. docs/AI_FITNESS.md).
import { LEVEL } from './base.js';
import { RangeAnalyzer } from './range.js';
import { sideGroup, SIDE_IDS, LM } from '../pose.js';
import { TimeWindow, clamp, distance, inclinationFromVertical, isNum, mean } from '../math.js';

const SIDES = ['left', 'right'];
const ARM = sideGroup('shoulder', 'elbow', 'wrist');
const OWN_DEPTH_MAX = 35; // более мелкую нижнюю точку калибровка не разрешает
const SPREAD = 4;         // насколько плавно меняется уверенность возле границы, градусы

export class DipAnalyzer extends RangeAnalyzer {
  constructor(opts) { super('dips', opts); }
  get phases() { return ['TOP_SUPPORT', 'DESCENDING', 'BOTTOM', 'ASCENDING']; }
  get texts() { return { ready: 'Готово. Опускайтесь', start: 'Прими упор на брусьях, руки прямые', unfinished: 'Выпрями руки полностью', depth: 'Опустись ниже', sway: 'Избегай сильного раскачивания' }; }
  onResetCycle() { super.onResetCycle(); this.sway = new TimeWindow(1500); }

  visibility(pose) {
    // в нижней точке кисть бывает закрыта корпусом — тогда хватает её места, запомненного в упоре
    const seen = SIDES.some(s => (this.base ? ARM[s].slice(0, 2) : ARM[s]).every(id => pose.inFrame(id)));
    if (!seen) return { ok: false, hint: 'Покажите руки полностью: плечи, локти и кисти' };
    if (![LM.L_HIP, LM.R_HIP].some(id => pose.vis(id) >= pose.minVis)) return { ok: false, hint: 'Покажите корпус до таза' };
    return { ok: true };
  }

  measure(pose, t) {
    const [left, right] = SIDES.map(s => this.measureArm(pose, s)), arms = [left, right].filter(a => a?.wrist);
    const middle = (a, b, minVis) => pose.mid(a, b, minVis) || pose.pt(a, minVis) || pose.pt(b, minVis);
    const shoulder = middle(LM.L_SHOULDER, LM.R_SHOULDER, 0.3), hip = middle(LM.L_HIP, LM.R_HIP, 0.3), knee = middle(LM.L_KNEE, LM.R_KNEE, 0.35), torso = pose.torsoLength(0.3);
    if (!shoulder || !hip || !torso) return { valid: false, hint: 'Не удаётся уверенно определить положение тела' };
    const elbow = mean(arms.map(a => a.elbow)), height = mean(arms.map(a => a.wrist.y - a.shoulderY)), incl = inclinationFromVertical(hip, shoulder), gap = isNum(height) ? height / torso : null; // >0 — плечи выше кистей
    if (knee) this.sway.push(t, (knee.x - hip.x) / torso);
    const swayRange = this.sway.span > 400 ? this.sway.range(0.1) : 0;
    const metrics = { elbow, gap, incl, torso, swayRange };
    this.highlight = [LM.L_ELBOW, LM.R_ELBOW, LM.L_SHOULDER, LM.R_SHOULDER];
    if (!isNum(incl) || incl > this.cfg.torsoMaxInclination || (this.phase === 'SEARCHING' && !(height > 0))) return { valid: false, hint: 'Прими упор на брусьях: корпус вертикально', metrics };
    const m = { valid: true, left, right, elbow, height, gap, swayRange, metrics, primary: elbow };
    metrics.depth = this.base ? this.compare(m)?.angle ?? null : null;
    return m;
  }
  measureArm(pose, s) {
    const [shoulder, elbow, wrist] = ARM[s].map(id => pose.inFrame(id) ? pose.pt(id) : null);
    if (!shoulder || !elbow) return null;
    return { shoulderY: shoulder.y, elbowY: elbow.y, wrist: wrist && { x: wrist.x, y: wrist.y }, elbow: wrist ? Math.max(pose.angle2d(...ARM[s]) ?? 0, pose.angle(...ARM[s]) ?? 0) : null };
  }

  isStart(m, loose = false) { return m.elbow >= (loose ? this.cfg.topElbowLoose : this.cfg.topElbow) && m.gap >= this.cfg.supportGapMin; }

  hand(m, s) { const arm = m[s]; return { height: arm.wrist.y - arm.shoulderY, upper: arm.elbowY - arm.shoulderY, wrist: { ...arm.wrist } }; }
  stance(m) { return { ...Object.fromEntries(SIDES.filter(s => m[s]?.wrist).map(s => [s, this.hand(m, s)])), height: m.height, elbow: m.elbow }; }
  /** Поза в долях упора. angle — наклон плечевой кости к полу: 90° в упоре, 0° параллельно, меньше нуля — ниже. null — руки сняты с брусьев. */
  compare(m) {
    const { base, cfg } = this, known = SIDES.filter(s => m[s] && base[s]?.height > 0 && base[s].upper > 0), seen = known.filter(s => m[s].wrist);
    const held = seen.filter(s => distance(m[s].wrist, base[s].wrist) <= cfg.handShift * base.height), sides = held.length ? held : seen.length ? [] : known;
    if (!sides.length) return null;
    const share = s => {
      const { height, upper, wrist } = base[s], grip = held.length ? m[s].wrist.y : wrist.y, lifted = grip - m[s].shoulderY;
      return mean([(m[s].elbowY - m[s].shoulderY) / upper, (lifted - (height - upper)) / upper]); // по локтю и по кисти: предплечье почти отвесно
    };
    return {
      height: mean(sides.map(s => ((held.length ? m[s].wrist.y : base[s].wrist.y) - m[s].shoulderY) / base[s].height)),
      angle: mean(sides.map(s => Math.asin(clamp(share(s), -1, 1)) * 180 / Math.PI)), elbow: mean(sides.map(s => m[s].elbow).filter(isNum)), sway: m.swayRange,
    };
  }
  follow(m, tau, dt = 33) {
    const k = 1 - Math.exp(-dt / tau), { base } = this, blend = (from, to) => from + k * (to - from);
    for (const s of SIDES) {
      if (!m[s]?.wrist) continue;
      const hand = this.hand(m, s);
      if (!base[s]) { base[s] = hand; continue; }
      for (const key of ['height', 'upper']) base[s][key] = blend(base[s][key], hand[key]);
      for (const key of ['x', 'y']) base[s].wrist[key] = blend(base[s].wrist[key], hand.wrist[key]);
    }
    for (const key of ['height', 'elbow']) if (isNum(m[key])) base[key] = blend(base[key], m[key]);
  }

  judge(r) {
    const { angle } = this.extreme(r), limit = this.cfg.ownDepth ?? this.cfg.depth, ok = isNum(angle) && angle <= limit;
    return { ok, reason: ok ? null : 'depth', angle, p: isNum(angle) ? 1 / (1 + Math.exp((angle - limit) / SPREAD)) : 0 };
  }
  summary(r) { return { ...super.summary(r), angle: Math.round(this.extreme(r).angle ?? 90) }; }

  watch(m) {
    this.warning = this.phase !== 'SEARCHING' && m.swayRange > this.cfg.swayMax;
    if (this.warning) this.say('sway', this.texts.sway, LEVEL.warn, { cooldownMs: 3500, priority: 2 });
  }

  /** Пробное движение задаёт личную глубину: кому мешает подвижность плеч, тренируется в своём диапазоне. */
  adapt(rom, poses) {
    const heights = poses.map(m => m.height).filter(isNum), top = Math.max(...heights), low = Math.min(...heights);
    if (low > (1 - this.cfg.minDrop) * top) return { applied: false, reason: 'Слишком малая амплитуда — оставлены стандартные пороги' };
    this.base = null;
    for (const m of poses.filter(m => m.height >= low + 0.95 * (top - low))) if (this.base) this.follow(m, 150); else this.base = this.stance(m);
    const samples = poses.filter(m => m.height <= low + 0.08 * (top - low)).map(m => this.compare(m)).filter(Boolean), angle = samples.length ? this.typical(samples).angle : null;
    if (!isNum(angle)) return { applied: false, reason: 'В нижней точке не видно рук — оставлены стандартные пороги' };
    this.overrides = { ...this.overrides, ownDepth: clamp(angle + 4, this.cfg.depth, OWN_DEPTH_MAX) };
    this.cfg = this.buildConfig();
    return { applied: true, low: Math.round(rom.min), high: Math.round(rom.max) };
  }
}

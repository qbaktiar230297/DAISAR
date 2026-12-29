// Приседания. Фазы: STANDING → DESCENDING → SQUAT_BOTTOM → ASCENDING → STANDING.
// Движение сравнивается со стойкой самого человека (высота таза над лодыжками), а не с фиксированными углами:
// в быстрых сериях колени между повторами выпрямляются не до конца, а при съёмке спереди угол колена занижен.
// Достаточно ли глубоко присел человек и не «кланялся» ли он вместо приседа, решает обученная модель (squat-model.js).
import { BaseAnalyzer, LEVEL } from './base.js';
import { pickSide, sideGroup, SIDE_IDS, LM } from '../pose.js';
import { inclinationFromVertical, distance, isNum, mean, median } from '../math.js';
import { squatFeatures, thighAngle, judgeSquat } from '../squat-model.js';

const LEG = sideGroup('hip', 'knee', 'ankle');
const DEG = 180 / Math.PI;
const HINTS = { depth: 'Присядь глубже', bow: 'Держи спину ровнее' };
/** Кадры одной позы → одна поза, чтобы дрожание одного кадра не решало. */
const typical = poses => Object.fromEntries(Object.keys(poses[0]).map(key => [key, median(poses.map(p => p[key]))]));

export class SquatAnalyzer extends BaseAnalyzer {
  constructor(opts) {
    super('squats', opts);
    this.startPhase = 'STANDING';
    this.calibKeys = { high: 'standKnee', highExit: 'standKneeExit', highGap: 10 };
    this.defCalibLimits = { bottom: [85, 125], top: [140, 175] };
  }
  /** Пробный присед задаёт личную глубину: кто не может сесть до параллели, тренируется в своём диапазоне. */
  adapt(rom, poses) {
    const result = super.adapt(rom);
    if (!result.applied) return result;
    const heights = poses.map(m => m.legH), top = Math.max(...heights), low = Math.min(...heights), part = k => low + k * (top - low);
    const stance = typical(poses.filter(m => m.legH >= part(0.95))), bottom = typical(poses.filter(m => m.legH <= part(0.08)));
    this.overrides.depth = thighAngle(squatFeatures(stance, bottom)) + 3;
    this.cfg = this.buildConfig();
    return result;
  }
  onResetCycle() { this.base = null; this.recent = []; this.jumpMs = 0; this.warning = false; this.leanSince = null; this.lastT = null; }

  visibility(pose) {
    const legs = pickSide(pose, LEG);
    if (!legs) return { ok: false, hint: 'Покажите ноги полностью: таз, колени и лодыжки' };
    return { ok: true, legs };
  }

  measure(pose) {
    const { legs } = this.visibility(pose);
    const sides = (legs === 'both' ? ['left', 'right'] : [legs]).map(s => this.measureSide(pose, s)).filter(Boolean);
    if (!sides.length || !sides.some(s => isNum(s.knee))) return { valid: false, hint: 'Не удаётся уверенно определить положение тела' };
    const m = Object.fromEntries(Object.keys(sides[0]).map(key => [key, mean(sides.map(s => s[key]))]));
    // Разворот к камере: спереди плечи широкие, сбоку почти сливаются
    const left = pose.pt(LM.L_SHOULDER, 0.35), right = pose.pt(LM.R_SHOULDER, 0.35), torso = pose.torsoLength();
    m.facing = left && right && torso ? Math.abs(left.x - right.x) / torso : null;
    m.sides = sides.length;
    this.highlight = [LM.L_KNEE, LM.R_KNEE, LM.L_HIP, LM.R_HIP];
    const { knee, hipAngle, depth, lean, legH } = m;
    return { valid: true, primary: knee, ...m, metrics: { knee, hipAngle, depth, lean, legH } };
  }

  /** Одна нога: высоты по картинке (в высотах кадра) и углы по картинке и по 3D-оценке MediaPipe. */
  measureSide(pose, s) {
    const id = joint => SIDE_IDS[joint][s];
    const hip = pose.pt(id('hip')), knee = pose.pt(id('knee')), ankle = pose.pt(id('ankle')), shoulder = pose.pt(id('shoulder'), 0.35);
    const thigh = distance({ x: hip.x, y: hip.y }, { x: knee.x, y: knee.y });
    if (!thigh || !distance(knee, ankle)) return null;
    const w = joint => pose.wpt(id(joint), 0.35), wHip = w('hip'), wKnee = w('knee'), wAnkle = w('ankle'), wShoulder = w('shoulder');
    const heel = pose.pt(s === 'left' ? LM.L_HEEL : LM.R_HEEL, 0.35), toe = pose.pt(s === 'left' ? LM.L_FOOT : LM.R_FOOT, 0.35);
    const rise = (from, to) => { const d = from && to ? distance(from, to) : null; return d ? Math.asin(Math.max(-1, Math.min(1, (from.y - to.y) / d))) * DEG : null; };
    return {
      knee: pose.angle(id('hip'), id('knee'), id('ankle')), knee2d: pose.angle2d(id('hip'), id('knee'), id('ankle')),
      hipAngle: pose.angle(id('shoulder'), id('hip'), id('knee'), 0.35), hip2d: pose.angle2d(id('shoulder'), id('hip'), id('knee'), 0.35),
      lean: shoulder ? inclinationFromVertical(hip, shoulder) : null,
      legH: ankle.y - hip.y, thighH: knee.y - hip.y, torsoH: shoulder ? hip.y - shoulder.y : null,
      footH: heel && toe ? toe.y - heel.y : null, // носок ниже пятки на картинке: насколько камера смотрит сверху и спереди
      thighUp: rise(wKnee, wHip), shinUp: rise(wAnkle, wKnee), torsoUp: rise(wHip, wShoulder), // 90° — вертикально, 0° — горизонтально
      depth: (hip.y - knee.y) / thigh, hipY: hip.y, ankleX: ankle.x, ankleY: ankle.y,
    };
  }

  isUpright(m, knee = this.cfg.standKnee) { return m.knee >= knee && (m.hipAngle == null || m.hipAngle >= this.cfg.standHip) && m.legH > 0; }
  /** Прямые ноги, а ноги и корпус стали в кадре меньше одинаково: человек не присел, а отошёл от камеры. */
  isFurther(m) { const { base } = this; return this.isUpright(m) && m.torsoH > 0 && base.torsoH > 0 && m.legH / m.torsoH >= 0.85 * base.legH / base.torsoH; }

  step(m, t) {
    const { cfg } = this;
    const dt = Math.min(200, t - (this.lastT ?? t)); this.lastT = t;
    if (this.phase === 'SEARCHING') {
      const top = this.turningPoint(m, t);
      if (this.held('start', this.isUpright(m), t, cfg.standHoldMs)) { this.base = this.stance(m); this.phase = 'STANDING'; this.say('ready', 'Готово. Приседайте', LEVEL.info, { speak: false }); }
      else if (top) { this.base = this.stance(top.m); this.beginRep(top.m, top.t); for (const s of this.recent) if (s.t > top.t && this.rep) this.trackRep(s.m, s.t); }
      else this.say('start', 'Встаньте прямо, ноги целиком в кадре', LEVEL.info, { cooldownMs: 3000, speak: false });
      return;
    }
    if (this.phase === 'STANDING') {
      this.rep = null;
      const drop = 1 - m.legH / this.base.legH;
      if (drop < cfg.startDrop && m.knee > this.base.knee - cfg.startBend) { this.followStance(m, dt); return; }
      this.beginRep(m, t);
    }
    this.trackRep(m, t);
  }

  /** Серия без пауз: выпрямился на миг и уже приседает снова. Верхняя точка движения и есть стойка. */
  turningPoint(m, t) {
    const { cfg } = this, list = this.recent = [...this.recent.filter(s => t - s.t <= 1500), { m, t }];
    const i = list.reduce((best, s, k) => s.m.legH > list[best].m.legH ? k : best, 0), top = list[i];
    const steady = [list[i - 1], list[i + 1]].some(s => s && s.m.legH >= 0.85 * top.m.legH); // не одиночный сбойный кадр
    return steady && this.isUpright(top.m, cfg.standKneeExit) && m.legH < (1 - cfg.startDrop) * top.m.legH ? top : null;
  }
  stance(m) { const { knee, knee2d, legH, thighH, torsoH, footH, facing, lean, torsoUp } = m; return { knee, knee2d, legH, thighH, torsoH, footH, facing, lean, torsoUp }; }
  /** Стойка медленно подстраивается под человека: вверх быстро, вниз медленно, чтобы не «поехать» за началом приседа. */
  followStance(m, dt) {
    this.jumpMs = m.legH > 1.1 * this.base.legH ? this.jumpMs + dt : 0;
    if (this.jumpMs > 0 && this.jumpMs < 200) return; // «вырос» на пару кадров — сбой распознавания
    const next = this.stance(m), tau = m.legH >= this.base.legH ? 150 : 1500, k = 1 - Math.exp(-dt / tau);
    for (const key of Object.keys(next)) this.base[key] = isNum(next[key]) && isNum(this.base[key]) ? this.base[key] + k * (next[key] - this.base[key]) : next[key] ?? this.base[key];
  }

  beginRep(m, t) { this.phase = 'DESCENDING'; this.rep = { startT: t, low: Infinity, lowT: t, peak: 0, peakT: t, samples: [], min: m.knee, thigh: Infinity, verdict: null, uprightSince: null, still: null }; }

  trackRep(m, t) {
    const { cfg, base, rep: r } = this;
    r.min = Math.min(r.min, m.knee); r.thigh = Math.min(r.thigh, m.thighH);
    r.samples.push({ ...m, t });
    if (m.legH < r.low) { r.low = m.legH; r.lowT = t; r.peak = m.legH; r.verdict = null; if (this.phase === 'ASCENDING') this.phase = 'DESCENDING'; }
    if (m.legH > r.peak) { r.peak = m.legH; r.peakT = t; }
    const height = base.legH - r.low, moved = height >= cfg.minDrop * base.legH, back = height > 0 ? (m.legH - r.low) / height : 1, peakBack = height > 0 ? (r.peak - r.low) / height : 1;
    this.checkLean(m, t);
    if (this.phase === 'DESCENDING' && this.verdict(r).ok) this.phase = 'SQUAT_BOTTOM';
    if (this.phase !== 'ASCENDING' && moved && back > 0.2) this.phase = 'ASCENDING';

    if (t - r.startT > cfg.maxRepMs) { this.fail(t, 'slow', 'Вернись в исходное положение быстрее'); this.endRep(m, true); return; }
    // Отошёл от камеры и стоит: это не присед, стойку берём заново. Спереди начало приседа выглядит так же, поэтому ждём неподвижности.
    if (!this.isFurther(m)) r.still = null;
    else if (!r.still || Math.abs(m.legH - r.still.legH) > 0.04 * base.legH) r.still = { t, legH: m.legH };
    if (r.still && back < 0.5 && t - r.still.t >= 600) { this.endRep(m); return; }
    // Встал: таз вернулся на высоту стойки. Если человек немного сместился, высота другая — тогда ждём прямые ноги.
    r.uprightSince = this.isUpright(m) && back >= 0.5 ? r.uprightSince ?? t : null;
    const straight = m.knee >= r.min + cfg.returnPart * (base.knee - r.min) - 5;
    if ((back >= cfg.returnPart && straight) || (r.uprightSince !== null && t - r.uprightSince >= 250)) { this.finish(m, t, t); return; }
    // Быстрая серия: не дошёл до полной стойки, а уже приседает снова. Повтор закончился в верхней точке.
    if (moved && peakBack >= cfg.bouncePart && r.peak - m.legH >= 0.12 * height) { this.finish(m, t, r.peakT); this.beginRep(m, t); this.trackRep(m, t); }
  }

  /** Нижняя точка повтора: кадры рядом с минимумом. */
  bottom(r) { const margin = r.low + 0.08 * Math.max(0, this.base.legH - r.low); return typical(r.samples.filter(s => s.legH <= margin)); }
  features(r = this.rep) { return squatFeatures(this.base, this.bottom(r)); }
  verdict(r) { return r.verdict ??= judgeSquat(this.features(r), this.mode, this.cfg.depth); }

  finish(m, t, endT) {
    const { cfg, base, rep: r } = this;
    const drop = 1 - r.low / base.legH, bend = base.knee - r.min;
    // Лёгкое сгибание коленей — не попытка. Спереди сгиб колена почти не виден, зато бедро на картинке заметно укорачивается.
    if (drop < cfg.minDrop || (bend < cfg.minBend && r.thigh > cfg.minThigh * base.thighH)) { this.endRep(m); return; }
    const durationMs = endT - r.startT, verdict = this.verdict(r);
    this.onRep?.({ rep: r, base, t, durationMs, verdict });
    if (durationMs >= cfg.minRepMs) {
      const extra = { min: Math.round(r.min), depth: Number(drop.toFixed(2)), sure: Number(verdict.p.toFixed(2)) };
      if (verdict.ok) this.count(t, extra); else this.fail(t, verdict.reason, HINTS[verdict.reason], extra);
    }
    this.endRep(m);
  }
  endRep(m, lost = false) {
    this.rep = null; this.warning = false; this.leanSince = null;
    if (lost) { this.resetCycle(); return; }
    this.phase = 'STANDING';
    if (this.isUpright(m)) this.base = this.stance(m);
  }

  checkLean(m, t) {
    const { cfg } = this;
    if (m.lean != null && m.lean > cfg.trunkMaxLean) { this.leanSince = this.leanSince ?? t; if (t - this.leanSince > 400) { this.warning = true; this.say('lean', 'Держи корпус устойчиво', LEVEL.warn, { cooldownMs: 3500, priority: 2 }); } }
    else { this.leanSince = null; this.warning = false; }
  }
}

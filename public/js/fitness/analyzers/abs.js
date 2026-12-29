// Пресс: CRUNCH (скручивания) и SITUP (подъёмы корпуса). Фазы: LYING → RISING → TOP → LOWERING → LYING.
// Сигнал — на сколько градусов корпус поднялся от положения лёжа. Он измеряется тремя способами: поворот линии «таз — плечи»
// на картинке, её же поворот в 3D и сгибание в тазу. Берётся средний по величине, поэтому ошибка одного способа счёт не портит.
// Голова и руки в расчёте не участвуют: подъём одной головы — не повтор. Границы подобраны по размеченным видео
// (scripts/labels/abs.csv), точность — в docs/AI_FITNESS.md.
import { LEVEL } from './base.js';
import { RangeAnalyzer } from './range.js';
import { pickSide, sideGroup, SIDE_IDS, LM } from '../pose.js';
import { elevationAngle, clamp, distance, isNum, mean, median } from '../math.js';

const SIDES = ['left', 'right'];
const TORSO = sideGroup('shoulder', 'hip', 'knee');
const DEG = 180 / Math.PI;
const OWN_LIFT = { crunch: [5, 20], situp: [35, 70] }; // в этих пределах личная граница из калибровки
const SPREAD = { crunch: 2, situp: 6 };                // насколько плавно меняется уверенность возле границы

const length = v => Math.hypot(v.x, v.y, v.z ?? 0);
const between = (a, b) => Math.acos(clamp((a.x * b.x + a.y * b.y + (a.z ?? 0) * (b.z ?? 0)) / (length(a) * length(b) || 1), -1, 1)) * DEG;
const steepness = v => Math.asin(clamp(v.y / (length(v) || 1), -1, 1)) * DEG; // наклон к горизонту
const vector = (hip, shoulder) => hip && shoulder ? { x: shoulder.x - hip.x, y: hip.y - shoulder.y, ...(isNum(hip.z) && isNum(shoulder.z) && { z: shoulder.z - hip.z }) } : null;
/** Поворот корпуса от исходного: со знаком минус, если плечи опустились ниже. */
const turned = (now, was) => now && was ? between(now, was) * (steepness(now) >= steepness(was) ? 1 : -1) : null;

export class AbsAnalyzer extends RangeAnalyzer {
  constructor(opts = {}) { super('abs', { ...opts, variant: opts.variant === 'situp' ? 'situp' : 'crunch' }); }
  get phases() { return ['LYING', 'RISING', 'TOP', 'LOWERING']; }
  get texts() {
    return {
      ready: 'Готово. Выполняйте повторения', start: 'Лягте на спину, колени согнуты', unfinished: 'Опускайтесь на спину полностью',
      range: this.variant === 'situp' ? 'Подними корпус выше' : 'Подними корпус: лопатки отрываются от пола',
    };
  }
  /** Настройки выбранного варианта лежат рядом с общими. */
  buildConfig() { const cfg = super.buildConfig(); return { ...cfg, ...cfg[this.variant] }; }

  visibility(pose) { return pickSide(pose, TORSO) ? { ok: true } : { ok: false, hint: 'Покажите плечи, таз и колени (камера сбоку)' }; }

  measure(pose) {
    const side = pickSide(pose, TORSO), sides = side === 'both' ? SIDES : [side];
    const m = { valid: true };
    for (const s of sides) {
      const [shoulder, hip] = ['shoulder', 'hip'].map(part => pose.pt(SIDE_IDS[part][s])), torso = vector({ x: hip.x, y: hip.y }, { x: shoulder.x, y: shoulder.y });
      m[s] = { hip: { x: hip.x, y: hip.y }, torso, torso3: vector(pose.wpt(SIDE_IDS.hip[s]), pose.wpt(SIDE_IDS.shoulder[s])), flex: pose.angle(...TORSO[s]), elev: elevationAngle(hip, shoulder) };
    }
    const elev = mean(sides.map(s => m[s].elev).filter(isNum)), hipFlex = mean(sides.map(s => m[s].flex).filter(isNum));
    if (!isNum(elev)) return { valid: false, hint: 'Не удаётся уверенно определить положение тела' };
    const nose = pose.pt(LM.NOSE, 0.35), headElev = nose ? mean(sides.map(s => elevationAngle(pose.pt(SIDE_IDS.shoulder[s]), nose)).filter(isNum)) : null;
    const ears = [LM.L_EAR, LM.R_EAR].map(id => pose.pt(id, 0.35)?.y).filter(isNum), face = nose && ears.length ? (mean(ears) - nose.y) / mean(sides.map(s => length(m[s].torso))) : null;
    this.highlight = [LM.L_SHOULDER, LM.R_SHOULDER, LM.L_HIP, LM.R_HIP];
    Object.assign(m, { elev, face, hipFlex, headElev, height: 1 - elev / this.cfg.scale, primary: elev });
    m.metrics = { elev, hipFlex, headElev, lift: (this.base && this.compare(m)?.lift) ?? 0 };
    return m;
  }

  /** Лёжа на спине: лицо смотрит вверх, нос выше ушей. В упоре лёжа корпус тоже наклонён мало, но лицо опущено. */
  isStart(m, loose = false) { return m.elev <= (loose ? this.cfg.lyingLoose : this.cfg.lyingMax) && (!isNum(m.face) || m.face >= this.cfg.faceUp); }
  stance(m) { return { ...Object.fromEntries(SIDES.filter(s => m[s]).map(s => [s, m[s]])), head: m.headElev }; }
  /** Поза относительно положения лёжа. null — таз ушёл со своего места: человек встал или повернулся. */
  compare(m) {
    const { base, cfg } = this, sides = SIDES.filter(s => m[s] && base[s] && distance(m[s].hip, base[s].hip) <= cfg.hipShift * length(base[s].torso));
    if (!sides.length) return null;
    const ways = [s => turned(m[s].torso, base[s].torso), s => turned(m[s].torso3, base[s].torso3), s => isNum(m[s].flex) && isNum(base[s].flex) ? base[s].flex - m[s].flex : null];
    const lift = median(ways.map(way => mean(sides.map(way).filter(isNum))).filter(isNum));
    return { height: 1 - lift / cfg.scale, lift, flex: mean(sides.map(s => m[s].flex).filter(isNum)) };
  }
  follow(m, tau, dt = 33) {
    const k = 1 - Math.exp(-dt / tau), { base } = this, blend = (from, to) => isNum(from) && isNum(to) ? from + k * (to - from) : to ?? from;
    const mix = (from, to) => from && to ? Object.fromEntries(Object.keys(to).map(key => [key, blend(from[key], to[key])])) : to ?? from;
    for (const s of SIDES) {
      if (!m[s]) continue;
      base[s] = base[s] ? { hip: mix(base[s].hip, m[s].hip), torso: mix(base[s].torso, m[s].torso), torso3: mix(base[s].torso3, m[s].torso3), flex: blend(base[s].flex, m[s].flex) } : m[s];
    }
  }

  /** Последний подъём серии: человек поднялся и остался сидеть. Подъём сделан, ждать возврата на спину незачем. */
  step(m, t) {
    super.step(m, t);
    const { cfg, rep: r } = this;
    if (!cfg.sitMs || !r || !this.moving || t - r.lowT < cfg.sitMs || !this.inSeries(r) || !this.verdict(r).ok) return;
    this.finish(m, t, t);
    this.resetCycle();
  }
  /** Пауза перед повтором не длиннее обычной: человек продолжает серию, а не встаёт после отдыха. */
  inSeries(r) {
    const log = this.repLog.slice(-7), last = log.at(-1), pauses = log.slice(1).map((rep, i) => rep.t - rep.durationMs - log[i].t).filter(isNum);
    return !!last && !last.failed && r.startT - last.t <= (median(pauses) ?? 700) + this.cfg.pauseMs;
  }

  /** Ход скручивания у всех разный, от 6 до 28°. Поэтому неполный повтор узнаётся и по собственным, уже засчитанным. */
  get liftNeeded() {
    const { lift, ownPart } = this.cfg, own = ownPart ? this.repLog.filter(rep => !rep.failed).slice(-5).map(rep => rep.lift) : [];
    return own.length >= 2 ? Math.max(lift, ownPart * median(own)) : lift;
  }
  judge(r) {
    const { lift } = this.extreme(r), needed = this.liftNeeded, ok = lift >= needed;
    return { ok, reason: ok ? null : 'range', lift, p: 1 / (1 + Math.exp((needed - lift) / SPREAD[this.variant])) };
  }
  summary(r) { return { lift: Math.round(this.extreme(r).lift) }; }

  watch(m) {
    if (!this.base || this.moving) return;
    const lift = m.metrics.lift; // голова поднялась, а плечи — нет
    if (isNum(m.headElev) && isNum(this.base.head) && m.headElev - this.base.head > 18 && lift < this.cfg.headOnlyMax) this.say('headonly', 'Подними корпус, а не только голову', LEVEL.warn, { cooldownMs: 3500 });
  }

  /** Пробное движение задаёт личную границу: чей-то полный подъём короче, а камера может стоять не строго сбоку. */
  adapt(rom, poses) {
    const lying = Math.min(...poses.map(m => m.elev)), limits = OWN_LIFT[this.variant];
    this.base = null;
    for (const m of poses.filter(m => m.elev <= lying + 0.1 * rom.range)) if (this.base) this.follow(m, 150); else this.base = this.stance(m);
    const lifts = poses.map(m => this.compare(m)?.lift).filter(isNum).sort((a, b) => b - a), rise = median(lifts.slice(0, Math.max(3, Math.round(lifts.length * 0.1)))) ?? 0;
    if (rise < limits[0]) return { applied: false, reason: `Амплитуда слишком мала (${Math.round(rise)}°) — оставлены стандартные пороги` };
    const lift = clamp(0.7 * rise, ...limits);
    this.overrides = { ...this.overrides, [this.variant]: { ...this.overrides[this.variant], lift } };
    this.cfg = this.buildConfig();
    return { applied: true, top: Math.round(lift) };
  }
}

// Выпады: таз опускается и возвращается на высоту стойки. Высота меряется от нижней стопы в долях стойки самого человека,
// поэтому снимать можно и сбоку, и спереди. Впереди та нога, чьё бедро ближе к горизонтали: у задней колено уходит к полу.
// Границы и точность: docs/AI_FITNESS.md.
import { LM, Pose } from '../fitness/pose.js';
import { median } from '../fitness/math.js';

const START_DROP = 0.08;             // с такого опускания начинается выпад
const FULL_DROP = 0.17, TRY_DROP = 0.14; // меньше первого — выпад неполный, меньше второго — просто шаг
const RETURN = 0.7;                  // какую часть высоты вернуть, чтобы выпад закончился
const STAND_KNEE = 150, STAND_MS = 250;
const MIN_REP_MS = 450, MAX_REP_MS = 8000, LOST_MS = 600;
const STEP = 1.15;                   // насколько колени или стопы расходятся в выпаде, в длинах голени
const NARROW = { step: 0.7, drop: 0.22, ms: 3000, lead: 0.15 }; // строго спереди шаг виден хуже: тогда нужны глубина, обычный темп и разные бёдра, иначе это присед
const MAX_LEAN = 48;                 // корпус наклонён сильнее — человек что-то поднимает с пола

export class LungeCounter {
  constructor() { this.reps = this.attempts = this.left = this.right = 0; this.stand = null; this.lastSeen = null; this.drop(); }
  /** Незавершённый выпад отменяется, счёт остаётся. */
  drop() { this.rep = null; this.straightSince = null; }

  update(frame) {
    const m = this.measure(new Pose(frame, 0.5)), t = frame.t;
    if (!m) {
      if (this.lastSeen !== null && t - this.lastSeen > LOST_MS) { this.drop(); this.stand = null; }
      return { ...this.result('Покажите в кадре ноги целиком: таз, колени и стопы.'), status: 'low-visibility' };
    }
    if (this.lastSeen !== null && t - this.lastSeen > LOST_MS) { this.drop(); this.stand = null; }
    const dt = Math.min(200, t - (this.lastSeen ?? t)); this.lastSeen = t;
    const upright = m.knee >= STAND_KNEE;
    this.straightSince = upright ? this.straightSince ?? t : null;
    if (this.stand === null) {
      if (this.straightSince !== null && t - this.straightSince >= STAND_MS) this.stand = m.height;
      return this.result('Встаньте прямо, ноги целиком в кадре.');
    }
    const now = m.height / this.stand;
    if (!this.rep) {
      if (now > 1 - START_DROP) { this.stand += (1 - Math.exp(-dt / (now >= 1 ? 200 : 2000))) * (m.height - this.stand); return this.result(this.hint ?? 'Сделайте шаг и опуститесь, затем вернитесь в стойку.'); }
      this.rep = { from: t, low: now, votes: [], step: 0 };
    }
    const rep = this.rep;
    rep.low = Math.min(rep.low, now); rep.step = Math.max(rep.step, m.step);
    rep.votes.push([now, m.lead, m.lean]);
    const back = (now - rep.low) / (1 - rep.low);
    if (t - rep.from > MAX_REP_MS) { this.drop(); this.stand = null; return this.result('Встаньте прямо и начните новый выпад.'); }
    // вернулся на высоту стойки или, сместившись, просто выпрямил ноги
    if ((back >= RETURN && now > rep.low + 0.05) || (upright && t - this.straightSince >= STAND_MS && back > 0.4)) this.finish(t, m, upright);
    return this.result(this.rep ? 'Вернитесь в стойку, чтобы завершить выпад.' : this.hint ?? 'Меняйте ногу и опускайтесь так же глубоко.');
  }

  finish(t, m, upright) {
    const { low, from, votes, step } = this.rep;
    this.rep = null;
    if (upright) this.stand = m.height;
    // сторону и наклон корпуса решают кадры нижней половины движения
    const deep = votes.filter(([height]) => height <= low + 0.5 * (1 - low)), lead = deep.reduce((sum, [, value]) => sum + value, 0), lean = median(deep.map(([, , value]) => value).filter(Number.isFinite));
    this.onRep?.({ t, drop: 1 - low, step, lean, lead: lead / deep.length, ms: t - from });
    const ms = t - from, narrow = step >= NARROW.step && 1 - low >= NARROW.drop && ms <= NARROW.ms && Math.abs(lead / deep.length) >= NARROW.lead;
    if (1 - low < TRY_DROP || ms < MIN_REP_MS || !(step >= STEP || narrow)) return; // шаг на месте или присед
    if (lean > MAX_LEAN) { this.hint = 'Держите корпус прямо: наклон за выпад не считается.'; return; }
    if (1 - low < FULL_DROP) { this.attempts++; this.hint = 'Опускайтесь ниже: колено задней ноги — к полу.'; return; }
    this.hint = null;
    this[lead >= 0 ? 'left' : 'right']++; this.reps++;
  }

  measure(pose) {
    const pt = (id, v = 0.3) => pose.pt(id, v), hips = [pt(LM.L_HIP, 0.5), pt(LM.R_HIP, 0.5)], knees = [pt(LM.L_KNEE), pt(LM.R_KNEE)], ankles = [pt(LM.L_ANKLE), pt(LM.R_ANKLE)];
    if (hips.some(p => !p) || !knees.some(Boolean) || !ankles.some(Boolean)) return null;
    const hip = (hips[0].y + hips[1].y) / 2, floor = Math.max(...ankles.filter(Boolean).map(p => p.y)), height = floor - hip;
    if (!(height > 0.05) || floor > 1.05) return null; // носок передней ноги часто чуть уходит за нижний край — это не мешает
    const angle = side => pose.angle(...(side ? [LM.R_HIP, LM.R_KNEE, LM.R_ANKLE] : [LM.L_HIP, LM.L_KNEE, LM.L_ANKLE]), 0.3), angles = [angle(0), angle(1)].filter(Number.isFinite);
    if (!angles.length) return null;
    const w = id => pose.wpt(id, 0.3), wk = [w(LM.L_KNEE), w(LM.R_KNEE)], wh = [w(LM.L_HIP), w(LM.R_HIP)], wa = [w(LM.L_ANKLE), w(LM.R_ANKLE)];
    const lift = side => (wk[side] && wh[side] ? wk[side].y - wh[side].y : null); // 0 — бедро горизонтально, больше — колено ниже таза
    const world = lift(0) !== null && lift(1) !== null, shin = wk[0] && wa[0] ? Math.hypot(wk[0].x - wa[0].x, wk[0].y - wa[0].y, wk[0].z - wa[0].z) : wk[1] && wa[1] ? Math.hypot(wk[1].x - wa[1].x, wk[1].y - wa[1].y, wk[1].z - wa[1].z) : null;
    const lead = world ? (lift(1) - lift(0)) / (shin || 0.4) : knees[0] && knees[1] ? (knees[1].y - knees[0].y) / height : 0; // больше нуля — впереди левая
    const ws = [w(LM.L_SHOULDER), w(LM.R_SHOULDER)], trunk = ws[0] && ws[1] && wh[0] && wh[1] ? { x: (ws[0].x + ws[1].x - wh[0].x - wh[1].x) / 2, y: (ws[0].y + ws[1].y - wh[0].y - wh[1].y) / 2, z: (ws[0].z + ws[1].z - wh[0].z - wh[1].z) / 2 } : null;
    const gap = (a, b) => (a && b ? Math.hypot(a.x - b.x, a.z - b.z) : 0);
    const flat = side => (knees[side] && ankles[side] ? Math.hypot(knees[side].x - ankles[side].x, knees[side].y - ankles[side].y) : 0), across = list => (list[0] && list[1] ? Math.abs(list[0].x - list[1].x) : 0); // без 3D-оценки — по картинке, это видно только сбоку
    return { height, knee: Math.min(...angles), lead, lean: trunk ? Math.atan2(Math.hypot(trunk.x, trunk.z), -trunk.y) * 180 / Math.PI : null, step: shin ? Math.max(gap(wa[0], wa[1]), gap(wk[0], wk[1]), Math.abs(lead) * shin) / shin : Math.max(across(ankles), across(knees)) / (Math.max(flat(0), flat(1)) || 1) };
  }

  result(hint) { return { reps: this.reps, attempts: this.attempts, hint, stats: { left: this.left, right: this.right } }; }
}

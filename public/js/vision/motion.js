import { createAnalyzer } from '../fitness/analyzers/index.js';
import { LM, Pose } from '../fitness/pose.js';

export const MOTION_NAMES = { rope: 'Скакалка', lunges: 'Выпады', balance: 'Равновесие' };
export const CIRCUIT = [
  { exercise: 'squats', goal: 10 }, { exercise: 'pushups', goal: 8 }, { exercise: 'plank', goal: 20 },
];

const legs = {
  left: [LM.L_HIP, LM.L_KNEE, LM.L_ANKLE],
  right: [LM.R_HIP, LM.R_KNEE, LM.R_ANKLE],
};
const length = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

class MotionCounter {
  constructor(kind) {
    this.kind = kind;
    this.reps = 0;
    this.left = this.right = this.series = this.best = 0;
  }

  update(frame) {
    if (this.lastSeen != null && frame.t - this.lastSeen > 400) this.drop();
    const pose = new Pose(frame, .55);
    const left = legs.left.map(index => pose.pt(index));
    const right = legs.right.map(index => pose.pt(index));
    if ([...left, ...right].some(p => !p || p.y < .02 || p.y > .98 || p.x < .02 || p.x > pose.aspect - .02)) {
      this.drop();
      return { ...this.result('Покажите в кадре таз, колени и обе стопы.'), status: 'low-visibility' };
    }
    this.lastSeen = frame.t;
    if (this.kind === 'rope') return this.jump(left, right, frame.t);
    if (this.kind === 'lunges') return this.lunge(pose, left, right, frame.t);
    return this.balance(left, right, frame.t);
  }

  drop() {
    this.air = this.down = this.holdAt = null;
    this.side = this.floor = this.lastJump = null;
    this.series = this.hold = this.pace = 0;
    this.needStanding = true;
  }

  jump(left, right, time) {
    const foot = (left[2].y + right[2].y) / 2;
    const hip = (left[0].y + right[0].y) / 2;
    const scale = length(left[0], left[1]) + length(left[1], left[2]);
    if (scale < .08) return this.result('Встаньте ближе к камере.');
    if (!this.floor) this.floor = { foot, hip };
    if (time - (this.lastJump ?? time) > 1750) this.series = 0;
    const both = Math.abs(left[2].y - right[2].y) < scale * .12;
    if (this.air == null) {
      if (both && this.floor.foot - foot > scale * .05 && this.floor.hip - hip > scale * .035) {
        this.air = time;
      } else {
        this.floor.foot = this.floor.foot * .95 + foot * .05;
        this.floor.hip = this.floor.hip * .95 + hip * .05;
      }
    } else if (!both || time - this.air > 750 || this.floor.foot - foot < scale * .021) {
      if (both && time - this.air >= 65 && time - this.air <= 750 && time - (this.lastJump ?? -Infinity) >= 210) {
        const gap = this.lastJump == null ? 0 : time - this.lastJump;
        this.reps++; this.series++; this.best = Math.max(this.best, this.series);
        this.pace = gap && gap < 1750 ? Math.round(60_000 / gap) : 0;
        this.lastJump = time;
      }
      this.air = null;
    }
    return this.result(this.reps ? 'Прыжки считаются при приземлении на обе ноги.' : 'Встаньте ровно, затем начните прыгать на двух ногах.');
  }

  lunge(pose, left, right, time) {
    const la = pose.angle(...legs.left), ra = pose.angle(...legs.right);
    if (this.needStanding) {
      if (la >= 153 && ra >= 153) this.needStanding = false;
      else return this.result('Выпрямитесь и начните новый выпад.');
    }
    const scale = (length(left[0], left[1]) + length(right[0], right[1])) / 2;
    const spread = Math.abs(left[2].x - right[2].x);
    const front = left[1].y < right[1].y - scale * .32 ? 'left' : right[1].y < left[1].y - scale * .32 ? 'right' : null;
    const angle = front === 'left' ? la : ra;
    if (this.down == null && front && angle != null && angle < 118 && spread > scale * .7) {
      this.down = time; this.side = front;
    }
    if (this.down != null) {
      if (time - this.down > 6500) { this.down = null; this.side = null; }
      else if (la >= 153 && ra >= 153) {
        if (time - this.down >= 125 && this.side) { this[this.side]++; this.reps++; }
        this.down = null; this.side = null;
      }
    }
    return this.result(this.down != null ? 'Выпрямитесь, чтобы завершить выпад.' : 'Снимайте сбоку. Переднее колено выше заднего в нижней точке.');
  }

  balance(left, right, time) {
    const scale = length(left[0], left[1]) + length(left[1], left[2]);
    const delta = right[2].y - left[2].y;
    const side = Math.abs(delta) > scale * .13 ? (delta > 0 ? 'right' : 'left') : null;
    if (side !== this.side) {
      this.side = side;
      this.holdAt = side ? time : null;
    }
    this.hold = this.holdAt == null ? 0 : Math.floor((time - this.holdAt) / 1000);
    if (side) this[side] = Math.max(this[side], this.hold);
    this.reps = Math.max(this.left, this.right);
    return this.result(side ? `Опора на ${side === 'left' ? 'левой' : 'правой'} ноге` : 'Поднимите одну ногу и сохраняйте равновесие.');
  }

  result(hint) {
    return {
      reps: this.reps, attempts: 0, hint,
      stats: this.kind === 'rope' ? { longest: this.best, pace: this.pace || 0 }
        : { left: this.left, right: this.right, ...(this.kind === 'balance' ? { hold: this.hold || 0 } : {}) },
    };
  }
}

export function movementTracker(exercise, { variant, mode = 'standard' } = {}) {
  if (Object.hasOwn(MOTION_NAMES, exercise)) return new MotionCounter(exercise);
  return createAnalyzer(exercise, { variant, mode });
}

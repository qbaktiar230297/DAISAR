import { createAnalyzer } from '../fitness/analyzers/index.js';
import { LM, Pose } from '../fitness/pose.js';
import { LungeCounter } from './lunge.js';
import { RopeCounter } from './rope.js';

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
    this.left = this.right = 0;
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
    return this.balance(left, right, frame.t);
  }

  drop() {
    this.down = this.holdAt = null;
    this.side = null;
    this.hold = 0;
    this.needStanding = true;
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
      stats: { left: this.left, right: this.right, ...(this.kind === 'balance' ? { hold: this.hold || 0 } : {}) },
    };
  }
}

export function movementTracker(exercise, { variant, mode = 'standard' } = {}) {
  if (exercise === 'rope') return new RopeCounter();
  if (exercise === 'lunges') return new LungeCounter();
  if (Object.hasOwn(MOTION_NAMES, exercise)) return new MotionCounter(exercise);
  return createAnalyzer(exercise, { variant, mode });
}

// Тренировочная сессия: состояние (ожидание/идёт/пауза/завершена), таймер по системным часам (не по кадрам), цель.
import { isNum } from './math.js';

export class WorkoutSession {
  constructor({ exercise, variant = null, mode = 'standard', goal = 10, now = () => Date.now(), onGoal = null } = {}) {
    Object.assign(this, { exercise, variant, mode, goal, now, onGoal });
    this.reset();
  }
  reset() { this.state = 'idle'; this.reps = 0; this.attempts = 0; this.accMs = 0; this.runSince = null; this.startedAt = null; this.goalReached = false; this.goalAcknowledged = false; }

  get running() { return this.state === 'running'; }
  get elapsedMs() { return this.accMs + (this.state === 'running' && this.runSince !== null ? this.now() - this.runSince : 0); }
  get remaining() { return isNum(this.goal) && this.goal > 0 ? Math.max(this.goal - this.reps, 0) : null; }

  start() { if (this.state !== 'idle') return false; this.state = 'running'; this.runSince = this.now(); this.startedAt = new Date(this.runSince).toISOString(); return true; }
  pause(at = this.now()) { if (this.state !== 'running') return false; this.accMs += Math.max(0, at - this.runSince); this.runSince = null; this.state = 'paused'; return true; }
  resume() { if (this.state !== 'paused') return false; this.state = 'running'; this.runSince = this.now(); return true; }
  finish() {
    if (this.state === 'idle' || this.state === 'finished') return this.summary();
    if (this.state === 'running') this.accMs += this.now() - this.runSince;
    this.runSince = null; this.state = 'finished';
    return this.summary();
  }
  setGoal(goal) { const g = Math.round(Number(goal)); this.goal = Number.isFinite(g) && g > 0 ? Math.min(g, 1000) : null; this.goalReached = this.goal !== null && this.reps >= this.goal; this.goalAcknowledged = false; }

  /** Принимает результат анализатора. Счёт обновляется только пока тренировка идёт. */
  apply(res) {
    if (this.state !== 'running' || !res) return { repAdded: false, goalJustReached: false };
    const before = this.reps;
    this.reps = res.reps; this.attempts = res.attempts;
    const repAdded = this.reps > before;
    let goalJustReached = false;
    if (repAdded && this.goal && !this.goalReached && this.reps >= this.goal) { this.goalReached = true; goalJustReached = true; this.onGoal?.(this.reps); }
    return { repAdded, goalJustReached };
  }

  summary() {
    return {
      exercise: this.exercise, variant: this.variant, mode: this.mode, goal: this.goal,
      reps: this.reps, attempts: this.attempts, duration_sec: Math.round(this.elapsedMs / 1000), started_at: this.startedAt,
    };
  }
}

export const formatTime = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };

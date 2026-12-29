import { PushupAnalyzer } from './pushups.js';
import { SquatAnalyzer } from './squats.js';
import { PullupAnalyzer } from './pullups.js';
import { DipAnalyzer } from './dips.js';
import { AbsAnalyzer } from './abs.js';
import { PlankAnalyzer } from './plank.js';
import { LungeAnalyzer, RopeAnalyzer } from './motion.js';
import { EXERCISES } from '../config.js';

const REGISTRY = { pushups: PushupAnalyzer, squats: SquatAnalyzer, pullups: PullupAnalyzer, dips: DipAnalyzer, abs: AbsAnalyzer, plank: PlankAnalyzer, lunges: LungeAnalyzer, rope: RopeAnalyzer };

/** Каждое упражнение — отдельный экземпляр со своим автоматом; состояние между упражнениями не переносится. */
export function createAnalyzer(exerciseId, opts = {}) {
  const Cls = REGISTRY[exerciseId];
  if (!Cls || !EXERCISES[exerciseId]) throw new Error(`Неизвестное упражнение: ${exerciseId}`);
  return new Cls(opts);
}
export { PlankAnalyzer, PushupAnalyzer, SquatAnalyzer, PullupAnalyzer, DipAnalyzer, AbsAnalyzer };

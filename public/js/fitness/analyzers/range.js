// Общий счётчик движений «исходное положение → крайняя точка → исходное положение».
// Сигнал height — доля исходного положения самого человека: 1 — исходное, чем меньше, тем дальше зашло движение. Рост,
// расстояние до камеры и ракурс при таком счёте не мешают: каждый повтор сравнивается с исходным положением того же человека.
//
// Упражнение задаёт:
//   phases            — названия фаз: исходное, движение туда, крайняя точка, движение обратно
//   texts             — подсказки: ready, start и по одной на каждую причину незачёта
//   isStart(m, loose) — похоже ли на исходное положение (loose — мягче, для серии без пауз)
//   stance(m)         — что запомнить об исходном положении
//   compare(m)        — поза в долях исходного: { height, … } или null, если человек сдвинулся с места
//   follow(m, tau, dt) — плавно подстроить исходное положение под человека
//   judge(r)          — { ok, reason, p } по крайней точке повтора
import { BaseAnalyzer, LEVEL } from './base.js';
import { isNum, median } from '../math.js';

const MAX_FRAME_MS = 250;

export class RangeAnalyzer extends BaseAnalyzer {
  constructor(exerciseId, opts) { super(exerciseId, opts); this.startPhase = this.phases[0]; }
  onResetCycle() { this.base = null; this.recent = []; this.lastT = null; this.jumpMs = this.awayMs = 0; this.warning = false; }
  get moving() { return this.phase !== 'SEARCHING' && this.phase !== this.phases[0]; }

  step(m, t) {
    const { cfg } = this, [REST] = this.phases;
    const dt = Math.min(200, t - (this.lastT ?? t)); this.lastT = t;
    this.watch?.(m, t); // ошибки техники, о которых тренер говорит сразу
    if (this.phase === 'SEARCHING') {
      const top = this.turningPoint(m, t);
      if (this.held('start', this.isStart(m), t, cfg.startMs)) { this.base = this.stance(m); this.phase = REST; this.say('ready', this.texts.ready, LEVEL.info, { speak: false }); }
      else if (top) { this.base = this.stance(top.m); this.beginRep(top.t); for (const s of this.recent) if (s.t > top.t && this.rep) this.trackRep(s.m, s.t); }
      else this.say('start', this.texts.start, LEVEL.info, { cooldownMs: 3000, speak: false });
      return;
    }
    const now = this.compare(m);
    if (!now) { this.awayMs += dt; if (this.awayMs > cfg.awayMs) this.resetCycle(); return; }
    this.awayMs = 0;
    if (this.phase === REST) {
      this.rep = null;
      if (now.height > 1 - cfg.startDrop) { this.followRest(m, now, dt); return; }
      this.beginRep(t);
    }
    this.trackRep(m, t, now);
  }

  /** Серия без пауз: вернулся на миг и уже начинает снова. Верхняя точка движения и есть исходное положение. */
  turningPoint(m, t) {
    const { cfg } = this, list = this.recent = [...this.recent.filter(s => t - s.t <= 1500), { m, t }];
    const i = list.reduce((best, s, k) => s.m.height > list[best].m.height ? k : best, 0), top = list[i];
    const steady = [list[i - 1], list[i + 1]].some(s => s && s.m.height >= 0.85 * top.m.height); // не одиночный сбойный кадр
    return steady && this.isStart(top.m, true) && m.height < (1 - cfg.startDrop) * top.m.height ? top : null;
  }

  /** Исходное положение подстраивается под человека: вверх быстро, вниз медленно, чтобы не «поехать» за началом повтора. */
  followRest(m, now, dt) {
    this.jumpMs = now.height > 1.1 ? this.jumpMs + dt : 0;
    if (this.jumpMs > 0 && this.jumpMs < 200) return; // «вырос» на пару кадров — сбой распознавания
    this.follow(m, now.height >= 1 ? 150 : 1500, dt);
  }

  beginRep(t) { this.phase = this.phases[1]; this.rep = { startT: t, low: Infinity, lowMark: Infinity, lowT: t, peak: 0, peakT: t, samples: [], min: 180, verdict: null, restSince: null, backSince: null }; }

  trackRep(m, t, now = this.compare(m)) {
    const { cfg, rep: r } = this, [REST, GO, EXTREME, BACK] = this.phases;
    if (!now) return;
    if (isNum(now.elbow)) r.min = Math.min(r.min, now.elbow);
    const gapMs = t - (r.samples.at(-1)?.t ?? r.startT);
    r.samples.push({ ...now, ms: gapMs <= MAX_FRAME_MS ? Math.min(200, gapMs) : cfg.lostMs ?? 0, t }); // lostMs — сколько засчитать, если человек ненадолго пропал
    if (now.height < r.low) {
      r.low = r.peak = now.height;
      if (r.low < r.lowMark - 0.01) { r.lowMark = r.low; r.lowT = t; } // доли градуса на месте — не новая крайняя точка
      if (this.phase === BACK) this.phase = GO;
    }
    if (now.height <= r.low + 0.08) r.verdict = null; // у крайней точки оценка ещё уточняется
    if (now.height > r.peak) { r.peak = now.height; r.peakT = t; }
    const drop = 1 - r.low, moved = drop >= cfg.minDrop, back = drop > 0 ? (now.height - r.low) / drop : 1, peakBack = drop > 0 ? (r.peak - r.low) / drop : 1;
    if (this.phase === GO && moved && this.verdict(r).ok) this.phase = EXTREME;
    if (this.phase !== BACK && moved && back > 0.2) this.phase = BACK;

    if (t - r.startT > cfg.maxRepMs) { this.resetCycle(); return; } // остановился отдохнуть
    // Вернулся. Если человек немного сместился, высота другая — тогда ждём само исходное положение.
    r.restSince = this.isStart(m) && back >= 0.5 ? r.restSince ?? t : null;
    r.backSince = back >= cfg.returnPart ? r.backSince ?? t : null; // один сбойный кадр — ещё не возвращение
    if ((r.backSince !== null && t > r.backSince) || (r.restSince !== null && t - r.restSince >= 250)) { this.finish(m, t, t); return; }
    if (!moved || r.peak - now.height < 0.15 * drop) return;
    // Быстрая серия: не вернулся до конца, а уже начинает снова. Повтор закончился там, где движение развернулось.
    if (peakBack >= cfg.bouncePart) { this.finish(m, t, r.peakT); if (this.phase === REST) { this.beginRep(t); this.trackRep(m, t); } }
    else if (peakBack >= 0.3 && this.texts.unfinished) this.say('unfinished', this.texts.unfinished, LEVEL.warn, { cooldownMs: 3000, priority: 2 });
  }

  /** Середина нескольких кадров: числа, которых не видно в части кадров, считаются по остальным. */
  typical(samples) {
    const keys = new Set(samples.flatMap(s => Object.keys(s)));
    return Object.fromEntries([...keys].filter(k => k !== 't' && k !== 'ms').map(k => { const seen = samples.map(s => s[k]).filter(isNum); return [k, seen.length ? median(seen) : null]; }));
  }
  /** Крайняя точка — самое дальнее положение, которое продержалось extremeMs. Одиночные сбойные кадры дальше неё не считаются. */
  extreme(r) {
    const near = height => r.samples.filter(s => s.height <= height + 0.08 * Math.max(0, 1 - height));
    const lowest = r.samples.map(s => s.height).sort((a, b) => a - b).slice(0, 15).map(near);
    return this.typical(lowest.find(list => list.reduce((sum, s) => sum + s.ms, 0) >= this.cfg.extremeMs) ?? lowest.at(-1));
  }
  verdict(r) { return r.verdict ??= this.judge(r); }

  finish(m, t, endT) {
    const { cfg, base, rep: r } = this, durationMs = endT - r.startT;
    if (1 - this.extreme(r).height >= cfg.minDrop && durationMs >= cfg.minRepMs) { // меньше — покачивание, а не попытка
      const verdict = this.verdict(r), extra = { ...this.summary(r), ...(isNum(verdict.p) && { sure: Number(verdict.p.toFixed(2)) }) };
      this.onRep?.({ rep: r, base, t, durationMs, verdict });
      if (verdict.ok) this.count(t, extra); else this.fail(t, verdict.reason, this.texts[verdict.reason], extra);
    }
    this.rep = null; this.phase = this.phases[0];
  }
  summary(r) { return isNum(this.base.elbow) ? { range: Math.round(this.base.elbow - r.min), min: Math.round(r.min) } : {}; }
}

// Голосовой тренер на SpeechSynthesis: очередь с приоритетами и «охлаждением», чтобы речь не накапливалась при быстрых повторениях.
const ONES = ['ноль', 'один', 'два', 'три', 'четыре', 'пять', 'шесть', 'семь', 'восемь', 'девять', 'десять', 'одиннадцать', 'двенадцать', 'тринадцать', 'четырнадцать', 'пятнадцать', 'шестнадцать', 'семнадцать', 'восемнадцать', 'девятнадцать'];
const TENS = ['', '', 'двадцать', 'тридцать', 'сорок', 'пятьдесят', 'шестьдесят', 'семьдесят', 'восемьдесят', 'девяносто'];
export function numberWord(n) {
  n = Math.round(Number(n));
  if (!Number.isFinite(n) || n < 0) return '';
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? ' ' + ONES[n % 10] : '');
  if (n === 100) return 'сто';
  return String(n);
}
const plural = (n, a, b, c) => { const m = n % 100, d = n % 10; return m > 10 && m < 20 ? c : d === 1 ? a : d >= 2 && d <= 4 ? b : c; };
export const remainingPhrase = (n) => `Ещё ${n === 1 ? 'одно' : numberWord(n)} ${plural(n, 'повторение', 'повторения', 'повторений')} до цели`;

export class Coach {
  constructor({ synth = globalThis.speechSynthesis, Utterance = globalThis.SpeechSynthesisUtterance, now = () => Date.now(), lang = 'ru-RU' } = {}) {
    this.synth = synth || null; this.Utterance = Utterance || null; this.now = now; this.lang = lang;
    this.enabled = true; this.queue = []; this.speaking = null; this.lastSaid = new Map(); this.lastCue = -Infinity; this.voice = null;
    this.maxQueue = 2; this.cueGapMs = 3500; this.sameTextGapMs = 5000;
    if (this.synth?.addEventListener) this.synth.addEventListener('voiceschanged', () => { this.voice = null; });
  }
  get supported() { return !!(this.synth && this.Utterance); }
  setEnabled(on) { this.enabled = !!on; if (!on) this.cancel(); }

  pickVoice() {
    if (this.voice) return this.voice;
    const voices = this.synth?.getVoices?.() || [];
    this.voice = voices.find(v => /^ru/i.test(v.lang) && v.localService) || voices.find(v => /^ru/i.test(v.lang)) || null; // нет русского голоса — голос по умолчанию
    return this.voice;
  }

  /**
   * priority: 1 — совет, 2 — предупреждение, 3 — счёт повторений, 4 — цель/итог.
   * Совет не озвучивается чаще, чем раз в cueGapMs; счёт прерывает более слабые реплики.
   */
  say(text, { priority = 1 } = {}) {
    if (!this.enabled || !this.supported || !text) return false;
    const t = this.now();
    if (priority <= 2) {
      if (t - this.lastCue < this.cueGapMs) return false;
      if (t - (this.lastSaid.get(text) ?? -Infinity) < this.sameTextGapMs) return false;
    }
    if (priority >= 3) this.queue = this.queue.filter(q => q.priority > priority); // свежий счёт важнее старых подсказок и прошлого счёта
    else if (this.queue.length >= this.maxQueue) return false;
    this.queue.push({ text, priority });
    if (priority <= 2) { this.lastCue = t; this.lastSaid.set(text, t); }
    if (this.speaking && priority > this.speaking.priority) { try { this.synth.cancel(); } catch { /* */ } this.speaking = null; }
    this.pump();
    return true;
  }

  pump() {
    if (this.speaking || !this.queue.length) return;
    this.queue.sort((a, b) => b.priority - a.priority);
    const item = this.queue.shift();
    const u = new this.Utterance(item.text);
    u.lang = this.lang; u.rate = 1.05; u.volume = 1;
    const v = this.pickVoice(); if (v) u.voice = v;
    const done = () => { if (this.speaking === item) { this.speaking = null; this.pump(); } };
    u.onend = done; u.onerror = done;
    this.speaking = item;
    try { this.synth.speak(u); } catch { this.speaking = null; }
  }

  count(n) { return this.say(numberWord(n), { priority: 3 }); }
  cancel() { this.queue = []; this.speaking = null; try { this.synth?.cancel?.(); } catch { /* */ } }
  dispose() { this.cancel(); }
}

/** Короткий сигнал о достижении цели (WebAudio); если звук недоступен, молча пропускается. */
export function beep(ctxFactory = () => new (globalThis.AudioContext || globalThis.webkitAudioContext)()) {
  try {
    const ctx = ctxFactory(); const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine'; o.frequency.value = 880; g.gain.value = 0.06; o.connect(g); g.connect(ctx.destination);
    o.start(); o.frequency.setValueAtTime(1175, ctx.currentTime + 0.12); o.stop(ctx.currentTime + 0.28);
    setTimeout(() => ctx.close?.(), 500);
  } catch { /* */ }
}

// Подсчёт очков по фото мишени: чистая геометрия (используется и в браузере, и на сервере, чтобы результат нельзя было подделать
// на стороне клиента). Координаты — в долях ШИРИНЫ снимка (и по x, и по y), поэтому расстояния не искажаются.
// Модель упрощённая: 10 равных колец от центра до внешнего края (линейный масштаб); попадание засчитывается, если
// край пробоины касается кольца (учитывается калибр). Для официальных зачётов решение остаётся за инструктором.
export const SHOTS = 3;                 // зачётных выстрелов в результате (максимум 30 очков)
export const TARGET = { mm: 500, caliberMm: 9 };

const num = (v) => typeof v === 'number' && Number.isFinite(v);

/** Очки одного выстрела (0..10) и расстояние от центра в долях радиуса. */
export function scoreShot(shot, center, radius, bulletR) {
  const dist = Math.hypot(shot.x - center.x, shot.y - center.y);
  const q = Math.max(0, (dist - bulletR)) / radius;           // расстояние до края пробоины в долях радиуса мишени
  const k = q <= 0 ? 10 : 11 - Math.ceil(q * 10 - 1e-9);
  return { score: Math.max(0, Math.min(10, k)), dist_r: dist / radius };
}

/** Проверка и подсчёт: возвращает { ok, error?, shots:[{x,y,score,dist_r}], total, max }. */
export function scoreSession({ center, radius, shots, targetMm = TARGET.mm, caliberMm = TARGET.caliberMm } = {}) {
  const bad = (error) => ({ ok: false, error });
  if (!center || !num(center.x) || !num(center.y)) return bad('Не отмечен центр мишени');
  if (!num(radius) || radius < 0.02 || radius > 3) return bad('Не отмечен внешний край мишени');
  if (!num(targetMm) || targetMm < 50 || targetMm > 2000) return bad('Неверный размер мишени');
  if (!num(caliberMm) || caliberMm < 3 || caliberMm > 20) return bad('Неверный калибр');
  if (!Array.isArray(shots) || shots.length !== SHOTS) return bad(`Отметьте ровно ${SHOTS} пробоины`);
  if (shots.some(s => !s || !num(s.x) || !num(s.y))) return bad('Неверные координаты пробоины');
  const bulletR = (caliberMm / targetMm) * radius;
  const res = shots.map(s => ({ x: s.x, y: s.y, ...scoreShot(s, center, radius, bulletR) }));
  return { ok: true, shots: res, total: res.reduce((a, s) => a + s.score, 0), max: SHOTS * 10, bulletR };
}

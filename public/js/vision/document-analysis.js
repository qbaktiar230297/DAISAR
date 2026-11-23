const normalize = text => String(text).trim().replace(/\s+/g, ' ').toLocaleLowerCase('ru');

export function diffText(oldText, newText) {
  const lines = text => text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  const old = lines(oldText), next = lines(newText);
  if (old.length > 250 || next.length > 250) throw new Error('Для сравнения используйте не более 250 строк на версию.');
  const same = (i, j) => normalize(old[i]) === normalize(next[j]);
  const lengths = Array.from({ length: old.length + 1 }, () => new Uint16Array(next.length + 1));
  for (let i = old.length - 1; i >= 0; i--) {
    for (let j = next.length - 1; j >= 0; j--) lengths[i][j] = same(i, j) ? lengths[i + 1][j + 1] + 1 : Math.max(lengths[i + 1][j], lengths[i][j + 1]);
  }
  const output = [];
  let i = 0, j = 0;
  while (i < old.length || j < next.length) {
    if (i < old.length && j < next.length && same(i, j)) { i++; j++; continue; }
    if (j >= next.length || (i < old.length && lengths[i + 1][j] >= lengths[i][j + 1])) output.push({ kind: 'removed', line: i + 1, text: old[i++] });
    else output.push({ kind: 'added', line: j + 1, text: next[j++] });
  }
  return output;
}

export function closeHash(a, b, tolerance = 4) {
  if (!a || !b || a.length !== b.length || a.length === 0) return false;
  let error = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i] && ++error > tolerance) return false;
  return true;
}

export function sensitiveBoxes(lines, width, height) {
  const boxes = [];
  for (const line of lines) {
    const text = normalize(line.text);
    if (!line.bbox || !text) continue;
    const digits = text.replace(/\D/g, '');
    if (/\b\d{12}\b/.test(text) || (digits.length === 12 && /иин|жсн|iin/.test(text)) ||
      /адрес|мекенжай|address|номер документа|document\s+(no|number)|удостоверение\s*[№#]/.test(text) ||
      /\b\d{9}\b/.test(text) || /[\w.+-]+@[\w.-]+\.[a-z]{2,}/i.test(text)) {
      const { x0, y0, x1, y1 } = line.bbox;
      const x = Math.max(0, x0 - 4), y = Math.max(0, y0 - 4);
      boxes.push([x / width, y / height, (Math.min(width, x1 + 4) - x) / width, (Math.min(height, y1 + 4) - y) / height]);
    }
  }
  return boxes;
}

export function markedChoice(fills) {
  const order = fills.map((fill, index) => ({ fill, index })).sort((a, b) => b.fill - a.fill);
  const [best, second] = order;
  if (best.fill < .21) return { index: -1, state: 'blank' };
  if (second.fill > .25 || best.fill - second.fill < .14) return { index: best.index, state: 'review' };
  return { index: best.index, state: best.fill < .38 ? 'review' : 'read' };
}

// Координаты фотографии для точки внутри выровненной страницы.
export function perspectiveMap([a, b, c, d]) {
  const dx = a[0] - b[0] + c[0] - d[0], dy = a[1] - b[1] + c[1] - d[1];
  const bx = b[0] - c[0], by = b[1] - c[1], cx = d[0] - c[0], cy = d[1] - c[1];
  const den = bx * cy - cx * by;
  const crosses = [a,b,c,d].map((point, i, all) => {
    const p = all[(i + 1) % 4], q = all[(i + 2) % 4];
    return (p[0] - point[0]) * (q[1] - p[1]) - (p[1] - point[1]) * (q[0] - p[0]);
  });
  if (Math.abs(den) < 1e-5 || crosses.some(v => v <= 1e-5)) throw new Error('Отметьте четыре угла по порядку, начиная с верхнего левого.');
  const g = (dx * cy - cx * dy) / den, h = (bx * dy - dx * by) / den;
  return (x,y) => [
    ((b[0] - a[0] + g * b[0]) * x + (d[0] - a[0] + h * d[0]) * y + a[0]) / (g * x + h * y + 1),
    ((b[1] - a[1] + g * b[1]) * x + (d[1] - a[1] + h * d[1]) * y + a[1]) / (g * x + h * y + 1),
  ];
}

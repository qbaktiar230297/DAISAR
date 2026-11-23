// ИИН Республики Казахстан: ГГММДД + признак века/пола (1–6) + 4 цифры + контрольная цифра.
const W1 = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const W2 = [3, 4, 5, 6, 7, 8, 9, 10, 11, 1, 2];

export function checkDigit(d11) {
  let s = d11.reduce((a, d, i) => a + d * W1[i], 0) % 11;
  if (s === 10) {
    s = d11.reduce((a, d, i) => a + d * W2[i], 0) % 11;
    if (s === 10) return null; // такой номер не выдаётся
  }
  return s;
}

/** Дата рождения из ИИН в формате YYYY-MM-DD или null. */
export function birthFromIin(iin) {
  if (!/^\d{12}$/.test(iin)) return null;
  const c = Number(iin[6]);
  if (c < 1 || c > 6) return null;
  const yr = (c <= 2 ? 1800 : c <= 4 ? 1900 : 2000) + Number(iin.slice(0, 2));
  const mm = Number(iin.slice(2, 4)), dd = Number(iin.slice(4, 6));
  const dt = new Date(Date.UTC(yr, mm - 1, dd));
  if (dt.getUTCFullYear() !== yr || dt.getUTCMonth() !== mm - 1 || dt.getUTCDate() !== dd) return null;
  return `${yr}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
}

/** null — ИИН корректен, иначе текст ошибки. */
export function validateIin(iin) {
  if (!/^\d{12}$/.test(String(iin))) return 'ИИН должен состоять из 12 цифр';
  const birth = birthFromIin(iin);
  if (!birth) return 'В ИИН указана несуществующая дата рождения';
  if (birth > new Date().toISOString().slice(0, 10)) return 'Дата рождения в ИИН находится в будущем';
  const d = [...iin].map(Number);
  if (checkDigit(d.slice(0, 11)) !== d[11]) return 'Неверная контрольная цифра ИИН — проверьте номер';
  return null;
}

/** Генерация корректного ИИН для демо-данных и тестов. */
export function makeIin(date, male = true, start = 0) {
  const [y, m, d] = date.split('-');
  const yy = Number(y), cent = yy >= 2000 ? 5 : yy >= 1900 ? 3 : 1;
  const head = `${y.slice(2)}${m}${d}${cent + (male ? 0 : 1)}`;
  for (let n = start; n < 10000; n++) {
    const body = head + String(n).padStart(4, '0');
    const c = checkDigit([...body].map(Number));
    if (c !== null) return body + c;
  }
  throw new Error('IIN not found');
}

// Разбор распознанного текста документа: тип, номер, даты (выдачи / срок действия). Чистая логика без DOM.
// ИИН и дату рождения не извлекаем намеренно: эти данные не нужны для напоминаний о сроках.

const MONTHS = {
  января: 1, февраля: 2, марта: 3, апреля: 4, мая: 5, июня: 6, июля: 7, августа: 8, сентября: 9, октября: 10, ноября: 11, декабря: 12,
  қаңтар: 1, ақпан: 2, наурыз: 3, сәуір: 4, мамыр: 5, маусым: 6, шілде: 7, тамыз: 8, қыркүйек: 9, қазан: 10, қараша: 11, желтоқсан: 12,
};

/** Типичные ошибки OCR внутри чисел: O→0, l/I/|→1, S→5, B→8. */
const fixDigits = (s) => s.replace(/[OОоo]/g, '0').replace(/[lI|Іі]/g, '1').replace(/S/g, '5').replace(/B/g, '8');

const pad = (n) => String(n).padStart(2, '0');
function validIso(y, m, d) {
  if (!(y >= 1950 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? `${y}-${pad(m)}-${pad(d)}` : null;
}
const year = (s) => { const n = Number(s); return s.length === 2 ? (n <= 69 ? 2000 + n : 1900 + n) : n; };

/** Все даты текста с контекстом (30 символов слева) и типом: issue | expiry | birth | other. */
export function findDates(text) {
  const out = [];
  const t = String(text || '');
  const LABELS = [['birth', /(рожд|туған|born)/g], ['issue', /(выдан[а-яёәіңғүұқөһ]*|дата выдачи|выдача|берілген|берілді|issued)/g],
    ['expiry', /(действительн[а-яёәіңғүұқөһ]*|срок действия|действует|годен|годна|жарамды|дейін|valid|expir|(?:^|\s)до|(?:^|\s)по)/g]];
  const push = (iso, index, raw) => {
    if (!iso) return;
    // подпись берём из текущей строки слева от даты, ближайшую к ней (иначе «выдана … действительна до» путается)
    const lineStart = t.lastIndexOf(String.fromCharCode(10), index - 1) + 1;
    const ctx = t.slice(Math.max(lineStart, index - 45), index).toLowerCase();
    let kind = 'other', best = -1;
    for (const [k, re] of LABELS) for (const m of ctx.matchAll(re)) { const end = m.index + m[0].length; if (end > best) { best = end; kind = k; } }
    // подпись должна стоять почти вплотную к дате: «до 31.12.2028», «выдан 01.01.2020»
    if (kind !== 'other' && ctx.length - best > 14) kind = 'other';
    out.push({ iso, index, raw, kind });
  };
  // 31.12.2026, 31/12/26, 31-12-2026 (с поправкой типичных ошибок OCR)
  for (const m of t.matchAll(/([\dOОoоlI|]{1,2})\s?[.\-/]\s?([\dOОoоlI|]{1,2})\s?[.\-/]\s?([\dOОoоlI|]{4}|[\dOОoоlI|]{2})(?!\d)/g)) {
    const [d, mo, y] = [fixDigits(m[1]), fixDigits(m[2]), fixDigits(m[3])];
    if ([d, mo, y].some(x => /\D/.test(x))) continue;
    push(validIso(year(y), Number(mo), Number(d)), m.index, m[0]);
  }
  // 2026-12-31
  for (const m of t.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) push(validIso(Number(m[1]), Number(m[2]), Number(m[3])), m.index, m[0]);
  // «15» марта 2026 г.
  for (const m of t.matchAll(/[«"“]?\s*(\d{1,2})\s*[»"”]?\s+([а-яёәіңғүұқөһ]+)\s+(\d{4})/gi)) {
    const mo = MONTHS[m[2].toLowerCase()]; if (mo) push(validIso(Number(m[3]), mo, Number(m[1])), m.index, m[0]);
  }
  return out.sort((a, b) => a.index - b.index);
}

/** Номер документа: после «№», «N», «номер», «серия». */
export function findNumber(text) {
  const t = String(text || '');
  const m = t.match(/(?:№|N[o°]?\.?|номер(?:\s+документа)?|нөмір[іи]?|серия)\s*[:№]?\s*([A-ZА-ЯӘІҢҒҮҰҚӨҺ]{0,3}[\s-]?\d[\d\s-]{3,14}\d)/i);
  if (!m) return '';
  const v = m[1].replace(/\s+/g, ' ').trim();
  return v.length >= 4 && v.length <= 20 ? v : '';
}

const KINDS = [
  [/служебн[а-яёәіңғүұқөһ]*\s+удостоверени|удостоверени[а-яёәіңғүұқөһ]*\s+сотрудник/i, { title: 'Служебное удостоверение', category: 'Удостоверение' }],
  [/удостоверени[а-яёәіңғүұқөһ]*\s+личност|жеке\s+куәлік/i, { title: 'Удостоверение личности', category: 'Удостоверение' }],
  [/водительск[а-яёәіңғүұқөһ]*\s+удостоверени|жүргізуші/i, { title: 'Водительское удостоверение', category: 'Удостоверение' }],
  [/удостоверени/i, { title: 'Удостоверение', category: 'Удостоверение' }],
  [/диплом|аттестат|свидетельство\s+об\s+образовани|білім/i, { title: 'Документ об образовании', category: 'Диплом / образование' }],
  [/приказ|бұйрық/i, { title: 'Приказ', category: 'Приказ' }],
  [/несудимост/i, { title: 'Справка о несудимости', category: 'Справка' }],
  [/медицинск|медосмотр|заключени[а-яёәіңғүұқөһ]*\s+врач|врачебн|флюорограф|психиатр|нарколог|\bВКК\b|денсаулық/i, { title: 'Медицинская справка', category: 'Медицинский документ' }],
  [/справк|анықтама/i, { title: 'Справка', category: 'Справка' }],
  [/сертификат|certificate/i, { title: 'Сертификат', category: 'Другое' }],
  [/допуск/i, { title: 'Допуск', category: 'Другое' }],
];

/** Разбирает текст: { title, category, number, issued, expires, confident } — всё нужно проверить пользователю. */
export function parseDocument(text, today = new Date()) {
  const t = String(text || '').replace(/\r/g, '');
  const kind = KINDS.find(([re]) => re.test(t))?.[1] || null;
  const number = findNumber(t);
  const dates = findDates(t).filter(d => d.kind !== 'birth');
  const issued = dates.find(d => d.kind === 'issue')?.iso || null;
  let expires = dates.find(d => d.kind === 'expiry')?.iso || null;
  if (!expires) {
    // без явной подписи: самая поздняя дата, которая позже даты выдачи (или просто самая поздняя)
    const cand = dates.filter(d => d.kind === 'other' && (!issued || d.iso > issued)).map(d => d.iso).sort();
    if (cand.length > 1 || (cand.length === 1 && issued)) expires = cand[cand.length - 1];
  }
  const title = kind ? `${kind.title}${number ? ` № ${number}` : ''}` : '';
  return { title, category: kind?.category || '', number, issued, expires, kind: kind?.title || '', found: { kind: !!kind, number: !!number, issued: !!issued, expires: !!expires } };
}

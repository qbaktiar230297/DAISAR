// QR-код без сторонних сервисов: байтовый режим, уровень исправления M, версии 1–10. Секрет двухфакторного входа не покидает страницу.
const BLOCKS = [[10, [16]], [16, [28]], [26, [44]], [18, [32, 32]], [24, [43, 43]], [16, [27, 27, 27, 27]], [18, [31, 31, 31, 31]], [22, [38, 38, 39, 39]], [22, [36, 36, 36, 37, 37]], [26, [43, 43, 43, 43, 44]]];
const ALIGN = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
const EXP = new Uint8Array(512), LOG = new Uint8Array(256); { let x = 1; for (let i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x = x << 1 ^ (x & 128 ? 0x11d : 0); } for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]; }
const times = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
function remainder(data, size) {
  let g = [1]; for (let i = 0; i < size; i++) { const next = new Array(g.length + 1).fill(0); g.forEach((v, k) => { next[k] ^= v; next[k + 1] ^= times(v, EXP[i]); }); g = next; }
  const out = [...data, ...new Array(size).fill(0)]; for (let i = 0; i < data.length; i++) { const f = out[i]; if (f) g.forEach((v, k) => { out[i + k] ^= times(v, f); }); } return out.slice(data.length);
}
const bch = (value, poly, bits) => { let v = value << bits; for (let i = 31 - Math.clz32(v); i >= bits; i--) if (v >> i & 1) v ^= poly << i - bits; return value << bits | v; };
const MASKS = [(r, c) => (r + c) % 2 === 0, r => r % 2 === 0, (r, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0, (r, c) => ((r >> 1) + Math.floor(c / 3)) % 2 === 0, (r, c) => r * c % 2 + r * c % 3 === 0, (r, c) => (r * c % 2 + r * c % 3) % 2 === 0, (r, c) => ((r + c) % 2 + r * c % 3) % 2 === 0];

export function qrMatrix(text) {
  const bytes = [...new TextEncoder().encode(text)], v = BLOCKS.findIndex(([, list], i) => list.reduce((a, b) => a + b) * 8 >= 4 + (i > 8 ? 16 : 8) + bytes.length * 8) + 1; if (!v) throw new Error('Слишком длинный текст для QR-кода');
  const [ec, list] = BLOCKS[v - 1], total = list.reduce((a, b) => a + b), n = v * 4 + 17; let bits = '0100' + bytes.length.toString(2).padStart(v > 9 ? 16 : 8, '0') + bytes.map(b => b.toString(2).padStart(8, '0')).join(''); bits += '0'.repeat(Math.min(4, total * 8 - bits.length)); bits += '0'.repeat((8 - bits.length % 8) % 8);
  const data = bits.match(/.{8}/g).map(b => parseInt(b, 2)); for (let pad = 0xec; data.length < total; pad ^= 0xec ^ 0x11) data.push(pad);
  let at = 0; const parts = list.map(size => data.slice(at, at += size)), check = parts.map(part => remainder(part, ec)), stream = [];
  for (let i = 0; i < Math.max(...list); i++) for (const part of parts) if (i < part.length) stream.push(part[i]); for (let i = 0; i < ec; i++) for (const part of check) stream.push(part[i]);
  const cell = Array.from({ length: n }, () => new Int8Array(n).fill(-1)), set = (r, c, on) => { if (r >= 0 && c >= 0 && r < n && c < n) cell[r][c] = on ? 1 : 0; };
  for (const [r, c] of [[0, 0], [0, n - 7], [n - 7, 0]]) for (let i = -1; i < 8; i++) for (let j = -1; j < 8; j++) { const d = Math.max(Math.abs(i - 3), Math.abs(j - 3)); set(r + i, c + j, d !== 2 && d < 4); }
  for (const r of ALIGN[v - 1]) for (const c of ALIGN[v - 1]) if (cell[r][c] < 0) for (let i = -2; i < 3; i++) for (let j = -2; j < 3; j++) set(r + i, c + j, Math.max(Math.abs(i), Math.abs(j)) !== 1);
  for (let i = 8; i < n - 8; i++) { if (cell[6][i] < 0) cell[6][i] = i % 2 ? 0 : 1; if (cell[i][6] < 0) cell[i][6] = i % 2 ? 0 : 1; }
  if (v > 6) { const info = bch(v, 0x1f25, 12); for (let i = 0; i < 18; i++) { const on = info >> i & 1; set(Math.floor(i / 3), n - 11 + i % 3, on); set(n - 11 + i % 3, Math.floor(i / 3), on); } }
  const format = mask => { const f = bch(mask, 0x537, 10) ^ 0x5412; for (let i = 0; i < 15; i++) { const on = f >> i & 1; if (i < 6) set(i, 8, on); else if (i < 8) set(i + 1, 8, on); else set(n - 15 + i, 8, on); if (i < 8) set(8, n - 1 - i, on); else if (i < 9) set(8, 7, on); else set(8, 14 - i, on); } set(n - 8, 8, 1); };
  format(0); const free = cell.map(row => [...row].map(x => x < 0)); let k = 0, up = true;
  for (let c = n - 1; c > 0; c -= 2) { if (c === 6) c--; for (let i = 0; i < n; i++) { const r = up ? n - 1 - i : i; for (const x of [c, c - 1]) if (free[r][x]) { cell[r][x] = stream[k >> 3] >> 7 - (k & 7) & 1; k++; } } up = !up; }
  let best = null; for (let m = 0; m < 8; m++) { format(m); const view = cell.map((row, r) => [...row].map((x, c) => (free[r][c] && MASKS[m](r, c) ? x ^ 1 : x))); let cost = 0; for (const lines of [view, view[0].map((_, c) => view.map(row => row[c]))]) for (const line of lines) { let run = 1; for (let i = 1; i <= n; i++) if (line[i] === line[i - 1]) run++; else { if (run > 4) cost += run - 2; run = 1; } } cost += Math.abs(view.flat().reduce((a, b) => a + b) / n / n - .5) * 200; if (!best || cost < best.cost) best = { cost, view }; }
  return best.view;
}
export function qrSvg(text, label = 'QR-код') { const m = qrMatrix(text), n = m.length; return `<svg class="qr-svg" viewBox="-3 -3 ${n + 6} ${n + 6}" role="img" aria-label="${label}" shape-rendering="crispEdges"><rect x="-3" y="-3" width="${n + 6}" height="${n + 6}" fill="#fff"/><path fill="#101c34" d="${m.map((row, r) => row.map((on, c) => (on ? `M${c} ${r}h1v1h-1z` : '')).join('')).join('')}"/></svg>`; }

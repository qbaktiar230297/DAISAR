// Переносит тексты и справочники из server/content.js в server-php/content.json: рабочий сайт отвечает через PHP.
//   node scripts/export-content.mjs          записать
//   node scripts/export-content.mjs --check  только проверить, что файлы совпадают (код 1, если нет)
import { readFileSync, writeFileSync } from 'node:fs';
import * as content from '../server/content.js';

const file = new URL('../server-php/content.json', import.meta.url);
const data = Object.fromEntries(Object.entries(content).filter(([, value]) => typeof value !== 'function').sort(([a], [b]) => (a < b ? -1 : 1)));
const next = JSON.stringify(data, null, 2) + '\n', now = readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
if (process.argv.includes('--check')) {
  console.log(next === now ? 'content.json совпадает с content.js' : 'content.json устарел: выполните node scripts/export-content.mjs');
  process.exitCode = next === now ? 0 : 1;
} else if (next !== now) { writeFileSync(file, next); console.log(`content.json обновлён, ${next.length} знаков`); } else console.log('Изменений нет');

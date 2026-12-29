// Список файлов приложения для public/js/boot.js и единая версия выпуска: node scripts/build-files.mjs [версия]
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../public');
const walk = dir => fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(entry => (entry.isDirectory() ? walk(`${dir}/${entry.name}`) : /\.(js|css)$/.test(entry.name) ? [`/${dir}/${entry.name}`] : []));
export const appFiles = () => [...walk('js'), ...walk('css')].filter(file => file !== '/js/boot.js').sort();
const read = file => fs.readFileSync(path.join(root, file), 'utf8'), write = (file, text) => fs.writeFileSync(path.join(root, file), text);
export const versions = () => ({ worker: read('sw.js').match(/daisar-shell-v(\d+)/)[1], page: [...new Set([...read('index.html').matchAll(/\?v=(\d+)/g)].map(match => match[1]))] });

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const next = process.argv[2] ?? versions().worker; if (!/^\d+$/.test(next)) throw new Error('Версия — целое число');
  write('sw.js', read('sw.js').replace(/daisar-shell-v\d+/, `daisar-shell-v${next}`)); write('index.html', read('index.html').replace(/\?v=\d+/g, `?v=${next}`));
  write('js/files.json', `${JSON.stringify(appFiles())}\n`); console.log(`Версия ${next}, файлов ${appFiles().length}`);
}

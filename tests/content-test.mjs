// Учебные материалы: у каждого вопроса и урока всё на месте, а рабочий PHP-сервер получает те же тексты.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { ASSISTANT, COURSES, FAQ, QUIZ } from '../server/content.js';
import { appFiles, versions } from '../scripts/build-files.mjs';

let fails = 0;
const ok = (condition, message) => { console.log((condition ? 'PASS ' : 'FAIL ') + message); if (!condition) fails++; };
const complete = x => x.q && x.o.length >= 3 && new Set(x.o).size === x.o.length && Number.isInteger(x.a) && x.o[x.a] && x.e;

for (const [id, quiz] of Object.entries(QUIZ)) ok(quiz.questions.length >= 10 && quiz.questions.every(complete) && new Set(quiz.questions.map(x => x.q)).size === quiz.questions.length, `тест «${id}»: ${quiz.questions.length} вопросов, у каждого варианты, верный ответ и пояснение`);
for (const course of COURSES) ok(course.lessons.length === 4 && course.lessons.every(([title, text, lesson]) => title && text && lesson.body.length > 400 && complete(lesson)), `курс «${course.title}»: тексты уроков и вопросы на месте`);
ok(FAQ.length >= 10 && FAQ.every(([question, answer]) => question && answer), 'вопросы и ответы заполнены');
ok(ASSISTANT.every(([pattern, text, links]) => new RegExp(pattern) && text && links.every(([label, href]) => label && href.startsWith('#/'))), 'ответы помощника со ссылками на разделы');
let same = true; try { execFileSync(process.execPath, ['scripts/export-content.mjs', '--check'], { stdio: 'pipe' }); } catch { same = false; }
ok(same, 'server-php/content.json совпадает с server/content.js (иначе: node scripts/export-content.mjs)');

const { worker, page } = versions(), listed = JSON.parse(fs.readFileSync(new URL('../public/js/files.json', import.meta.url), 'utf8'));
ok(page.length === 1 && page[0] === worker, `версия страницы и service worker одна (${page.join(', ')} и ${worker}): node scripts/build-files.mjs НОМЕР`);
ok(JSON.stringify(listed) === JSON.stringify(appFiles()), `список файлов для обновления полный (${listed.length})`);
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
process.exit(fails ? 1 : 0);

// Учебные материалы: у каждого вопроса и урока всё на месте, а рабочий PHP-сервер получает те же тексты.
import { execFileSync } from 'node:child_process';
import { ASSISTANT, COURSES, FAQ, QUIZ } from '../server/content.js';

let fails = 0;
const ok = (condition, message) => { console.log((condition ? 'PASS ' : 'FAIL ') + message); if (!condition) fails++; };
const complete = x => x.q && x.o.length >= 3 && new Set(x.o).size === x.o.length && Number.isInteger(x.a) && x.o[x.a] && x.e;

for (const [id, quiz] of Object.entries(QUIZ)) ok(quiz.questions.length >= 10 && quiz.questions.every(complete) && new Set(quiz.questions.map(x => x.q)).size === quiz.questions.length, `тест «${id}»: ${quiz.questions.length} вопросов, у каждого варианты, верный ответ и пояснение`);
for (const course of COURSES) ok(course.lessons.length === 4 && course.lessons.every(([title, text, lesson]) => title && text && lesson.body.length > 400 && complete(lesson)), `курс «${course.title}»: тексты уроков и вопросы на месте`);
ok(FAQ.length >= 10 && FAQ.every(([question, answer]) => question && answer), 'вопросы и ответы заполнены');
ok(ASSISTANT.every(([pattern, text, links]) => new RegExp(pattern) && text && links.every(([label, href]) => label && href.startsWith('#/'))), 'ответы помощника со ссылками на разделы');
let same = true; try { execFileSync(process.execPath, ['scripts/export-content.mjs', '--check'], { stdio: 'pipe' }); } catch { same = false; }
ok(same, 'server-php/content.json совпадает с server/content.js (иначе: node scripts/export-content.mjs)');

console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
process.exit(fails ? 1 : 0);

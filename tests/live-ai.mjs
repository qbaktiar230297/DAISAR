// Ручная проверка с настоящим ключом OpenAI из .env (запустите демо-сервер на :3001): node tests/live-ai.mjs
const B = process.env.BASE || 'http://localhost:3001';
let cookie = '';
const h = () => ({ 'X-Requested-With': 'arlan', 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) });
let r = await fetch(B + '/api/auth/login', { method: 'POST', headers: h(), body: JSON.stringify({ login: 'batyrov.me', password: 'Arlan2026' }) });
cookie = r.headers.get('set-cookie').split(';')[0];

r = await fetch(B + '/api/ai/chat', { method: 'POST', headers: h(), body: JSON.stringify({ message: 'Как улучшить результат в беге на 1000 метров? Ответь тремя короткими пунктами.' }) });
let out = '';
for (const line of (await r.text()).split('\n')) { if (!line.trim()) continue; const m = JSON.parse(line); if (m.d) out += m.d; if (m.error) console.log('ERROR:', m.error); }
console.log('--- ЧАТ ---\n' + out);

r = await fetch(B + '/api/ai/explain', { method: 'POST', headers: h(), body: JSON.stringify({ subject: 'constitution', id: 5, chosen: 'Русский' }) });
console.log('\n--- РАЗБОР ВОПРОСА ---\n' + (await r.json()).text);

r = await fetch(B + '/api/ai/plan', { method: 'POST', headers: h(), body: JSON.stringify({}) });
const p = await r.json();
console.log('\n--- ПЛАН (начало) ---\n' + String(p.text || p.error).slice(0, 700));

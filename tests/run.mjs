// Запуск всех проверок: поднимает собственный демо-сервер на :3057 с временной базой и прогоняет все наборы.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'arlan-tests-'));
const PORT = 3057;
// The integration suite uses synthetic users and must never contact a configured production SMTP server.
const srv = spawn(process.execPath, ['--no-warnings', 'server/index.js', '--demo'], { env: { ...process.env, PORT: String(PORT), ARLAN_DATA: path.join(tmp, 'data'), BACKUP_DIR: '', SMTP_HOST: '', ARLAN_DEMO_RESET: '1' }, stdio: 'ignore' });
for (let i = 0; i < 60; i++) { try { await fetch(`http://localhost:${PORT}/api/meta`); break; } catch { await new Promise(r => setTimeout(r, 250)); } }
let failed = 0;
for (const [file, env] of [['api-test.mjs', { BASE: `http://localhost:${PORT}` }], ['setup-test.mjs', {}], ['reminders-test.mjs', {}], ['ai-test.mjs', {}], ['eds-test.mjs', {}], ['mail-test.mjs', {}], ['twofactor-test.mjs', {}], ['fitness-test.mjs', {}], ['panorama-test.mjs', {}], ['docscan-test.mjs', {}], ['shoot-test.mjs', {}], ['backup-test.mjs', {}], ['vision-test.mjs', {}], ['content-test.mjs', {}]]) {
  console.log(`\n=== ${file} ===`);
  const r = spawnSync(process.execPath, ['--no-warnings', path.join('tests', file)], { env: { ...process.env, ...env }, stdio: 'inherit' });
  if (r.status !== 0) failed++;
}
srv.kill();
await new Promise(r => setTimeout(r, 700));
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ }
console.log(failed ? `\nПровалено наборов: ${failed}` : '\nВСЕ НАБОРЫ ПРОЙДЕНЫ');
process.exit(failed ? 1 : 0);

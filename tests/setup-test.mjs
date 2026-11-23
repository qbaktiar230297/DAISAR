// Боевой режим: пустая база, первичная настройка, подразделения, объявления, блокировка, журнал.
import { spawn, spawnSync } from 'node:child_process';
import { DatabaseSync, backup } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeIin } from '../server/iin.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'arlan-setup-'));
const PORT = 3058, B = `http://localhost:${PORT}`;
const srv = spawn(process.execPath, ['--no-warnings', 'server/index.js'], { env: { ...process.env, PORT: String(PORT), ARLAN_DATA: path.join(tmp, 'data'), ARLAN_SETUP_CODE: 'sc123456', ARLAN_DEMO: '0', BACKUP_DIR: '' }, stdio: 'ignore' });
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) { fails++; process.exitCode = 1; } };
class C {
  constructor() { this.cookie = ''; }
  async req(method, url, body) {
    const r = await fetch(B + url, { method, headers: { 'X-Requested-With': 'arlan', 'Content-Type': 'application/json', ...(this.cookie ? { Cookie: this.cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) this.cookie = sc.split(';')[0];
    return { status: r.status, data: await r.json() };
  }
}
try {
  for (let i = 0; i < 40; i++) { try { await fetch(B + '/api/auth/config'); break; } catch { await new Promise(r => setTimeout(r, 250)); } }
  const admin = new C(), anon = new C();
  let r = await anon.req('GET', '/api/auth/config');
  ok(r.data.setup_required === true && r.data.demo === false, 'fresh DB: setup required, not demo');
  r = await anon.req('POST', '/api/auth/login', { login: 'batyrov.me', password: 'Arlan2026' });
  ok(r.status === 401, 'no demo accounts exist in production mode');
  const form = { code: 'wrong', login: 'hr.boss', email: 'hr@example.kz', password: 'Strong123x', last_name: 'Иванов', first_name: 'Иван', department: 'Департамент кадров' };
  r = await anon.req('POST', '/api/setup', form); ok(r.status === 400 && r.data.field === 'code', 'wrong setup code rejected');
  r = await admin.req('POST', '/api/setup', { ...form, code: 'sc123456', password: 'weak' }); ok(r.status === 400, 'weak admin password rejected');
  r = await admin.req('POST', '/api/setup', { ...form, code: 'sc123456' });
  ok(r.status === 200 && r.data.user.is_admin === true && r.data.user.verified === true, 'first admin created and logged in');
  r = await new C().req('POST', '/api/setup', { ...form, code: 'sc123456', login: 'second.one', email: 's@example.kz' }); ok(r.status === 409, 'setup cannot be repeated');
  r = await anon.req('GET', '/api/auth/config'); ok(r.data.setup_required === false, 'setup no longer required');

  // подразделения
  r = await admin.req('POST', '/api/admin/departments', { name: 'Управление А', staff_plan: 20 }); ok(r.status === 200, 'department created'); const depA = r.data.item.id;
  r = await admin.req('POST', '/api/admin/departments', { name: 'управление а' }); ok(r.status === 409, 'duplicate department (case-insensitive) rejected');
  r = await anon.req('GET', '/api/departments'); ok(r.data.strict && r.data.departments.includes('Управление А'), 'registration sees department list');

  const bad = { role: 'employee', login: 'emp1', password: 'Passw0rdX', email: 'emp1@example.kz', phone: '', iin: makeIin('1992-02-02'), department: 'Выдуманное подразделение', profile: { last_name: 'Петров', first_name: 'Пётр' } };
  r = await new C().req('POST', '/api/auth/register', bad); ok(r.status === 400 && r.data.field === 'department', 'unknown department rejected for staff');
  const emp = new C();
  r = await emp.req('POST', '/api/auth/register', { ...bad, department: 'управление а' }); ok(r.status === 200 && r.data.user.department === 'Управление А', 'department normalized to directory name');
  const empId = r.data.user.id;
  r = await emp.req('PATCH', '/api/me', { department: 'Департамент кадров' }); ok(r.status === 200 || r.status === 400, 'unverified employee may edit department (validated)');
  r = await admin.req('POST', `/api/admin/verify/${empId}`, { approve: true }); ok(r.status === 200, 'admin verifies employee');
  r = await emp.req('PATCH', '/api/me', { department: 'Управление А' }); ok(r.status === 403, 'verified employee cannot move to another department');
  r = await emp.req('POST', '/api/me/role', { role: 'candidate' }); r = await emp.req('POST', '/api/me/role', { role: 'employee' }); ok(r.data.user.pending_role === 'employee' || r.status === 200, 'role flow ok');
  r = await admin.req('POST', `/api/admin/users/${empId}/department`, { department: 'управление а' }); ok(r.status === 200, 'admin moves employee');
  r = await admin.req('POST', `/api/admin/users/${empId}/department`, { department: 'Департамент кадров' }); ok(r.status === 200, 'admin moves employee back');
  r = await admin.req('PATCH', `/api/admin/departments/${depA}`, { name: 'Управление Альфа', staff_plan: 30 }); ok(r.status === 200 && r.data.item.staff_plan === 30, 'department renamed');
  r = await admin.req('DELETE', `/api/admin/departments/${depA}`); ok(r.status === 200, 'empty department deleted');
  r = await admin.req('GET', '/api/admin/departments'); const kadry = r.data.items.find(d => d.name === 'Департамент кадров');
  r = await admin.req('DELETE', `/api/admin/departments/${kadry.id}`); ok(r.status === 409, 'department with users cannot be deleted');

  // объявления
  r = await emp.req('POST', '/api/announcements', { title: 'Хакерское объявление' }); ok(r.status === 403, 'regular employee cannot publish announcements');
  r = await admin.req('POST', '/api/announcements', { title: 'Важное для всех', body: 'Текст', pinned: true }); ok(r.status === 200, 'admin publishes announcement'); const annId = r.data.item.id;
  r = await emp.req('GET', '/api/announcements'); ok(r.data.items.some(a => a.id === annId), 'employee sees announcement');
  r = await emp.req('GET', '/api/notifications'); ok(r.data.items.some(n => n.text.includes('Объявление')), 'employee notified');
  r = await emp.req('DELETE', `/api/announcements/${annId}`); ok(r.status === 404, 'employee cannot delete it');

  // блокировка
  r = await admin.req('POST', `/api/admin/users/${empId}/block`, { blocked: true, reason: 'тест' }); ok(r.status === 200, 'admin blocks user');
  r = await emp.req('GET', '/api/auth/me'); ok(r.data.user === null, 'blocked user session is dead');
  r = await new C().req('POST', '/api/auth/login', { login: 'emp1', password: 'Passw0rdX' }); ok(r.status === 403, 'blocked user cannot log in: ' + r.data.error);
  r = await admin.req('POST', `/api/admin/users/${empId}/block`, { blocked: false }); r = await new C().req('POST', '/api/auth/login', { login: 'emp1', password: 'Passw0rdX' }); ok(r.status === 200, 'unblocked user logs in');
  r = await admin.req('POST', '/api/admin/users/1/block', { blocked: true }); ok(r.status === 400, 'admin cannot block self');

  // журнал и прочее
  r = await admin.req('GET', '/api/admin/audit'); ok(r.data.items.length >= 6 && r.data.items.some(a => a.action === 'user.block'), 'audit log records admin actions (' + r.data.items.length + ')');
  const emp2 = new C(); await emp2.req('POST', '/api/auth/login', { login: 'emp1', password: 'Passw0rdX' });
  r = await emp2.req('GET', '/api/admin/audit'); ok(r.status === 403, 'audit log is admin-only');
  r = await anon.req('GET', '/api/legal'); ok(r.status === 200 && r.data.privacy.includes('персональных данных'), 'privacy policy available without login');
  r = await admin.req('GET', '/api/me/export'); ok(r.status === 200 && r.data.user.is_admin === 1, 'export works for admin');
  const migrationDir = path.join(tmp, 'legacy');
  fs.mkdirSync(migrationDir);
  const migrationFile = path.join(migrationDir, 'arlan.db');
  const source = new DatabaseSync(path.join(tmp, 'data', 'arlan.db'), { readOnly: true });
  try { await backup(source, migrationFile); } finally { source.close(); }
  const legacy = new DatabaseSync(migrationFile);
  const legacyColumns = legacy.prepare('PRAGMA table_info(workouts)').all();
  legacy.exec('DROP INDEX IF EXISTS idx_workouts_client_key; DROP TABLE IF EXISTS workout_deleted_keys');
  if (legacyColumns.some(col => col.name === 'client_workout_id')) legacy.exec('ALTER TABLE workouts DROP COLUMN client_workout_id');
  const wid = legacy.prepare(`INSERT INTO workouts(user_id, exercise, mode, reps, duration_sec, created_at)
    VALUES(1, 'pushups', 'standard', 9, 45, '2026-01-01')`).run().lastInsertRowid;
  const rid = legacy.prepare(`INSERT INTO results(user_id, exercise, value, pct, created_at, workout_id, source)
    VALUES(1, 'pushups', 9, 30, '2026-01-01', ?, 'ai')`).run(wid).lastInsertRowid;
  legacy.close();
  for (let attempt = 0; attempt < 2; attempt++) {
    const migrate = spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', "await import('./server/db.js')"],
      { env: { ...process.env, ARLAN_DATA: migrationDir }, encoding: 'utf8' });
    ok(migrate.status === 0, 'workouts migration: startup succeeds');
    const migrated = new DatabaseSync(migrationFile, { readOnly: true });
    try {
      ok(migrated.prepare('SELECT reps, user_id FROM workouts WHERE id = ?').get(wid)?.reps === 9
        && Number(migrated.prepare('SELECT workout_id FROM results WHERE id = ?').get(rid)?.workout_id) === Number(wid),
      'workouts migration: legacy data and credit link preserved');
      ok(migrated.prepare('PRAGMA table_info(workouts)').all().some(col => col.name === 'client_workout_id' && !col.notnull)
        && migrated.prepare('PRAGMA index_list(workouts)').all().some(index => index.name === 'idx_workouts_client_key' && index.unique)
        && migrated.prepare('PRAGMA foreign_key_check').all().length === 0, 'workouts migration: optional unique key and valid links');
    } finally { migrated.close(); }
  }
} finally {
  srv.kill();
  await new Promise(r => setTimeout(r, 700));
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* временная папка */ }
}
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';

const base = fs.realpathSync(os.tmpdir());
const tmp = fs.mkdtempSync(path.join(base, 'arlan-backup-test-'));
const data = path.join(tmp, 'data');
process.env.ARLAN_DATA = data;
process.env.BACKUP_DIR = path.join(tmp, 'copies');
process.env.BACKUP_KEEP = '2';
process.env.BACKUP_EVERY_HOURS = '24';
const { db, run, now, UPLOAD_DIR } = await import('../server/db.js');
const { seedIfEmpty } = await import('../server/seed.js');
const { createSession } = await import('../server/lib.js');
const { latestBackup } = await import('../server/backup.js');

function cli(...args) {
  return spawnSync(process.execPath, ['--no-warnings', 'scripts/backup.mjs', ...args], {
    cwd: path.resolve(import.meta.dirname, '..'), encoding: 'utf8',
  });
}

try {
  seedIfEmpty(true);
  const user = db.prepare("SELECT id FROM users WHERE login = 'batyrov.me'").get();
  createSession(user.id, true);
  run('INSERT INTO reset_codes (user_id, code_hash, expires_at) VALUES (?,?,?)', user.id, 'test-hash', Date.now() + 300_000);
  run('INSERT INTO email_codes (user_id, email, code_hash, expires_at) VALUES (?,?,?,?)', user.id, 'test@example.test', 'test-hash', Date.now() + 300_000);
  const name = 'sample.pdf';
  const original = Buffer.from('%PDF-1.4\nfixture\n');
  const file = run('INSERT INTO files (user_id, kind, name, mime, size, path, created_at) VALUES (?,?,?,?,?,?,?)',
    user.id, 'document', name, 'application/pdf', original.length, name, now()).id;
  run('INSERT INTO documents (user_id, title, file_id, created_at) VALUES (?,?,?,?)', user.id, 'Пробный документ', file, now());
  fs.writeFileSync(path.join(UPLOAD_DIR, name), original);
  fs.writeFileSync(path.join(UPLOAD_DIR, 'orphan.pdf'), original);

  const created = cli('scheduled');
  assert.equal(created.status, 0, created.stderr);
  const copy = latestBackup();
  assert.equal(cli('scheduled').stdout.trim(), '');
  assert.equal(cli('verify').status, 0);
  assert.equal(fs.existsSync(path.join(copy, 'uploads', 'orphan.pdf')), false);
  fs.unlinkSync(path.join(UPLOAD_DIR, name));

  const dest = path.join(tmp, 'restored');
  const restored = cli('restore', copy, dest);
  assert.equal(restored.status, 0, restored.stderr);
  assert.deepEqual(fs.readFileSync(path.join(dest, 'uploads', name)), original);
  const recovered = new DatabaseSync(path.join(dest, 'arlan.db'), { readOnly: true });
  try {
    assert.equal(recovered.prepare('SELECT title FROM documents WHERE file_id = ?').get(file).title, 'Пробный документ');
    assert.equal(recovered.prepare("SELECT id FROM users WHERE login = 'batyrov.me'").get().id, user.id);
    for (const table of ['sessions', 'reset_codes', 'email_codes']) {
      assert.equal(recovered.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n, 0);
      assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n, 1);
    }
  } finally { recovered.close(); }
  assert.equal(cli('restore', copy, dest).status, 1);
  assert.deepEqual(fs.readFileSync(path.join(dest, 'uploads', name)), original);

  // A deleted or altered live attachment cannot replace a complete snapshot.
  assert.equal(cli('create').status, 1);
  assert.equal(latestBackup(), copy);
  const copyFile = path.join(copy, 'uploads', name);
  const corrupt = Buffer.from(original);
  corrupt[corrupt.length - 1] ^= 1;
  fs.writeFileSync(copyFile, corrupt);
  assert.equal(cli('verify', copy).status, 1);
  const rejected = path.join(tmp, 'unverified');
  assert.equal(cli('restore', copy, rejected).status, 1);
  assert.equal(fs.existsSync(rejected), false);
  fs.writeFileSync(copyFile, original);
  fs.writeFileSync(path.join(UPLOAD_DIR, name), original);
  for (let i = 0; i < 2; i++) assert.equal(cli('create').status, 0);
  assert.equal(fs.readdirSync(process.env.BACKUP_DIR).length, 2);
  console.log('ALL PASSED (backup, restore, integrity, retention)');
} finally {
  db.close();
  if (path.dirname(fs.realpathSync(tmp)) === base) fs.rmSync(tmp, { recursive: true, force: true });
}

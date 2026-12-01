import './env.js';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { demoMode } from './mode.js';

const root = path.resolve(import.meta.dirname, '..');
const dataDir = path.resolve(process.env.ARLAN_DATA || path.join(root, 'data'));
export const backupDir = process.env.BACKUP_DIR
  ? path.resolve(root, process.env.BACKUP_DIR)
  : process.env.ARLAN_DATA ? dataDir + '-backups' : path.join(root, 'backups');
const snapshotName = /^arlan-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.\d{3}Z-[a-f0-9]{8}$/;
const hour = 3600_000;

const inside = (parent, target) => {
  const rel = path.relative(parent, target);
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
};

function canonical(target) {
  try { return fs.realpathSync(target); }
  catch (error) {
    const parent = path.dirname(target);
    if (error.code !== 'ENOENT' || parent === target) throw error;
    return path.join(canonical(parent), path.basename(target));
  }
}

function assertPrivateDestination(dest) {
  if (inside(canonical(dataDir), dest) || inside(canonical(path.join(root, 'public')), dest)) {
    throw new Error('Выберите папку вне рабочей базы и каталога сайта');
  }
}

function removeChild(base, child) {
  if (path.dirname(child) !== base || !fs.existsSync(child)) return;
  if (path.relative(base, fs.realpathSync(child)) !== path.basename(child)) return;
  fs.rmSync(child, { recursive: true, force: true });
}

function fileHash(file) {
  const hash = createHash('sha256');
  const buffer = Buffer.alloc(256 * 1024);
  const fd = fs.openSync(file, 'r');
  try {
    let size;
    while ((size = fs.readSync(fd, buffer)) > 0) hash.update(buffer.subarray(0, size));
    return hash.digest('hex');
  } finally { fs.closeSync(fd); }
}

function regularFile(file, size) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || (size !== undefined && stat.size !== size)) {
    throw new Error(`Файл повреждён или имеет неверный размер: ${path.basename(file)}`);
  }
}

function databaseFiles(file) {
  regularFile(file);
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const checks = db.prepare('PRAGMA integrity_check').all();
    if (checks.length !== 1 || checks[0].integrity_check !== 'ok') throw new Error('Проверка целостности SQLite не пройдена');
    db.prepare('SELECT id FROM users LIMIT 1').get();
    const files = db.prepare('SELECT DISTINCT path, size FROM files ORDER BY path, size').all();
    const unique = new Set();
    for (const entry of files) {
      if (!/^[a-z0-9][a-z0-9._-]*$/i.test(entry.path) || !Number.isSafeInteger(entry.size) || entry.size < 0 || unique.has(entry.path.toLowerCase())) {
        throw new Error('В базе есть некорректная запись о загруженном файле');
      }
      unique.add(entry.path.toLowerCase());
    }
    return files;
  } finally { db.close(); }
}

function copyUploads(files, source, dest) {
  fs.mkdirSync(dest, { mode: 0o700 });
  if (files.length && !fs.lstatSync(source).isDirectory()) throw new Error('Папка загрузок недоступна');
  for (const { path: name, size } of files) {
    const file = path.join(source, name);
    regularFile(file, size);
    fs.copyFileSync(file, path.join(dest, name), fs.constants.COPYFILE_EXCL);
  }
}

function listSnapshots(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter(e => e.isDirectory() && snapshotName.test(e.name) && fs.existsSync(path.join(dir, e.name, 'manifest.json')))
    .map(e => e.name).sort().reverse();
}

export function runBackup(dir = backupDir) {
  const base = canonical(path.resolve(dir));
  assertPrivateDestination(base);
  fs.mkdirSync(base, { recursive: true, mode: 0o700 });
  const createdAt = new Date().toISOString();
  const dest = path.join(base, `arlan-${createdAt.replaceAll(':', '-')}-${randomUUID().slice(0, 8)}`);
  const stage = fs.mkdtempSync(path.join(base, '.arlan-copy-'));
  try {
    const file = path.join(stage, 'arlan.db');
    let files;
    for (let attempt = 1; attempt <= 3; attempt++) {
      const source = new DatabaseSync(path.join(dataDir, 'arlan.db'), { readOnly: true });
      try {
        source.exec('PRAGMA busy_timeout = 5000');
        source.prepare('VACUUM INTO ?').run(file);
      } finally { source.close(); }
      files = databaseFiles(file);
      try {
        copyUploads(files, path.join(dataDir, 'uploads'), path.join(stage, 'uploads'));
        break;
      } catch (error) {
        // При параллельном удалении файла снимок базы мог устареть.
        if (error.code !== 'ENOENT' || attempt === 3) throw error;
        fs.unlinkSync(file);
        removeChild(stage, path.join(stage, 'uploads'));
      }
    }
    const uploads = files.map(({ path: name, size }) => {
      const copy = path.join(stage, 'uploads', name);
      regularFile(copy, size);
      return { name, size, sha256: fileHash(copy) };
    });
    fs.writeFileSync(path.join(stage, 'manifest.json'), JSON.stringify({
      version: 1, created_at: createdAt, database_sha256: fileHash(file), uploads,
    }, null, 2), { mode: 0o600 });
    fs.renameSync(stage, dest);
  } catch (error) {
    removeChild(base, stage);
    throw error;
  }
  const requestedKeep = Number(process.env.BACKUP_KEEP);
  const keep = Number.isSafeInteger(requestedKeep) && requestedKeep > 0 ? requestedKeep : 14;
  for (const name of listSnapshots(base).slice(keep)) {
    try { removeChild(base, path.join(base, name)); }
    catch (error) { console.warn('[DAISAR] Не удалось удалить старую копию:', error.message); }
  }
  return dest;
}

export function latestBackup() {
  const name = listSnapshots(backupDir)[0];
  if (!name) throw new Error('В папке резервных копий нет завершённого снимка. Создайте копию или укажите путь явно.');
  return path.join(backupDir, name);
}

export function verifyBackup(input) {
  const source = fs.realpathSync(input);
  const legacy = fs.statSync(source).isFile();
  if (legacy && !/^arlan-\d{4}(?:-\d{2}){5}\.db$/.test(path.basename(source))) {
    throw new Error('Укажите папку резервной копии или файл старого формата arlan-ДАТА.db');
  }
  const base = legacy ? path.dirname(source) : source;
  const file = legacy ? source : path.join(base, 'arlan.db');
  const uploads = path.join(base, 'uploads');
  const files = databaseFiles(file);
  if (files.length && !fs.lstatSync(uploads).isDirectory()) throw new Error('Папка загрузок недоступна');
  const manifestPath = path.join(base, 'manifest.json');
  if (!legacy) regularFile(manifestPath);
  const manifest = legacy ? null : JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (!legacy && (manifest?.version !== 1 || !Array.isArray(manifest.uploads) ||
      manifest.uploads.length !== files.length || fileHash(file) !== manifest.database_sha256)) {
    throw new Error('База или список файлов не совпадают с контрольными суммами копии');
  }
  for (const [i, { path: name, size }] of files.entries()) {
    const full = path.join(uploads, name);
    regularFile(full, size);
    const expected = manifest?.uploads[i];
    if (manifest && (!expected || expected.name !== name || expected.size !== size || fileHash(full) !== expected.sha256)) {
      throw new Error(`Контрольная сумма файла не совпадает: ${name}`);
    }
  }
  return { file, uploads, files, manifest };
}

export function restoreBackup(input, destination) {
  const snapshot = verifyBackup(input);
  const dest = canonical(path.resolve(destination));
  assertPrivateDestination(dest);
  if (inside(path.dirname(snapshot.file), dest) || inside(canonical(backupDir), dest)) {
    throw new Error('Выберите новую папку вне каталога резервных копий');
  }
  const parent = path.dirname(dest);
  fs.mkdirSync(parent, { recursive: true });
  fs.mkdirSync(dest, { mode: 0o700 });
  try {
    const file = path.join(dest, 'arlan.db');
    fs.copyFileSync(snapshot.file, file, fs.constants.COPYFILE_EXCL);
    copyUploads(snapshot.files, snapshot.uploads, path.join(dest, 'uploads'));
    if (snapshot.manifest) {
      fs.writeFileSync(path.join(dest, 'manifest.json'), JSON.stringify(snapshot.manifest), { mode: 0o600 });
      verifyBackup(dest);
      fs.unlinkSync(path.join(dest, 'manifest.json'));
    } else databaseFiles(file);
    // Восстановленная база не возобновляет старые сеансы и одноразовые коды.
    const db = new DatabaseSync(file);
    try {
      db.exec('PRAGMA journal_mode = DELETE; BEGIN IMMEDIATE');
      for (const table of ['sessions', 'sign_in_devices', 'reset_codes', 'email_codes']) {
        if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)) db.exec(`DELETE FROM ${table}`);
      }
      db.exec('COMMIT');
    } finally { db.close(); }
  } catch (error) {
    removeChild(parent, dest);
    throw error;
  }
  return dest;
}

function backupInterval() {
  const hours = Number(process.env.BACKUP_EVERY_HOURS);
  if (process.env.BACKUP_EVERY_HOURS?.trim() === '0') return 0;
  return Number.isFinite(hours) && hours > 0 ? Math.max(60_000, hours * hour) : 24 * hour;
}

export function runScheduledBackup() {
  const interval = backupInterval();
  if (!interval) return null;
  const latest = listSnapshots(backupDir)[0];
  if (latest && Date.now() - fs.statSync(path.join(backupDir, latest, 'manifest.json')).mtimeMs < interval) return null;
  return runBackup();
}

export function scheduleBackups() {
  const interval = backupInterval();
  if (!interval || (demoMode() && !process.env.BACKUP_DIR)) return;
  let backup;
  const tick = () => {
    if (backup) return;
    backup = spawn(process.execPath, ['--no-warnings', path.join(root, 'scripts', 'backup.mjs'), 'scheduled'], {
      windowsHide: true, stdio: ['ignore', 'inherit', 'inherit'],
    });
    backup.once('error', error => console.error('[DAISAR] Не удалось запустить копирование:', error.message));
    backup.once('close', () => { backup = null; });
  };
  setTimeout(tick, 5000).unref();
  setInterval(tick, Math.min(interval, hour)).unref();
}

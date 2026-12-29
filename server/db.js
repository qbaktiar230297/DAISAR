import './env.js';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export const ROOT = path.resolve(import.meta.dirname, '..');
export const DATA_DIR = process.env.ARLAN_DATA || path.join(ROOT, 'data');
export const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

export const db = new DatabaseSync(path.join(DATA_DIR, 'arlan.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  login TEXT NOT NULL UNIQUE COLLATE NOCASE,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  iin TEXT UNIQUE,
  phone TEXT NOT NULL DEFAULT '',
  pass_hash TEXT NOT NULL,
  pass_salt TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('employee','candidate','leader','veteran')),
  full_name TEXT NOT NULL DEFAULT '',
  rank TEXT NOT NULL DEFAULT '',
  position TEXT NOT NULL DEFAULT '',
  department TEXT NOT NULL DEFAULT '',
  avatar_id INTEGER,
  profile TEXT NOT NULL DEFAULT '{}',
  visibility TEXT NOT NULL DEFAULT '{}',
  interview_score INTEGER,
  interview_note TEXT NOT NULL DEFAULT '',
  onboarding_step INTEGER NOT NULL DEFAULT 4,
  onboarded INTEGER NOT NULL DEFAULT 0,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  last_login TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS two_factor (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  secret TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  recovery TEXT NOT NULL DEFAULT '[]',
  last_step INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS two_factor_tickets (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  remember INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sign_in_devices (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, device_hash)
);
CREATE TABLE IF NOT EXISTS reset_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  used INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  path TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS awards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('medal','prize','badge','certificate')),
  title TEXT NOT NULL,
  issuer TEXT NOT NULL DEFAULT '',
  date TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  photo_id INTEGER REFERENCES files(id) ON DELETE SET NULL,
  scan_id INTEGER REFERENCES files(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Другое',
  expires TEXT NOT NULL DEFAULT '',
  file_id INTEGER REFERENCES files(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  exercise TEXT NOT NULL,
  value REAL NOT NULL,
  pct INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_results_user ON results(user_id, exercise, id);
CREATE TABLE IF NOT EXISTS workouts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  exercise TEXT NOT NULL,
  variant TEXT,
  mode TEXT NOT NULL DEFAULT 'standard',
  reps INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  goal INTEGER,
  duration_sec INTEGER NOT NULL DEFAULT 0,
  started_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_workouts_user ON workouts(user_id, id);
CREATE TABLE IF NOT EXISTS vision_equipment (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  title TEXT NOT NULL,
  holder TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (user_id, code)
);
CREATE TABLE IF NOT EXISTS vision_equipment_ops (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  equipment_id INTEGER NOT NULL REFERENCES vision_equipment(id) ON DELETE CASCADE,
  action TEXT NOT NULL CHECK (action IN ('issue', 'return')),
  holder TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_vision_equipment_ops ON vision_equipment_ops(equipment_id, id DESC);
CREATE TABLE IF NOT EXISTS vision_room_counts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  room TEXT NOT NULL,
  count INTEGER NOT NULL CHECK (count BETWEEN 0 AND 30),
  reached_limit INTEGER NOT NULL CHECK (reached_limit IN (0, 1)),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_vision_room_counts ON vision_room_counts(user_id, id DESC);
CREATE TABLE IF NOT EXISTS shooting_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  result_id INTEGER,
  file_id INTEGER,
  data TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS vacancies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  organization TEXT NOT NULL,
  department TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'other',
  city TEXT NOT NULL DEFAULT '',
  employment TEXT NOT NULL DEFAULT 'full',
  experience TEXT NOT NULL DEFAULT 'none',
  education TEXT NOT NULL DEFAULT '',
  positions INTEGER NOT NULL DEFAULT 1,
  salary_from INTEGER,
  salary_to INTEGER,
  summary TEXT NOT NULL DEFAULT '',
  duties TEXT NOT NULL DEFAULT '',
  requirements TEXT NOT NULL DEFAULT '',
  conditions TEXT NOT NULL DEFAULT '',
  contact_name TEXT NOT NULL DEFAULT '',
  contact_phone TEXT NOT NULL DEFAULT '',
  contact_email TEXT NOT NULL DEFAULT '',
  deadline TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  views INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_vacancies_status ON vacancies(status, id);
CREATE TABLE IF NOT EXISTS vacancy_applications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  vacancy_id INTEGER NOT NULL REFERENCES vacancies(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'new',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(vacancy_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_vapps_user ON vacancy_applications(user_id, id);
CREATE TABLE IF NOT EXISTS quiz_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject TEXT NOT NULL,
  score INTEGER NOT NULL,
  total INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_quiz_user ON quiz_attempts(user_id, subject, id);
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  creator_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  due TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','progress','done')),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high')),
  created_at TEXT NOT NULL,
  done_at TEXT
);
CREATE TABLE IF NOT EXISTS notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT 'orange',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS plan_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  due TEXT NOT NULL DEFAULT '',
  done INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS user_courses (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  course_id TEXT NOT NULL,
  done_lessons TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, course_id)
);
CREATE TABLE IF NOT EXISTS user_skills (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  level INTEGER NOT NULL DEFAULT 50
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  read_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_msg_to ON messages(to_id, read_at);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  link TEXT NOT NULL DEFAULT '',
  read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS bookmarks (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  ref TEXT NOT NULL,
  title TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, kind, ref)
);
CREATE TABLE IF NOT EXISTS requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  text TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  comment TEXT NOT NULL DEFAULT '',
  decided_by INTEGER,
  created_at TEXT NOT NULL,
  decided_at TEXT
);
CREATE TABLE IF NOT EXISTS metrics (
  department TEXT NOT NULL,
  key TEXT NOT NULL,
  period TEXT NOT NULL,
  value REAL NOT NULL,
  delta REAL NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (department, key, period)
);
CREATE TABLE IF NOT EXISTS metric_series (
  department TEXT NOT NULL,
  key TEXT NOT NULL,
  ym TEXT NOT NULL,
  value REAL NOT NULL,
  PRIMARY KEY (department, key, ym)
);
CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  file_id INTEGER REFERENCES files(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS post_likes (
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (post_id, user_id)
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  date TEXT NOT NULL,
  place TEXT NOT NULL DEFAULT '',
  audience TEXT NOT NULL DEFAULT 'all'
);
CREATE TABLE IF NOT EXISTS event_signups (
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (event_id, user_id)
);
`);

db.exec(`
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS post_comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);
`);
db.exec(`
CREATE TABLE IF NOT EXISTS departments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  staff_plan INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS announcements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  department TEXT NOT NULL DEFAULT '',
  pinned INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id INTEGER,
  actor_name TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  target TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS email_codes (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0
);
`);
{ const rc = new Set(db.prepare('PRAGMA table_info(results)').all().map(c => c.name));
  for (const [c, ddl] of [['source', "TEXT NOT NULL DEFAULT 'manual'"], ['status', "TEXT NOT NULL DEFAULT 'accepted'"], ['workout_id', 'INTEGER'], ['reviewed_by', 'INTEGER'], ['reviewed_at', 'TEXT'], ['review_note', "TEXT NOT NULL DEFAULT ''"]]) if (!rc.has(c)) db.exec(`ALTER TABLE results ADD COLUMN ${c} ${ddl}`); }
if (!db.prepare('PRAGMA table_info(departments)').all().some(c => c.name === 'parent_id')) db.exec('ALTER TABLE departments ADD COLUMN parent_id INTEGER');
if (!db.prepare('PRAGMA table_info(events)').all().some(c => c.name === 'created_by')) db.exec('ALTER TABLE events ADD COLUMN created_by INTEGER');
const workoutCols = new Set(db.prepare('PRAGMA table_info(workouts)').all().map(c => c.name));
if (!workoutCols.has('pose_model')) db.exec('ALTER TABLE workouts ADD COLUMN pose_model TEXT');
if (!workoutCols.has('vision_stats')) db.exec('ALTER TABLE workouts ADD COLUMN vision_stats TEXT');
if (!workoutCols.has('origin')) db.exec("ALTER TABLE workouts ADD COLUMN origin TEXT NOT NULL DEFAULT 'live'");
for (const [name, type] of [['set_key', 'TEXT'], ['set_no', 'INTEGER'], ['misses', 'TEXT']]) if (!workoutCols.has(name)) db.exec(`ALTER TABLE workouts ADD COLUMN ${name} ${type}`);
// Добавочный ключ повторной отправки. Старые итоговые записи сохраняют NULL.
db.exec('BEGIN IMMEDIATE');
try {
  if (!db.prepare('PRAGMA table_info(workouts)').all().some(column => column.name === 'client_workout_id')) {
    db.exec('ALTER TABLE workouts ADD COLUMN client_workout_id TEXT');
  }
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_workouts_client_key
      ON workouts(user_id, client_workout_id) WHERE client_workout_id IS NOT NULL;
    CREATE TABLE IF NOT EXISTS workout_deleted_keys (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      client_workout_id TEXT NOT NULL,
      PRIMARY KEY (user_id, client_workout_id)
    );
  `);
  db.exec('COMMIT');
} catch (error) {
  db.exec('ROLLBACK');
  throw error;
}
if (!db.prepare('PRAGMA table_info(documents)').all().some(c => c.name === 'share_with_hr')) {
  db.exec('ALTER TABLE documents ADD COLUMN share_with_hr INTEGER NOT NULL DEFAULT 0');
}
if (!db.prepare('PRAGMA table_info(audit_log)').all().some(c => c.name === 'target_user_id')) {
  db.exec('ALTER TABLE audit_log ADD COLUMN target_user_id INTEGER');
}
db.exec('CREATE INDEX IF NOT EXISTS idx_audit_action_id ON audit_log(action, id)');
db.function('audit_fold', { deterministic: true }, value => String(value ?? '').toLocaleLowerCase('ru'));

const sessCols = new Set(db.prepare('PRAGMA table_info(sessions)').all().map(c => c.name));
for (const [c, ddl] of [['ua', "TEXT NOT NULL DEFAULT ''"], ['ip', "TEXT NOT NULL DEFAULT ''"], ['last_seen', 'TEXT'], ['device_hash', 'TEXT']]) if (!sessCols.has(c)) db.exec(`ALTER TABLE sessions ADD COLUMN ${c} ${ddl}`);
db.exec('CREATE INDEX IF NOT EXISTS idx_sessions_user_device ON sessions(user_id, device_hash)');

// миграции для баз, созданных старыми версиями
const userCols = new Set(db.prepare('PRAGMA table_info(users)').all().map(c => c.name));
const addCol = (name, ddl) => { if (!userCols.has(name)) db.exec(`ALTER TABLE users ADD COLUMN ${name} ${ddl}`); };
addCol('verified', 'INTEGER NOT NULL DEFAULT 1');   // статус подтверждён кадровой службой
addCol('is_admin', 'INTEGER NOT NULL DEFAULT 0');   // сотрудник кадровой службы
addCol('pending_role', 'TEXT');                     // запрошенный, но не подтверждённый статус
addCol('verify_note', "TEXT NOT NULL DEFAULT ''");  // комментарий заявителя / кадровой службы
addCol('verified_by', 'INTEGER');                  // кадровик, подтвердивший текущий статус
addCol('verified_at', 'TEXT');                     // время последнего кадрового решения
addCol('blocked', 'INTEGER NOT NULL DEFAULT 0');       // аккаунт заблокирован администратором
addCol('email_verified', 'INTEGER NOT NULL DEFAULT 0');
addCol('auth_eds', "TEXT NOT NULL DEFAULT ''");     // (зарезервировано) привязка ЭЦП

export const get = (sql, ...p) => db.prepare(sql).get(...p);
export const all = (sql, ...p) => db.prepare(sql).all(...p);
export const run = (sql, ...p) => {
  const r = db.prepare(sql).run(...p);
  return { id: Number(r.lastInsertRowid), changes: Number(r.changes) };
};
export const tx = (fn) => {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { db.exec('ROLLBACK'); throw e; }
};
export const now = () => new Date().toISOString();

if (get("SELECT sql FROM sqlite_schema WHERE name = 'vision_room_counts'").sql.includes('count BETWEEN 0 AND 8')) {
  tx(() => db.exec(`
    CREATE TABLE vision_room_counts_new (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      room TEXT NOT NULL,
      count INTEGER NOT NULL CHECK (count BETWEEN 0 AND 30),
      reached_limit INTEGER NOT NULL CHECK (reached_limit IN (0, 1)),
      created_at TEXT NOT NULL
    );
    INSERT INTO vision_room_counts_new (id, user_id, room, count, reached_limit, created_at)
      SELECT id, user_id, room, count, reached_limit, created_at FROM vision_room_counts;
    DROP TABLE vision_room_counts;
    ALTER TABLE vision_room_counts_new RENAME TO vision_room_counts;
    CREATE INDEX idx_vision_room_counts ON vision_room_counts(user_id, id DESC);
  `));
}

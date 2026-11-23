// Тестовые аккаунты по одному на каждую роль + кадровая служба, подразделения с подчинением и пример вакансий.
// Запуск: node --no-warnings scripts/test-accounts.mjs   (безопасно повторять: существующие логины обновляются, дублей нет)
// Удалить: node --no-warnings scripts/test-accounts.mjs --remove
import { get, all, run, now } from '../server/db.js';
import { hashPassword, DEFAULT_VISIBILITY, buildFullName } from '../server/lib.js';
import { makeIin } from '../server/iin.js';

export const PASSWORD = 'Test2026Arlan';
const UPR = 'Тестовое управление, г. Астана';
const OTD = 'Тестовый отдел, г. Астана';

const ACCOUNTS = [
  { login: 'test.candidate', role: 'candidate', last: 'Кандидатов', first: 'Тимур', middle: 'Асанович', birth: '2002-04-15', male: true, rank: '', position: '', department: '' },
  { login: 'test.employee', role: 'employee', last: 'Сотрудников', first: 'Алихан', middle: 'Бекович', birth: '1993-09-21', male: true, rank: 'Старший лейтенант полиции', position: 'Оперуполномоченный', department: OTD },
  { login: 'test.leader', role: 'leader', last: 'Руководителев', first: 'Ержан', middle: 'Маратович', birth: '1980-02-10', male: true, rank: 'Полковник полиции', position: 'Начальник управления', department: UPR },
  { login: 'test.veteran', role: 'veteran', last: 'Ветеранов', first: 'Нурлан', middle: 'Сабитович', birth: '1962-11-03', male: true, rank: 'Подполковник полиции в отставке', position: '', department: '' },
  { login: 'test.hr', role: 'employee', last: 'Кадрова', first: 'Динара', middle: 'Ержановна', birth: '1985-06-30', male: false, rank: 'Майор полиции', position: 'Инспектор кадровой службы', department: UPR, admin: true },
];

function upsert(a, i) {
  const { salt, hash } = hashPassword(PASSWORD);
  const profile = { last_name: a.last, first_name: a.first, middle_name: a.middle, birth_date: a.birth, education: 'Высшее', specialty: 'Юриспруденция' };
  const iin = makeIin(a.birth, a.male, 700 + i);
  const exist = get('SELECT id FROM users WHERE login = ?', a.login);
  const vals = [`${a.login}@test.arlan.kz`, iin, '+77010000' + String(100 + i), hash, salt, a.role, buildFullName(profile), a.rank, a.position, a.department, JSON.stringify(profile), JSON.stringify(DEFAULT_VISIBILITY)];
  if (exist) {
    run('UPDATE users SET email=?, iin=?, phone=?, pass_hash=?, pass_salt=?, role=?, full_name=?, rank=?, position=?, department=?, profile=?, visibility=?, onboarded=1, onboarding_step=7, verified=1, blocked=0, email_verified=1 WHERE id=?', ...vals, exist.id);
    return exist.id;
  }
  return run(`INSERT INTO users (login, email, iin, phone, pass_hash, pass_salt, role, full_name, rank, position, department, profile, visibility, onboarding_step, onboarded, verified, email_verified, is_demo, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,7,1,1,1,1,?)`, a.login, ...vals.slice(0, 1), ...vals.slice(1), now()).id;
}

if (process.argv.includes('--remove')) {
  for (const a of ACCOUNTS) run('DELETE FROM users WHERE login = ?', a.login);
  run('DELETE FROM vacancies WHERE contact_email LIKE ?', '%@test.arlan.kz');
  console.log('Тестовые аккаунты и тестовые вакансии удалены.');
  process.exit(0);
}

const ids = {};
ACCOUNTS.forEach((a, i) => { ids[a.login] = upsert(a, i); if (a.admin) run('UPDATE users SET is_admin = 1 WHERE id = ?', ids[a.login]); });

// подразделения: отдел подчиняется управлению
run('INSERT OR IGNORE INTO departments (name, staff_plan, created_at) VALUES (?,?,?)', UPR, 10, now());
const upr = get('SELECT id FROM departments WHERE name = ?', UPR).id;
run('INSERT OR IGNORE INTO departments (name, staff_plan, parent_id, created_at) VALUES (?,?,?,?)', OTD, 5, upr, now());
run('UPDATE departments SET parent_id = ? WHERE name = ?', upr, OTD);

// несколько вакансий, чтобы раздел не был пустым (помечены адресом @test.arlan.kz и удаляются вместе с аккаунтами)
if (get("SELECT COUNT(*) AS n FROM vacancies WHERE contact_email LIKE '%@test.arlan.kz'").n === 0) {
  const t = now(); const dl = new Date(Date.now() + 60 * 86400000).toISOString().slice(0, 10);
  const V = [
    ['Инженер-программист', 'Академия управления МВД', 'Кафедра информационных технологий', 'it', 'Астана', 'full', '1-3', 650000, 900000, 'Разработка и сопровождение информационных систем академии.', 'Разработка веб-приложений и внутренних сервисов\nСопровождение баз данных\nИнтеграция с государственными системами', 'Высшее техническое образование\nОпыт разработки от 1 года\nЗнание SQL', 'Официальное трудоустройство, соцпакет\nГибкий график\nОбучение'],
    ['Оперуполномоченный', 'Тестовое управление', 'Тестовый отдел', 'ops', 'Астана', 'full', 'none', 420000, 560000, 'Оперативное сопровождение уголовных дел.', 'Оперативно-розыскные мероприятия\nВзаимодействие со следователями', 'Высшее юридическое образование\nГодность по здоровью', 'Государственные гарантии\nПенсионное обеспечение'],
    ['Стажёр в учебный отдел', 'Академия управления МВД', 'Учебный отдел', 'edu', 'Астана', 'internship', 'none', null, null, 'Стажировка для студентов старших курсов.', 'Помощь в подготовке документов\nУчастие в организации учебного процесса', 'Студент старших курсов', 'Оплачиваемая стажировка'],
  ];
  for (const [title, org, dep, cat, city, emp, exp, from, to, summary, duties, req, cond] of V) {
    run(`INSERT INTO vacancies (title, organization, department, category, city, employment, experience, education, positions, salary_from, salary_to, summary, duties, requirements, conditions,
      contact_name, contact_phone, contact_email, deadline, status, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,1,?,?,?,?,?,?,?,?,?,?,'open',?,?,?)`,
    title, org, dep, cat, city, emp, exp, '', from, to, summary, duties, req, cond, 'Кадровая служба', '+7 7172 00-00-00', 'hr@test.arlan.kz', dl, ids['test.hr'], t, t);
  }
}
console.log('Готово. Пароль всех тестовых аккаунтов:', PASSWORD);
for (const a of ACCOUNTS) console.log(' ', a.login.padEnd(16), a.role.padEnd(10), a.admin ? '(кадровая служба)' : '');

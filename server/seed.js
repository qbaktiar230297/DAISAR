import { get, run, tx, now } from './db.js';
import { hashPassword, DEFAULT_VISIBILITY, buildFullName } from './lib.js';
import { EXERCISES, QUIZ } from './content.js';
import { makeIin } from './iin.js';

export const DEMO_PASSWORD = 'Arlan2026';
const DEPARTMENT = 'Управление уголовной полиции, г. Астана';

let seedState = 7;
const rnd = () => { seedState = (seedState * 1664525 + 1013904223) % 4294967296; return seedState / 4294967296; };
const between = (a, b) => Math.round(a + rnd() * (b - a));
const iso = (daysAgo) => new Date(Date.now() - daysAgo * 86400000).toISOString();
const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

function addUser(u) {
  const { salt, hash } = hashPassword(DEMO_PASSWORD);
  const profile = { last_name: u.last, first_name: u.first, middle_name: u.middle, ...u.profile };
  const id = run(
    `INSERT INTO users (login, email, iin, phone, pass_hash, pass_salt, role, full_name, rank, position, department, profile, visibility, interview_score, interview_note, onboarding_step, onboarded, is_demo, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,7,1,1,?)`,
    u.login, `${u.login}@demo.arlan.kz`, u.iin, u.phone || '+77010000000', hash, salt, u.role, buildFullName(profile), u.rank || '', u.position || '', u.department ?? '',
    JSON.stringify(profile), JSON.stringify({ ...DEFAULT_VISIBILITY, ...(u.visibility || {}) }), u.interview ?? null, u.interviewNote || '', iso(u.age || 90)).id;
  return id;
}

function addResult(uid, ex, value, daysAgo = 5) {
  run('INSERT INTO results (user_id, exercise, value, pct, created_at) VALUES (?,?,?,?,?)', uid, ex, value, Math.round(EXERCISES[ex].pct(value)), iso(daysAgo));
}
function addQuiz(uid, subject, score, daysAgo = 4) {
  run('INSERT INTO quiz_attempts (user_id, subject, score, total, created_at) VALUES (?,?,?,?,?)', uid, subject, score, QUIZ[subject].questions.length, iso(daysAgo));
}
function addTask(owner, creator, title, status, dueOffset, priority = 'normal') {
  run('INSERT INTO tasks (owner_id, creator_id, title, description, due, status, priority, created_at, done_at) VALUES (?,?,?,?,?,?,?,?,?)',
    owner, creator, title, '', day(dueOffset), status, priority, iso(10), status === 'done' ? iso(3) : null);
}
function addAward(uid, type, title, issuer, date, description = '') {
  run('INSERT INTO awards (user_id, type, title, issuer, date, description, created_at) VALUES (?,?,?,?,?,?,?)', uid, type, title, issuer, date, description, now());
}
function addCourse(uid, courseId, done) {
  run('INSERT INTO user_courses (user_id, course_id, done_lessons, updated_at) VALUES (?,?,?,?)', uid, courseId, JSON.stringify(done), now());
}

// Администраторы кадровой службы: переменная ARLAN_ADMINS="login1,login2"
export function applyAdmins() {
  for (const login of String(process.env.ARLAN_ADMINS || '').split(',').map(x => x.trim()).filter(Boolean)) {
    const r = run('UPDATE users SET is_admin = 1, verified = 1 WHERE login = ?', login);
    if (r.changes) console.log(`[DAISAR] Администратор кадровой службы: ${login}`);
  }
}

export function seedIfEmpty(demo = false) {
  if (!demo) return;
  if (get('SELECT COUNT(*) AS n FROM users').n > 0) return;
  tx(() => {
    // --- Основные демо-аккаунты ---
    const batyrov = addUser({
      login: 'batyrov.me', role: 'employee', last: 'Батыров', first: 'Марат', middle: 'Ескенович', iin: makeIin('1990-03-14'), phone: '+77011234567',
      rank: 'Капитан полиции', position: 'Старший оперуполномоченный', department: DEPARTMENT, interview: 92, interviewNote: 'Уверенно отвечает, высокая мотивация.', age: 400,
      profile: {
        birth_date: '1990-03-14', birth_place: 'г. Караганда', address: 'г. Астана, пр. Тәуелсіздік, 12', education: 'Высшее', specialty: 'Юриспруденция', qualification: 'Юрист',
        extra_education: 'Курсы повышения квалификации по криминалистике (2022)', experience: '12 лет в органах внутренних дел', service_start: '2012-09-01', rank_date: '2024-05-10', unit: 'Отдел по раскрытию тяжких преступлений',
        height: '182', weight: '78', blood: 'II (A) Rh+', sport_rank: '1 разряд', hobbies: 'Бокс, шахматы, чтение', bio: 'Служу в органах внутренних дел с 2012 года. Специализация — раскрытие тяжких и особо тяжких преступлений. Наставник молодых сотрудников.',
        med_status: 'Годен к службе', med_date: '2026-03-20', med_notes: 'Плановая ВВК пройдена без замечаний.', allergies: 'Нет',
      },
    });
    addResult(batyrov, 'pullups', 12, 20); addResult(batyrov, 'pullups', 13, 5);
    addResult(batyrov, 'pushups', 45); addResult(batyrov, 'plank', 150); addResult(batyrov, 'sprint100', 13.0); addResult(batyrov, 'run1000', 235);
    addResult(batyrov, 'pistol', 26);
    addQuiz(batyrov, 'constitution', 9); addQuiz(batyrov, 'law', 8); addQuiz(batyrov, 'ethics', 9); addQuiz(batyrov, 'anticorruption', 10);
    addAward(batyrov, 'medal', 'Медаль «Құқық тәртібін қамтамасыз етуге қосқан үлесі үшін»', 'МВД РК', '2022-06-23', 'За активное участие в укреплении законности и правопорядка.');
    addAward(batyrov, 'prize', 'Приз «Лучший сотрудник года»', 'Департамент полиции г. Астана', '2023-12-15', 'По итогам ежегодного конкурса профессионального мастерства.');
    addAward(batyrov, 'badge', 'Нагрудный знак «Ішкі істер органдарының үздігі»', 'МВД РК', '2023-06-23');
    addAward(batyrov, 'certificate', 'Аттестат о повышении квалификации', 'Академия МВД РК', '2022-06-10', 'Криминалистика: современные методы.');
    run("INSERT INTO user_skills (user_id, name, level) VALUES (?, 'Английский язык', 45), (?, 'Вождение (категория B, C)', 80), (?, 'Работа с аналитическими системами', 60)", batyrov, batyrov, batyrov);
    addCourse(batyrov, 'basics', [0, 1, 2, 3]); addCourse(batyrov, 'ethics', [0, 1]); addCourse(batyrov, 'digital', [0]);

    const leader = addUser({
      login: 'leader.demo', role: 'leader', last: 'Нурланов', first: 'Айдос', middle: 'Серикович', iin: makeIin('1978-05-05'),
      rank: 'Полковник полиции', position: 'Начальник управления', department: DEPARTMENT, age: 500,
      profile: { birth_date: '1978-05-05', birth_place: 'г. Алматы', education: 'Магистратура', specialty: 'Государственное управление', experience: '24 года в ОВД', service_start: '2002-09-01', rank_date: '2021-06-23', bio: 'Руководитель Управления уголовной полиции.', height: '178', weight: '84', blood: 'I (O) Rh+' },
      visibility: { contacts: true },
    });
    addAward(leader, 'medal', 'Медаль «Мінсіз қызметі үшін» I степени', 'МВД РК', '2022-09-01');
    addAward(leader, 'badge', 'Нагрудный знак «Ішкі істер органдарының құрметті қызметкері»', 'МВД РК', '2023-06-23');
    addResult(leader, 'run1000', 255); addResult(leader, 'pullups', 9);

    const candidate = addUser({
      login: 'candidate.demo', role: 'candidate', last: 'Ермекбаев', first: 'Алишер', middle: 'Бауржанович', iin: makeIin('2002-07-08'), age: 30,
      position: 'Желаемое направление: патрульная полиция',
      profile: { birth_date: '2002-07-08', birth_place: 'г. Шымкент', education: 'Высшее', specialty: 'Правоохранительная деятельность', desired_direction: 'Патрульная полиция', height: '178', weight: '72', blood: 'III (B) Rh+', sport_rank: '2 разряд', hobbies: 'Футбол, плавание', bio: 'Готовлюсь к поступлению на службу в органы внутренних дел.' },
    });
    addResult(candidate, 'pullups', 10); addResult(candidate, 'run1000', 250); addQuiz(candidate, 'constitution', 7); addQuiz(candidate, 'ethics', 8);
    addCourse(candidate, 'basics', [0, 1]);

    const veteran = addUser({
      login: 'veteran.demo', role: 'veteran', last: 'Кенжебаев', first: 'Сабит', middle: 'Нурланович', iin: makeIin('1958-01-12'), age: 800,
      rank: 'Подполковник полиции (в отставке)', position: 'Ветеран ОВД', department: 'Совет ветеранов ОВД г. Астана',
      profile: { birth_date: '1958-01-12', birth_place: 'г. Павлодар', education: 'Высшее', specialty: 'Юриспруденция', experience: '28 лет службы в органах внутренних дел', service_start: '1985-08-01', retire_date: '2013-08-01', service_years: '1985–2013', prev_service: 'Начальник отдела уголовного розыска', bio: 'Ветеран органов внутренних дел. Участвую в наставничестве молодых сотрудников.', hobbies: 'Рыбалка, шахматы' },
      visibility: { contacts: true },
    });
    addAward(veteran, 'medal', 'Медаль «Мінсіз қызметі үшін» I степени', 'МВД РК', '2008-11-30', 'За 20 лет безупречной службы.');
    addAward(veteran, 'medal', 'Медаль «Ішкі істер органдарының ардагері»', 'МВД РК', '2012-03-05', 'За выслугу 25 лет.');
    addAward(veteran, 'badge', 'Нагрудный знак «Ішкі істер органдарының құрметті қызметкері»', 'МВД РК', '2011-12-20');
    addAward(veteran, 'certificate', 'Почётная грамота Совета ветеранов', 'Совет ветеранов', '2019-06-14');
    addAward(veteran, 'prize', 'Приз «За вклад в наставничество»', 'Совет ветеранов', '2022-05-09');

    // --- Кадровая служба (администратор) и заявка на подтверждение ---
    const hr = addUser({
      login: 'hr.demo', role: 'employee', last: 'Кадровая', first: 'Служба', middle: 'МВД', iin: makeIin('1980-01-01', false), rank: 'Подполковник полиции', position: 'Инспектор отдела кадров',
      department: 'Департамент кадровой работы', age: 600, profile: { education: 'Высшее', specialty: 'Управление персоналом' },
    });
    run('UPDATE users SET is_admin = 1 WHERE id = ?', hr);
    const pending = addUser({
      login: 'newbie.demo', role: 'employee', last: 'Рахимов', first: 'Ерлан', middle: 'Кайратович', iin: makeIin('1995-05-05'), rank: 'Лейтенант полиции', position: 'Оперуполномоченный',
      department: DEPARTMENT, age: 2, profile: { education: 'Высшее', specialty: 'Юриспруденция' },
    });
    run('UPDATE users SET verified = 0, onboarded = 1 WHERE id = ?', pending);

    // --- Сотрудники подразделения (для руководителя) ---
    const staff = [
      ['akhmetov.d', 'Ахметов', 'Данияр', 'Бекович', 'Майор полиции', 'Начальник отдела'],
      ['suleimenova.a', 'Сулейменова', 'Айгерим', 'Маратовна', 'Капитан полиции', 'Следователь'],
      ['kim.v', 'Ким', 'Виктор', 'Сергеевич', 'Старший лейтенант полиции', 'Оперуполномоченный'],
      ['zhumabekov.a', 'Жумабеков', 'Аскар', 'Ерланович', 'Лейтенант полиции', 'Оперуполномоченный'],
      ['omarova.d', 'Омарова', 'Динара', 'Талгатовна', 'Капитан полиции', 'Инспектор'],
      ['ivanov.a', 'Иванов', 'Алексей', 'Петрович', 'Майор полиции', 'Старший следователь'],
      ['kassymov.t', 'Касымов', 'Тимур', 'Нурланович', 'Старший лейтенант полиции', 'Оперуполномоченный'],
      ['bekkozhin.r', 'Беккожин', 'Руслан', 'Айдарович', 'Лейтенант полиции', 'Инспектор'],
    ];
    const staffIds = staff.map(([login, last, first, middle, rank, position], i) => addUser({
      login, role: 'employee', last, first, middle, iin: makeIin(`199${i % 10}-0${1 + (i % 9)}-1${i % 9}`, i % 3 !== 0, i * 40), rank, position, department: DEPARTMENT, age: 300 - i * 20,
      interview: between(60, 95),
      profile: { education: 'Высшее', specialty: 'Юриспруденция', height: String(between(165, 190)), weight: String(between(60, 90)), blood: 'II (A) Rh+', bio: '' },
    }));
    for (const id of staffIds) {
      addResult(id, 'pullups', between(7, 16)); addResult(id, 'pushups', between(25, 55)); addResult(id, 'plank', between(70, 170));
      addResult(id, 'sprint100', 13 + rnd() * 2); addResult(id, 'run1000', between(215, 285)); addResult(id, 'pistol', between(18, 29));
      for (const s of Object.keys(QUIZ)) addQuiz(id, s, between(6, 10));
      for (let k = 0; k < 4; k++) addTask(id, leader, ['Подготовить отчёт', 'Провести профилактическую беседу', 'Проверить материалы дела', 'Обновить базу данных'][k], rnd() > 0.35 ? 'done' : 'progress', between(-5, 12));
    }
    // Заявка в ожидании решения
    run("INSERT INTO requests (user_id, type, text, status, created_at) VALUES (?,?,?,?,?)", staffIds[1], 'leave', 'Прошу предоставить ежегодный оплачиваемый отпуск с 3 по 17 ноября.', 'pending', iso(1));

    // Задачи демо-сотрудника
    addTask(batyrov, leader, 'Подготовить сводный отчёт по итогам месяца', 'progress', 3, 'high');
    addTask(batyrov, leader, 'Провести инструктаж с молодыми сотрудниками', 'new', 7);
    addTask(batyrov, batyrov, 'Пройти курс «Цифровая безопасность»', 'new', 14);
    addTask(batyrov, leader, 'Проверка материалов по оперативному делу', 'done', -2);
    addTask(batyrov, leader, 'Обновить сведения в картотеке', 'done', -6);
    addTask(batyrov, leader, 'Участие в профилактическом рейде', 'done', -9);
    addTask(batyrov, leader, 'Подготовить справку по запросу прокуратуры', 'done', -12);
    addTask(batyrov, leader, 'Провести опрос свидетелей', 'done', -15);
    addTask(batyrov, leader, 'Оформить материалы проверки', 'done', -18);
    addTask(batyrov, batyrov, 'Пройти инструктаж по технике безопасности', 'done', -20);
    run("INSERT INTO plan_items (user_id, title, due, done, created_at) VALUES (?,?,?,?,?),(?,?,?,?,?),(?,?,?,?,?)",
      batyrov, 'Сдать норматив по бегу на 1000 м быстрее 3:45', day(30), 0, now(), batyrov, 'Пройти аттестацию на следующее звание', day(120), 0, now(), batyrov, 'Завершить курс по этике', day(10), 1, now());
    run("INSERT INTO notes (user_id, title, body, color, created_at, updated_at) VALUES (?,?,?,?,?,?)", batyrov, 'Идеи для наставничества', 'Составить памятку для новых сотрудников: порядок оформления материалов, типичные ошибки.', 'orange', now(), now());

    run('INSERT OR IGNORE INTO departments (name, staff_plan, created_at) VALUES (?,?,?)', DEPARTMENT, 10, now());
    run('INSERT OR IGNORE INTO departments (name, staff_plan, created_at) VALUES (?,?,?)', 'Департамент кадровой работы', 12, now());
    // --- Нижестоящее подразделение: руководитель управления видит и его сотрудников ---
    const SUB = 'Отдел дознания, г. Астана';
    run('INSERT OR IGNORE INTO departments (name, staff_plan, parent_id, created_at) VALUES (?,?,?,?)', SUB, 6, get('SELECT id FROM departments WHERE name = ?', DEPARTMENT).id, now());
    addUser({ login: 'dozn.lead', role: 'leader', last: 'Нурпеисов', first: 'Серик', middle: 'Асхатович', iin: makeIin('1983-07-12'), rank: 'Подполковник полиции', position: 'Начальник отдела дознания', department: SUB, age: 400, profile: { education: 'Высшее', specialty: 'Юриспруденция' } });
    addUser({ login: 'dozn.one', role: 'employee', last: 'Мукашева', first: 'Жанар', middle: 'Бауыржановна', iin: makeIin('1992-03-21', false), rank: 'Капитан полиции', position: 'Дознаватель', department: SUB, age: 250, profile: { education: 'Высшее', specialty: 'Юриспруденция' } });
    addUser({ login: 'dozn.two', role: 'employee', last: 'Ергалиев', first: 'Даулет', middle: 'Маратович', iin: makeIin('1994-11-02'), rank: 'Старший лейтенант полиции', position: 'Дознаватель', department: SUB, age: 200, profile: { education: 'Высшее', specialty: 'Юриспруденция' } });

    // --- Вакансии (демо) ---
    const V = [
      ['Инженер-программист', 'Академия управления МВД', 'Кафедра информационных технологий', 'it', 'Астана', 'full', '1-3', 650000, 900000, 'Разработка и сопровождение информационных систем академии.', 'Разработка веб-приложений и внутренних сервисов\nСопровождение баз данных\nИнтеграция с государственными информационными системами\nТехническая поддержка пользователей', 'Высшее техническое образование\nОпыт разработки на JavaScript, Python или Java от 1 года\nЗнание SQL\nГражданство РК, отсутствие судимости', 'Официальное трудоустройство, соцпакет\nГибкий график\nОбучение и повышение квалификации\nСлужебный проезд', 'Кадровая служба академии', '+7 7172 00-00-01', 'hr@academy.example.kz', 45],
      ['Преподаватель кафедры уголовного права', 'Академия управления МВД', 'Кафедра уголовного права', 'edu', 'Астана', 'full', '3-6', 500000, 750000, 'Преподавание дисциплин уголовно-правового цикла курсантам и слушателям.', 'Проведение лекций и семинаров\nРазработка учебно-методических материалов\nНаучная работа', 'Высшее юридическое образование, учёная степень приветствуется\nОпыт работы в правоохранительных органах или преподавания от 3 лет', 'Полный соцпакет\nНаучные командировки\nСлужебное жильё по программе', 'Отдел кадров академии', '+7 7172 00-00-02', 'kadry@academy.example.kz', 30],
      ['Оперуполномоченный', 'Управление уголовной полиции', 'Отдел по раскрытию тяжких преступлений', 'ops', 'Астана', 'full', 'none', 420000, 560000, 'Оперативное сопровождение уголовных дел, выявление и раскрытие преступлений.', 'Проведение оперативно-розыскных мероприятий\nВзаимодействие со следственными подразделениями\nПодготовка материалов', 'Высшее юридическое образование\nГодность по состоянию здоровья\nУспешное прохождение нормативов', 'Государственные гарантии и льготы\nПенсионное обеспечение\nЕжегодный оплачиваемый отпуск', 'Кадровая служба УУП', '+7 7172 00-00-03', '', 20],
      ['Следователь', 'Следственный департамент', 'Следственный отдел', 'investigation', 'Караганда', 'full', 'none', 450000, 600000, 'Расследование уголовных дел в соответствии с УПК РК.', 'Принятие и регистрация заявлений\nПроизводство следственных действий\nНаправление дел в суд', 'Высшее юридическое образование\nЗнание УК и УПК РК\nСтрессоустойчивость', 'Соцпакет, льготная ипотека\nОбучение за счёт организации', 'Кадровая служба департамента', '+7 7212 00-00-04', '', 25],
      ['Инспектор патрульной полиции', 'Департамент полиции', 'Батальон патрульной полиции', 'patrol', 'Алматы', 'full', 'none', 380000, 480000, 'Охрана общественного порядка и безопасности дорожного движения.', 'Патрулирование маршрутов\nПрофилактика правонарушений\nОформление административных материалов', 'Среднее специальное или высшее образование\nГодность по здоровью\nОтсутствие судимости', 'Форменное обеспечение\nСоцпакет\nПрофессиональное обучение', 'Отдел кадров', '+7 727 000-00-05', '', 60],
      ['Аналитик по кибербезопасности', 'Департамент цифровизации МВД', 'Центр кибербезопасности', 'it', 'Астана', 'full', '3-6', 700000, 1000000, 'Мониторинг инцидентов информационной безопасности и реагирование на них.', 'Мониторинг SIEM и анализ инцидентов\nРасследование компьютерных инцидентов\nПодготовка отчётов и рекомендаций', 'Высшее техническое образование\nОпыт в ИБ от 3 лет\nСертификаты по ИБ приветствуются', 'Допуск к государственным секретам\nОбучение и сертификация\nСоцпакет', 'Кадры департамента', '+7 7172 00-00-06', 'jobs@digital.example.kz', 35],
      ['Психолог', 'Центр психологического обеспечения', '', 'hr', 'Астана', 'full', '1-3', 400000, 520000, 'Психологическое сопровождение сотрудников и кандидатов на службу.', 'Профессиональный психологический отбор\nКонсультирование сотрудников\nПроведение тренингов', 'Высшее психологическое образование\nОпыт практической работы от 1 года', 'Работа в команде специалистов\nОбучение и супервизия', 'Центр', '+7 7172 00-00-07', '', 15],
      ['Врач-терапевт', 'Медицинский центр МВД', '', 'medical', 'Астана', 'part', 'none', 300000, 400000, 'Медицинское обслуживание сотрудников и членов их семей.', 'Приём пациентов\nПрофилактические осмотры\nВедение медицинской документации', 'Высшее медицинское образование\nДействующий сертификат специалиста', 'Гибкий график\nСоцпакет', 'Отдел кадров медцентра', '+7 7172 00-00-08', '', 10],
      ['Стажёр в аппарат управления', 'Академия управления МВД', 'Учебный отдел', 'other', 'Астана', 'internship', 'none', null, null, 'Стажировка для студентов старших курсов: знакомство с работой учебного заведения.', 'Помощь в подготовке документов\nУчастие в организации учебного процесса', 'Студент старших курсов\nОтветственность и грамотная речь', 'Оплачиваемая стажировка\nРекомендательное письмо', 'Учебный отдел', '+7 7172 00-00-09', '', 5],
    ];
    for (const [title, organization, department, category, city, employment, experience, salary_from, salary_to, summary, duties, requirements, conditions, contact_name, contact_phone, contact_email, ago] of V) {
      run(`INSERT INTO vacancies (title, organization, department, category, city, employment, experience, education, positions, salary_from, salary_to, summary, duties, requirements, conditions,
        contact_name, contact_phone, contact_email, deadline, status, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'open',?,?,?)`,
      title, organization, department, category, city, employment, experience, '', 1 + (ago % 3), salary_from, salary_to, summary, duties, requirements, conditions, contact_name, contact_phone, contact_email, day(60), hr, iso(ago / 10), iso(ago / 10));
    }
    run('INSERT INTO announcements (title, body, department, pinned, created_by, created_at) VALUES (?,?,?,?,?,?)', 'График прохождения нормативов на ноябрь', 'Сдача нормативов по физической подготовке проводится по понедельникам и четвергам. Запись — у руководителя отдела.', '', 1, hr, iso(1));
    run('INSERT INTO announcements (title, body, department, pinned, created_by, created_at) VALUES (?,?,?,?,?,?)', 'Оперативное совещание', 'В пятницу в 10:00 состоится совещание по итогам месяца. Подготовьте отчёты.', DEPARTMENT, 0, leader, iso(0.5));
    run('UPDATE users SET email_verified = 1');

    // Метрики подразделения
    const M = {
      month: { staff_plan: [48, 0], staff_actual: [46, 0], solve_rate: [72, 8], prevention: [126, 12], appeals: [98, 5], discipline: [2, -50] },
      quarter: { staff_plan: [48, 0], staff_actual: [46, 0], solve_rate: [70, 5], prevention: [371, 9], appeals: [96, 3], discipline: [6, -20] },
      year: { staff_plan: [48, 0], staff_actual: [46, 2], solve_rate: [68, 4], prevention: [1480, 11], appeals: [95, 2], discipline: [19, -15] },
    };
    for (const [period, vals] of Object.entries(M)) for (const [key, [value, delta]] of Object.entries(vals)) {
      run('INSERT INTO metrics (department, key, period, value, delta, updated_at) VALUES (?,?,?,?,?,?)', DEPARTMENT, key, period, value, delta, now());
    }
    const d = new Date();
    const solve = [63, 68, 66, 75, 72, 72], prev = [88, 95, 102, 110, 118, 126];
    for (let i = 0; i < 6; i++) {
      const dt = new Date(d.getFullYear(), d.getMonth() - (5 - i), 1);
      const ym = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
      run('INSERT INTO metric_series (department, key, ym, value) VALUES (?,?,?,?)', DEPARTMENT, 'solve_rate', ym, solve[i]);
      run('INSERT INTO metric_series (department, key, ym, value) VALUES (?,?,?,?)', DEPARTMENT, 'prevention', ym, prev[i]);
    }

    // Мероприятия
    const events = [
      ['Встреча ветеранов и молодых сотрудников', 'Неформальная встреча поколений: наставничество, обмен опытом, чаепитие.', day(8), 'Дом ветеранов ОВД, г. Астана'],
      ['День открытых дверей Академии МВД', 'Знакомство с программами обучения, экскурсия, встреча с преподавателями.', day(15), 'Академия МВД РК'],
      ['Спартакиада ветеранов ОВД', 'Лёгкая атлетика, стрельба, шахматы. Регистрация обязательна.', day(27), 'Спорткомплекс «Динамо»'],
      ['Круглый стол «Наставничество в ОВД»', 'Обсуждаем, как передавать опыт молодым сотрудникам.', day(40), 'Онлайн / Совет ветеранов'],
    ];
    for (const [t, ds, dt, pl] of events) run('INSERT INTO events (title, description, date, place) VALUES (?,?,?,?)', t, ds, dt, pl);
    run('INSERT INTO event_signups (event_id, user_id) VALUES (1, ?)', veteran);

    // Публикации сообщества
    run('INSERT INTO posts (user_id, body, created_at) VALUES (?,?,?)', veteran, 'Друзья, в ноябре планируем встречу ветеранов с молодыми сотрудниками. Приглашаю всех, кому есть чем поделиться — запишитесь в разделе «Мероприятия».', iso(2));
    run('INSERT INTO posts (user_id, body, created_at) VALUES (?,?,?)', batyrov, 'Благодарю Совет ветеранов за мастер-класс по ведению оперативных дел — было очень полезно для всего отдела.', iso(1));

    // Сообщения и уведомления
    run('INSERT INTO messages (from_id, to_id, body, created_at) VALUES (?,?,?,?)', leader, batyrov, 'Марат Ескенович, подготовьте, пожалуйста, сводный отчёт по итогам месяца до пятницы.', iso(0.3));
    run('INSERT INTO messages (from_id, to_id, body, created_at, read_at) VALUES (?,?,?,?,?)', batyrov, leader, 'Принято, Айдос Серикович. Отчёт будет готов в срок.', iso(0.2), iso(0.1));
    run('INSERT INTO notifications (user_id, text, link, read, created_at) VALUES (?,?,?,0,?)', batyrov, 'Новая задача от руководителя: «Подготовить сводный отчёт по итогам месяца»', '#/activity/tasks', iso(0.4));
    run('INSERT INTO notifications (user_id, text, link, read, created_at) VALUES (?,?,?,0,?)', batyrov, 'Руководитель оценил результаты собеседования: 92%', '#/skills', iso(1));
    run('INSERT INTO notifications (user_id, text, link, read, created_at) VALUES (?,?,?,0,?)', leader, 'Новая заявка «Заявление на отпуск» от Сулейменова Айгерим Маратовна', '#/team/tasks', iso(1));
    run('INSERT INTO notifications (user_id, text, link, read, created_at) VALUES (?,?,?,0,?)', candidate, 'Добро пожаловать в DAISAR! Начните подготовку с тестов и нормативов.', '#/prep', iso(3));
    run('INSERT INTO notifications (user_id, text, link, read, created_at) VALUES (?,?,?,0,?)', veteran, 'Приглашаем на встречу ветеранов и молодых сотрудников.', '#/events', iso(2));
  });
  console.log('[DAISAR] Созданы демо-аккаунты (пароль для всех: ' + DEMO_PASSWORD + '): batyrov.me, candidate.demo, leader.demo, veteran.demo, hr.demo (кадровая служба)');
}

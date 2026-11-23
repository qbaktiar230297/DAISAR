// Вакансии (как на hh.kz): открытый список для всех, публикуют кадровая служба и подтверждённые руководители,
// отклики подают вошедшие пользователи, автор видит отклики и меняет их статус.
import { get, all, run, tx, now } from '../db.js';
import { HttpError, bad, clean, intIn, notify, userCard, profileOf, audit } from '../lib.js';

export const CATEGORIES = {
  it: 'IT и связь', ops: 'Оперативная служба', investigation: 'Следствие и дознание', patrol: 'Патрульная служба', legal: 'Юриспруденция',
  hr: 'Кадры и воспитательная работа', edu: 'Образование и наука', medical: 'Медицина', finance: 'Финансы и тыл', logistics: 'Транспорт и хозяйство', other: 'Другое',
};
export const EMPLOYMENT = { full: 'Полная занятость', part: 'Частичная занятость', contract: 'По контракту', internship: 'Стажировка' };
export const EXPERIENCE = { none: 'Без опыта', '1-3': 'От 1 до 3 лет', '3-6': 'От 3 до 6 лет', '6+': 'Более 6 лет' };
const APP_STATUS = { new: 'Новый', viewed: 'Просмотрен', invited: 'Приглашён', rejected: 'Отклонён' };

const today = () => new Date().toISOString().slice(0, 10);
const canPost = (u) => !!u && !!(u.is_admin || (u.role === 'leader' && u.verified));
const canManage = (u, v) => !!u && !!(u.is_admin || v.created_by === u.id);
const lc = (s) => String(s || '').toLowerCase();

const view = (v, user, { full = false } = {}) => {
  const expired = !!v.deadline && v.deadline < today();
  const base = {
    id: v.id, title: v.title, organization: v.organization, department: v.department, category: v.category, category_label: CATEGORIES[v.category] || CATEGORIES.other,
    city: v.city, employment: v.employment, employment_label: EMPLOYMENT[v.employment], experience: v.experience, experience_label: EXPERIENCE[v.experience],
    education: v.education, positions: v.positions, salary_from: v.salary_from, salary_to: v.salary_to, summary: v.summary, deadline: v.deadline,
    status: v.status, expired, open: v.status === 'open' && !expired, views: v.views, created_at: v.created_at, updated_at: v.updated_at,
    mine: !!user && canManage(user, v),
    applied: user ? !!get('SELECT 1 AS x FROM vacancy_applications WHERE vacancy_id = ? AND user_id = ?', v.id, user.id) : false,
    applications: canManage(user, v) ? get('SELECT COUNT(*) AS n FROM vacancy_applications WHERE vacancy_id = ?', v.id).n : undefined,
  };
  if (!full) return base;
  return { ...base, duties: v.duties, requirements: v.requirements, conditions: v.conditions, contact_name: v.contact_name, contact_phone: v.contact_phone, contact_email: v.contact_email };
};

function parseBody(b, prev = null) {
  const title = clean(b.title, 140), organization = clean(b.organization, 160);
  if (title.length < 3) throw bad('Укажите название должности', 'title');
  if (organization.length < 2) throw bad('Укажите организацию или подразделение', 'organization');
  const num = (v, name, max) => (v === '' || v == null ? null : intIn(v, 0, max, name));
  const from = num(b.salary_from, 'Зарплата от', 100000000), to = num(b.salary_to, 'Зарплата до', 100000000);
  if (from != null && to != null && to < from) throw bad('«Зарплата до» не может быть меньше «от»', 'salary_to');
  const deadline = b.deadline ? String(b.deadline).slice(0, 10) : null;
  if (deadline && (!/^\d{4}-\d{2}-\d{2}$/.test(deadline) || Number.isNaN(Date.parse(deadline)))) throw bad('Неверная дата окончания приёма', 'deadline');
  const email = clean(b.contact_email, 120);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad('Неверный e-mail', 'contact_email');
  return {
    title, organization, department: clean(b.department, 160),
    category: CATEGORIES[b.category] ? b.category : 'other', city: clean(b.city, 80),
    employment: EMPLOYMENT[b.employment] ? b.employment : 'full', experience: EXPERIENCE[b.experience] ? b.experience : 'none',
    education: clean(b.education, 160), positions: intIn(b.positions ?? 1, 1, 1000, 'Количество мест'),
    salary_from: from, salary_to: to, summary: clean(b.summary, 400), duties: clean(b.duties, 4000), requirements: clean(b.requirements, 4000), conditions: clean(b.conditions, 4000),
    contact_name: clean(b.contact_name, 120), contact_phone: clean(b.contact_phone, 40), contact_email: email, deadline,
  };
}

export default function register(r) {
  // ---- Публичный список ----
  r('GET', '/api/vacancies', async (ctx) => {
    const q = lc(ctx.query.q).trim();
    const archive = ctx.query.archive === '1' && ctx.user;
    let rows = all('SELECT * FROM vacancies ORDER BY id DESC');
    const isOpen = (v) => v.status === 'open' && !(v.deadline && v.deadline < today());
    const base = archive ? rows.filter(v => canManage(ctx.user, v)) : rows.filter(isOpen);
    const facet = (key) => { const m = new Map(); for (const v of base) { const k = v[key]; if (k) m.set(k, (m.get(k) || 0) + 1); } return [...m].sort((a, b) => b[1] - a[1]).map(([value, n]) => ({ value, n })); };
    const facets = { cities: facet('city'), organizations: facet('organization'), categories: facet('category').map(x => ({ ...x, label: CATEGORIES[x.value] || x.value })) };
    let list = base;
    if (q) list = list.filter(v => [v.title, v.organization, v.department, v.summary, v.city, v.requirements, v.duties].some(f => lc(f).includes(q)));
    for (const [key, qk] of [['city', 'city'], ['organization', 'organization'], ['category', 'category'], ['employment', 'employment'], ['experience', 'experience']]) {
      const val = ctx.query[qk]; if (val) list = list.filter(v => lc(v[key]) === lc(val));
    }
    const min = Number(ctx.query.salary_min); if (Number.isFinite(min) && min > 0) list = list.filter(v => (v.salary_to ?? v.salary_from ?? 0) >= min);
    if (ctx.query.sort === 'salary') list = list.slice().sort((a, b) => (b.salary_to ?? b.salary_from ?? -1) - (a.salary_to ?? a.salary_from ?? -1));
    const limit = Math.min(Math.max(Number(ctx.query.limit) || 20, 1), 50), offset = Math.max(Number(ctx.query.offset) || 0, 0);
    return { total: list.length, items: list.slice(offset, offset + limit).map(v => view(v, ctx.user)), facets, meta: { categories: CATEGORIES, employment: EMPLOYMENT, experience: EXPERIENCE }, can_post: canPost(ctx.user) };
  }, { auth: false });

  r('GET', '/api/vacancies/meta', async (ctx) => ({ categories: CATEGORIES, employment: EMPLOYMENT, experience: EXPERIENCE, can_post: canPost(ctx.user), org: process.env.ORG_NAME || 'МВД Республики Казахстан', department: ctx.user.department || '' }));

  // ---- Мои отклики и мои вакансии (до :id, чтобы маршруты не пересекались) ----
  r('GET', '/api/vacancies/my/applications', async (ctx) => ({
    items: all('SELECT a.*, v.title, v.organization, v.city, v.status AS vstatus, v.deadline FROM vacancy_applications a JOIN vacancies v ON v.id = a.vacancy_id WHERE a.user_id = ? ORDER BY a.id DESC', ctx.user.id)
      .map(a => ({ id: a.id, vacancy_id: a.vacancy_id, title: a.title, organization: a.organization, city: a.city, status: a.status, status_label: APP_STATUS[a.status], created_at: a.created_at, vacancy_open: a.vstatus === 'open' && !(a.deadline && a.deadline < today()) })),
  }));
  r('GET', '/api/vacancies/my/posted', async (ctx) => {
    const rows = ctx.user.is_admin ? all('SELECT * FROM vacancies ORDER BY id DESC') : all('SELECT * FROM vacancies WHERE created_by = ? ORDER BY id DESC', ctx.user.id);
    return { items: rows.map(v => view(v, ctx.user)), can_post: canPost(ctx.user) };
  });

  r('GET', '/api/vacancies/:id', async (ctx) => {
    const v = get('SELECT * FROM vacancies WHERE id = ?', Number(ctx.params.id));
    if (!v || (v.status !== 'open' && !canManage(ctx.user, v))) throw new HttpError(404, 'Вакансия не найдена');
    if (!canManage(ctx.user, v)) run('UPDATE vacancies SET views = views + 1 WHERE id = ?', v.id);
    const similar = all("SELECT * FROM vacancies WHERE status = 'open' AND id != ? AND (category = ? OR organization = ?) ORDER BY id DESC LIMIT 4", v.id, v.category, v.organization).filter(x => !(x.deadline && x.deadline < today()));
    return { item: view(get('SELECT * FROM vacancies WHERE id = ?', v.id), ctx.user, { full: true }), similar: similar.map(x => view(x, ctx.user)), meta: { categories: CATEGORIES, employment: EMPLOYMENT, experience: EXPERIENCE } };
  }, { auth: false });

  // ---- Публикация ----
  r('POST', '/api/vacancies', async (ctx) => {
    if (!canPost(ctx.user)) throw new HttpError(403, 'Публиковать вакансии могут кадровая служба и подтверждённые руководители');
    const d = parseBody(ctx.body || {});
    const t = now();
    const id = run(`INSERT INTO vacancies (title, organization, department, category, city, employment, experience, education, positions, salary_from, salary_to, summary, duties, requirements, conditions,
      contact_name, contact_phone, contact_email, deadline, status, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'open',?,?,?)`,
    d.title, d.organization, d.department, d.category, d.city, d.employment, d.experience, d.education, d.positions, d.salary_from, d.salary_to, d.summary, d.duties, d.requirements, d.conditions,
    d.contact_name, d.contact_phone, d.contact_email, d.deadline, ctx.user.id, t, t).id;
    return { item: view(get('SELECT * FROM vacancies WHERE id = ?', id), ctx.user, { full: true }) };
  });

  r('PATCH', '/api/vacancies/:id', async (ctx) => {
    const v = get('SELECT * FROM vacancies WHERE id = ?', Number(ctx.params.id));
    if (!v) throw new HttpError(404, 'Вакансия не найдена');
    if (!canManage(ctx.user, v)) throw new HttpError(403, 'Нет прав на изменение этой вакансии');
    const b = ctx.body || {};
    if (Object.keys(b).length === 1 && 'status' in b) { // только открыть/закрыть
      if (!['open', 'closed'].includes(b.status)) throw bad('Неверный статус');
      run('UPDATE vacancies SET status = ?, updated_at = ? WHERE id = ?', b.status, now(), v.id);
    } else {
      const d = parseBody({ ...v, ...b });
      run(`UPDATE vacancies SET title=?, organization=?, department=?, category=?, city=?, employment=?, experience=?, education=?, positions=?, salary_from=?, salary_to=?, summary=?, duties=?, requirements=?,
        conditions=?, contact_name=?, contact_phone=?, contact_email=?, deadline=?, updated_at=? WHERE id=?`, d.title, d.organization, d.department, d.category, d.city, d.employment, d.experience, d.education, d.positions,
      d.salary_from, d.salary_to, d.summary, d.duties, d.requirements, d.conditions, d.contact_name, d.contact_phone, d.contact_email, d.deadline, now(), v.id);
    }
    return { item: view(get('SELECT * FROM vacancies WHERE id = ?', v.id), ctx.user, { full: true }) };
  });

  r('DELETE', '/api/vacancies/:id', async (ctx) => {
    const v = get('SELECT * FROM vacancies WHERE id = ?', Number(ctx.params.id));
    if (!v) return { ok: true };
    if (!canManage(ctx.user, v)) throw new HttpError(403, 'Нет прав на удаление этой вакансии');
    run('DELETE FROM vacancies WHERE id = ?', v.id);
    return { ok: true };
  });

  // ---- Отклики ----
  r('POST', '/api/vacancies/:id/apply', async (ctx) => {
    const v = get('SELECT * FROM vacancies WHERE id = ?', Number(ctx.params.id));
    if (!v || v.status !== 'open' || (v.deadline && v.deadline < today())) throw new HttpError(404, 'Вакансия закрыта или не найдена');
    if (v.created_by === ctx.user.id) throw bad('Нельзя откликнуться на собственную вакансию');
    if (get('SELECT 1 AS x FROM vacancy_applications WHERE vacancy_id = ? AND user_id = ?', v.id, ctx.user.id)) throw new HttpError(409, 'Вы уже откликнулись на эту вакансию');
    const t = now();
    run('INSERT INTO vacancy_applications (vacancy_id, user_id, message, status, created_at, updated_at) VALUES (?,?,?,?,?,?)', v.id, ctx.user.id, clean(ctx.body?.message, 1500), 'new', t, t);
    if (v.created_by) notify(v.created_by, `Новый отклик на вакансию «${v.title}»: ${ctx.user.full_name || ctx.user.login}`, `#/vacancies/${v.id}/applications`);
    return { ok: true };
  });

  r('DELETE', '/api/vacancies/:id/apply', async (ctx) => {
    run('DELETE FROM vacancy_applications WHERE vacancy_id = ? AND user_id = ?', Number(ctx.params.id), ctx.user.id);
    return { ok: true };
  });

  r('GET', '/api/vacancies/:id/applications', async (ctx) => {
    const v = get('SELECT * FROM vacancies WHERE id = ?', Number(ctx.params.id));
    if (!v) throw new HttpError(404, 'Вакансия не найдена');
    if (!canManage(ctx.user, v)) throw new HttpError(403, 'Отклики видит только автор вакансии');
    const items = all('SELECT * FROM vacancy_applications WHERE vacancy_id = ? ORDER BY id DESC', v.id).map(a => {
      const u = get('SELECT * FROM users WHERE id = ?', a.user_id); if (!u) return null;
      const p = profileOf(u);
      return { id: a.id, status: a.status, status_label: APP_STATUS[a.status], message: a.message, created_at: a.created_at, user: { ...userCard(u), phone: u.phone || '', email: u.email || '', education: p.education || '', specialty: p.specialty || '', service_years: p.service_years || '' } };
    }).filter(Boolean);
    return { vacancy: { id: v.id, title: v.title }, items };
  });

  r('PATCH', '/api/vacancies/applications/:id', async (ctx) => {
    const a = get('SELECT * FROM vacancy_applications WHERE id = ?', Number(ctx.params.id));
    const v = a && get('SELECT * FROM vacancies WHERE id = ?', a.vacancy_id);
    if (!a || !v) throw new HttpError(404, 'Отклик не найден');
    if (!canManage(ctx.user, v)) throw new HttpError(403, 'Нет прав');
    const { status } = ctx.body;
    if (typeof status !== 'string' || !Object.hasOwn(APP_STATUS, status)) throw bad('Неверный статус');
    if (a.status === status) return { ok: true };
    tx(() => {
      const changed = run('UPDATE vacancy_applications SET status = ?, updated_at = ? WHERE id = ? AND status = ?', status, now(), a.id, a.status).changes;
      if (!changed) throw new HttpError(409, 'Статус отклика уже изменился. Обновите страницу.');
      const target = get('SELECT full_name, login FROM users WHERE id = ?', a.user_id);
      audit(ctx.user, 'vacancy.application', target.full_name || target.login, `Отклик №${a.id} · ${APP_STATUS[status]}`, a.user_id);
    });
    if (['invited', 'rejected'].includes(status)) notify(a.user_id, `Отклик на «${v.title}»: ${APP_STATUS[status].toLowerCase()}`, '#/vacancies/mine');
    return { ok: true };
  });
}

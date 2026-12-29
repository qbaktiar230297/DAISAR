// Разделы приложения по ролям: используются боковым меню, мобильным меню и нижней панелью телефона.
export const ALL = ['candidate', 'employee', 'leader', 'veteran'];
// art — объёмная картинка раздела (public/img/nav); roles — кому показывать пункт; bottom — в каких ролях он есть в нижней панели телефона (до 5 пунктов)
export const NAV = [
  { key: 'home', href: '#/', label: 'Главная', icon: 'house', roles: ALL, bottom: ALL },
  { key: 'team', href: '#/team/staff', label: 'Подразделение', bottomLabel: 'Команда', icon: 'building-2', roles: ['leader'], bottom: ['leader'] },
  { key: 'activity', href: '#/activity', label: 'Деятельность', bottomLabel: 'Работа', icon: 'file-text', roles: ['employee', 'leader'], bottom: ['employee', 'leader'] },
  { key: 'docs', href: '#/activity/docs', label: 'Документы', icon: 'file-text', roles: ['candidate', 'veteran'] },
  { key: 'prep', href: '#/prep', label: 'Подготовка', bottomLabel: 'Занятия', icon: 'target', roles: ['candidate', 'employee', 'leader'], bottom: ['candidate', 'employee'] },
  { key: 'equipment', href: '#/equipment', label: 'Оборудование', icon: 'package', roles: ALL },
  { key: 'vacancies', href: '#/vacancies', label: 'Вакансии', icon: 'briefcase', roles: ALL, bottom: ALL },
  { key: 'insignia', href: '#/insignia', label: 'Форма и знаки', icon: 'shield', roles: ALL },
  { key: 'community', href: '#/community', label: 'Сообщество', bottomLabel: 'Лента', icon: 'users-round', roles: ['employee', 'leader', 'veteran'], bottom: ['veteran'] },
  { key: 'fitcard', href: '#/fitcard', label: 'Физкарта', icon: 'heart-pulse', roles: ['candidate', 'employee', 'leader'] },
  { key: 'credits', href: '#/credits', label: 'Зачёты', icon: 'badge-check', roles: ['leader'], reviewer: true },
  { key: 'assistant', href: '#/assistant', label: 'Помощник', icon: 'message-circle', roles: ALL, bottom: ['candidate', 'veteran'] },
  { key: 'profile', href: '#/profile', label: 'Профиль', icon: 'user', roles: ALL, bottom: ALL },
  { key: 'calendar', href: '#/calendar', label: 'Календарь', icon: 'calendar-days', roles: ['employee', 'leader'] },
  { key: 'messages', href: '#/messages', label: 'Сообщения', icon: 'message-square', roles: ALL, badge: 'messages' },
  { key: 'notifications', href: '#/notifications', label: 'Уведомления', icon: 'bell', roles: ALL, badge: 'notifications' },
  { key: 'people', href: '#/people', label: 'Люди', icon: 'users', roles: ['employee', 'leader', 'veteran'] },
  { key: 'admin', href: '#/admin', label: 'Кадры', icon: 'user-check', roles: ALL, admin: true },
  { key: 'settings', href: '#/settings', label: 'Настройки', icon: 'settings', roles: ALL },
];

/** Вкладки «Сообщества»: адрес, подпись, картинка и кому видна. */
const COMMUNITY = [
  ['/community', 'Лента', 'people'], ['/news', 'Объявления', 'megaphone'], ['/events', 'Мероприятия', 'calendar'],
  ['/info', 'Полезное', 'question', ['veteran', 'employee', 'leader']], ['/archive', 'Архив', 'trophy', ['veteran']],
];
export const communityTabs = (current, role) => COMMUNITY.filter(tab => !tab[3] || tab[3].includes(role)).map(([path, label, picture]) => [`#${path}`, label, picture, path === current]);

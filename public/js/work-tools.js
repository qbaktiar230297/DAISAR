import { esc, icon } from './ui.js';
import { ALL } from './nav.js';

export const TRAINING_ROLES = ALL.filter(role => role !== 'veteran');
export const TOOL_ROLES = ALL;

export const TOOLS = {
  rope: {path: "/fitness/practice/rope", parent: "#/fitness", title: "Скакалка", description: "Следите за темпом прыжков и лучшей серией.", icon: "activity", engine: "sport", nav: "prep", section: "Тренировки"},
  lunges: {path: "/fitness/practice/lunges", parent: "#/fitness", title: "Выпады", description: "Сравните число повторений на левую и правую ногу.", icon: "footprints", engine: "sport", nav: "prep", section: "Тренировки"},
  balance: {path: "/fitness/practice/balance", parent: "#/fitness", title: "Равновесие", description: "Измерьте время удержания на каждой ноге.", icon: "timer", engine: "sport", nav: "prep", section: "Тренировки"},
  circuit: {path: "/fitness/practice/circuit", parent: "#/fitness", title: "Круговая тренировка", description: "Пройдите цикл упражнений с паузами для отдыха.", icon: "rotate-ccw", engine: "sport", nav: "prep", section: "Тренировки"},
  video: {path: "/fitness/practice/video", parent: "#/fitness", title: "Разбор видео", description: "Посчитайте повторения по записи с телефона.", icon: "play", engine: "sport", nav: "prep", section: "Тренировки"},
  demo: {path: "/fitness/practice/demo", parent: "#/fitness", title: "Повтор за демонстрацией", description: "Сопоставьте своё движение с примером рядом с кадром.", icon: "users", engine: "sport", nav: "prep", section: "Тренировки"},
  face: {path: "/fitness/camera", parent: "#/fitness", title: "Проверка кадра лица", description: "Проверьте ракурс, освещение и положение лица перед тренировкой.", icon: "scan-face", engine: "camera", nav: "prep", section: "Тренировки"},
  pack: {path: "/activity/docs/pack", parent: "#/activity/docs", title: "Проверка комплекта", description: "Найдите повторные страницы перед отправкой документов.", icon: "files", engine: "documents", nav: "activity", section: "Документы"},
  compare: {path: "/activity/docs/compare", parent: "#/activity/docs", title: "Сравнение сканов", description: "Проверьте смысловые правки между двумя версиями.", icon: "file-text", engine: "documents", nav: "activity", section: "Документы"},
  redact: {path: "/activity/docs/redact", parent: "#/activity/docs", title: "Маскировка данных", description: "Закройте ИИН и другие личные данные на копии.", icon: "shield-check", engine: "documents", nav: "activity", section: "Документы"},
  exam: {path: "/prep/tests/paper", parent: "#/prep/tests", title: "Бумажные тесты", description: "Распечатайте бланк и считайте отметки с фотографии.", icon: "list-filter", engine: "documents", nav: "prep", section: "Тесты"},
  award: {path: "/awards/photo", parent: "#/awards", title: "Награда по фото", description: "Перенесите название и дату с грамоты в черновик награды.", icon: "medal", engine: "documents", nav: "profile", section: "Награды"},
  inventory: {path: "/equipment", parent: "", title: "Оборудование", description: "Сканируйте код, отмечайте выдачу и возврат.", icon: "briefcase", engine: "camera", nav: "equipment", section: ""},
  photo: {path: "/equipment/condition", parent: "#/equipment", title: "Фото «до и после»", description: "Зафиксируйте состояние инвентаря при выдаче и возврате.", icon: "camera", engine: "camera", nav: "equipment", section: "Оборудование"},
  uniform: {path: "/equipment/uniform", parent: "#/equipment", title: "Отметки на форме", description: "Проверьте видимость бейджа и ярких полос на снимке.", icon: "shield-check", engine: "camera", nav: "equipment", section: "Оборудование"},
  room: {path: "/events/occupancy", parent: "#/events", title: "Заполненность зала", description: "Оцените число людей в выбранной зоне мероприятия.", icon: "users", engine: "camera", nav: "community", section: "Мероприятия"},
  blur: {path: "/community/prepare-video", parent: "#/community", title: "Размытие лиц в видео", description: "Подготовьте ролик к передаче или публикации.", icon: "eye-off", engine: "camera", nav: "community", section: "Сообщество"},
};

const TONES = { sport: 'mint', documents: 'violet', camera: 'blue' };

export function toolCard(id, href = '#' + TOOLS[id].path) {
  const tool = TOOLS[id];
  return `<a class="workflow-card" data-tone="${TONES[tool.engine]}" href="${esc(href)}">
    <span class="workflow-icon">${icon(tool.icon, 22)}</span>
    <span class="workflow-copy"><b>${esc(tool.title)}</b><span>${esc(tool.description)}</span></span>
    ${icon('arrow-up-right', 16)}
  </a>`;
}

export function toolSection(title, ids) {
  return `<section class="workflow-section"><h2>${esc(title)}</h2><div class="workflow-grid">${ids.map(id => toolCard(id)).join('')}</div></section>`;
}

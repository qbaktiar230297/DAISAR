import { esc, picTile } from './ui.js';
import { ALL } from './nav.js';

export const TRAINING_ROLES = ALL.filter(role => role !== 'veteran');
export const TOOL_ROLES = ALL;

export const TOOLS = {
  rope: {path: "/fitness/practice/rope", art: "rope", parent: "#/fitness", title: "Скакалка", description: "Следите за темпом прыжков и лучшей серией.", icon: "activity", engine: "sport", nav: "prep", section: "Тренировки",
    steps: ["Поставьте телефон так, чтобы тело было видно целиком, вместе со стопами.", "Нажмите «Начать с камерой» и прыгайте в своём темпе: с двух ног или с ноги на ногу.", "Серия засчитывается с третьего ровного прыжка. Завершите подход и сохраните итог."],
    note: "Кадры обрабатываются на устройстве, сохраняется только итог."},
  lunges: {path: "/fitness/practice/lunges", art: "kettlebell", parent: "#/fitness", title: "Выпады", description: "Сравните число повторений на левую и правую ногу.", icon: "footprints", engine: "sport", nav: "prep", section: "Тренировки",
    steps: ["Снимайте спереди или сбоку, чтобы были видны таз, колени и стопы.", "Нажмите «Начать с камерой», встаньте прямо и делайте выпады по очереди.", "Опускайтесь, пока колено задней ноги не окажется у пола. Сравните левую и правую ногу и сохраните итог."],
    note: "Кадры обрабатываются на устройстве, сохраняется только итог."},
  balance: {path: "/fitness/practice/balance", art: "balance", parent: "#/fitness", title: "Равновесие", description: "Измерьте время удержания на каждой ноге.", icon: "timer", engine: "sport", nav: "prep", section: "Тренировки",
    steps: ["Встаньте лицом к камере, оставьте вокруг свободное место.", "Нажмите «Начать с камерой» и поднимите одну ногу.", "Повторите на другой ноге. Сохранится лучшее удержание на каждой."],
    note: "Кадры обрабатываются на устройстве, сохраняется только итог."},
  circuit: {path: "/fitness/practice/circuit", art: "dumbbell", parent: "#/fitness", title: "Круговая тренировка", description: "Пройдите цикл упражнений с паузами для отдыха.", icon: "rotate-ccw", engine: "sport", nav: "prep", section: "Тренировки",
    steps: ["Выберите число кругов.", "Выполните 10 приседаний, 8 отжиманий и 20 секунд планки.", "Отдыхайте 25 секунд между упражнениями, затем сохраните итог."],
    note: "Кадры обрабатываются на устройстве, сохраняется только итог."},
  video: {path: "/fitness/practice/video", art: "tripod", parent: "#/fitness", title: "Разбор видео", description: "Посчитайте повторения по записи с телефона.", icon: "play", engine: "sport", nav: "prep", section: "Тренировки",
    steps: ["Выберите упражнение и видео до 5 минут.", "Если в кадре несколько человек, выделите нужного.", "Нажмите «Разобрать видео» и проверьте отрезки, которые вошли в подсчёт."],
    note: "Запись обрабатывается на устройстве, сохраняется только итог."},
  demo: {path: "/fitness/practice/demo", art: "pushup_up", parent: "#/fitness", title: "Повтор за демонстрацией", description: "Сопоставьте своё движение с примером рядом с кадром.", icon: "users", engine: "sport", nav: "prep", section: "Тренировки",
    steps: ["Выберите упражнение и скорость показа.", "Встаньте перед камерой: пример и ваш кадр стоят рядом.", "Повторяйте движение, затем нажмите «Завершить»."],
    note: "Кадры обрабатываются на устройстве, сохраняется только итог."},
  face: {path: "/fitness/camera", art: "camera", parent: "#/fitness", title: "Проверка кадра лица", description: "Проверьте ракурс, освещение и положение лица перед тренировкой.", icon: "scan-face", engine: "camera", nav: "prep", section: "Тренировки",
    steps: ["Включите камеру и посмотрите прямо.", "Проверьте поворот головы и освещение лица.", "Поправьте свет или положение и переходите к тренировке."],
    note: "Сетка строится в браузере, кадры не сохраняются."},
  pack: {path: "/activity/docs/pack", art: "folder", parent: "#/activity/docs", title: "Проверка комплекта", description: "Найдите повторные страницы перед отправкой документов.", icon: "files", engine: "documents", nav: "activity", section: "Документы",
    steps: ["Выберите до 12 фотографий или PDF.", "Отметьте, нужны ли обе стороны удостоверения.", "Нажмите «Проверить комплект» и уберите повторы."],
    note: "Стороны удостоверения подтверждаете вы сами в таблице."},
  compare: {path: "/activity/docs/compare", art: "test", parent: "#/activity/docs", title: "Сравнение сканов", description: "Проверьте смысловые правки между двумя версиями.", icon: "file-text", engine: "documents", nav: "activity", section: "Документы",
    steps: ["Загрузите фотографии старой и новой версии.", "Распознайте текст и исправьте ошибки.", "Нажмите «Сравнить строки» и просмотрите правки."],
    note: "От проверенного текста зависит точность сравнения."},
  redact: {path: "/activity/docs/redact", art: "lock", parent: "#/activity/docs", title: "Маскировка данных", description: "Закройте ИИН и другие личные данные на копии.", icon: "shield-check", engine: "documents", nav: "activity", section: "Документы",
    steps: ["Загрузите фотографию документа.", "Найдите данные автоматически или выделите область сами.", "Проверьте результат и скачайте копию с закрытыми полями."],
    note: "Перед отправкой просмотрите копию целиком."},
  exam: {path: "/prep/tests/paper", art: "test", parent: "#/prep/tests", title: "Бумажные тесты", description: "Распечатайте бланк и считайте отметки с фотографии.", icon: "list-filter", engine: "documents", nav: "prep", section: "Тесты",
    steps: ["Скачайте и распечатайте бланк.", "Загрузите заполненный лист и отметьте четыре угла внешней рамки.", "Введите ключ и нажмите «Считать ответы»."],
    note: "Углы отмечайте по часовой стрелке, начиная с верхнего левого."},
  award: {path: "/awards/photo", art: "medal", parent: "#/awards", title: "Награда по фото", description: "Перенесите название и дату с грамоты в черновик награды.", icon: "medal", engine: "documents", nav: "profile", section: "Награды",
    steps: ["Сфотографируйте надпись на награде или удостоверении.", "Нажмите «Подготовить черновик».", "Проверьте название, тип и дату перед сохранением."],
    note: "Фото удостоверения можно не прикладывать."},
  inventory: {path: "/equipment", art: "box", parent: "", title: "Оборудование", description: "Сканируйте код, отмечайте выдачу и возврат.", icon: "briefcase", engine: "camera", nav: "equipment", section: "",
    steps: ["Отсканируйте QR-код, снимите номер или введите его.", "Откройте карточку оборудования.", "Отметьте выдачу или возврат."],
    note: "Карточки и журнал выдачи доступны в вашем аккаунте."},
  photo: {path: "/equipment/condition", art: "radio", parent: "#/equipment", title: "Фото «до и после»", description: "Зафиксируйте состояние инвентаря при выдаче и возврате.", icon: "camera", engine: "camera", nav: "equipment", section: "Оборудование",
    steps: ["Загрузите первый снимок.", "Снимите второй: контур первого поможет поставить камеру так же.", "Сравните снимки и скачайте «до и после»."],
    note: "Сдвиг и видимость второго снимка настраиваются ползунками."},
  uniform: {path: "/equipment/uniform", art: "cap", parent: "#/equipment", title: "Отметки на форме", description: "Проверьте видимость бейджа и ярких полос на снимке.", icon: "shield-check", engine: "camera", nav: "equipment", section: "Оборудование",
    steps: ["Сфотографируйте форму спереди.", "При необходимости выделите участок груди.", "Проверьте предложенные отметки и поставьте галочки."],
    note: "Ищутся текст и QR на бейдже, а также яркие полосы. Итог подтверждаете вы."},
  room: {path: "/events/occupancy", art: "people", parent: "#/events", title: "Заполненность зала", description: "Оцените число людей в выбранной зоне мероприятия.", icon: "users", engine: "camera", nav: "community", section: "Мероприятия",
    steps: ["Снимите зал и выделите зону на кадре.", "Нажмите «Посчитать людей» и проверьте отметки.", "Сохраните замер: число людей, зал и время."],
    note: "Человек учитывается по нижней точке рамки."},
  blur: {path: "/community/prepare-video", art: "blur", parent: "#/community", title: "Размытие лиц в видео", description: "Подготовьте ролик к передаче или публикации.", icon: "eye-off", engine: "camera", nav: "community", section: "Сообщество",
    steps: ["Выберите видео до 60 секунд.", "Нажмите «Обработать видео»: найденные лица закроет мозаика.", "Просмотрите ролик и скачайте копию без звука."],
    note: "Проверьте готовый ролик перед публикацией."},
};

export function toolCard(id, href = '#' + TOOLS[id].path) {
  const tool = TOOLS[id];
  return picTile({ href, picture: tool.art, title: tool.title, text: tool.description });
}

export function toolSection(title, ids) {
  return `<section class="workflow-section"><h2 class="as-h2">${esc(title)}</h2><div class="as-pics" data-count="${ids.length}">${ids.map(id => toolCard(id)).join('')}</div></section>`;
}

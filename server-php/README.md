# Перенос DAISAR на PHP — рабочая ветка

PHP-реализация находится в `server-php/` и пока предназначена только для локальной проверки на демонстрационной базе. Публичный сайт и действующий Node.js-сервер не переключены. Не копируйте эту папку в `httpdocs`: часть API ещё возвращает 503, а доступ к исходным PHP-файлам и базе требует отдельной конфигурации веб-сервера.

## Совместимость

- Схема: SQLite, совместимая с существующим файлом `arlan.db`; новая база создаётся из `schema.sql`. Реальные данные не переносились и не изменялись.
- Пароли и сеансы: PHP проверяет существующие хэши Node.js scrypt, использует прежний cookie `arlan_sid` и таблицы `users`, `sessions`, `sign_in_devices`.
- Камера и модели MediaPipe/ONNX: остаются локальными браузерными ресурсами из `public/`; сервер получает только итог тренировки.
- Для PHP нужны версии 8.2 или новее и расширения `pdo_sqlite`, `sodium`, `mbstring`, `openssl`. Наличие всех расширений в подписке `daisar.kz` необходимо проверить именно на этом домене.
- Для SMTP включены только основные файлы официального PHPMailer v7.4.1 с лицензией LGPL-2.1, полученные из [релиза upstream](https://github.com/PHPMailer/PHPMailer/releases/tag/v7.4.1). Ключи и пароль SMTP задаются на сервере через переменные окружения; в репозитории их нет.

## Уже перенесено

- `/api/meta`, `/api/legal`, первичная настройка, регистрация, вход, выход, `/api/auth/me`, `/api/auth/config`, `/api/departments`.
- Редактирование своего профиля, видимости, шага онбординга; смена пароля, список сеансов и их отзыв, удаление своего аккаунта.
- Тесты, курсы, FAQ, НПА, дополнительные навыки, нормативы, результаты и готовность кандидата.
- История тренировок, ключи повторной отправки и защита от восстановления удалённой тренировки.
- Заметки, личный план, уведомления, счётчики, избранное, объявления, каталог пользователей, глобальный поиск, переписка, задачи, календарь, личные служебные заявки, награды, документы, сообщество, мероприятия, вакансии, инвентарь и учёт помещений.
- Панель руководителя: сотрудники, метрики, оценки и решения по заявкам. Встроенный справочный помощник без внешнего ИИ.
- Смена статуса, выгрузка своих данных, физическая карта, запись результата AI-тренировки, серверный подсчёт стрельбы и очередь зачётов.
- Панель готовности подразделения с напоминаниями; кадровый раздел с подтверждением статуса, управлением подразделениями и пользователями, журналом действий и настройкой нормативов.
- Восстановление пароля, подтверждение e-mail и SMTP-транспорт. Показ кода допустим только при явно заданном `ARLAN_DEMO_RESET=1` в демонстрационной среде; в обычном режиме без почты отправка выключена.
- Напоминания для планировщика Plesk (`run-reminders.php`), резервное копирование SQLite и загруженных файлов (`run-backup.php`) с контрольными суммами. Копии автоматически не удаляются.
- Миграция старой схемы SQLite только в новый файл (`run-migrate-copy.php SOURCE_DB NEW_DB`): исходная база остаётся неизменной. Перед использованием копии нужно отдельно проверить связанные загрузки и сценарии приложения.
- ИИ-маршруты объяснения, плана и потокового чата через совместимый API Chat Completions. Внешние запросы включаются только при `AI_EXTERNAL_ALLOWED=1` и `OPENAI_API_KEY`; локальный тест использует только подставной сервер и вымышленные данные. Работа с реальным провайдером ещё не проверена. Не включайте внешний ИИ для реальных служебных данных без отдельного разрешения и политики их обработки.
- Новая версия сайта: `node scripts/build-files.mjs НОМЕР` поднимает версию страницы и service worker и обновляет `public/js/files.json`. Хостинг разрешает хранить файлы десять лет, поэтому без service worker их один раз обновляет `public/js/boot.js`.
- Двухфакторный вход (`TwoFactor.php`, `server/twofactor.js`): коды из приложения по RFC 6238, 10 одноразовых резервных кодов, пропуск на второй шаг живёт 5 минут и 5 попыток, сброс — в разделе «Кадры». Таблицы `two_factor` и `two_factor_tickets` PHP создаёт сам. Вход через ЭЦП второго шага не требует.
- Вход через ЭЦП: проверка CMS-подписи и цепочки доверия OpenSSL, одноразовые запросы и регистрационные билеты; проверено только на вымышленной тестовой PKI. Сертификаты НУЦ читаются из `EDS_ROOTS_DIR` или `certs/nuc`. ЭЦП включается только при `EDS_ENABLED=1` после проверки на стенде. Реальный NCALayer, действующие ключи НУЦ и конфигурация PHP в PS.kz ещё не проверены.
- `/api/public-url` возвращает `url: null`: на постоянном PHP-хостинге нет временного локального туннеля, для которого этот маршрут создавал QR-код.

## До переключения сайта

Автоматическая сверка доступности всех 149 объявленных Node API-маршрутов проходит без входа в систему. Она не доказывает полную совместимость ответов и бизнес-правил: нужны сценарии с ролями и данными, проверка миграции с каждой поддерживаемой старой схемой, реальная проверка ЭЦП через NCALayer и сертификаты НУЦ, настройка SSL и откат с резервной копией. SMTP-письма и внешний ИИ пока не проверены на реальных сервисах.

Команда `php server-php/prepare-release.php ABSOLUTE_EMPTY_TARGET` собирает отдельную папку PHP-релиза из публичных ресурсов и нужных серверных файлов, добавляя `public/index.php` и `public/.htaccess`. Она не копирует базу, секреты, тесты и исходный Node-сервер. В рабочем Node-сайте PHP-файлов нет, чтобы Node-сервер не отдал их как обычный файл. При развёртывании корнем сайта должен быть именно `public/`, а `server-php/` и `data/` должны оставаться вне веб-корня.

Тексты тестов, курсов, ответов и помощника правятся в `server/content.js`, `lessons.js` и `questions.js`. PHP читает их из `content.json`, поэтому после правки выполните `node scripts/export-content.mjs`; `tests/content-test.mjs` напомнит, если файл устарел. Новые колонки таблицы `workouts` класс `Fitness` добавляет сам при первом обращении.

Порядок проверки на PS.kz, копирования данных и переключения домена описан в `DEPLOY.md`. Перед стендом запустите `php server-php/check-host.php` на хостинге.

`router.php` намеренно возвращает 503 для ещё не перенесённых API-маршрутов. ЭЦП включайте только после успешного сценария входа на стенде.

## Локальная проверка

На компьютере с Docker:

```powershell
docker run --rm -v "${PWD}:/app" -w /app php:8.2-cli php server-php/tests/fitness.php
docker run --rm -v "${PWD}:/app" -w /app php:8.2-cli php server-php/tests/work-basics.php
docker run --rm -v "${PWD}:/app" -w /app php:8.2-cli php server-php/tests/auth-sessions.php
docker run --rm -v "${PWD}:/app" -w /app php:8.2-cli php server-php/tests/news.php
docker run --rm -v "${PWD}:/app" -w /app php:8.2-cli php server-php/tests/directory.php
docker run --rm -v "${PWD}:/app" -w /app php:8.2-cli php server-php/tests/skills.php
docker run --rm -v "${PWD}:/app" -w /app php:8.2-cli php server-php/tests/messages.php
docker run --rm -v "${PWD}:/app" -w /app php:8.2-cli php server-php/tests/tasks.php
docker run --rm -v "${PWD}:/app" -w /app php:8.2-cli php server-php/tests/files.php
docker run --rm -v "${PWD}:/app" -w /app php:8.2-cli php server-php/tests/records.php
docker run --rm -v "${PWD}:/app" -w /app php:8.2-cli php server-php/tests/social.php
docker run --rm -v "${PWD}:/app" -w /app php:8.2-cli php server-php/tests/vacancies.php
docker run --rm -v "${PWD}:/app" -w /app php:8.2-cli php server-php/tests/vision.php
docker run --rm -v "${PWD}:/app" -w /app php:8.2-cli php server-php/tests/department.php
docker run --rm -v "${PWD}:/app" -w /app php:8.2-cli php server-php/tests/assistant.php
docker run --rm -v "${PWD}:/app" -w /app php:8.2-cli php server-php/tests/profile-role.php
docker run --rm -v "${PWD}:/app" -w /app php:8.2-cli php server-php/tests/fitcard.php
docker run --rm -v "${PWD}:/app" -w /app php:8.2-cli php server-php/tests/department-readiness.php
docker run --rm -v "${PWD}:/app" -w /app php:8.2-cli php server-php/tests/admin.php
docker run --rm -v "${PWD}:/app" -w /app php:8.2-cli php server-php/tests/profile-view.php
docker run --rm -v "${PWD}:/app" -w /app php:8.2-cli php server-php/tests/password-reset.php
docker run --rm -v "${PWD}:/app" -w /app php:8.2-cli php server-php/tests/reminders.php
docker run --rm -v "${PWD}:/app" -w /app php:8.2-cli php server-php/tests/release-safety.php
docker run --rm -v "${PWD}:/app" -w /app php:8.2-cli php server-php/tests/backup.php
docker run --rm -v "${PWD}:/app" -w /app php:8.2-cli php server-php/tests/schema-migration.php
docker run --rm -v "${PWD}:/app" -w /app php:8.2-cli php server-php/tests/ai.php
docker run --rm -v "${PWD}:/app" -w /app php:8.2-cli php server-php/tests/http-entry.php
docker run --rm -v "${PWD}:/app" -w /app php:8.2-cli php server-php/tests/eds-crypto.php
docker run --rm -v "${PWD}:/app" -w /app php:8.2-cli php server-php/tests/route-audit.php
```

Тесты создают только новые временные базы с вымышленными пользователями. Исходный Node.js-набор запускается через `npm test`; для его демонстрационного сервера SMTP принудительно отключён, чтобы тесты не отправляли письма через настройки локального `.env`.

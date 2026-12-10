# Перенос DAISAR на PHP — рабочая ветка

PHP-реализация находится в `server-php/` и пока предназначена только для локальной проверки на демонстрационной базе. Публичный сайт и действующий Node.js-сервер не переключены. Не копируйте эту папку в `httpdocs`: часть API ещё возвращает 503, а доступ к исходным PHP-файлам и базе требует отдельной конфигурации веб-сервера.

## Совместимость

- Схема: SQLite, совместимая с существующим файлом `arlan.db`; новая база создаётся из `schema.sql`. Реальные данные не переносились и не изменялись.
- Пароли и сеансы: PHP проверяет существующие хэши Node.js scrypt, использует прежний cookie `arlan_sid` и таблицы `users`, `sessions`, `sign_in_devices`.
- Камера и модели MediaPipe/ONNX: остаются локальными браузерными ресурсами из `public/`; сервер получает только итог тренировки.
- Для PHP нужны версии 8.2 или новее и расширения `pdo_sqlite`, `sodium`, `mbstring`. Наличие всех расширений в подписке `daisar.kz` необходимо проверить именно на этом домене.

## Уже перенесено

- `/api/meta`, `/api/legal`, первичная настройка, регистрация, вход, выход, `/api/auth/me`, `/api/auth/config`, `/api/departments`.
- Редактирование своего профиля, видимости, шага онбординга; смена пароля, список сеансов и их отзыв, удаление своего аккаунта.
- Тесты, курсы, FAQ, НПА, дополнительные навыки, нормативы, результаты и готовность кандидата.
- История тренировок, ключи повторной отправки и защита от восстановления удалённой тренировки.
- Заметки, личный план, уведомления, счётчики, избранное, объявления, каталог пользователей, глобальный поиск, переписка, задачи, календарь, личные служебные заявки, награды, документы, сообщество, мероприятия, вакансии, инвентарь и учёт помещений.
- Панель руководителя: сотрудники, метрики, оценки и решения по заявкам. Встроенный справочный помощник без внешнего ИИ.

## До переключения сайта

Перенести и проверить ЭЦП, восстановление пароля и почту, профиль другого пользователя и выгрузку своих данных, кадровый раздел и аудит, физическую карточку и зачёты, внешние ИИ-функции и потоковые ответы, напоминания и резервные копии. Затем нужны миграции для старых версий SQLite-базы, полное сравнение API с Node.js на синтетических данных, защита файлов вне веб-корня, настройка SSL и откат с резервной копией.

`router.php` намеренно возвращает 503 для ещё не перенесённых API-маршрутов. `Auth::config` пока не заявляет возможности, которых нет в PHP-версии.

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
```

Тесты создают только новые временные базы с вымышленными пользователями. Исходный Node.js-набор запускается через `npm test`; для его демонстрационного сервера SMTP принудительно отключён, чтобы тесты не отправляли письма через настройки локального `.env`.

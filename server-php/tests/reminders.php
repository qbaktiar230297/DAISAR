<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/Reminders.php';

$db = new Database(sys_get_temp_dir() . '/daisar-php-reminders-' . bin2hex(random_bytes(8)) . '/test.db');
$db->run("INSERT INTO users (login, email, pass_hash, pass_salt, role, verified, created_at) VALUES ('person', 'person@example.invalid', 'unused', 'unused', 'employee', 1, '2026-01-01T00:00:00.000Z')");
$id = $db->lastId();
$tomorrow = date('Y-m-d', time() + 86400);
$db->run("INSERT INTO tasks (owner_id, creator_id, title, due, status, created_at) VALUES (?, ?, 'Тест', ?, 'new', '2026-01-01T00:00:00.000Z')", [$id, $id, $tomorrow]);
$reminders = new Reminders($db);
if ($reminders->run() !== 1 || $reminders->run() !== 0) throw new RuntimeException('Reminder deduplication failed');
if ((int)$db->one('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ?', [$id])['n'] !== 1) throw new RuntimeException('Notification missing or repeated');
echo "reminders smoke: OK\n";

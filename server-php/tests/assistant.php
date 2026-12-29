<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/Database.php';
require_once dirname(__DIR__) . '/Assistant.php';

$db = new Database(sys_get_temp_dir() . '/daisar-php-assistant-' . bin2hex(random_bytes(8)) . '/test.db');
$db->run("INSERT INTO users (login, email, pass_hash, pass_salt, role, full_name, verified, created_at) VALUES ('person', 'person@example.invalid', 'unused', 'unused', 'employee', 'Иван Петров', 1, '2026-01-01T00:00:00.000Z')");
$user = $db->one("SELECT * FROM users WHERE login = 'person'");
$assistant = new Assistant($db);
foreach (['привет', 'покажи мой прогресс', 'какие нормативы', 'как подать заявку', 'спасибо', 'непонятный вопрос'] as $question) {
    $answer = $assistant->answer($user, ['q' => $question]);
    if (!is_string($answer['text'] ?? null) || !is_array($answer['links'] ?? null)) throw new RuntimeException('Invalid answer: ' . $question);
}
try { $assistant->answer($user, ['q' => '']); throw new RuntimeException('Blank question accepted'); }
catch (DomainException $error) { if ($error->getCode() !== 400) throw $error; }
echo "assistant smoke: OK\n";

<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/Database.php';
require_once dirname(__DIR__) . '/Messages.php';

function check(bool $ok, string $name): void
{
    if (!$ok) throw new RuntimeException($name);
}

$db = new Database(sys_get_temp_dir() . '/daisar-php-messages-' . bin2hex(random_bytes(8)) . '/test.db');
foreach (['sender', 'recipient', 'other'] as $login) {
    $db->run("INSERT INTO users (login, email, pass_hash, pass_salt, role, created_at) VALUES (?, ?, 'unused', 'unused', 'candidate', '2026-01-01T00:00:00.000Z')", [$login, $login . '@example.invalid']);
}
$sender = $db->one("SELECT * FROM users WHERE login = 'sender'");
$recipient = $db->one("SELECT * FROM users WHERE login = 'recipient'");
$other = $db->one("SELECT * FROM users WHERE login = 'other'");
$messages = new Messages($db);
check($messages->send($sender, ['to' => $recipient['id'], 'body' => 'Тестовое сообщение'])['message']['mine'], 'Send message');
check($messages->threads($recipient)['threads'][0]['unread'] === 1, 'Unread thread');
check(count($messages->with($other, (int)$recipient['id'], 0)['messages']) === 0, 'Third party cannot read conversation');
check(count($messages->with($recipient, (int)$sender['id'], 0)['messages']) === 1, 'Recipient sees message');
check($messages->threads($recipient)['threads'][0]['unread'] === 0, 'Message marked read');
try {
    $messages->send($sender, ['to' => $sender['id'], 'body' => 'self']);
    throw new RuntimeException('Self-message accepted');
} catch (DomainException $error) {
    check($error->getCode() === 400, 'Self-message denied');
}
echo "messages isolation smoke: OK\n";

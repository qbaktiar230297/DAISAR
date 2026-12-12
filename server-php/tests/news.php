<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/Database.php';
require_once dirname(__DIR__) . '/News.php';

function check(bool $ok, string $message): void
{
    if (!$ok) throw new RuntimeException($message);
}

$db = new Database(sys_get_temp_dir() . '/daisar-php-news-' . bin2hex(random_bytes(8)) . '/test.db');
$created = '2026-01-01T00:00:00.000Z';
foreach ([['admin', 1], ['member', 0]] as [$login, $admin]) {
    $db->run("INSERT INTO users (login, email, pass_hash, pass_salt, role, department, verified, is_admin, created_at) VALUES (?, ?, 'unused', 'unused', 'employee', 'Отдел', 1, ?, ?)", [$login, $login . '@example.invalid', $admin, $created]);
}
$admin = $db->one("SELECT * FROM users WHERE login = 'admin'");
$member = $db->one("SELECT * FROM users WHERE login = 'member'");
$news = new News($db);
check(!$news->list($member, 30)['can_post'], 'Member cannot post');
try {
    $news->create($member, ['title' => 'Нельзя']);
    throw new RuntimeException('Unauthorized post accepted');
} catch (DomainException $error) {
    check($error->getCode() === 403, 'Post ACL');
}
$post = $news->create($admin, ['title' => 'Тестовое объявление', 'body' => 'Только демонстрация', 'department' => 'Отдел'])['item'];
check($post['id'] > 0 && $post['author']['id'] === (int)$admin['id'], 'Create announcement');
check(count($news->list($member, 30)['items']) === 1, 'Department visible');
check((int)$db->one('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ?', [(int)$member['id']])['n'] === 1, 'Recipient notified');
try {
    $news->delete($member, $post['id']);
    throw new RuntimeException('Unauthorized delete accepted');
} catch (DomainException $error) {
    check($error->getCode() === 404, 'Delete ACL');
}
$news->delete($admin, $post['id']);
check(count($news->list($member, 30)['items']) === 0, 'Announcement deleted');
echo "news parity smoke: OK\n";

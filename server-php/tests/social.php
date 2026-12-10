<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/Database.php';
require_once dirname(__DIR__) . '/Social.php';

function check(bool $ok, string $name): void
{
    if (!$ok) throw new RuntimeException($name);
}

$db = new Database(sys_get_temp_dir() . '/daisar-php-social-' . bin2hex(random_bytes(8)) . '/test.db');
foreach ([['author', 'candidate', 0], ['viewer', 'candidate', 0], ['veteran', 'veteran', 0], ['admin', 'employee', 1]] as [$login, $role, $isAdmin]) {
    $db->run("INSERT INTO users (login, email, pass_hash, pass_salt, role, is_admin, created_at) VALUES (?, ?, 'unused', 'unused', ?, ?, '2026-01-01T00:00:00.000Z')", [$login, $login . '@example.invalid', $role, $isAdmin]);
}
$author = $db->one("SELECT * FROM users WHERE login = 'author'");
$viewer = $db->one("SELECT * FROM users WHERE login = 'viewer'");
$veteran = $db->one("SELECT * FROM users WHERE login = 'veteran'");
$admin = $db->one("SELECT * FROM users WHERE login = 'admin'");
$social = new Social($db);
$post = $social->createPost($author, ['body' => 'Тестовая публикация'])['post'];
check(count($social->posts($viewer)['posts']) === 1, 'Post visible');
check($social->like($viewer, $post['id'])['likes'] === 1, 'Like');
$comment = $social->addComment($viewer, $post['id'], ['body' => 'Тестовый ответ'])['comment'];
check(count($social->comments($author, $post['id'])['comments']) === 1, 'Comment visible');
try {
    $social->deleteComment($author, $post['id'], $comment['id']);
    throw new RuntimeException('Foreign comment deleted');
} catch (DomainException $error) {
    check($error->getCode() === 404, 'Comment ownership');
}
check($social->deleteComment($admin, $post['id'], $comment['id'])['count'] === 0, 'Admin moderation');
$social->deletePost($author, $post['id']);
check(count($social->posts($viewer)['posts']) === 0, 'Post deleted');
try {
    $social->createEvent($author, ['title' => 'Встреча', 'date' => '2027-01-01']);
    throw new RuntimeException('Candidate created event');
} catch (DomainException $error) {
    check($error->getCode() === 403, 'Event ACL');
}
$event = $social->createEvent($veteran, ['title' => 'Встреча', 'date' => '2027-01-01'])['event'];
check($social->signup($viewer, $event['id'])['event']['joined'], 'Event signup');
$social->deleteEvent($veteran, $event['id']);
check(count($social->events($viewer)['events']) === 0, 'Event deleted');
check(count($social->info()['items']) > 0, 'Veteran info');
echo "social ACL smoke: OK\n";

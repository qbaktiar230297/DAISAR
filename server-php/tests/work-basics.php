<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/Database.php';
require_once dirname(__DIR__) . '/WorkBasics.php';

function check(bool $value, string $name): void
{
    if (!$value) throw new RuntimeException($name);
}

$db = new Database(sys_get_temp_dir() . '/daisar-php-work-' . bin2hex(random_bytes(8)) . '/test.db');
$db->run("INSERT INTO users (login, email, pass_hash, pass_salt, role, created_at) VALUES ('test', 'test@example.invalid', 'unused', 'unused', 'candidate', '2026-01-01T00:00:00.000Z')");
$user = $db->one('SELECT * FROM users WHERE id = ?', [$db->lastId()]);
$work = new WorkBasics($db);
$call = static fn(string $method, string $path, array $body = []): array => $work->handle($method, $path, $user, $body);

$note = $call('POST', '/api/notes', ['title' => 'Проверка', 'body' => 'Тестовый текст'])['note'];
check($note['title'] === 'Проверка', 'Create note');
check(count($call('GET', '/api/notes')['notes']) === 1, 'List notes');
check($call('PATCH', '/api/notes/' . $note['id'], ['color' => 'blue'])['note']['color'] === 'blue', 'Update note');
$call('DELETE', '/api/notes/' . $note['id']);
check(count($call('GET', '/api/notes')['notes']) === 0, 'Delete note');

$plan = $call('POST', '/api/plan', ['title' => 'Пройти курс', 'due' => '2026-12-31'])['item'];
check($plan['done'] === 0, 'Create plan');
check($call('PATCH', '/api/plan/' . $plan['id'], ['done' => true])['item']['done'] === 1, 'Update plan');
$call('DELETE', '/api/plan/' . $plan['id']);
check(count($call('GET', '/api/plan')['items']) === 0, 'Delete plan');

check($call('POST', '/api/bookmarks', ['kind' => 'course', 'ref' => 'basics'])['bookmarked'] === true, 'Bookmark course');
check($call('GET', '/api/bookmarks')['items'][0]['link'] === '#/prep/courses/basics', 'Bookmark link');
check($call('POST', '/api/bookmarks', ['kind' => 'course', 'ref' => 'basics'])['bookmarked'] === false, 'Unbookmark course');

$db->run("INSERT INTO notifications (user_id, text, created_at) VALUES (?, 'Тест', '2026-01-01T00:00:00.000Z')", [(int)$user['id']]);
check($call('GET', '/api/counters')['notifications'] === 1, 'Unread counter');
$call('POST', '/api/notifications/read', []);
check($call('GET', '/api/counters')['notifications'] === 0, 'Read notification');
$call('POST', '/api/notifications/clear', []);
check(count($call('GET', '/api/notifications')['items']) === 0, 'Clear notifications');
$request = $call('POST', '/api/requests', ['type' => 'certificate', 'text' => 'Тестовая заявка'])['request'];
check($request['title'] === 'Справка с места службы', 'Create request');
check(count($call('GET', '/api/requests')['requests']) === 1, 'List requests');
$call('DELETE', '/api/requests/' . $request['id']);
check(count($call('GET', '/api/requests')['requests']) === 0, 'Withdraw pending request');
require_once dirname(__DIR__) . '/Training.php';
$training = new Training($db);
$drill = $training->quizPractice('law');
check(count($drill['questions']) === 10 && $drill['questions'][0]['explanation'] !== '' && in_array($drill['questions'][0]['answer'], array_column($drill['questions'][0]['options'], 'i'), true), 'Practice questions');
check(count($training->quizPractice('all')['questions']) === 40 && !isset($training->quizQuestions('law')['questions'][0]['answer']), 'Mock exam set and hidden answers');
try {
    $training->quizPractice('nothing');
    throw new RuntimeException('Unknown practice accepted');
} catch (DomainException $error) {
    check($error->getCode() === 404, 'Unknown practice status');
}
echo "work basics parity smoke: OK\n";

<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/Database.php';
require_once dirname(__DIR__) . '/Tasks.php';

function check(bool $ok, string $name): void
{
    if (!$ok) throw new RuntimeException($name);
}

$db = new Database(sys_get_temp_dir() . '/daisar-php-tasks-' . bin2hex(random_bytes(8)) . '/test.db');
$db->run("INSERT INTO departments (name, created_at) VALUES ('Главное', '2026-01-01T00:00:00.000Z')");
$root = $db->lastId();
$db->run("INSERT INTO departments (name, parent_id, created_at) VALUES ('Дочернее', ?, '2026-01-01T00:00:00.000Z')", [$root]);
foreach ([['lead', 'leader', 'Главное', 1], ['member', 'employee', 'Дочернее', 1], ['outsider', 'employee', 'Другое', 1], ['pending', 'employee', 'Дочернее', 0]] as [$login, $role, $department, $verified]) {
    $db->run("INSERT INTO users (login, email, pass_hash, pass_salt, role, department, verified, created_at) VALUES (?, ?, 'unused', 'unused', ?, ?, ?, '2026-01-01T00:00:00.000Z')", [$login, $login . '@example.invalid', $role, $department, $verified]);
}
$lead = $db->one("SELECT * FROM users WHERE login = 'lead'");
$member = $db->one("SELECT * FROM users WHERE login = 'member'");
$outsider = $db->one("SELECT * FROM users WHERE login = 'outsider'");
$tasks = new Tasks($db);
try {
    $tasks->create($lead, ['title' => 'Чужая задача', 'owner_id' => $outsider['id']]);
    throw new RuntimeException('Cross-department assignment accepted');
} catch (DomainException $error) {
    check($error->getCode() === 403, 'Department boundary');
}
$created = $tasks->create($lead, ['title' => 'Проверить отчёт', 'owner_id' => $member['id'], 'due' => '2026-12-20'])['task'];
check($created['assigned'] && $created['owner']['id'] === (int)$member['id'], 'Leader assignment');
check(count($tasks->list($member)['mine']) === 1, 'Assigned task visible');
check(count($tasks->list($outsider)['mine']) === 0, 'Task not visible to outsider');
check(count($tasks->calendar($member, '2026-12')['items']) === 1, 'Assigned task in calendar');
try {
    $tasks->delete($member, $created['id']);
    throw new RuntimeException('Assignee deleted assignment');
} catch (DomainException $error) {
    check($error->getCode() === 404, 'Creator only delete');
}
check($tasks->update($member, $created['id'], ['status' => 'done'])['task']['status'] === 'done', 'Assignee completion');
$tasks->delete($lead, $created['id']);
check(count($tasks->list($member)['mine']) === 0, 'Creator deleted task');
echo "tasks ACL smoke: OK\n";

<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/Database.php';
require_once dirname(__DIR__) . '/Department.php';

function check(bool $ok, string $name): void { if (!$ok) throw new RuntimeException($name); }

$db = new Database(sys_get_temp_dir() . '/daisar-php-dept-' . bin2hex(random_bytes(8)) . '/test.db');
$db->run("INSERT INTO departments (name, staff_plan, created_at) VALUES ('Главное', 10, '2026-01-01T00:00:00.000Z')");
$root = $db->lastId();
$db->run("INSERT INTO departments (name, parent_id, staff_plan, created_at) VALUES ('Отдел', ?, 5, '2026-01-01T00:00:00.000Z')", [$root]);
foreach ([['lead', 'leader', 'Главное', 1], ['worker', 'employee', 'Отдел', 1], ['outsider', 'employee', 'Чужое', 1], ['pending', 'employee', 'Отдел', 0]] as [$login, $role, $dep, $verified]) {
    $db->run("INSERT INTO users (login, email, pass_hash, pass_salt, role, department, verified, created_at) VALUES (?, ?, 'unused', 'unused', ?, ?, ?, '2026-01-01T00:00:00.000Z')", [$login, $login . '@example.invalid', $role, $dep, $verified]);
}
$lead = $db->one("SELECT * FROM users WHERE login = 'lead'");
$worker = $db->one("SELECT * FROM users WHERE login = 'worker'");
$outsider = $db->one("SELECT * FROM users WHERE login = 'outsider'");
$dept = new Department($db);
$initial = $dept->dashboard($lead, 'month');
check(count($initial['members']) === 1, 'Only verified subordinate in dashboard');
check($initial['metrics']['staff_actual']['value'] === 1, 'Automatic staff count');
check($initial['metrics']['staff_plan']['value'] === 10, 'Staff plan');
try { $dept->dashboard($worker, 'month'); throw new RuntimeException('Employee saw dashboard'); }
catch (DomainException $error) { check($error->getCode() === 403, 'Leader gate'); }
$metrics = $dept->updateMetrics($lead, ['period' => 'month', 'values' => ['solve_rate' => ['value' => 72, 'delta' => 3]]]);
check($metrics['metrics']['solve_rate']['value'] === 72.0, 'Metric saved');
try { $dept->evaluate($lead, ['user_id' => $outsider['id'], 'score' => 88]); throw new RuntimeException('Outsider evaluated'); }
catch (DomainException $error) { check($error->getCode() === 403, 'Evaluation ACL'); }
$dept->evaluate($lead, ['user_id' => $worker['id'], 'score' => 88, 'note' => 'Хорошо']);
check((int)$db->one('SELECT interview_score FROM users WHERE id = ?', [$worker['id']])['interview_score'] === 88, 'Evaluation saved');
$db->run("INSERT INTO requests (user_id, type, text, status, created_at) VALUES (?, 'leave', 'Отпуск', 'pending', '2026-01-01T00:00:00.000Z')", [$worker['id']]);
$requestId = $db->lastId();
check(count($dept->dashboard($lead, 'month')['requests']) === 1, 'Subordinate request visible');
$dept->decideRequest($lead, $requestId, ['status' => 'approved', 'comment' => 'Согласовано']);
check($db->one('SELECT status FROM requests WHERE id = ?', [$requestId])['status'] === 'approved', 'Decision saved');
try { $dept->decideRequest($lead, $requestId, ['status' => 'rejected']); throw new RuntimeException('Decision repeated'); }
catch (DomainException $error) { check($error->getCode() === 400, 'No repeated decision'); }
echo "department ACL smoke: OK\n";

<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/Database.php';
require_once dirname(__DIR__) . '/Fitcard.php';

function check(bool $ok, string $name): void { if (!$ok) throw new RuntimeException($name); }

$db = new Database(sys_get_temp_dir() . '/daisar-php-fitcard-' . bin2hex(random_bytes(8)) . '/test.db');
$db->run("INSERT INTO departments (name, created_at) VALUES ('Отдел', '2026-01-01T00:00:00.000Z')");
foreach ([['worker', 'employee', 0], ['leader', 'leader', 0], ['outsider', 'employee', 0], ['hr', 'employee', 1]] as [$login, $role, $admin]) {
    $department = $login === 'outsider' ? 'Чужое' : 'Отдел';
    $db->run("INSERT INTO users (login, email, pass_hash, pass_salt, role, department, is_admin, verified, created_at) VALUES (?, ?, 'unused', 'unused', ?, ?, ?, 1, '2026-01-01T00:00:00.000Z')", [$login, $login . '@example.invalid', $role, $department, $admin]);
}
$worker = $db->one("SELECT * FROM users WHERE login = 'worker'");
$leader = $db->one("SELECT * FROM users WHERE login = 'leader'");
$outsider = $db->one("SELECT * FROM users WHERE login = 'outsider'");
$hr = $db->one("SELECT * FROM users WHERE login = 'hr'");
$card = new Fitcard($db);
check($card->card($worker, null)['card']['valid_count'] === 0, 'Empty card');
check(!$card->canReview($outsider, $worker), 'Outsider cannot review');
$db->run('INSERT INTO workouts (user_id, exercise, mode, reps, duration_sec, created_at) VALUES (?, ?, ?, ?, ?, ?)', [$worker['id'], 'pushups', 'strict', 30, 60, gmdate('Y-m-d\TH:i:s.000\Z')]);
$wid = $db->lastId();
$record = $card->record($worker, ['workout_id' => $wid, 'credit' => true]);
check($record['status'] === 'pending', 'Strict workout pending');
check(count($card->credits($leader)['pending']) === 1, 'Leader sees credit');
try { $card->decide($outsider, $record['id'], ['status' => 'accepted']); throw new RuntimeException('Outsider reviewed'); }
catch (DomainException $error) { check($error->getCode() === 403, 'Credit ACL'); }
$card->decide($leader, $record['id'], ['status' => 'accepted']);
check($card->card($worker, null)['card']['valid_count'] === 1, 'Accepted credit in card');
try { $card->record($worker, ['workout_id' => $wid]); throw new RuntimeException('Duplicate workout'); }
catch (DomainException $error) { check($error->getCode() === 409, 'Duplicate protection'); }
$db->run("INSERT INTO files (user_id, kind, name, mime, size, path, created_at) VALUES (?, 'target_photo', 'demo.jpg', 'image/jpeg', 10, 'demo.jpg', ?)", [$worker['id'], gmdate('Y-m-d\TH:i:s.000\Z')]);
$photo = $db->lastId();
$shooting = $card->shooting($worker, ['file_id' => $photo, 'center' => ['x' => .5, 'y' => .5], 'radius' => .2, 'shots' => [['x' => .5, 'y' => .5], ['x' => .6, 'y' => .5], ['x' => .7, 'y' => .5]], 'credit' => true]);
check($shooting['total'] >= 10 && $shooting['total'] <= 30, 'Server scored target');
check(count($card->credits($hr)['pending']) === 1, 'HR sees target');
$card->decide($hr, $shooting['id'], ['status' => 'rejected', 'note' => 'Проверка']);
check($db->one('SELECT status FROM results WHERE id = ?', [$shooting['id']])['status'] === 'rejected', 'Rejection saved');
echo "fitcard and credits smoke: OK\n";

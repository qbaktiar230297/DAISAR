<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/Database.php';
require_once dirname(__DIR__) . '/Admin.php';

function check(bool $ok, string $name): void { if (!$ok) throw new RuntimeException($name); }

$db = new Database(sys_get_temp_dir() . '/daisar-php-admin-' . bin2hex(random_bytes(8)) . '/test.db');
$db->run("INSERT INTO users (login, email, pass_hash, pass_salt, role, is_admin, verified, created_at) VALUES ('hr', 'hr@example.invalid', 'unused', 'unused', 'employee', 1, 1, '2026-01-01T00:00:00.000Z')");
$db->run("INSERT INTO users (login, email, pass_hash, pass_salt, role, pending_role, department, verified, created_at) VALUES ('person', 'person@example.invalid', 'unused', 'unused', 'candidate', 'employee', 'Отдел', 1, '2026-01-01T00:00:00.000Z')");
$hr = $db->one("SELECT * FROM users WHERE login = 'hr'");
$person = $db->one("SELECT * FROM users WHERE login = 'person'");
$admin = new Admin($db);
try { $admin->pending($person); throw new RuntimeException('HR gate failed'); }
catch (DomainException $error) { check($error->getCode() === 403, 'HR gate'); }
$dep = $admin->createDepartment($hr, ['name' => 'Отдел', 'staff_plan' => 12])['item'];
check($dep['name'] === 'Отдел', 'Department created');
check(count($admin->pending($hr)['items']) === 1, 'Pending request visible');
$admin->verify($hr, (int)$person['id'], ['approve' => true]);
$fresh = $db->one('SELECT * FROM users WHERE id = ?', [$person['id']]);
check($fresh['role'] === 'employee' && $fresh['verified'] == 1, 'Verification applied');
$admin->blockUser($hr, (int)$person['id'], ['blocked' => true, 'reason' => 'Тест']);
check($db->one('SELECT blocked FROM users WHERE id = ?', [$person['id']])['blocked'] == 1, 'Blocked');
$admin->blockUser($hr, (int)$person['id'], ['blocked' => false]);
$admin->changeRole($hr, (int)$person['id'], ['role' => 'leader']);
check($db->one('SELECT role FROM users WHERE id = ?', [$person['id']])['role'] === 'leader', 'Role changed');
$updated = $admin->updateDepartment($hr, $dep['id'], ['name' => 'Новый отдел']);
check($updated['item']['name'] === 'Новый отдел' && $db->one('SELECT department FROM users WHERE id = ?', [$person['id']])['department'] === 'Новый отдел', 'Rename cascades');
try { $admin->deleteDepartment($hr, $dep['id']); throw new RuntimeException('Occupied department deleted'); }
catch (DomainException $error) { check($error->getCode() === 409, 'Occupied department protected'); }
check(count($admin->auditLog($hr, ['q' => 'отдел'])['items']) > 0, 'Audit search');
$norms = $admin->norms($hr);
check(count($norms['exercises']) > 0, 'Norms visible');
$admin->updateNorms($hr, ['norms' => ['pushups' => ['best' => 60, 'worst' => 0]]]);
check((new Skills($db))->norm('pushups')['best'] == 60, 'Norm persisted');
$admin->resetNorms($hr);
check((new Skills($db))->norm('pushups')['best'] == 50, 'Norm reset');
echo "admin ACL smoke: OK\n";

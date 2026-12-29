<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/Database.php';
require_once dirname(__DIR__) . '/DepartmentReadiness.php';

$db = new Database(sys_get_temp_dir() . '/daisar-php-readiness-' . bin2hex(random_bytes(8)) . '/test.db');
$db->run("INSERT INTO departments (name, created_at) VALUES ('Отдел', '2026-01-01T00:00:00.000Z')");
foreach ([['lead', 'leader', 'Отдел'], ['member', 'employee', 'Отдел'], ['outsider', 'employee', 'Другое']] as [$login, $role, $department]) {
    $db->run("INSERT INTO users (login, email, pass_hash, pass_salt, role, department, verified, created_at) VALUES (?, ?, 'unused', 'unused', ?, ?, 1, '2026-01-01T00:00:00.000Z')", [$login, $login . '@example.invalid', $role, $department]);
}
$lead = $db->one("SELECT * FROM users WHERE login = 'lead'");
$member = $db->one("SELECT * FROM users WHERE login = 'member'");
$outsider = $db->one("SELECT * FROM users WHERE login = 'outsider'");
$readiness = new DepartmentReadiness($db);
$board = $readiness->dashboard($lead);
if ($board['totals']['people'] !== 1 || $board['totals']['ready'] !== 0 || $board['totals']['norms_missing'] !== 5) throw new RuntimeException('Empty readiness totals');
try { $readiness->dashboard($member); throw new RuntimeException('Employee saw readiness'); }
catch (DomainException $error) { if ($error->getCode() !== 403) throw $error; }
try { $readiness->remind($lead, ['user_id' => $outsider['id']]); throw new RuntimeException('Outsider reminded'); }
catch (DomainException $error) { if ($error->getCode() !== 403) throw $error; }
if (!$readiness->remind($lead, ['user_id' => $member['id']])['sent']) throw new RuntimeException('Reminder not sent');
if ($readiness->remind($lead, ['user_id' => $member['id']])['sent']) throw new RuntimeException('Reminder duplicated');
echo "department readiness smoke: OK\n";

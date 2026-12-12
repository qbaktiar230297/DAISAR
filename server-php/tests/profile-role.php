<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/Database.php';
require_once dirname(__DIR__) . '/Profile.php';

$db = new Database(sys_get_temp_dir() . '/daisar-php-role-' . bin2hex(random_bytes(8)) . '/test.db');
$db->run("INSERT INTO users (login, email, pass_hash, pass_salt, role, verified, created_at) VALUES ('person', 'person@example.invalid', 'unused', 'unused', 'candidate', 1, '2026-01-01T00:00:00.000Z')");
$user = $db->one("SELECT * FROM users WHERE login = 'person'");
$profile = new Profile($db, new Auth($db));
$response = $profile->role($user, ['role' => 'employee', 'comment' => 'Тест']);
if ($response['user']['pending_role'] !== 'employee') throw new RuntimeException('Staff role should await approval');
$fresh = $db->one('SELECT * FROM users WHERE id = ?', [$user['id']]);
$profile->role($fresh, ['cancel' => true]);
if ($db->one('SELECT pending_role FROM users WHERE id = ?', [$user['id']])['pending_role'] !== null) throw new RuntimeException('Withdraw failed');
$profile->role($user, ['role' => 'veteran']);
if ($db->one('SELECT role FROM users WHERE id = ?', [$user['id']])['role'] !== 'veteran') throw new RuntimeException('Direct role change failed');
$export = $profile->export($user);
if (isset($export['user']['pass_hash'], $export['user']['pass_salt']) || !isset($export['awards'], $export['messages'])) throw new RuntimeException('Unsafe export');
echo "profile role smoke: OK\n";

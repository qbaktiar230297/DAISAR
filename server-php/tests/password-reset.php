<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/Database.php';
require_once dirname(__DIR__) . '/Auth.php';

$db = new Database(sys_get_temp_dir() . '/daisar-php-reset-' . bin2hex(random_bytes(8)) . '/test.db');
$password = Auth::hashPassword('Oldpass123');
$db->run("INSERT INTO users (login, email, pass_hash, pass_salt, role, verified, created_at) VALUES ('owner', 'owner@example.invalid', ?, ?, 'candidate', 1, '2026-01-01T00:00:00.000Z')", [$password['hash'], $password['salt']]);
$auth = new Auth($db);
putenv('ARLAN_DEMO_RESET=1');
$unknown = $auth->forgot(['login' => 'nobody']);
if (isset($unknown['demo_code'])) throw new RuntimeException('Unknown account leaked code');
$result = $auth->forgot(['login' => 'owner']);
$code = $result['demo_code'] ?? null;
if (!is_string($code) || strlen($code) !== 6) throw new RuntimeException('Demo code absent');
try { $auth->reset(['login' => 'owner', 'code' => '0000000', 'password' => 'Newpass123']); throw new RuntimeException('Wrong code accepted'); }
catch (DomainException $error) { if ($error->getCode() !== 400) throw $error; }
$auth->reset(['login' => 'owner', 'code' => $code, 'password' => 'Newpass123']);
$owner = $db->one("SELECT * FROM users WHERE login = 'owner'");
if (!Auth::verifyPassword('Newpass123', $owner['pass_salt'], $owner['pass_hash'])) throw new RuntimeException('Password unchanged');
try { $auth->reset(['login' => 'owner', 'code' => $code, 'password' => 'Another123']); throw new RuntimeException('Code reused'); }
catch (DomainException $error) { if ($error->getCode() !== 400) throw $error; }
putenv('ARLAN_DEMO_RESET');
if (isset($auth->forgot(['login' => 'owner'])['demo_code'])) throw new RuntimeException('Code leaked outside demo');
echo "password reset smoke: OK\n";

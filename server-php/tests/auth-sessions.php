<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/Auth.php';

function check(bool $ok, string $message): void
{
    if (!$ok) throw new RuntimeException($message);
}

// Fixed vector produced by Node.js crypto.scryptSync with its default parameters.
check(Auth::verifyPassword('OldPass123', '0123456789abcdef0123456789abcdef', '4df7abe9d951006cec1bb435bb8430f255dd10c1b9ecbc6001b746013ff3591bd6c76657e61793bc5fd132247eea345916a590831eb219fde0bd059a5df3eae3'), 'Node.js password hash compatibility');

$db = new Database(sys_get_temp_dir() . '/daisar-php-auth-' . bin2hex(random_bytes(8)) . '/test.db');
$old = Auth::hashPassword('OldPass123');
$db->run("INSERT INTO users (login, email, pass_hash, pass_salt, role, created_at) VALUES ('test', 'test@example.invalid', ?, ?, 'candidate', '2026-01-01T00:00:00.000Z')", [$old['hash'], $old['salt']]);
$id = $db->lastId();
$user = $db->one('SELECT * FROM users WHERE id = ?', [$id]);
$token = str_repeat('a', 64);
$_COOKIE['arlan_sid'] = $token;
$current = hash('sha256', $token);
$other = hash('sha256', str_repeat('b', 64));
$db->run("INSERT INTO sessions (token_hash, user_id, expires_at, created_at, ua, ip, last_seen) VALUES (?, ?, ?, '2026-01-01T00:00:00.000Z', 'Chrome/100 Windows', '127.0.0.1', '2026-01-01T00:00:00.000Z')", [$current, $id, time() * 1000 + 3600000]);
$db->run("INSERT INTO sessions (token_hash, user_id, expires_at, created_at, ua, ip, last_seen) VALUES (?, ?, ?, '2026-01-01T00:00:00.000Z', 'Firefox/100 Android', '127.0.0.2', '2026-01-01T00:00:00.000Z')", [$other, $id, time() * 1000 + 3600000]);
$auth = new Auth($db);
$sessions = $auth->sessions($user)['items'];
check(count($sessions) === 2 && count(array_filter($sessions, static fn(array $row): bool => $row['current'])) === 1, 'List sessions');
check($auth->revokeSession($user, ['id' => substr($other, 0, 16)])['ok'], 'Revoke other session');
check(count($auth->sessions($user)['items']) === 1, 'Other session removed');
$auth->changePassword($user, ['current' => 'OldPass123', 'next' => 'NewPass123']);
$updated = $db->one('SELECT * FROM users WHERE id = ?', [$id]);
check(Auth::verifyPassword('NewPass123', $updated['pass_salt'], $updated['pass_hash']), 'Password changed');
check(count($auth->sessions($user)['items']) === 1, 'Current session retained');
echo "auth session parity smoke: OK\n";

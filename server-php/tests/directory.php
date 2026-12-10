<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/Database.php';
require_once dirname(__DIR__) . '/Directory.php';

function check(bool $ok, string $name): void
{
    if (!$ok) throw new RuntimeException($name);
}

$db = new Database(sys_get_temp_dir() . '/daisar-php-directory-' . bin2hex(random_bytes(8)) . '/test.db');
foreach ([['viewer', 'Отдел', '{}'], ['hidden', 'Секретный отдел', '{"service":false}']] as [$login, $department, $visibility]) {
    $db->run("INSERT INTO users (login, email, pass_hash, pass_salt, role, full_name, department, position, visibility, created_at) VALUES (?, ?, 'unused', 'unused', 'employee', ?, ?, 'Инженер', ?, '2026-01-01T00:00:00.000Z')", [$login, $login . '@example.invalid', $login, $department, $visibility]);
}
$viewer = $db->one("SELECT * FROM users WHERE login = 'viewer'");
$directory = new UserDirectory($db);
check(count($directory->users($viewer, '', '')['users']) === 2, 'List users');
check(count($directory->users($viewer, 'Секретный отдел', '')['users']) === 0, 'Hidden service excluded from search');
check($directory->users($viewer, 'hidden', '')['users'][0]['department'] === '', 'Hidden service excluded from card');
check(count($directory->search($viewer, 'Инженер')['people']) === 1, 'Visible service searchable');
check(count($directory->search($viewer, 'xx')['people']) === 0, 'Unmatched search');
echo "directory privacy smoke: OK\n";

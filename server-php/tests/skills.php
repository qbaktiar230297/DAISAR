<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/Database.php';
require_once dirname(__DIR__) . '/Skills.php';

function check(bool $ok, string $name): void
{
    if (!$ok) throw new RuntimeException($name);
}

$db = new Database(sys_get_temp_dir() . '/daisar-php-skills-' . bin2hex(random_bytes(8)) . '/test.db');
foreach ([['viewer', '{}'], ['hidden', '{"skills":false}']] as [$login, $visibility]) {
    $db->run("INSERT INTO users (login, email, pass_hash, pass_salt, role, full_name, visibility, created_at) VALUES (?, ?, 'unused', 'unused', 'candidate', ?, ?, '2026-01-01T00:00:00.000Z')", [$login, $login . '@example.invalid', $login, $visibility]);
}
$viewer = $db->one("SELECT * FROM users WHERE login = 'viewer'");
$hidden = $db->one("SELECT * FROM users WHERE login = 'hidden'");
$skills = new Skills($db);
check($skills->getSkills($viewer, (int)$hidden['id'])['hidden'], 'Private skills hidden');
check($skills->getSkills($viewer, null)['skills']['sport']['pct'] === 0, 'Empty skills');
$saved = $skills->saveResult($viewer, ['exercise' => 'pullups', 'value' => 15]);
check($saved['result']['pct'] === 100 && $saved['result']['grade'] === 'Отлично', 'Result score');
check($skills->getSkills($viewer, null)['skills']['sport']['passed'] === 1, 'Skills aggregate');
check(count($skills->results($viewer, 'pullups')['history']) === 1, 'Result history');
check($skills->readiness($viewer)['readiness']['pct'] >= 0, 'Readiness');
$resultId = $db->one('SELECT id FROM results WHERE user_id = ?', [(int)$viewer['id']])['id'];
$skills->deleteResult($viewer, (int)$resultId);
check(count($skills->results($viewer, 'pullups')['history']) === 0, 'Delete result');
echo "skills parity smoke: OK\n";

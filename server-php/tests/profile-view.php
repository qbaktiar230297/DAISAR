<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/Database.php';
require_once dirname(__DIR__) . '/ProfileView.php';

$db = new Database(sys_get_temp_dir() . '/daisar-php-profile-view-' . bin2hex(random_bytes(8)) . '/test.db');
$db->run("INSERT INTO users (login, email, pass_hash, pass_salt, role, full_name, profile, visibility, verified, created_at) VALUES ('owner', 'owner@example.invalid', 'unused', 'unused', 'employee', 'Иван Петров', ?, ?, 1, '2026-01-01T00:00:00.000Z')", [json_encode(['bio' => 'Тест', 'med_notes' => 'Тайна', 'education' => 'Академия']), json_encode(['education' => false, 'medical' => false, 'skills' => false, 'awards' => false])]);
$db->run("INSERT INTO users (login, email, pass_hash, pass_salt, role, verified, created_at) VALUES ('viewer', 'viewer@example.invalid', 'unused', 'unused', 'candidate', 1, '2026-01-01T00:00:00.000Z')");
$owner = $db->one("SELECT * FROM users WHERE login = 'owner'");
$viewer = $db->one("SELECT * FROM users WHERE login = 'viewer'");
$profiles = new ProfileView($db, sys_get_temp_dir());
$private = $profiles->get($viewer, (int)$owner['id'], false);
if (isset($private['user']['profile']['med_notes']) || isset($private['user']['profile']['education']) || $private['skills'] !== null || $private['awards']['visible']) throw new RuntimeException('Private profile leaked');
$self = $profiles->get($owner, (int)$owner['id'], false);
if (($self['user']['profile']['med_notes'] ?? null) !== 'Тайна' || !isset($self['completeness'])) throw new RuntimeException('Owner profile incomplete');
$preview = $profiles->get($owner, (int)$owner['id'], true);
if ($preview['user']['is_me'] || isset($preview['user']['profile']['med_notes'])) throw new RuntimeException('Public preview leaked');
echo "profile privacy smoke: OK\n";

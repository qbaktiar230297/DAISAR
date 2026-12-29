<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/Database.php';
require_once dirname(__DIR__) . '/Vision.php';

function check(bool $ok, string $name): void
{
    if (!$ok) throw new RuntimeException($name);
}

$db = new Database(sys_get_temp_dir() . '/daisar-php-vision-' . bin2hex(random_bytes(8)) . '/test.db');
foreach (['owner', 'other'] as $login) $db->run("INSERT INTO users (login, email, pass_hash, pass_salt, role, created_at) VALUES (?, ?, 'unused', 'unused', 'candidate', '2026-01-01T00:00:00.000Z')", [$login, $login . '@example.invalid']);
$owner = $db->one("SELECT * FROM users WHERE login = 'owner'");
$other = $db->one("SELECT * FROM users WHERE login = 'other'");
$vision = new Vision($db);
$id = $vision->addEquipment($owner, ['code' => 'QR-001', 'title' => 'Тестовая камера'])['id'];
check(count($vision->inventory($owner, null)['items']) === 1, 'Inventory owner');
check(count($vision->inventory($other, null)['items']) === 0, 'Inventory isolation');
try {
    $vision->operation($other, $id, ['action' => 'issue', 'holder' => 'Тест']);
    throw new RuntimeException('Foreign operation accepted');
} catch (DomainException $error) {
    check($error->getCode() === 404, 'Equipment ownership');
}
$vision->operation($owner, $id, ['action' => 'issue', 'holder' => 'Тестовый сотрудник']);
check(count($vision->inventory($owner, 'QR-001')['events']) === 1, 'Issue recorded');
$vision->operation($owner, $id, ['action' => 'return']);
check($vision->inventory($owner, 'QR-001')['item']['holder'] === null, 'Return recorded');
$vision->recordOccupancy($owner, ['room' => 'Зал', 'count' => 4, 'reached_limit' => false]);
check(count($vision->occupancy($owner)['items']) === 1 && count($vision->occupancy($other)['items']) === 0, 'Occupancy isolation');
echo "vision inventory smoke: OK\n";

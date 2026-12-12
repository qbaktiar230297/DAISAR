<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/Database.php';
require_once dirname(__DIR__) . '/SchemaMigration.php';

$dir = sys_get_temp_dir() . '/daisar-php-migration-' . bin2hex(random_bytes(8));
$source = $dir . '/source.db'; $destination = $dir . '/migrated.db';
$db = new Database($source);
$db->run("INSERT INTO users (login, email, pass_hash, pass_salt, role, verified, created_at) VALUES ('person', 'person@example.invalid', 'unused', 'unused', 'candidate', 1, '2026-01-01T00:00:00.000Z')");
$db = null;
$legacy = new PDO('sqlite:' . $source, null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
$legacy->exec('ALTER TABLE users DROP COLUMN pending_role');
$legacy->exec('ALTER TABLE results DROP COLUMN status');
$legacy->exec('ALTER TABLE workouts DROP COLUMN origin');
$legacy = null;
$sourceHash = hash_file('sha256', $source);
SchemaMigration::migrateToNewFile($source, $destination);
if (hash_file('sha256', $source) !== $sourceHash) throw new RuntimeException('Source database changed');
$copy = new PDO('sqlite:' . $destination, null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
if ($copy->query('SELECT COUNT(*) FROM users')->fetchColumn() != 1 || $copy->query('PRAGMA integrity_check')->fetchColumn() !== 'ok') throw new RuntimeException('Migration copy lost data');
foreach (['users' => 'pending_role', 'results' => 'status', 'workouts' => 'origin'] as $table => $column) {
    if (!in_array($column, array_column($copy->query('PRAGMA table_info(' . $table . ')')->fetchAll(PDO::FETCH_ASSOC), 'name'), true)) throw new RuntimeException('Legacy column not restored: ' . $table . '.' . $column);
}
$copy = null;
try { SchemaMigration::migrateToNewFile($source, $destination); throw new RuntimeException('Existing copy overwritten'); }
catch (DomainException $error) { if ($error->getCode() !== 409) throw $error; }
echo "schema migration copy smoke: OK\n";

<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/Database.php';
require_once dirname(__DIR__) . '/Backup.php';

$base = sys_get_temp_dir() . '/daisar-php-backup-' . bin2hex(random_bytes(8));
$data = $base . '/data'; $backups = $base . '/backups'; $public = $base . '/public';
mkdir($public, 0700, true);
$db = new Database($data . '/arlan.db');
$db->run("INSERT INTO users (login, email, pass_hash, pass_salt, role, verified, created_at) VALUES ('person', 'person@example.invalid', 'unused', 'unused', 'candidate', 1, '2026-01-01T00:00:00.000Z')");
$id = $db->lastId();
mkdir($data . '/uploads', 0700);
file_put_contents($data . '/uploads/photo.jpg', 'synthetic-photo');
$db->run("INSERT INTO files (user_id, kind, name, mime, size, path, created_at) VALUES (?, 'avatar', 'photo.jpg', 'image/jpeg', 15, 'photo.jpg', '2026-01-01T00:00:00.000Z')", [$id]);
$backup = new Backup($data, $backups, $public);
$snapshot = $backup->create();
if ($backup->verify($snapshot)['files'] !== 1) throw new RuntimeException('Backup verification failed');
$restored = $backup->restoreToNewDirectory($snapshot, $base . '/restored');
if (!is_file($restored . '/uploads/photo.jpg')) throw new RuntimeException('Upload not restored');
try { $backup->restoreToNewDirectory($snapshot, $restored); throw new RuntimeException('Existing directory overwritten'); }
catch (DomainException $error) { if ($error->getCode() !== 409) throw $error; }
echo "backup integrity smoke: OK\n";

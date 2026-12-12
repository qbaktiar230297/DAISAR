<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once __DIR__ . '/Backup.php';
$dataDir = getenv('ARLAN_DATA') ?: dirname(__DIR__) . '/data';
$backupDir = getenv('BACKUP_DIR') ?: dirname(__DIR__) . '/backups';
$backup = new Backup($dataDir, $backupDir, dirname(__DIR__) . '/public');
$command = $argv[1] ?? 'create';
if ($command === 'create') echo $backup->create() . "\n";
elseif ($command === 'verify' && isset($argv[2])) echo json_encode($backup->verify($argv[2]), JSON_UNESCAPED_UNICODE) . "\n";
else { fwrite(STDERR, "Usage: php run-backup.php [create|verify PATH]\n"); exit(2); }

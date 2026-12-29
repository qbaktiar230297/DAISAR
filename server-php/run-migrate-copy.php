<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once __DIR__ . '/SchemaMigration.php';
if (count($argv) !== 3) { fwrite(STDERR, "Usage: php run-migrate-copy.php SOURCE_DB NEW_DB\n"); exit(2); }
echo SchemaMigration::migrateToNewFile($argv[1], $argv[2]) . "\n";

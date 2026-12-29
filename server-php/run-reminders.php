<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once __DIR__ . '/Reminders.php';
$dataDir = getenv('ARLAN_DATA') ?: dirname(__DIR__) . '/data';
$db = new Database($dataDir . '/arlan.db');
echo (new Reminders($db))->run() . " reminders sent\n";

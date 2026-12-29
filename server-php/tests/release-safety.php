<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/Database.php';

$public = realpath(dirname(__DIR__, 2) . '/public');
if ($public === false) throw new RuntimeException('Public directory missing');
$unsafeDatabase = $public . '/release-safety.db';
try {
    new Database($unsafeDatabase);
    throw new RuntimeException('Public database path was accepted');
} catch (RuntimeException $error) {
    if (!str_contains($error->getMessage(), 'вне публичной папки')) throw $error;
}
if (file_exists($unsafeDatabase)) throw new RuntimeException('Public database file was created');

$process = proc_open([PHP_BINARY, dirname(__DIR__) . '/check-host.php'], [
    ['pipe', 'r'], ['pipe', 'w'], ['pipe', 'w'],
], $pipes, null, array_merge(getenv(), ['ARLAN_DATA' => $public]));
if (!is_resource($process)) throw new RuntimeException('Preflight did not start');
fclose($pipes[0]);
$output = stream_get_contents($pipes[1]);
fclose($pipes[1]);
fclose($pipes[2]);
if (proc_close($process) !== 1 || !str_contains($output, 'FAIL Private data outside public')) {
    throw new RuntimeException('Preflight accepted a public data directory');
}

echo "PHP release path safety: OK\n";

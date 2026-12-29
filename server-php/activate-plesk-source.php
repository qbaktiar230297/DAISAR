<?php
declare(strict_types=1);

// Run from Plesk Scheduler with PHP 8.2. This does not switch the domain.
if (PHP_SAPI !== 'cli') exit(1);
$source = dirname(__DIR__);
$home = dirname($source);
if (basename($source) !== 'daisar-php-source') {
    throw new RuntimeException('Run from the DAISAR source directory on PS.kz.');
}

$modelDirectory = '/public/vendor/vision-models/';
$release = $home . '/daisar-release-46342ab';
$models = [
    'rtmw-x.onnx' => 'b2dd00cce207d3c1503e35cc77a82ecd7092dcbdfe4a3c692ec4cdc3cf40c804',
    'rf-detr-large-2026.onnx' => 'a6ed7ddbec25bf448f72fe545b32c3c133ad6972fc4c106156b58522ffa83a9a',
];
foreach ($models as $name => $sha) {
    $from = $release . $modelDirectory . $name;
    $to = $source . $modelDirectory . $name;
    if (!is_file($from) || !hash_equals($sha, (string)hash_file('sha256', $from))) {
        throw new RuntimeException("Invalid release model: $name");
    }
    $temp = tempnam(dirname($to), '.model-');
    if ($temp === false || !copy($from, $temp) || !hash_equals($sha, (string)hash_file('sha256', $temp))
        || !chmod($temp, 0644) || !rename($temp, $to)) {
        throw new RuntimeException("Cannot install model: $name");
    }
    echo "Verified and installed: $name\n";
}

$data = $home . '/daisar-production-data';
if (is_link($data) || (!is_dir($data) && !mkdir($data, 0700))) {
    throw new RuntimeException('Cannot provision private production data directory.');
}

$index = <<<'PHP'
<?php
declare(strict_types=1);

$site = strtolower((string) ($_SERVER['SERVER_NAME'] ?? ''));
if (in_array($site, ['daisar.kz', 'www.daisar.kz'], true)) {
    putenv('ARLAN_DATA=' . dirname(__DIR__, 2) . '/daisar-production-data');
}
require dirname(__DIR__) . '/server-php/router.php';
PHP;

$public = $source . '/public';
// Apache headers in public/.htaccess override the PHP ones, so keep the copy current.
$temp = tempnam($public, '.access-');
if ($temp === false || !copy(__DIR__ . '/deploy/.htaccess', $temp) || !chmod($temp, 0644)
    || !rename($temp, $public . '/.htaccess')) {
    throw new RuntimeException('Cannot install .htaccess.');
}
$temp = tempnam($public, '.entry-');
if ($temp === false || file_put_contents($temp, $index . "\n") === false || !chmod($temp, 0644)
    || !rename($temp, $public . '/index.php')) {
    throw new RuntimeException('Cannot install the PHP entry point.');
}
echo "Production data path configured outside the web root.\n";

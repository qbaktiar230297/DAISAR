<?php
declare(strict_types=1);

// Run with the same PHP version and account that will serve the website.
$app = dirname(__DIR__);
$dataDir = (string)(getenv('ARLAN_DATA') ?: $app . '/data');
$dataParent = is_dir($dataDir) ? $dataDir : dirname($dataDir);
$checks = [
    'PHP 8.2+' => PHP_VERSION_ID >= 80200,
    'PDO SQLite' => extension_loaded('pdo_sqlite'),
    'Sodium scrypt' => function_exists('sodium_crypto_pwhash_scryptsalsa208sha256'),
    'mbstring' => extension_loaded('mbstring'),
    'OpenSSL CMS' => function_exists('openssl_cms_verify'),
    'PHP stream HTTP' => (bool)ini_get('allow_url_fopen'),
    'SPA index' => is_file($app . '/public/index.html'),
    'Pose model' => is_file($app . '/public/vendor/mediapipe/models/pose_landmarker_heavy.task'),
    'Face model' => is_file($app . '/public/vendor/mediapipe/models/face_landmarker.task'),
    'PHPMailer' => is_file(__DIR__ . '/vendor/phpmailer/PHPMailer.php'),
    'Private data path writable' => is_writable($dataParent),
];
$required = ['PHP 8.2+', 'PDO SQLite', 'Sodium scrypt', 'mbstring', 'OpenSSL CMS', 'SPA index', 'Pose model', 'Face model', 'PHPMailer', 'Private data path writable'];
foreach ($checks as $label => $ok) echo ($ok ? 'OK   ' : 'FAIL ') . $label . PHP_EOL;
if (array_filter($required, static fn(string $label): bool => !$checks[$label])) exit(1);

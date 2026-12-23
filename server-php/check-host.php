<?php
declare(strict_types=1);

// Run with the same PHP version and account that will serve the website.
$app = dirname(__DIR__);
$dataDir = (string)(getenv('ARLAN_DATA') ?: $app . '/data');
$dataParent = is_dir($dataDir) ? $dataDir : dirname($dataDir);
$publicReal = realpath($app . '/public');
$dataReal = realpath($dataParent);
$privateData = $publicReal !== false && $dataReal !== false;
if ($privateData) {
    $publicPath = strtolower(str_replace('\\', '/', $publicReal));
    $dataPath = strtolower(str_replace('\\', '/', $dataReal));
    $privateData = $dataPath !== $publicPath && !str_starts_with($dataPath, $publicPath . '/');
}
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
    'RTMW-X model' => is_file($app . '/public/vendor/vision-models/rtmw-x.onnx') && filesize($app . '/public/vendor/vision-models/rtmw-x.onnx') === 368653488,
    'RF-DETR model' => is_file($app . '/public/vendor/vision-models/rf-detr-large-2026.onnx') && filesize($app . '/public/vendor/vision-models/rf-detr-large-2026.onnx') === 121752209,
    'PHPMailer' => is_file(__DIR__ . '/vendor/phpmailer/PHPMailer.php'),
    'Private data path writable' => is_writable($dataParent),
    'Private data outside public' => $privateData,
];
$required = ['PHP 8.2+', 'PDO SQLite', 'Sodium scrypt', 'mbstring', 'OpenSSL CMS', 'SPA index', 'Pose model', 'Face model', 'RTMW-X model', 'RF-DETR model', 'PHPMailer', 'Private data path writable', 'Private data outside public'];
foreach ($checks as $label => $ok) echo ($ok ? 'OK   ' : 'FAIL ') . $label . PHP_EOL;
if (array_filter($required, static fn(string $label): bool => !$checks[$label])) exit(1);

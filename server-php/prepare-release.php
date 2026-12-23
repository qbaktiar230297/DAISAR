<?php
declare(strict_types=1);

// Build an isolated PHP deployment directory. Never modify the source checkout.
$source = realpath(dirname(__DIR__));
$target = $argv[1] ?? '';
if ($source === false || PHP_SAPI !== 'cli' || $target === '' || count($argv) !== 2) {
    fwrite(STDERR, "Usage: php server-php/prepare-release.php ABSOLUTE_EMPTY_TARGET\n");
    exit(2);
}
$absolute = str_starts_with($target, '/') || preg_match('/^[A-Za-z]:[\\\\\/]/', $target);
$parent = realpath(dirname($target));
if (!$absolute || $parent === false || !is_dir($parent) || file_exists($target) || is_link($target)) {
    fwrite(STDERR, "Target must be a new absolute directory under an existing parent.\n");
    exit(2);
}
$separator = DIRECTORY_SEPARATOR;
$destination = rtrim($parent, '/\\') . $separator . basename($target);
$sourceNorm = strtolower(str_replace('\\', '/', $source));
$destinationNorm = strtolower(str_replace('\\', '/', $destination));
if ($destinationNorm === $sourceNorm || str_starts_with($destinationNorm, $sourceNorm . '/')) {
    fwrite(STDERR, "Target must be outside the source checkout.\n");
    exit(2);
}

// Plesk Git checkouts may contain Git LFS pointer files instead of model bytes.
// Refuse the release before creating a target if either large model is incomplete.
foreach ([
    'rtmw-x.onnx' => [368653488, 'b2dd00cce207d3c1503e35cc77a82ecd7092dcbdfe4a3c692ec4cdc3cf40c804'],
    'rf-detr-large-2026.onnx' => [121752209, 'a6ed7ddbec25bf448f72fe545b32c3c133ad6972fc4c106156b58522ffa83a9a'],
] as $name => [$expectedBytes, $expectedHash]) {
    $path = $source . '/public/vendor/vision-models/' . $name;
    if (!is_file($path) || filesize($path) !== $expectedBytes || !hash_equals($expectedHash, (string)hash_file('sha256', $path))) {
        fwrite(STDERR, "Missing or invalid model: $name. Restore Git LFS content before building a release.\n");
        exit(1);
    }
}

function copyReleaseFile(string $from, string $to): void
{
    if (!is_file($from) || is_link($from)) throw new RuntimeException("Unsafe or missing source file: $from");
    $directory = dirname($to);
    if (!is_dir($directory) && !mkdir($directory, 0750, true) && !is_dir($directory)) {
        throw new RuntimeException("Cannot create directory: $directory");
    }
    if (!copy($from, $to)) throw new RuntimeException("Cannot copy: $from");
}

if (!mkdir($destination, 0750)) throw new RuntimeException('Cannot create release target');
try {
    $public = $source . '/public';
    if (!is_file($public . '/index.html')) throw new RuntimeException('Missing SPA index');
    $files = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($public, FilesystemIterator::SKIP_DOTS));
    $count = 0;
    $bytes = 0;
    foreach ($files as $file) {
        if (!$file->isFile() || $file->isLink()) throw new RuntimeException('Unexpected public asset');
        $relative = substr($file->getPathname(), strlen($public) + 1);
        if (preg_match('~(^|[\\\\/])\.~', $relative) || preg_match('/\.(?:php|phtml|phar|db|sqlite|key|pem|env)$/i', $relative)) {
            throw new RuntimeException("Unsafe public asset: $relative");
        }
        copyReleaseFile($file->getPathname(), $destination . '/public/' . $relative);
        $count++;
        $bytes += $file->getSize();
    }
    $server = $source . '/server-php';
    foreach (new DirectoryIterator($server) as $file) {
        if (!$file->isFile() || !in_array(strtolower($file->getExtension()), ['php', 'json', 'sql', 'txt'], true)) continue;
        if ($file->getFilename() === 'prepare-release.php') continue;
        copyReleaseFile($file->getPathname(), $destination . '/server-php/' . $file->getFilename());
    }
    foreach (['PHPMailer.php', 'SMTP.php', 'Exception.php', 'LICENSE'] as $file) {
        copyReleaseFile($server . '/vendor/phpmailer/' . $file, $destination . '/server-php/vendor/phpmailer/' . $file);
    }
    copyReleaseFile($server . '/deploy/public-index.php', $destination . '/public/index.php');
    copyReleaseFile($server . '/deploy/.htaccess', $destination . '/public/.htaccess');
    if (!is_file($destination . '/server-php/router.php') || !is_file($destination . '/public/vendor/mediapipe/models/pose_landmarker_heavy.task')) {
        throw new RuntimeException('Incomplete release package');
    }
    echo "Release ready: $destination\nPublic assets: $count; bytes: $bytes\n";
    echo "Set the Plesk document root to the public subdirectory. Keep server-php and data outside it.\n";
} catch (Throwable $error) {
    fwrite(STDERR, "Release incomplete in $destination: " . $error->getMessage() . "\n");
    exit(1);
}

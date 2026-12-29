<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/Database.php';
require_once dirname(__DIR__) . '/Files.php';

function check(bool $ok, string $name): void
{
    if (!$ok) throw new RuntimeException($name);
}

$dataDir = sys_get_temp_dir() . '/daisar-php-files-' . bin2hex(random_bytes(8));
$db = new Database($dataDir . '/test.db');
foreach ([['owner', 0], ['viewer', 0], ['hr', 1]] as [$login, $admin]) {
    $db->run("INSERT INTO users (login, email, pass_hash, pass_salt, role, created_at, is_admin) VALUES (?, ?, 'unused', 'unused', 'candidate', '2026-01-01T00:00:00.000Z', ?)", [$login, $login . '@example.invalid', $admin]);
}
$owner = $db->one("SELECT * FROM users WHERE login = 'owner'");
$viewer = $db->one("SELECT * FROM users WHERE login = 'viewer'");
$hr = $db->one("SELECT * FROM users WHERE login = 'hr'");
$files = new Files($db, $dataDir);
$png = base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==');
try {
    $files->upload($owner, 'avatar', 'bad.png', 'not an image');
    throw new RuntimeException('Fake image accepted');
} catch (DomainException $error) {
    check($error->getCode() === 400, 'Signature check');
}
$photo = $files->upload($owner, 'award_photo', 'photo.png', $png)['file'];
check($photo['mime'] === 'image/png', 'Image upload');
ob_start(); $files->serve($viewer, $photo['id'], false); ob_end_clean();
check(http_response_code() === 404, 'Unattached photo private');
$db->run("INSERT INTO awards (user_id, type, title, photo_id, created_at) VALUES (?, 'medal', 'Тест', ?, '2026-01-01T00:00:00.000Z')", [(int)$owner['id'], $photo['id']]);
ob_start(); $files->serve($viewer, $photo['id'], false); $visible = ob_get_clean();
check($visible === $png, 'Attached photo visible');
$db->run('UPDATE users SET visibility = ? WHERE id = ?', ['{"awards":false}', (int)$owner['id']]);
ob_start(); $files->serve($viewer, $photo['id'], false); ob_end_clean();
check(http_response_code() === 404, 'Hidden awards private');
$pdf = '%PDF-1.4' . str_repeat(' ', 20);
$document = $files->upload($owner, 'document', 'doc.pdf', $pdf)['file'];
ob_start(); $files->serve($hr, $document['id'], false); ob_end_clean();
check(http_response_code() === 404, 'HR cannot see unshared document');
$files->delete($owner, $document['id']);
check($db->one('SELECT 1 FROM files WHERE id = ?', [$document['id']]) === null, 'Delete own file');
echo "files privacy smoke: OK\n";

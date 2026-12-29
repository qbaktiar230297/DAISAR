<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/Database.php';
require_once dirname(__DIR__) . '/Records.php';

function check(bool $ok, string $name): void
{
    if (!$ok) throw new RuntimeException($name);
}

$dataDir = sys_get_temp_dir() . '/daisar-php-records-' . bin2hex(random_bytes(8));
$db = new Database($dataDir . '/test.db');
foreach (['owner', 'viewer', 'hr'] as $login) {
    $db->run("INSERT INTO users (login, email, pass_hash, pass_salt, role, created_at) VALUES (?, ?, 'unused', 'unused', 'candidate', '2026-01-01T00:00:00.000Z')", [$login, $login . '@example.invalid']);
}
$owner = $db->one("SELECT * FROM users WHERE login = 'owner'");
$viewer = $db->one("SELECT * FROM users WHERE login = 'viewer'");
$files = new Files($db, $dataDir);
$png = base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==');
$photo = $files->upload($owner, 'award_photo', 'test.png', $png)['file'];
$scan = $files->upload($owner, 'award_scan', 'scan.pdf', '%PDF-1.4' . str_repeat(' ', 20))['file'];
$records = new Records($db, $dataDir);
$award = $records->addAward($owner, ['type' => 'medal', 'title' => 'Тестовая медаль', 'photo_id' => $photo['id'], 'scan_id' => $scan['id']])['award'];
check($award['scan'] !== null && $award['photo_url'] !== null, 'Owner award files');
check($records->awards($viewer, $owner['id'], null)['awards'][0]['scan'] === null, 'Scan private by default');
$db->run('UPDATE users SET visibility = ? WHERE id = ?', ['{"awards":false}', (int)$owner['id']]);
check($records->awards($viewer, $owner['id'], null)['hidden'], 'Hidden awards');
try {
    $records->deleteAward($viewer, $award['id']);
    throw new RuntimeException('Foreign award deletion accepted');
} catch (DomainException $error) {
    check($error->getCode() === 404, 'Award ownership');
}
$records->deleteAward($owner, $award['id']);
check($db->one('SELECT 1 FROM files WHERE id = ?', [$photo['id']]) === null, 'Award photo cleaned up');

$docFile = $files->upload($owner, 'document', 'doc.pdf', '%PDF-1.4' . str_repeat(' ', 20))['file'];
$document = $records->addDocument($owner, ['title' => 'Тестовый документ', 'file_id' => $docFile['id']])['document'];
check(!$document['share_with_hr'], 'Private document');
check($records->documents($viewer, $owner['id'])['hidden'], 'Foreign document list hidden');
try {
    $records->shareDocument($owner, $document['id'], ['share_with_hr' => true]);
    throw new RuntimeException('Shared document without pending review');
} catch (DomainException $error) {
    check($error->getCode() === 400, 'Sharing requires pending verification');
}
$records->deleteDocument($owner, $document['id']);
check($db->one('SELECT 1 FROM files WHERE id = ?', [$docFile['id']]) === null, 'Document file cleaned up');
echo "records privacy smoke: OK\n";

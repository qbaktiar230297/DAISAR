<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/Database.php';
require_once dirname(__DIR__) . '/Vacancies.php';

function check(bool $ok, string $name): void
{
    if (!$ok) throw new RuntimeException($name);
}

$db = new Database(sys_get_temp_dir() . '/daisar-php-vacancies-' . bin2hex(random_bytes(8)) . '/test.db');
foreach ([['poster', 'leader', 1], ['candidate', 'candidate', 1], ['other', 'candidate', 1]] as [$login, $role, $verified]) {
    $db->run("INSERT INTO users (login, email, pass_hash, pass_salt, role, verified, created_at) VALUES (?, ?, 'unused', 'unused', ?, ?, '2026-01-01T00:00:00.000Z')", [$login, $login . '@example.invalid', $role, $verified]);
}
$poster = $db->one("SELECT * FROM users WHERE login = 'poster'");
$candidate = $db->one("SELECT * FROM users WHERE login = 'candidate'");
$other = $db->one("SELECT * FROM users WHERE login = 'other'");
$vacancies = new Vacancies($db);
try {
    $vacancies->create($candidate, ['title' => 'Инженер', 'organization' => 'Тест']);
    throw new RuntimeException('Candidate posted vacancy');
} catch (DomainException $error) {
    check($error->getCode() === 403, 'Posting ACL');
}
$item = $vacancies->create($poster, ['title' => 'Инженер', 'organization' => 'Тестовый отдел', 'city' => 'Астана'])['item'];
check($item['id'] > 0 && $item['mine'], 'Vacancy created');
$public = $vacancies->list(null, []);
check($public['total'] === 1 && !$public['items'][0]['applied'] && !array_key_exists('duties', $public['items'][0]), 'Public list privacy');
$detail = $vacancies->detail(null, $item['id']);
check($detail['item']['title'] === 'Инженер', 'Public detail');
$vacancies->apply($candidate, $item['id'], ['message' => 'Хочу работать']);
check(count($vacancies->myApplications($candidate)['items']) === 1, 'Application by owner');
try {
    $vacancies->applications($other, $item['id']);
    throw new RuntimeException('Other candidate read applications');
} catch (DomainException $error) {
    check($error->getCode() === 403, 'Applications ACL');
}
$applications = $vacancies->applications($poster, $item['id'])['items'];
check(count($applications) === 1 && $applications[0]['user']['email'] === $candidate['email'], 'Poster sees applicant');
$vacancies->decide($poster, $applications[0]['id'], ['status' => 'invited']);
check($vacancies->myApplications($candidate)['items'][0]['status'] === 'invited', 'Application decision');
$vacancies->update($poster, $item['id'], ['status' => 'closed']);
check($vacancies->list(null, [])['total'] === 0, 'Closed vacancy not public');
$vacancies->delete($poster, $item['id']);
echo "vacancies ACL smoke: OK\n";

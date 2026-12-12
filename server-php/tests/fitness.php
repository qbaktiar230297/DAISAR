<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/Database.php';
require_once dirname(__DIR__) . '/Fitness.php';

function check(bool $ok, string $message): void
{
    if (!$ok) throw new RuntimeException($message);
}

$directory = sys_get_temp_dir() . '/daisar-php-fitness-' . bin2hex(random_bytes(8));
$db = new Database($directory . '/test.db');
$created = '2026-01-01T00:00:00.000Z';
$db->run("INSERT INTO users (login, email, pass_hash, pass_salt, role, created_at) VALUES ('test', 'test@example.invalid', 'unused', 'unused', 'candidate', ?)", [$created]);
$id = $db->lastId();
$user = $db->one('SELECT * FROM users WHERE id = ?', [$id]);
$fitness = new Fitness($db);

$workout = ['exercise' => 'abs', 'variant' => 'situp', 'mode' => 'strict', 'reps' => 12, 'attempts' => 2, 'duration_sec' => 95, 'pose_model' => 'heavy'];
$first = $fitness->save($user, $workout, false);
check($first['workout']['variant'] === 'situp' && $first['workout']['pose_model'] === 'heavy', 'Workout fields');
check(count($fitness->history($user, false, 100)['items']) === 1, 'Workout history');

$key = '12345678-1234-4123-8123-123456789abc';
$_SERVER['HTTP_X_ARLAN_WORKOUT_OWNER'] = $id . ':' . $created;
$keyed = ['exercise' => 'squats', 'reps' => 7, 'duration_sec' => 32, 'client_workout_id' => $key];
$saved = $fitness->save($user, $keyed, true);
check($saved['workout']['client_workout_id'] === $key, 'Keyed save');
$duplicate = $fitness->save($user, $keyed, true);
check(($duplicate['duplicate'] ?? false) && $duplicate['workout']['id'] === $saved['workout']['id'], 'Idempotent replay');
try {
    $fitness->save($user, [...$keyed, 'reps' => 8], true);
    throw new RuntimeException('Conflicting replay accepted');
} catch (DomainException $error) {
    check($error->getCode() === 409, 'Conflicting replay status');
}
$fitness->delete($user, $saved['workout']['id']);
try {
    $fitness->save($user, $keyed, true);
    throw new RuntimeException('Deleted workout restored');
} catch (DomainException $error) {
    check($error->getCode() === 410, 'Deleted workout status');
}
$_SERVER['HTTP_X_ARLAN_WORKOUT_OWNER'] = 'other';
try {
    $fitness->history($user, true, 100);
    throw new RuntimeException('Cross-account history exposed');
} catch (DomainException $error) {
    check($error->getCode() === 403, 'Owner isolation');
}
echo "fitness parity smoke: OK\n";

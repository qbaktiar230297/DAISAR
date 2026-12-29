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
// Подходы одной тренировки и причины незачёта
$setKey = 'abcdefab-1234-4123-8123-123456789abc';
foreach ([[12, '1'], [10, '2']] as [$reps, $no]) {
    $set = $fitness->save($user, ['exercise' => 'pushups', 'reps' => $reps, 'duration_sec' => 30, 'set_key' => $setKey, 'set_no' => (int)$no, 'misses' => ['depth' => 2, 'bow' => 1], 'client_workout_id' => '2234567' . $no . '-1234-4123-8123-123456789abc'], true)['workout'];
    check($set['set_key'] === $setKey && $set['set_no'] === (int)$no && $set['misses'] === ['depth' => 2, 'bow' => 1], 'Workout sets');
}
$plain = $fitness->save($user, ['exercise' => 'pushups', 'reps' => 5, 'duration_sec' => 30, 'set_no' => 3], false)['workout'];
check($plain['set_key'] === null && $plain['set_no'] === null && $plain['misses'] === null, 'Single workout has no set fields');
foreach ([['set_key' => 'x', 'set_no' => 1], ['set_key' => $setKey, 'set_no' => 21], ['misses' => ['Плохо' => 1]], ['misses' => ['depth' => 0]], ['misses' => [1, 2]]] as $wrong) {
    try {
        $fitness->save($user, ['exercise' => 'pushups', 'reps' => 5, 'duration_sec' => 30, ...$wrong], false);
        throw new RuntimeException('Wrong set fields accepted: ' . json_encode($wrong));
    } catch (DomainException $error) {
        check($error->getCode() === 400, 'Wrong set fields status');
    }
}
// Работающая база без новых колонок: они появляются при первом обращении, прежние записи на месте
$old = new Database($directory . '/old.db');
$old->run("INSERT INTO users (login, email, pass_hash, pass_salt, role, created_at) VALUES ('old', 'old@example.invalid', 'unused', 'unused', 'candidate', ?)", [$created]);
$old->run("INSERT INTO workouts (user_id, exercise, reps, created_at) VALUES (1, 'squats', 9, ?)", [$created]);
foreach (['set_key', 'set_no', 'misses'] as $column) $old->run('ALTER TABLE workouts DROP COLUMN ' . $column);
unset($_SERVER['HTTP_X_ARLAN_WORKOUT_OWNER']);
$upgraded = new Fitness($old);
new Fitness($old);
$oldUser = $old->one('SELECT * FROM users WHERE id = 1');
check($upgraded->history($oldUser, false, 10)['items'][0]['reps'] === 9 && $upgraded->save($oldUser, ['exercise' => 'squats', 'reps' => 4, 'duration_sec' => 9, 'misses' => ['depth' => 1]], false)['workout']['misses'] === ['depth' => 1], 'Live database upgrade');

$_SERVER['HTTP_X_ARLAN_WORKOUT_OWNER'] = 'other';
try {
    $fitness->history($user, true, 100);
    throw new RuntimeException('Cross-account history exposed');
} catch (DomainException $error) {
    check($error->getCode() === 403, 'Owner isolation');
}
echo "fitness parity smoke: OK\n";

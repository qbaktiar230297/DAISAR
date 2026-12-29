<?php
declare(strict_types=1);

final class Fitness
{
    private const EXERCISES = ['pushups', 'squats', 'pullups', 'dips', 'abs', 'plank', 'rope', 'lunges', 'balance'];
    private const FIELDS = ['exercise', 'variant', 'mode', 'reps', 'attempts', 'goal', 'duration_sec', 'started_at', 'pose_model', 'origin', 'vision_stats', 'set_key', 'set_no', 'misses'];
    private const ADDED = ['set_key' => 'TEXT', 'set_no' => 'INTEGER', 'misses' => 'TEXT'];
    private const UUID_V4 = '/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/';

    public function __construct(private Database $db)
    {
        // В работающей базе новых колонок ещё нет: они добавляются при первом обращении, прежние записи не меняются.
        $known = array_column($db->all('PRAGMA table_info(workouts)'), 'name');
        foreach (self::ADDED as $name => $type) {
            if (in_array($name, $known, true)) continue;
            try {
                $db->run('ALTER TABLE workouts ADD COLUMN ' . $name . ' ' . $type);
            } catch (PDOException $error) {
                if (!str_contains($error->getMessage(), 'duplicate column')) throw $error; // одновременный запрос успел раньше
            }
        }
    }

    public function checkOwner(array $user, bool $required): void
    {
        $owner = $_SERVER['HTTP_X_ARLAN_WORKOUT_OWNER'] ?? null;
        if ($owner === null) {
            if ($required) throw new DomainException('Не указан аккаунт тренировки', 400);
        } elseif ($owner !== $user['id'] . ':' . $user['created_at']) {
            throw new DomainException('Аккаунт изменился. Войдите в исходный аккаунт.', 403);
        }
    }

    private static function intIn(mixed $value, int $min, int $max, string $name): int|float
    {
        if (!is_numeric($value) || (float)$value < $min || (float)$value > $max) {
            throw new DomainException($name . ': допустимо от ' . $min . ' до ' . $max, 400);
        }
        return (float)$value == (int)$value ? (int)$value : (float)$value;
    }

    /** Сколько повторов не засчитано по каждой причине: {"depth": 2}. */
    private static function missReasons(mixed $value): ?string
    {
        if ($value === null || $value === []) return null;
        if (!is_array($value) || array_is_list($value) || count($value) > 8) throw new DomainException('Недопустимые причины незачёта', 400);
        $out = [];
        foreach ($value as $code => $count) {
            if (!preg_match('/^[a-z-]{2,20}$/', (string)$code)) throw new DomainException('Недопустимые причины незачёта', 400);
            $out[$code] = (int)round((float)self::intIn($count, 1, 1000, (string)$code));
        }
        return json_encode($out, JSON_THROW_ON_ERROR);
    }

    private static function normalize(array $body, bool $strict): array
    {
        $exercise = $body['exercise'] ?? null;
        if (!in_array($exercise, self::EXERCISES, true)) throw new DomainException('Неизвестное упражнение', 400);
        $reps = self::intIn($body['reps'] ?? null, 0, 1000, 'Повторения');
        $duration = self::intIn($body['duration_sec'] ?? 0, 0, 14400, 'Длительность');
        if ($reps === 0 && $duration < 5) throw new DomainException('Тренировка без повторений не сохраняется', 400);
        $stats = null;
        $caps = $exercise === 'rope' ? ['longest' => 1000, 'pace' => 600]
            : (in_array($exercise, ['lunges', 'balance'], true) ? ['left' => 1000, 'right' => 1000] : null);
        $provided = $body['vision_stats'] ?? null;
        if ($strict && $provided !== null && ($caps === null || !is_array($provided) || array_is_list($provided) || array_diff(array_keys($provided), array_keys($caps)))) {
            throw new DomainException('Недопустимые показатели тренировки', 400);
        }
        if ($provided !== null && ($strict || $caps !== null)) {
            if (!is_array($provided)) throw new DomainException('Недопустимые показатели тренировки', 400);
            $value = [];
            foreach ($caps ?? [] as $key => $cap) $value[$key] = self::intIn($provided[$key] ?? 0, 0, $cap, $key);
            $stats = json_encode($value, JSON_THROW_ON_ERROR);
        }
        $started = $body['started_at'] ?? null;
        try {
            $date = is_string($started) ? new DateTimeImmutable($started) : null;
            $startedAt = $date?->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d\TH:i:s.v\Z');
        } catch (Throwable) {
            $startedAt = null;
        }
        $setKey = $body['set_key'] ?? null; // общий ключ подходов одной тренировки
        if ($setKey !== null && (!is_string($setKey) || !preg_match(self::UUID_V4, $setKey))) throw new DomainException('Недопустимый ключ подходов', 400);
        return [
            'exercise' => $exercise,
            'variant' => $exercise === 'abs' ? (in_array($body['variant'] ?? null, ['crunch', 'situp'], true) ? $body['variant'] : 'crunch') : null,
            'mode' => in_array($body['mode'] ?? null, ['free', 'standard', 'strict'], true) ? $body['mode'] : 'standard',
            'reps' => $reps,
            'attempts' => self::intIn($body['attempts'] ?? 0, 0, 1000, 'Попытки'),
            'goal' => !isset($body['goal']) || $body['goal'] === '' ? null : self::intIn($body['goal'], 1, 1000, 'Цель'),
            'duration_sec' => $duration,
            'started_at' => $startedAt,
            'pose_model' => in_array($body['pose_model'] ?? null, ['lite', 'full', 'heavy'], true) ? $body['pose_model'] : null,
            'origin' => ($body['origin'] ?? null) === 'video' ? 'video' : 'live',
            'vision_stats' => $stats,
            'set_key' => $setKey,
            'set_no' => $setKey === null ? null : self::intIn($body['set_no'] ?? null, 1, 20, 'Номер подхода'),
            'misses' => self::missReasons($body['misses'] ?? null),
        ];
    }

    private static function view(array $workout): array
    {
        $out = ['id' => (int)$workout['id'], 'created_at' => $workout['created_at']];
        foreach (self::FIELDS as $field) $out[$field] = in_array($field, ['vision_stats', 'misses'], true) ? ($workout[$field] === null ? null : json_decode($workout[$field], true)) : $workout[$field];
        if ($workout['client_workout_id'] !== null) $out['client_workout_id'] = $workout['client_workout_id'];
        return $out;
    }

    public function save(array $user, array $body, bool $versioned): array
    {
        $this->checkOwner($user, $versioned);
        $keyed = array_key_exists('client_workout_id', $body);
        $key = $body['client_workout_id'] ?? null;
        if ($keyed && (!$versioned || !is_string($key) || !preg_match(self::UUID_V4, $key))) throw new DomainException('Недопустимый ключ тренировки', 400);
        if ($keyed && array_diff(array_keys($body), [...self::FIELDS, 'client_workout_id'])) throw new DomainException('Недопустимое поле тренировки', 400);
        $summary = self::normalize($body, $keyed);
        $values = array_values($summary);
        $userId = (int)$user['id'];
        if (!$keyed) {
            if ($summary['started_at'] !== null) {
                $existing = $this->db->one('SELECT * FROM workouts WHERE user_id = ? AND exercise = ? AND started_at = ?', [$userId, $summary['exercise'], $summary['started_at']]);
                if ($existing !== null) return ['workout' => self::view($existing), 'duplicate' => true];
            }
            $this->db->run('INSERT INTO workouts (user_id, ' . implode(', ', self::FIELDS) . ', created_at) VALUES (' . implode(', ', array_fill(0, count(self::FIELDS) + 2, '?')) . ')', [$userId, ...$values, (new DateTimeImmutable('now', new DateTimeZone('UTC')))->format('Y-m-d\TH:i:s.v\Z')]);
            return ['workout' => self::view($this->db->one('SELECT * FROM workouts WHERE id = ?', [$this->db->lastId()]))];
        }
        return $this->db->transaction(function () use ($userId, $key, $summary, $values): array {
            $deleted = $this->db->one('SELECT 1 FROM workout_deleted_keys WHERE user_id = ? AND client_workout_id = ?', [$userId, $key]);
            if ($deleted !== null) throw new DomainException('Тренировка удалена.', 410);
            $existing = $this->db->one('SELECT * FROM workouts WHERE user_id = ? AND client_workout_id = ?', [$userId, $key]);
            if ($existing !== null) {
                foreach (self::FIELDS as $field) if ($existing[$field] !== $summary[$field]) throw new DomainException('Итог с этим ключом уже сохранён.', 409);
                return ['workout' => self::view($existing), 'duplicate' => true];
            }
            $this->db->run('INSERT INTO workouts (user_id, ' . implode(', ', self::FIELDS) . ', created_at, client_workout_id) VALUES (' . implode(', ', array_fill(0, count(self::FIELDS) + 3, '?')) . ')', [$userId, ...$values, (new DateTimeImmutable('now', new DateTimeZone('UTC')))->format('Y-m-d\TH:i:s.v\Z'), $key]);
            return ['workout' => self::view($this->db->one('SELECT * FROM workouts WHERE id = ?', [$this->db->lastId()]))];
        });
    }

    public function history(array $user, bool $versioned, mixed $limit): array
    {
        $this->checkOwner($user, $versioned);
        $limit = max(1, min(1000, (int)$limit ?: 300));
        return ['items' => array_map(self::view(...), $this->db->all('SELECT * FROM workouts WHERE user_id = ? ORDER BY id DESC LIMIT ?', [(int)$user['id'], $limit]))];
    }

    public function delete(array $user, int $id): array
    {
        $this->checkOwner($user, false);
        return $this->db->transaction(function () use ($user, $id): array {
            $userId = (int)$user['id'];
            $workout = $this->db->one('SELECT client_workout_id FROM workouts WHERE id = ? AND user_id = ?', [$id, $userId]);
            if ($workout !== null && $workout['client_workout_id'] !== null) $this->db->run('INSERT OR IGNORE INTO workout_deleted_keys (user_id, client_workout_id) VALUES (?, ?)', [$userId, $workout['client_workout_id']]);
            $this->db->run('DELETE FROM workouts WHERE id = ? AND user_id = ?', [$id, $userId]);
            return ['ok' => true];
        });
    }
}

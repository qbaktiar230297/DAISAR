<?php
declare(strict_types=1);

final class SchemaMigration
{
    private const COLUMNS = [
        'users' => ['verified' => 'INTEGER NOT NULL DEFAULT 1', 'is_admin' => 'INTEGER NOT NULL DEFAULT 0', 'pending_role' => 'TEXT', 'verify_note' => "TEXT NOT NULL DEFAULT ''", 'verified_by' => 'INTEGER', 'verified_at' => 'TEXT', 'blocked' => 'INTEGER NOT NULL DEFAULT 0', 'email_verified' => 'INTEGER NOT NULL DEFAULT 0', 'auth_eds' => "TEXT NOT NULL DEFAULT ''"],
        'results' => ['source' => "TEXT NOT NULL DEFAULT 'manual'", 'status' => "TEXT NOT NULL DEFAULT 'accepted'", 'workout_id' => 'INTEGER', 'reviewed_by' => 'INTEGER', 'reviewed_at' => 'TEXT', 'review_note' => "TEXT NOT NULL DEFAULT ''"],
        'sessions' => ['ua' => "TEXT NOT NULL DEFAULT ''", 'ip' => "TEXT NOT NULL DEFAULT ''", 'last_seen' => 'TEXT', 'device_hash' => 'TEXT'],
        'workouts' => ['pose_model' => 'TEXT', 'vision_stats' => 'TEXT', 'origin' => "TEXT NOT NULL DEFAULT 'live'", 'client_workout_id' => 'TEXT', 'set_key' => 'TEXT', 'set_no' => 'INTEGER', 'misses' => 'TEXT'],
        'departments' => ['parent_id' => 'INTEGER'],
        'events' => ['created_by' => 'INTEGER'],
        'documents' => ['share_with_hr' => 'INTEGER NOT NULL DEFAULT 0'],
        'audit_log' => ['target_user_id' => 'INTEGER'],
    ];

    private static function columns(PDO $pdo, string $table): array
    {
        $rows = $pdo->query('PRAGMA table_info(' . $table . ')')->fetchAll(PDO::FETCH_ASSOC);
        return array_column($rows, 'name');
    }

    private static function migrate(PDO $pdo): void
    {
        $pdo->exec('PRAGMA foreign_keys = OFF');
        $pdo->beginTransaction();
        try {
            foreach (self::COLUMNS as $table => $columns) {
                $existing = self::columns($pdo, $table);
                if (!$existing) continue;
                foreach ($columns as $name => $definition) if (!in_array($name, $existing, true)) $pdo->exec('ALTER TABLE ' . $table . ' ADD COLUMN ' . $name . ' ' . $definition);
            }
            $schema = file_get_contents(__DIR__ . '/schema.sql');
            $schema = preg_replace('/\bCREATE TABLE\b/i', 'CREATE TABLE IF NOT EXISTS', $schema);
            $schema = preg_replace('/\bCREATE (UNIQUE )?INDEX\b/i', 'CREATE $1INDEX IF NOT EXISTS', $schema);
            $pdo->exec($schema);
            $room = $pdo->query("SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = 'vision_room_counts'")->fetchColumn();
            if (is_string($room) && str_contains($room, 'count BETWEEN 0 AND 8')) {
                $pdo->exec('CREATE TABLE vision_room_counts_new (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, room TEXT NOT NULL, count INTEGER NOT NULL CHECK (count BETWEEN 0 AND 30), reached_limit INTEGER NOT NULL CHECK (reached_limit IN (0, 1)), created_at TEXT NOT NULL)');
                $pdo->exec('INSERT INTO vision_room_counts_new (id, user_id, room, count, reached_limit, created_at) SELECT id, user_id, room, count, reached_limit, created_at FROM vision_room_counts');
                $pdo->exec('DROP TABLE vision_room_counts');
                $pdo->exec('ALTER TABLE vision_room_counts_new RENAME TO vision_room_counts');
                $pdo->exec('CREATE INDEX IF NOT EXISTS idx_vision_room_counts ON vision_room_counts(user_id, id DESC)');
            }
            if ($pdo->query('PRAGMA foreign_key_check')->fetch()) throw new RuntimeException('Нарушена связь между таблицами');
            $pdo->commit();
            if ($pdo->query('PRAGMA integrity_check')->fetchColumn() !== 'ok') throw new RuntimeException('Проверка целостности не пройдена');
        } catch (Throwable $error) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $error;
        }
    }

    public static function migrateToNewFile(string $source, string $destination): string
    {
        if (!is_file($source) || is_link($source)) throw new DomainException('Исходная база не найдена', 404);
        if (file_exists($destination) || is_link($destination)) throw new DomainException('Файл назначения уже существует', 409);
        $parent = realpath(dirname($destination));
        if ($parent === false) throw new DomainException('Папка назначения не найдена', 404);
        $sourceReal = realpath($source);
        if ($sourceReal === false || dirname($sourceReal) === $parent && basename($sourceReal) === basename($destination)) throw new DomainException('Нужно указать новый файл', 400);
        $pdo = new PDO('sqlite:' . $sourceReal, null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
        $pdo->exec('PRAGMA busy_timeout = 5000');
        $pdo->exec('VACUUM INTO ' . $pdo->quote($destination));
        $pdo = null;
        $copy = new PDO('sqlite:' . $destination, null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
        self::migrate($copy);
        return $destination;
    }
}

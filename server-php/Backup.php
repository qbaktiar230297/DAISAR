<?php
declare(strict_types=1);

final class Backup
{
    public function __construct(private string $dataDir, private string $backupDir, private string $publicDir)
    {
        $this->dataDir = rtrim($dataDir, '/\\');
        $this->backupDir = rtrim($backupDir, '/\\');
        $this->publicDir = rtrim($publicDir, '/\\');
    }

    private static function within(string $parent, string $child): bool
    {
        $parent = rtrim(str_replace('\\', '/', $parent), '/');
        $child = str_replace('\\', '/', $child);
        return $child === $parent || str_starts_with($child, $parent . '/');
    }

    private function privateDestination(string $destination): void
    {
        $parent = realpath(dirname($destination));
        $data = realpath($this->dataDir);
        $public = realpath($this->publicDir);
        if ($parent === false || $data === false || $public === false) throw new RuntimeException('Папки сайта недоступны');
        $canonical = $parent . DIRECTORY_SEPARATOR . basename($destination);
        if (self::within($data, $canonical) || self::within($public, $canonical)) throw new DomainException('Выберите папку вне рабочей базы и каталога сайта', 400);
    }

    private static function files(PDO $pdo): array
    {
        $check = $pdo->query('PRAGMA integrity_check')->fetchColumn();
        if ($check !== 'ok') throw new RuntimeException('Проверка целостности SQLite не пройдена');
        $pdo->query('SELECT id FROM users LIMIT 1')->fetch();
        $files = $pdo->query('SELECT DISTINCT path, size FROM files ORDER BY path, size')->fetchAll(PDO::FETCH_ASSOC);
        $seen = [];
        foreach ($files as $file) {
            $name = $file['path'];
            if (!preg_match('/^[a-z0-9][a-z0-9._-]*$/i', $name) || (int)$file['size'] < 0 || isset($seen[strtolower($name)])) throw new RuntimeException('В базе есть некорректная запись о загруженном файле');
            $seen[strtolower($name)] = true;
        }
        return $files;
    }

    private static function copyUploads(array $files, string $source, string $destination): array
    {
        if (!is_dir($destination) && !mkdir($destination, 0700, true)) throw new RuntimeException('Не удалось создать каталог файлов копии');
        $out = [];
        foreach ($files as $file) {
            $name = $file['path'];
            $from = $source . DIRECTORY_SEPARATOR . $name;
            $to = $destination . DIRECTORY_SEPARATOR . $name;
            if (!is_file($from) || is_link($from) || filesize($from) !== (int)$file['size']) throw new RuntimeException('Загруженный файл отсутствует или повреждён');
            if (!copy($from, $to)) throw new RuntimeException('Не удалось скопировать загруженный файл');
            chmod($to, 0600);
            $out[] = ['name' => $name, 'size' => (int)$file['size'], 'sha256' => hash_file('sha256', $to)];
        }
        return $out;
    }

    public function create(): string
    {
        if (!is_file($this->dataDir . '/arlan.db')) throw new RuntimeException('Рабочая база не найдена');
        if (!is_dir($this->backupDir) && !mkdir($this->backupDir, 0700, true)) throw new RuntimeException('Не удалось создать папку резервных копий');
        $base = realpath($this->backupDir);
        if ($base === false) throw new RuntimeException('Папка резервных копий недоступна');
        $this->privateDestination($base);
        $name = 'arlan-' . gmdate('Y-m-d\TH-i-s') . '.000Z-' . bin2hex(random_bytes(4));
        $stage = $base . DIRECTORY_SEPARATOR . '.arlan-copy-' . bin2hex(random_bytes(8));
        $final = $base . DIRECTORY_SEPARATOR . $name;
        if (!mkdir($stage, 0700)) throw new RuntimeException('Не удалось подготовить резервную копию');
        try {
            $database = $stage . DIRECTORY_SEPARATOR . 'arlan.db';
            $source = new PDO('sqlite:' . $this->dataDir . '/arlan.db', null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
            $source->exec('PRAGMA busy_timeout = 5000');
            $source->exec('VACUUM INTO ' . $source->quote($database));
            $source = null;
            $snapshot = new PDO('sqlite:' . $database, null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
            $files = self::files($snapshot);
            $snapshot = null;
            $uploads = self::copyUploads($files, $this->dataDir . '/uploads', $stage . '/uploads');
            $manifest = ['version' => 1, 'created_at' => gmdate('Y-m-d\TH:i:s.000\Z'), 'database_sha256' => hash_file('sha256', $database), 'uploads' => $uploads];
            file_put_contents($stage . '/manifest.json', json_encode($manifest, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR), LOCK_EX);
            chmod($stage . '/manifest.json', 0600);
            if (!rename($stage, $final)) throw new RuntimeException('Не удалось завершить резервную копию');
            return $final;
        } catch (Throwable $error) {
            // Failed copies stay in a private staging directory for manual inspection; no working data is changed.
            throw $error;
        }
    }

    public function verify(string $input): array
    {
        $dir = realpath($input);
        if ($dir === false || !is_dir($dir) || !preg_match('/^arlan-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.\d{3}Z-[a-f0-9]{8}$/', basename($dir))) throw new DomainException('Укажите папку резервной копии', 400);
        $database = $dir . '/arlan.db';
        $manifestFile = $dir . '/manifest.json';
        if (!is_file($database) || is_link($database) || !is_file($manifestFile) || is_link($manifestFile)) throw new RuntimeException('Копия неполная');
        $manifest = json_decode(file_get_contents($manifestFile), true, 32, JSON_THROW_ON_ERROR);
        if (($manifest['version'] ?? null) !== 1 || !is_array($manifest['uploads'] ?? null) || !hash_equals((string)($manifest['database_sha256'] ?? ''), hash_file('sha256', $database))) throw new RuntimeException('База или манифест не совпадают');
        $pdo = new PDO('sqlite:' . $database, null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
        $files = self::files($pdo);
        if (count($files) !== count($manifest['uploads'])) throw new RuntimeException('Список файлов не совпадает');
        foreach ($files as $i => $file) {
            $expected = $manifest['uploads'][$i];
            $path = $dir . '/uploads/' . $file['path'];
            if (!is_file($path) || is_link($path) || filesize($path) !== (int)$file['size'] || $expected['name'] !== $file['path'] || (int)$expected['size'] !== (int)$file['size'] || !hash_equals((string)$expected['sha256'], hash_file('sha256', $path))) throw new RuntimeException('Контрольная сумма файла не совпадает');
        }
        return ['directory' => $dir, 'files' => count($files), 'created_at' => $manifest['created_at']];
    }

    public function restoreToNewDirectory(string $input, string $destination): string
    {
        $verified = $this->verify($input);
        if (file_exists($destination)) throw new DomainException('Папка назначения уже существует', 409);
        $this->privateDestination($destination);
        if (self::within($verified['directory'], $destination) || self::within(realpath($this->backupDir) ?: $this->backupDir, $destination)) throw new DomainException('Выберите новую папку вне каталога резервных копий', 400);
        if (!mkdir($destination, 0700)) throw new RuntimeException('Не удалось создать папку восстановления');
        if (!copy($verified['directory'] . '/arlan.db', $destination . '/arlan.db')) throw new RuntimeException('Не удалось восстановить базу');
        $source = new PDO('sqlite:' . $verified['directory'] . '/arlan.db', null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
        self::copyUploads(self::files($source), $verified['directory'] . '/uploads', $destination . '/uploads');
        $db = new PDO('sqlite:' . $destination . '/arlan.db', null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
        $db->exec('DELETE FROM sessions; DELETE FROM sign_in_devices; DELETE FROM reset_codes; DELETE FROM email_codes;');
        if ($db->query('PRAGMA integrity_check')->fetchColumn() !== 'ok') throw new RuntimeException('Восстановленная база повреждена');
        return $destination;
    }
}

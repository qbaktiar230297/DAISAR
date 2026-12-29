<?php
declare(strict_types=1);

final class Database
{
    private PDO $connection;

    public function __construct(string $path)
    {
        $directory = dirname($path);
        if (!is_dir($directory) && !mkdir($directory, 0700, true) && !is_dir($directory)) {
            throw new RuntimeException('Не удалось создать папку базы данных');
        }

        $public = realpath(dirname(__DIR__) . '/public');
        $resolvedDirectory = realpath($directory);
        if ($public !== false && $resolvedDirectory !== false) {
            $publicPath = strtolower(str_replace('\\', '/', $public));
            $dataPath = strtolower(str_replace('\\', '/', $resolvedDirectory));
            if ($dataPath === $publicPath || str_starts_with($dataPath, $publicPath . '/')) {
                throw new RuntimeException('База данных должна находиться вне публичной папки сайта');
            }
        }

        $this->connection = new PDO('sqlite:' . $path, null, null, [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        ]);
        $this->connection->exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
        $this->connection->exec('BEGIN IMMEDIATE');
        try {
            $existing = $this->connection->query("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'users'")->fetchColumn();
            if ($existing === false) {
                $this->connection->exec(file_get_contents(__DIR__ . '/schema.sql'));
            }
            $this->connection->exec('COMMIT');
        } catch (Throwable $error) {
            $this->connection->exec('ROLLBACK');
            throw $error;
        }
    }

    public function one(string $sql, array $parameters = []): ?array
    {
        $statement = $this->connection->prepare($sql);
        $statement->execute($parameters);
        $row = $statement->fetch();
        return $row === false ? null : $row;
    }

    public function all(string $sql, array $parameters = []): array
    {
        $statement = $this->connection->prepare($sql);
        $statement->execute($parameters);
        return $statement->fetchAll();
    }

    public function run(string $sql, array $parameters = []): int
    {
        $statement = $this->connection->prepare($sql);
        $statement->execute($parameters);
        return $statement->rowCount();
    }

    public function lastId(): int
    {
        return (int)$this->connection->lastInsertId();
    }

    public function transaction(callable $operation): mixed
    {
        $this->connection->beginTransaction();
        try {
            $result = $operation();
            $this->connection->commit();
            return $result;
        } catch (Throwable $error) {
            $this->connection->rollBack();
            throw $error;
        }
    }
}

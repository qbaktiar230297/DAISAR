<?php
declare(strict_types=1);

require_once __DIR__ . '/Tasks.php';

final class Files
{
    private const KINDS = ['avatar', 'award_photo', 'award_scan', 'document', 'post', 'target_photo'];
    private const IMAGE_ONLY = ['avatar', 'award_photo', 'post'];
    private const EXTENSIONS = ['image/png' => 'png', 'image/jpeg' => 'jpg', 'image/webp' => 'webp', 'image/gif' => 'gif', 'application/pdf' => 'pdf'];

    public function __construct(private Database $db, private string $dataDir) {}

    public function ownFile(mixed $id, int $userId, array $kinds): ?int
    {
        if ($id === null || $id === '') return null;
        $file = $this->db->one('SELECT id, kind FROM files WHERE id = ? AND user_id = ?', [(int)$id, $userId]);
        if ($file === null || !in_array($file['kind'], $kinds, true)) throw new DomainException('Файл не найден. Загрузите его заново.', 400);
        return (int)$file['id'];
    }

    public function removeFile(int $id, int $userId): void
    {
        $file = $this->db->one('SELECT path FROM files WHERE id = ? AND user_id = ?', [$id, $userId]);
        if ($file === null) return;
        $this->db->run('DELETE FROM files WHERE id = ?', [$id]);
        $path = $this->dataDir . '/uploads/' . basename($file['path']);
        if (is_file($path)) unlink($path);
    }

    private static function mime(string $body): ?string
    {
        if (strlen($body) < 12) return null;
        if (str_starts_with($body, "\x89PNG")) return 'image/png';
        if (str_starts_with($body, "\xFF\xD8\xFF")) return 'image/jpeg';
        if (str_starts_with($body, 'RIFF') && substr($body, 8, 4) === 'WEBP') return 'image/webp';
        if (str_starts_with($body, 'GIF')) return 'image/gif';
        if (str_starts_with($body, '%PDF-')) return 'application/pdf';
        return null;
    }

    public function upload(array $user, string $kind, string $name, string $body): array
    {
        if (!in_array($kind, self::KINDS, true)) throw new DomainException('Неизвестный тип файла', 400);
        if ($body === '') throw new DomainException('Файл пустой', 400);
        if (strlen($body) > 12 * 1024 * 1024) throw new DomainException('Файл или запрос слишком большой', 413);
        $mime = self::mime($body);
        if ($mime === null) throw new DomainException('Допустимы изображения (JPG, PNG, WebP, GIF) и PDF', 400);
        if (in_array($kind, self::IMAGE_ONLY, true) && !str_starts_with($mime, 'image/')) throw new DomainException('Для этого поля нужно изображение', 400);
        $uid = (int)$user['id'];
        $name = mb_substr(trim($name), 0, 120);
        $name = preg_replace('/[\\\\\/:*?"<>|\x00-\x1f]/u', '_', $name) ?: 'file.' . self::EXTENSIONS[$mime];
        $uuid = bin2hex(random_bytes(16));
        $uuid[12] = '4';
        $uuid[16] = dechex((hexdec($uuid[16]) & 3) | 8);
        $stored = substr($uuid, 0, 8) . '-' . substr($uuid, 8, 4) . '-' . substr($uuid, 12, 4) . '-' . substr($uuid, 16, 4) . '-' . substr($uuid, 20) . '.' . self::EXTENSIONS[$mime];
        $uploads = $this->dataDir . '/uploads';
        if (!is_dir($uploads) && !mkdir($uploads, 0700, true) && !is_dir($uploads)) throw new RuntimeException('Не удалось создать папку загрузок');
        $path = $uploads . '/' . $stored;
        $id = $this->db->transaction(function () use ($uid, $body, $path, $kind, $name, $mime, $stored): int {
            $used = (int)$this->db->one('SELECT COALESCE(SUM(size), 0) AS s FROM files WHERE user_id = ?', [$uid])['s'];
            if ($used + strlen($body) > 300 * 1024 * 1024) throw new DomainException('Превышен лимит хранилища (300 МБ)', 400);
            if (file_put_contents($path, $body, LOCK_EX) !== strlen($body)) throw new RuntimeException('Не удалось сохранить файл');
            chmod($path, 0600);
            try {
                $this->db->run('INSERT INTO files (user_id, kind, name, mime, size, path, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [$uid, $kind, $name, $mime, strlen($body), $stored, (new DateTimeImmutable('now', new DateTimeZone('UTC')))->format('Y-m-d\TH:i:s.v\Z')]);
                return $this->db->lastId();
            } catch (Throwable $error) {
                unlink($path);
                throw $error;
            }
        });
        return ['file' => ['id' => $id, 'url' => '/files/' . $id, 'name' => $name, 'mime' => $mime, 'size' => strlen($body), 'kind' => $kind]];
    }

    public function delete(array $user, int $id): array
    {
        $file = $this->db->one('SELECT id FROM files WHERE id = ? AND user_id = ?', [$id, (int)$user['id']]);
        if ($file === null) throw new DomainException('Файл не найден', 404);
        if ((int)$user['avatar_id'] === $id) $this->db->run('UPDATE users SET avatar_id = NULL WHERE id = ?', [(int)$user['id']]);
        $this->removeFile($id, (int)$user['id']);
        return ['ok' => true];
    }

    private function canView(array $viewer, array $file): bool
    {
        if ((int)$viewer['id'] === (int)$file['user_id']) return true;
        $owner = $this->db->one('SELECT * FROM users WHERE id = ?', [(int)$file['user_id']]);
        if ($owner === null || $owner['blocked']) return false;
        $id = (int)$file['id'];
        $uid = (int)$owner['id'];
        if ($file['kind'] === 'avatar') return (int)$owner['avatar_id'] === $id;
        if ($file['kind'] === 'post') return $this->db->one('SELECT 1 FROM posts WHERE file_id = ? AND user_id = ?', [$id, $uid]) !== null;
        if ($file['kind'] === 'target_photo') {
            $reviewer = ($viewer['is_admin'] || ($viewer['role'] === 'leader' && $viewer['verified'])) && !$viewer['blocked'];
            $canReview = $reviewer && ($viewer['is_admin'] || in_array($uid, (new Tasks($this->db))->subordinateIds($viewer), true));
            if ($canReview && $this->db->one("SELECT 1 FROM shooting_sessions s JOIN results r ON r.id = s.result_id AND r.user_id = s.user_id WHERE s.file_id = ? AND s.user_id = ? AND (r.status = 'pending' OR r.reviewed_by IS NOT NULL)", [$id, $uid]) !== null) return true;
        }
        if ($file['kind'] === 'document') {
            $pending = $owner['pending_role'] ?: (in_array($owner['role'], ['employee', 'leader'], true) && !$owner['verified'] ? $owner['role'] : null);
            return (bool)$viewer['is_admin'] && $pending !== null && $this->db->one('SELECT 1 FROM documents WHERE file_id = ? AND user_id = ? AND share_with_hr = 1', [$id, $uid]) !== null;
        }
        $visibility = json_decode($owner['visibility'] ?: '{}', true) ?: [];
        if ($file['kind'] === 'award_photo') return ($visibility['awards'] ?? true) === true && $this->db->one('SELECT 1 FROM awards WHERE photo_id = ? AND user_id = ?', [$id, $uid]) !== null;
        if ($file['kind'] === 'award_scan') return ($visibility['awards'] ?? true) === true && ($visibility['award_scans'] ?? false) === true && $this->db->one('SELECT 1 FROM awards WHERE scan_id = ? AND user_id = ?', [$id, $uid]) !== null;
        return false;
    }

    public function serve(?array $viewer, int $id, bool $download): void
    {
        $file = $this->db->one('SELECT * FROM files WHERE id = ?', [$id]);
        if ($viewer === null || $file === null || !$this->canView($viewer, $file)) {
            http_response_code($viewer === null ? 401 : 404);
            header('Content-Type: text/plain; charset=utf-8');
            header('Cache-Control: no-store');
            echo 'Not found';
            return;
        }
        $path = $this->dataDir . '/uploads/' . basename($file['path']);
        if (!is_file($path)) {
            http_response_code(404);
            header('Cache-Control: no-store');
            echo 'Not found';
            return;
        }
        if ($file['kind'] === 'document' && (int)$viewer['id'] !== (int)$file['user_id']) {
            $owner = $this->db->one('SELECT full_name, login FROM users WHERE id = ?', [(int)$file['user_id']]);
            $this->db->run('INSERT INTO audit_log (actor_id, actor_name, action, target, detail, created_at, target_user_id) VALUES (?, ?, ?, ?, ?, ?, ?)', [
                (int)$viewer['id'], $viewer['full_name'] ?: $viewer['login'], 'document.access', $owner['full_name'] ?: $owner['login'], 'Файл №' . $id,
                (new DateTimeImmutable('now', new DateTimeZone('UTC')))->format('Y-m-d\TH:i:s.v\Z'), (int)$file['user_id'],
            ]);
        }
        http_response_code(200);
        if ($file['mime'] !== 'application/pdf') header("Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox");
        header('Content-Type: ' . $file['mime']);
        header('Content-Length: ' . filesize($path));
        header('Cache-Control: private, no-store');
        header('Content-Disposition: ' . ($download ? 'attachment' : 'inline') . "; filename*=UTF-8''" . rawurlencode($file['name']));
        readfile($path);
    }
}

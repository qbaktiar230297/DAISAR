<?php
declare(strict_types=1);

require_once __DIR__ . '/Files.php';

final class Records
{
    private array $content;
    private Files $files;

    public function __construct(private Database $db, string $dataDir)
    {
        $this->files = new Files($db, $dataDir);
        $this->content = json_decode(file_get_contents(__DIR__ . '/content.json'), true, 64, JSON_THROW_ON_ERROR);
    }

    private static function clean(mixed $value, int $max): string
    {
        return mb_substr(trim(is_scalar($value) ? (string)$value : ''), 0, $max);
    }

    private static function now(): string
    {
        return (new DateTimeImmutable('now', new DateTimeZone('UTC')))->format('Y-m-d\TH:i:s.v\Z');
    }

    private static function validDate(string $value): bool
    {
        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $value)) return false;
        [$year, $month, $day] = array_map('intval', explode('-', $value));
        return checkdate($month, $day, $year);
    }

    private static function reviewPending(array $user): bool
    {
        return (bool)($user['pending_role'] ?: (in_array($user['role'], ['employee', 'leader'], true) && !$user['verified'] ? $user['role'] : null));
    }

    private function audit(array $user, string $action, string $detail, int $targetUserId): void
    {
        $this->db->run('INSERT INTO audit_log (actor_id, actor_name, action, target, detail, created_at, target_user_id) VALUES (?, ?, ?, ?, ?, ?, ?)', [
            (int)$user['id'], $user['full_name'] ?: $user['login'], $action, $user['full_name'] ?: $user['login'], $detail, self::now(), $targetUserId,
        ]);
    }

    public function avatar(array $user, array $body): array
    {
        $id = $this->files->ownFile($body['file_id'] ?? null, (int)$user['id'], ['avatar']);
        $old = $user['avatar_id'] === null ? null : (int)$user['avatar_id'];
        $this->db->run('UPDATE users SET avatar_id = ? WHERE id = ?', [$id, (int)$user['id']]);
        if ($old !== null && $old !== $id) $this->files->removeFile($old, (int)$user['id']);
        return ['avatar_url' => $id === null ? null : '/files/' . $id];
    }

    private function awardView(array $award, bool $includeScan = true): array
    {
        $photo = $award['photo_id'] ? $this->db->one("SELECT id FROM files WHERE id = ? AND user_id = ? AND kind = 'award_photo'", [(int)$award['photo_id'], (int)$award['user_id']]) : null;
        $scan = $includeScan && $award['scan_id'] ? $this->db->one("SELECT id, name, mime FROM files WHERE id = ? AND user_id = ? AND kind = 'award_scan'", [(int)$award['scan_id'], (int)$award['user_id']]) : null;
        return [
            'id' => (int)$award['id'], 'user_id' => (int)$award['user_id'], 'type' => $award['type'], 'title' => $award['title'], 'issuer' => $award['issuer'],
            'date' => $award['date'], 'description' => $award['description'], 'created_at' => $award['created_at'],
            'photo_url' => $photo === null ? null : '/files/' . $photo['id'],
            'scan' => $scan === null ? null : ['url' => '/files/' . $scan['id'], 'name' => $scan['name'], 'mime' => $scan['mime']],
        ];
    }

    private function awardBody(array $body, int $userId): array
    {
        $type = $body['type'] ?? null;
        if (!is_string($type) || !isset($this->content['AWARD_TYPES'][$type])) throw new DomainException('Выберите тип награды', 400);
        $title = self::clean($body['title'] ?? null, 160);
        if (mb_strlen($title) < 2) throw new DomainException('Укажите название награды', 400);
        $date = self::clean($body['date'] ?? null, 10);
        if ($date !== '' && !self::validDate($date)) throw new DomainException('Неверная дата', 400);
        if ($date !== '' && $date > date('Y-m-d')) throw new DomainException('Дата не может быть в будущем', 400);
        return [
            'type' => $type, 'title' => $title, 'issuer' => self::clean($body['issuer'] ?? null, 160), 'date' => $date,
            'description' => self::clean($body['description'] ?? null, 1000),
            'photo_id' => $this->files->ownFile($body['photo_id'] ?? null, $userId, ['award_photo']),
            'scan_id' => $this->files->ownFile($body['scan_id'] ?? null, $userId, ['award_scan']),
        ];
    }

    public function awards(array $viewer, mixed $requestedUserId, mixed $requestedType): array
    {
        $uid = $requestedUserId === null ? (int)$viewer['id'] : (int)$requestedUserId;
        $target = $this->db->one('SELECT * FROM users WHERE id = ? AND blocked = 0', [$uid]);
        if ($target === null) throw new DomainException('Профиль не найден', 404);
        $isMe = $uid === (int)$viewer['id'];
        $owner = UserDirectory::userCard($target, $isMe);
        $visibility = json_decode($target['visibility'] ?: '{}', true) ?: [];
        if (!$isMe && ($visibility['awards'] ?? true) !== true) return ['awards' => [], 'hidden' => true, 'owner' => $owner];
        $type = is_string($requestedType) && isset($this->content['AWARD_TYPES'][$requestedType]) ? $requestedType : null;
        $rows = $type === null
            ? $this->db->all('SELECT * FROM awards WHERE user_id = ? ORDER BY date DESC, id DESC', [$uid])
            : $this->db->all('SELECT * FROM awards WHERE user_id = ? AND type = ? ORDER BY date DESC, id DESC', [$uid, $type]);
        $includeScan = $isMe || ($visibility['award_scans'] ?? false) === true;
        return ['awards' => array_map(fn(array $row): array => $this->awardView($row, $includeScan), $rows), 'hidden' => false, 'owner' => $owner];
    }

    public function addAward(array $user, array $body): array
    {
        $uid = (int)$user['id'];
        $award = $this->awardBody($body, $uid);
        $this->db->run('INSERT INTO awards (user_id, type, title, issuer, date, description, photo_id, scan_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [
            $uid, $award['type'], $award['title'], $award['issuer'], $award['date'], $award['description'], $award['photo_id'], $award['scan_id'], self::now(),
        ]);
        $id = $this->db->lastId();
        $this->db->run('INSERT INTO notifications (user_id, text, link, created_at) VALUES (?, ?, ?, ?)', [$uid, 'Награда «' . $award['title'] . '» добавлена в ваш профиль.', '#/awards?type=' . $award['type'], self::now()]);
        return ['award' => $this->awardView($this->db->one('SELECT * FROM awards WHERE id = ?', [$id]))];
    }

    public function updateAward(array $user, int $id, array $body): array
    {
        $uid = (int)$user['id'];
        $old = $this->db->one('SELECT * FROM awards WHERE id = ? AND user_id = ?', [$id, $uid]);
        if ($old === null) throw new DomainException('Награда не найдена', 404);
        $award = $this->awardBody(array_replace($old, $body), $uid);
        $this->db->run('UPDATE awards SET type = ?, title = ?, issuer = ?, date = ?, description = ?, photo_id = ?, scan_id = ? WHERE id = ?', [
            $award['type'], $award['title'], $award['issuer'], $award['date'], $award['description'], $award['photo_id'], $award['scan_id'], $id,
        ]);
        if ($old['photo_id'] && (int)$old['photo_id'] !== $award['photo_id']) $this->files->removeFile((int)$old['photo_id'], $uid);
        if ($old['scan_id'] && (int)$old['scan_id'] !== $award['scan_id']) $this->files->removeFile((int)$old['scan_id'], $uid);
        return ['award' => $this->awardView($this->db->one('SELECT * FROM awards WHERE id = ?', [$id]))];
    }

    public function deleteAward(array $user, int $id): array
    {
        $uid = (int)$user['id'];
        $award = $this->db->one('SELECT * FROM awards WHERE id = ? AND user_id = ?', [$id, $uid]);
        if ($award === null) throw new DomainException('Награда не найдена', 404);
        $this->db->run('DELETE FROM awards WHERE id = ?', [$id]);
        if ($award['photo_id']) $this->files->removeFile((int)$award['photo_id'], $uid);
        if ($award['scan_id']) $this->files->removeFile((int)$award['scan_id'], $uid);
        return ['ok' => true];
    }

    private function documentView(array $document): array
    {
        $file = $document['file_id'] ? $this->db->one('SELECT id, name, mime, size FROM files WHERE id = ?', [(int)$document['file_id']]) : null;
        return [
            'id' => (int)$document['id'], 'title' => $document['title'], 'category' => $document['category'], 'expires' => $document['expires'],
            'created_at' => $document['created_at'], 'share_with_hr' => (bool)$document['share_with_hr'],
            'file' => $file === null ? null : ['url' => '/files/' . $file['id'], 'name' => $file['name'], 'mime' => $file['mime'], 'size' => (int)$file['size']],
        ];
    }

    public function documents(array $user, mixed $requestedUserId): array
    {
        if ($requestedUserId !== null && (int)$requestedUserId !== (int)$user['id']) return ['documents' => [], 'hidden' => true];
        $rows = $this->db->all('SELECT * FROM documents WHERE user_id = ? ORDER BY id DESC', [(int)$user['id']]);
        return ['documents' => array_map($this->documentView(...), $rows), 'categories' => $this->content['DOC_CATEGORIES'], 'review_pending' => self::reviewPending($user)];
    }

    public function addDocument(array $user, array $body): array
    {
        $uid = (int)$user['id'];
        $title = self::clean($body['title'] ?? null, 160);
        if (mb_strlen($title) < 2) throw new DomainException('Укажите название документа', 400);
        $category = in_array($body['category'] ?? null, $this->content['DOC_CATEGORIES'], true) ? $body['category'] : 'Другое';
        $expires = self::clean($body['expires'] ?? null, 10);
        if ($expires !== '' && !self::validDate($expires)) throw new DomainException('Неверная дата', 400);
        $fileId = $this->files->ownFile($body['file_id'] ?? null, $uid, ['document']);
        if (!$fileId) throw new DomainException('Прикрепите файл документа', 400);
        $share = ($body['share_with_hr'] ?? null) === true;
        if ($share && !self::reviewPending($user)) throw new DomainException('Сначала подайте заявку на подтверждение статуса', 400);
        $id = $this->db->transaction(function () use ($user, $uid, $title, $category, $expires, $fileId, $share): int {
            $this->db->run('INSERT INTO documents (user_id, title, category, expires, file_id, created_at, share_with_hr) VALUES (?, ?, ?, ?, ?, ?, ?)', [$uid, $title, $category, $expires, $fileId, self::now(), $share ? 1 : 0]);
            $id = $this->db->lastId();
            if ($share) $this->audit($user, 'document.share', 'Файл №' . $fileId, $uid);
            return $id;
        });
        return ['document' => $this->documentView($this->db->one('SELECT * FROM documents WHERE id = ?', [$id]))];
    }

    public function shareDocument(array $user, int $id, array $body): array
    {
        $uid = (int)$user['id'];
        $document = $this->db->one('SELECT * FROM documents WHERE id = ? AND user_id = ?', [$id, $uid]);
        if ($document === null) throw new DomainException('Документ не найден', 404);
        $share = $body['share_with_hr'] ?? null;
        if (!is_bool($share)) throw new DomainException('Укажите, доступен ли документ кадровой службе', 400);
        if ($share && (!$document['file_id'] || !self::reviewPending($user))) throw new DomainException($document['file_id'] ? 'Сначала подайте заявку на подтверждение статуса' : 'У документа нет файла', 400);
        $this->db->transaction(function () use ($user, $id, $share, $document, $uid): void {
            $changed = $this->db->run('UPDATE documents SET share_with_hr = ? WHERE id = ? AND share_with_hr <> ?', [$share ? 1 : 0, $id, $share ? 1 : 0]);
            if ($changed) $this->audit($user, $share ? 'document.share' : 'document.revoke', $document['file_id'] ? 'Файл №' . $document['file_id'] : '', $uid);
        });
        return ['ok' => true];
    }

    public function deleteDocument(array $user, int $id): array
    {
        $uid = (int)$user['id'];
        $document = $this->db->one('SELECT * FROM documents WHERE id = ? AND user_id = ?', [$id, $uid]);
        if ($document === null) throw new DomainException('Документ не найден', 404);
        $this->db->run('DELETE FROM documents WHERE id = ?', [$id]);
        if ($document['file_id']) $this->files->removeFile((int)$document['file_id'], $uid);
        return ['ok' => true];
    }
}

<?php
declare(strict_types=1);

final class News
{
    public function __construct(private Database $db) {}

    private static function now(): string
    {
        return (new DateTimeImmutable('now', new DateTimeZone('UTC')))->format('Y-m-d\TH:i:s.v\Z');
    }

    private static function clean(mixed $value, int $max): string
    {
        return mb_substr(trim(is_scalar($value) ? (string)$value : ''), 0, $max);
    }

    private function author(?int $id): ?array
    {
        if (!$id) return null;
        $user = $this->db->one('SELECT * FROM users WHERE id = ?', [$id]);
        if ($user === null) return null;
        $visibility = json_decode($user['visibility'] ?: '{}', true) ?: [];
        $service = array_key_exists('service', $visibility) ? (bool)$visibility['service'] : true;
        return [
            'id' => (int)$user['id'], 'role' => $user['role'], 'full_name' => $user['full_name'] ?: $user['login'], 'login' => $user['login'],
            'rank' => $service ? $user['rank'] : '', 'position' => $service ? $user['position'] : '', 'department' => $service ? $user['department'] : '',
            'avatar_url' => $user['avatar_id'] ? '/files/' . $user['avatar_id'] : null,
            'verified' => !in_array($user['role'], ['employee', 'leader'], true) || (bool)$user['verified'],
        ];
    }

    private function view(array $row): array
    {
        return [
            'id' => (int)$row['id'], 'title' => $row['title'], 'body' => $row['body'], 'department' => $row['department'],
            'pinned' => (bool)$row['pinned'], 'created_at' => $row['created_at'],
            'author' => $this->author($row['created_by'] === null ? null : (int)$row['created_by']),
        ];
    }

    private function audit(array $user, string $action, string $target, string $detail = ''): void
    {
        $this->db->run('INSERT INTO audit_log (actor_id, actor_name, action, target, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)', [
            (int)$user['id'], $user['full_name'] ?: $user['login'], $action, mb_substr($target, 0, 200), mb_substr($detail, 0, 500), self::now(),
        ]);
    }

    public function list(array $user, mixed $requestedLimit): array
    {
        $limit = max(1, min(50, (int)$requestedLimit ?: 30));
        $rows = $user['is_admin']
            ? $this->db->all('SELECT * FROM announcements ORDER BY pinned DESC, id DESC LIMIT ?', [$limit])
            : $this->db->all("SELECT * FROM announcements WHERE department = '' OR department = ? ORDER BY pinned DESC, id DESC LIMIT ?", [$user['department'], $limit]);
        return ['items' => array_map($this->view(...), $rows), 'can_post' => (bool)($user['is_admin'] || ($user['role'] === 'leader' && $user['verified']))];
    }

    public function create(array $user, array $body): array
    {
        if (!$user['is_admin'] && !($user['role'] === 'leader' && $user['verified'])) throw new DomainException('Публиковать объявления могут администратор и подтверждённый руководитель', 403);
        $title = self::clean($body['title'] ?? null, 160);
        $text = self::clean($body['body'] ?? null, 3000);
        if (mb_strlen($title) < 3) throw new DomainException('Укажите заголовок', 400);
        $department = $user['is_admin'] ? self::clean($body['department'] ?? null, 160) : $user['department'];
        if ($user['is_admin'] && $department !== '') {
            $found = $this->db->one('SELECT name FROM departments WHERE name = ? COLLATE NOCASE', [$department]);
            if ($found !== null) $department = $found['name'];
            elseif ((int)$this->db->one('SELECT COUNT(*) AS n FROM departments')['n'] > 0) throw new DomainException('Подразделение не найдено', 400);
        }
        $id = $this->db->transaction(function () use ($user, $body, $title, $text, $department): int {
            $this->db->run('INSERT INTO announcements (title, body, department, pinned, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)', [
                $title, $text, $department, $user['is_admin'] && !empty($body['pinned']) ? 1 : 0, (int)$user['id'], self::now(),
            ]);
            $id = $this->db->lastId();
            $targets = $department !== ''
                ? $this->db->all('SELECT id FROM users WHERE department = ? AND id != ? AND blocked = 0 LIMIT 2000', [$department, (int)$user['id']])
                : $this->db->all('SELECT id FROM users WHERE id != ? AND blocked = 0 LIMIT 2000', [(int)$user['id']]);
            foreach ($targets as $target) $this->db->run('INSERT INTO notifications (user_id, text, link, created_at) VALUES (?, ?, ?, ?)', [(int)$target['id'], 'Объявление: ' . $title, '#/news', self::now()]);
            $this->audit($user, 'announcement.create', $title, $department ?: 'все');
            return $id;
        });
        return ['item' => $this->view($this->db->one('SELECT * FROM announcements WHERE id = ?', [$id]))];
    }

    public function delete(array $user, int $id): array
    {
        $row = $this->db->one('SELECT * FROM announcements WHERE id = ?', [$id]);
        if ($row === null || ((int)$row['created_by'] !== (int)$user['id'] && !$user['is_admin'])) throw new DomainException('Объявление не найдено', 404);
        $this->db->transaction(function () use ($user, $row): void {
            $this->db->run('DELETE FROM announcements WHERE id = ?', [$row['id']]);
            $this->audit($user, 'announcement.delete', $row['title']);
        });
        return ['ok' => true];
    }
}

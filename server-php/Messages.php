<?php
declare(strict_types=1);

require_once __DIR__ . '/Directory.php';

final class Messages
{
    public function __construct(private Database $db) {}

    private static function now(): string
    {
        return (new DateTimeImmutable('now', new DateTimeZone('UTC')))->format('Y-m-d\TH:i:s.v\Z');
    }

    public function threads(array $user): array
    {
        $uid = (int)$user['id'];
        $rows = $this->db->all('SELECT * FROM messages WHERE id IN (SELECT MAX(id) FROM messages WHERE from_id = ? OR to_id = ? GROUP BY CASE WHEN from_id = ? THEN to_id ELSE from_id END) ORDER BY id DESC', [$uid, $uid, $uid]);
        $threads = [];
        foreach ($rows as $row) {
            $peerId = (int)$row['from_id'] === $uid ? (int)$row['to_id'] : (int)$row['from_id'];
            $peer = $this->db->one('SELECT * FROM users WHERE id = ?', [$peerId]);
            if ($peer === null) continue;
            $unread = (int)$this->db->one('SELECT COUNT(*) AS n FROM messages WHERE from_id = ? AND to_id = ? AND read_at IS NULL', [$peerId, $uid])['n'];
            $threads[] = ['peer' => UserDirectory::userCard($peer), 'last' => ['body' => $row['body'], 'created_at' => $row['created_at'], 'mine' => (int)$row['from_id'] === $uid], 'unread' => $unread];
        }
        return ['threads' => $threads];
    }

    public function with(array $user, int $peerId, mixed $after): array
    {
        $peer = $this->db->one('SELECT * FROM users WHERE id = ?', [$peerId]);
        if ($peer === null) throw new DomainException('Пользователь не найден', 404);
        $uid = (int)$user['id'];
        $this->db->run('UPDATE messages SET read_at = ? WHERE from_id = ? AND to_id = ? AND read_at IS NULL', [self::now(), $peerId, $uid]);
        $after = max(0, (int)$after);
        $rows = $this->db->all('SELECT * FROM (SELECT * FROM messages WHERE ((from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?)) AND id > ? ORDER BY id DESC LIMIT 200) ORDER BY id', [$uid, $peerId, $peerId, $uid, $after]);
        $readUpto = (int)$this->db->one('SELECT MAX(id) AS m FROM messages WHERE from_id = ? AND to_id = ? AND read_at IS NOT NULL', [$uid, $peerId])['m'];
        $messages = array_map(static fn(array $row): array => ['id' => (int)$row['id'], 'body' => $row['body'], 'created_at' => $row['created_at'], 'mine' => (int)$row['from_id'] === $uid], $rows);
        return ['peer' => UserDirectory::userCard($peer), 'read_upto' => $readUpto, 'messages' => $messages];
    }

    public function send(array $user, array $body): array
    {
        $uid = (int)$user['id'];
        $to = (int)($body['to'] ?? 0);
        $text = mb_substr(trim(is_scalar($body['body'] ?? null) ? (string)$body['body'] : ''), 0, 2000);
        if ($text === '') throw new DomainException('Введите сообщение', 400);
        if ($to === $uid) throw new DomainException('Нельзя написать самому себе', 400);
        if ($this->db->one('SELECT 1 FROM users WHERE id = ?', [$to]) === null) throw new DomainException('Пользователь не найден', 404);
        $since = (new DateTimeImmutable('-60 seconds', new DateTimeZone('UTC')))->format('Y-m-d\TH:i:s.v\Z');
        $recent = (int)$this->db->one('SELECT COUNT(*) AS n FROM messages WHERE from_id = ? AND created_at > ?', [$uid, $since])['n'];
        if ($recent >= 30) throw new DomainException('Слишком много сообщений за минуту', 429);
        $now = self::now();
        $this->db->run('INSERT INTO messages (from_id, to_id, body, created_at) VALUES (?, ?, ?, ?)', [$uid, $to, $text, $now]);
        return ['message' => ['id' => $this->db->lastId(), 'body' => $text, 'created_at' => $now, 'mine' => true]];
    }
}

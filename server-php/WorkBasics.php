<?php
declare(strict_types=1);

final class WorkBasics
{
    private const NOTE_COLORS = ['orange', 'blue', 'green', 'purple', 'gold'];
    private array $content;

    public function __construct(private Database $db)
    {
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

    public function handle(string $method, string $path, array $user, array $body): array
    {
        $uid = (int)$user['id'];
        if ($path === '/api/notes') {
            if ($method === 'GET') return ['notes' => $this->db->all('SELECT * FROM notes WHERE user_id = ? ORDER BY updated_at DESC', [$uid])];
            if ($method === 'POST') {
                $title = self::clean($body['title'] ?? null, 120);
                $text = self::clean($body['body'] ?? null, 5000);
                if ($title === '' && $text === '') throw new DomainException('Заметка пустая', 400);
                $color = in_array($body['color'] ?? null, self::NOTE_COLORS, true) ? $body['color'] : 'orange';
                $now = self::now();
                $this->db->run('INSERT INTO notes (user_id, title, body, color, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)', [$uid, $title, $text, $color, $now, $now]);
                return ['note' => $this->db->one('SELECT * FROM notes WHERE id = ?', [$this->db->lastId()])];
            }
        }
        if (preg_match('#^/api/notes/(\d+)$#', $path, $match)) {
            $id = (int)$match[1];
            if ($method === 'DELETE') {
                $this->db->run('DELETE FROM notes WHERE id = ? AND user_id = ?', [$id, $uid]);
                return ['ok' => true];
            }
            if ($method === 'PATCH') {
                $note = $this->db->one('SELECT * FROM notes WHERE id = ? AND user_id = ?', [$id, $uid]);
                if ($note === null) throw new DomainException('Заметка не найдена', 404);
                $title = array_key_exists('title', $body) ? self::clean($body['title'], 120) : $note['title'];
                $text = array_key_exists('body', $body) ? self::clean($body['body'], 5000) : $note['body'];
                $color = in_array($body['color'] ?? null, self::NOTE_COLORS, true) ? $body['color'] : $note['color'];
                $this->db->run('UPDATE notes SET title = ?, body = ?, color = ?, updated_at = ? WHERE id = ?', [$title, $text, $color, self::now(), $id]);
                return ['note' => $this->db->one('SELECT * FROM notes WHERE id = ?', [$id])];
            }
        }
        if ($path === '/api/plan') {
            if ($method === 'GET') return ['items' => $this->db->all("SELECT * FROM plan_items WHERE user_id = ? ORDER BY done, CASE WHEN due = '' THEN 1 ELSE 0 END, due, id", [$uid])];
            if ($method === 'POST') {
                $title = self::clean($body['title'] ?? null, 160);
                if (mb_strlen($title) < 2) throw new DomainException('Опишите цель', 400);
                $due = self::clean($body['due'] ?? null, 10);
                if ($due !== '' && !self::validDate($due)) throw new DomainException('Неверная дата', 400);
                $this->db->run('INSERT INTO plan_items (user_id, title, due, done, created_at) VALUES (?, ?, ?, 0, ?)', [$uid, $title, $due, self::now()]);
                return ['item' => $this->db->one('SELECT * FROM plan_items WHERE id = ?', [$this->db->lastId()])];
            }
        }
        if (preg_match('#^/api/plan/(\d+)$#', $path, $match)) {
            $id = (int)$match[1];
            if ($method === 'DELETE') {
                $this->db->run('DELETE FROM plan_items WHERE id = ? AND user_id = ?', [$id, $uid]);
                return ['ok' => true];
            }
            if ($method === 'PATCH') {
                $item = $this->db->one('SELECT * FROM plan_items WHERE id = ? AND user_id = ?', [$id, $uid]);
                if ($item === null) throw new DomainException('Пункт не найден', 404);
                $done = array_key_exists('done', $body) ? (empty($body['done']) ? 0 : 1) : (int)$item['done'];
                $title = array_key_exists('title', $body) ? (self::clean($body['title'], 160) ?: $item['title']) : $item['title'];
                $this->db->run('UPDATE plan_items SET done = ?, title = ? WHERE id = ?', [$done, $title, $id]);
                return ['item' => $this->db->one('SELECT * FROM plan_items WHERE id = ?', [$id])];
            }
        }
        if ($path === '/api/counters' && $method === 'GET') {
            return [
                'messages' => (int)$this->db->one('SELECT COUNT(*) AS n FROM messages WHERE to_id = ? AND read_at IS NULL', [$uid])['n'],
                'notifications' => (int)$this->db->one('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read = 0', [$uid])['n'],
            ];
        }
        if ($path === '/api/notifications') {
            if ($method === 'GET') return ['items' => $this->db->all('SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 60', [$uid])];
        }
        if ($path === '/api/notifications/read' && $method === 'POST') {
            if (!empty($body['id'])) $this->db->run('UPDATE notifications SET read = 1 WHERE id = ? AND user_id = ?', [(int)$body['id'], $uid]);
            else $this->db->run('UPDATE notifications SET read = 1 WHERE user_id = ?', [$uid]);
            return ['ok' => true];
        }
        if ($path === '/api/notifications/clear' && $method === 'POST') {
            $this->db->run('DELETE FROM notifications WHERE user_id = ?', [$uid]);
            return ['ok' => true];
        }
        if ($path === '/api/bookmarks') {
            if ($method === 'GET') {
                $items = $this->db->all('SELECT * FROM bookmarks WHERE user_id = ? ORDER BY created_at DESC', [$uid]);
                foreach ($items as &$item) {
                    $item['link'] = match ($item['kind']) {
                        'user' => '#/u/' . $item['ref'],
                        'course' => '#/prep/courses/' . $item['ref'],
                        default => '#/prep/npa',
                    };
                }
                return ['items' => $items];
            }
            if ($method === 'POST') {
                $kind = $body['kind'] ?? null;
                $ref = is_scalar($body['ref'] ?? null) ? (string)$body['ref'] : '';
                $title = null;
                if ($kind === 'npa') {
                    foreach ($this->content['NPA'] as $item) if ($item['id'] === $ref) { $title = $item['title']; break; }
                } elseif ($kind === 'course') {
                    foreach ($this->content['COURSES'] as $item) if ($item['id'] === $ref) { $title = $item['title']; break; }
                } elseif ($kind === 'user') {
                    $target = ctype_digit($ref) ? $this->db->one('SELECT full_name, login FROM users WHERE id = ?', [(int)$ref]) : null;
                    $title = $target === null ? null : ($target['full_name'] ?: $ref);
                } else {
                    throw new DomainException('Неверный тип', 400);
                }
                if (!$title) throw new DomainException('Объект не найден', 404);
                $old = $this->db->one('SELECT 1 FROM bookmarks WHERE user_id = ? AND kind = ? AND ref = ?', [$uid, $kind, $ref]);
                if ($old !== null) {
                    $this->db->run('DELETE FROM bookmarks WHERE user_id = ? AND kind = ? AND ref = ?', [$uid, $kind, $ref]);
                    return ['bookmarked' => false];
                }
                $this->db->run('INSERT INTO bookmarks (user_id, kind, ref, title, created_at) VALUES (?, ?, ?, ?, ?)', [$uid, $kind, $ref, $title, self::now()]);
                return ['bookmarked' => true];
            }
        }
        if ($path === '/api/requests') {
            if ($method === 'GET') {
                $requests = $this->db->all('SELECT * FROM requests WHERE user_id = ? ORDER BY id DESC LIMIT 50', [$uid]);
                $titles = array_column($this->content['REQUEST_TYPES'], 'title', 'id');
                foreach ($requests as &$request) $request['title'] = $titles[$request['type']] ?? $request['type'];
                return ['requests' => $requests];
            }
            if ($method === 'POST') {
                if (in_array($user['role'], ['employee', 'leader'], true) && !$user['verified']) throw new DomainException('Служебные заявки доступны после подтверждения статуса кадровой службой', 403);
                $types = array_column($this->content['REQUEST_TYPES'], null, 'id');
                $type = $types[$body['type'] ?? ''] ?? null;
                if ($type === null) throw new DomainException('Выберите тип заявки', 400);
                $text = self::clean($body['text'] ?? null, 1000);
                if (mb_strlen($text) < 5) throw new DomainException('Опишите заявку подробнее', 400);
                $id = $this->db->transaction(function () use ($uid, $user, $type, $text): int {
                    $this->db->run("INSERT INTO requests (user_id, type, text, status, created_at) VALUES (?, ?, ?, 'pending', ?)", [$uid, $type['id'], $text, self::now()]);
                    $id = $this->db->lastId();
                    if ($user['department'] !== '') {
                        foreach ($this->db->all("SELECT id FROM users WHERE role = 'leader' AND verified = 1 AND department = ?", [$user['department']]) as $leader) {
                            $this->db->run('INSERT INTO notifications (user_id, text, link, created_at) VALUES (?, ?, ?, ?)', [(int)$leader['id'], 'Новая заявка «' . $type['title'] . '» от ' . ($user['full_name'] ?: $user['login']), '#/team/tasks', self::now()]);
                        }
                    }
                    return $id;
                });
                return ['request' => [...$this->db->one('SELECT * FROM requests WHERE id = ?', [$id]), 'title' => $type['title']]];
            }
        }
        if ($method === 'DELETE' && preg_match('#^/api/requests/(\d+)$#', $path, $match)) {
            $request = $this->db->one('SELECT * FROM requests WHERE id = ? AND user_id = ?', [(int)$match[1], $uid]);
            if ($request === null) throw new DomainException('Заявка не найдена', 404);
            if ($request['status'] !== 'pending') throw new DomainException('Рассмотренную заявку удалить нельзя', 400);
            $this->db->run('DELETE FROM requests WHERE id = ?', [(int)$request['id']]);
            return ['ok' => true];
        }
        throw new DomainException('Метод не поддерживается', 405);
    }
}

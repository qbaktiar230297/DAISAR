<?php
declare(strict_types=1);

require_once __DIR__ . '/Directory.php';

final class Social
{
    public function __construct(private Database $db) {}

    private static function clean(mixed $value, int $max): string
    {
        return mb_substr(trim(is_scalar($value) ? (string)$value : ''), 0, $max);
    }

    private static function now(): string
    {
        return (new DateTimeImmutable('now', new DateTimeZone('UTC')))->format('Y-m-d\TH:i:s.v\Z');
    }

    private function notify(int $uid, string $text): void
    {
        $this->db->run('INSERT INTO notifications (user_id, text, link, created_at) VALUES (?, ?, ?, ?)', [$uid, $text, '#/community', self::now()]);
    }

    private function postView(array $post, array $user): array
    {
        $author = $this->db->one('SELECT * FROM users WHERE id = ?', [(int)$post['user_id']]);
        $id = (int)$post['id'];
        $uid = (int)$user['id'];
        return [
            'can_delete' => (int)$post['user_id'] === $uid || (bool)$user['is_admin'],
            'comments' => (int)$this->db->one('SELECT COUNT(*) AS n FROM post_comments WHERE post_id = ?', [$id])['n'],
            'id' => $id, 'body' => $post['body'], 'created_at' => $post['created_at'], 'image_url' => $post['file_id'] ? '/files/' . $post['file_id'] : null,
            'author' => $author === null ? null : UserDirectory::userCard($author),
            'likes' => (int)$this->db->one('SELECT COUNT(*) AS n FROM post_likes WHERE post_id = ?', [$id])['n'],
            'liked' => $this->db->one('SELECT 1 FROM post_likes WHERE post_id = ? AND user_id = ?', [$id, $uid]) !== null,
            'mine' => (int)$post['user_id'] === $uid,
        ];
    }

    public function posts(array $user): array
    {
        return ['posts' => array_map(fn(array $row): array => $this->postView($row, $user), $this->db->all('SELECT * FROM posts ORDER BY id DESC LIMIT 50'))];
    }

    public function createPost(array $user, array $body): array
    {
        $text = self::clean($body['body'] ?? null, 1500);
        if (mb_strlen($text) < 2) throw new DomainException('Напишите текст публикации', 400);
        $fileId = null;
        if (!empty($body['file_id'])) {
            $file = $this->db->one("SELECT id FROM files WHERE id = ? AND user_id = ? AND kind = 'post'", [(int)$body['file_id'], (int)$user['id']]);
            if ($file === null) throw new DomainException('Изображение не найдено', 400);
            $fileId = (int)$file['id'];
        }
        $this->db->run('INSERT INTO posts (user_id, body, file_id, created_at) VALUES (?, ?, ?, ?)', [(int)$user['id'], $text, $fileId, self::now()]);
        return ['post' => $this->postView($this->db->one('SELECT * FROM posts WHERE id = ?', [$this->db->lastId()]), $user)];
    }

    public function deletePost(array $user, int $id): array
    {
        $post = $user['is_admin'] ? $this->db->one('SELECT * FROM posts WHERE id = ?', [$id]) : $this->db->one('SELECT * FROM posts WHERE id = ? AND user_id = ?', [$id, (int)$user['id']]);
        if ($post === null) throw new DomainException('Публикация не найдена', 404);
        $this->db->run('DELETE FROM posts WHERE id = ?', [$id]);
        return ['ok' => true];
    }

    public function like(array $user, int $id): array
    {
        $post = $this->db->one('SELECT * FROM posts WHERE id = ?', [$id]);
        if ($post === null) throw new DomainException('Публикация не найдена', 404);
        $uid = (int)$user['id'];
        $old = $this->db->one('SELECT 1 FROM post_likes WHERE post_id = ? AND user_id = ?', [$id, $uid]);
        $this->db->transaction(function () use ($post, $id, $uid, $user, $old): void {
            if ($old !== null) $this->db->run('DELETE FROM post_likes WHERE post_id = ? AND user_id = ?', [$id, $uid]);
            else {
                $this->db->run('INSERT INTO post_likes (post_id, user_id) VALUES (?, ?)', [$id, $uid]);
                if ((int)$post['user_id'] !== $uid) $this->notify((int)$post['user_id'], ($user['full_name'] ?: $user['login']) . ' оценил(а) вашу публикацию');
            }
        });
        return ['liked' => $old === null, 'likes' => (int)$this->db->one('SELECT COUNT(*) AS n FROM post_likes WHERE post_id = ?', [$id])['n']];
    }

    private function commentView(array $comment, array $user): array
    {
        $author = $this->db->one('SELECT * FROM users WHERE id = ?', [(int)$comment['user_id']]);
        return ['id' => (int)$comment['id'], 'body' => $comment['body'], 'created_at' => $comment['created_at'], 'author' => $author === null ? null : UserDirectory::userCard($author), 'can_delete' => (int)$comment['user_id'] === (int)$user['id'] || (bool)$user['is_admin']];
    }

    public function comments(array $user, int $postId): array
    {
        if ($this->db->one('SELECT 1 FROM posts WHERE id = ?', [$postId]) === null) throw new DomainException('Публикация не найдена', 404);
        return ['comments' => array_map(fn(array $row): array => $this->commentView($row, $user), $this->db->all('SELECT * FROM post_comments WHERE post_id = ? ORDER BY id LIMIT 200', [$postId]))];
    }

    public function addComment(array $user, int $postId, array $body): array
    {
        $post = $this->db->one('SELECT * FROM posts WHERE id = ?', [$postId]);
        if ($post === null) throw new DomainException('Публикация не найдена', 404);
        $text = self::clean($body['body'] ?? null, 800);
        if ($text === '') throw new DomainException('Напишите комментарий', 400);
        $uid = (int)$user['id'];
        $since = (new DateTimeImmutable('-60 seconds', new DateTimeZone('UTC')))->format('Y-m-d\TH:i:s.v\Z');
        $recent = (int)$this->db->one('SELECT COUNT(*) AS n FROM post_comments WHERE user_id = ? AND created_at > ?', [$uid, $since])['n'];
        if ($recent >= 20) throw new DomainException('Слишком много комментариев за минуту', 429);
        $id = $this->db->transaction(function () use ($user, $post, $postId, $uid, $text): int {
            $this->db->run('INSERT INTO post_comments (post_id, user_id, body, created_at) VALUES (?, ?, ?, ?)', [$postId, $uid, $text, self::now()]);
            $id = $this->db->lastId();
            if ((int)$post['user_id'] !== $uid) $this->notify((int)$post['user_id'], ($user['full_name'] ?: $user['login']) . ' прокомментировал(а) вашу публикацию');
            return $id;
        });
        return ['comment' => $this->commentView($this->db->one('SELECT * FROM post_comments WHERE id = ?', [$id]), $user), 'count' => (int)$this->db->one('SELECT COUNT(*) AS n FROM post_comments WHERE post_id = ?', [$postId])['n']];
    }

    public function deleteComment(array $user, int $postId, int $commentId): array
    {
        $comment = $this->db->one('SELECT * FROM post_comments WHERE id = ? AND post_id = ?', [$commentId, $postId]);
        if ($comment === null || ((int)$comment['user_id'] !== (int)$user['id'] && !$user['is_admin'])) throw new DomainException('Комментарий не найден', 404);
        $this->db->run('DELETE FROM post_comments WHERE id = ?', [$commentId]);
        return ['count' => (int)$this->db->one('SELECT COUNT(*) AS n FROM post_comments WHERE post_id = ?', [$postId])['n']];
    }

    private function eventView(array $event, array $user): array
    {
        $id = (int)$event['id'];
        $uid = (int)$user['id'];
        return [...$event, 'can_delete' => (int)$event['created_by'] === $uid || (bool)$user['is_admin'],
            'signups' => (int)$this->db->one('SELECT COUNT(*) AS n FROM event_signups WHERE event_id = ?', [$id])['n'],
            'joined' => $this->db->one('SELECT 1 FROM event_signups WHERE event_id = ? AND user_id = ?', [$id, $uid]) !== null];
    }

    public function events(array $user): array
    {
        return ['events' => array_map(fn(array $row): array => $this->eventView($row, $user), $this->db->all('SELECT * FROM events ORDER BY date'))];
    }

    public function signup(array $user, int $eventId): array
    {
        $event = $this->db->one('SELECT * FROM events WHERE id = ?', [$eventId]);
        if ($event === null) throw new DomainException('Мероприятие не найдено', 404);
        $uid = (int)$user['id'];
        $old = $this->db->one('SELECT 1 FROM event_signups WHERE event_id = ? AND user_id = ?', [$eventId, $uid]);
        if ($old !== null) $this->db->run('DELETE FROM event_signups WHERE event_id = ? AND user_id = ?', [$eventId, $uid]);
        else $this->db->run('INSERT INTO event_signups (event_id, user_id) VALUES (?, ?)', [$eventId, $uid]);
        return ['event' => $this->eventView($event, $user)];
    }

    public function createEvent(array $user, array $body): array
    {
        if (!in_array($user['role'], ['leader', 'veteran'], true) && !$user['is_admin']) throw new DomainException('Недостаточно прав', 403);
        $title = self::clean($body['title'] ?? null, 160);
        if (mb_strlen($title) < 3) throw new DomainException('Укажите название', 400);
        $date = self::clean($body['date'] ?? null, 10);
        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $date)) throw new DomainException('Укажите дату', 400);
        [$year, $month, $day] = array_map('intval', explode('-', $date));
        if (!checkdate($month, $day, $year)) throw new DomainException('Укажите дату', 400);
        $this->db->run("INSERT INTO events (title, description, date, place, audience, created_by) VALUES (?, ?, ?, ?, 'all', ?)", [$title, self::clean($body['description'] ?? null, 1000), $date, self::clean($body['place'] ?? null, 160), (int)$user['id']]);
        return ['event' => $this->eventView($this->db->one('SELECT * FROM events WHERE id = ?', [$this->db->lastId()]), $user)];
    }

    public function deleteEvent(array $user, int $id): array
    {
        $event = $this->db->one('SELECT * FROM events WHERE id = ?', [$id]);
        if ($event === null || ((int)$event['created_by'] !== (int)$user['id'] && !$user['is_admin'])) throw new DomainException('Мероприятие не найдено', 404);
        $this->db->run('DELETE FROM events WHERE id = ?', [$id]);
        return ['ok' => true];
    }

    public function info(): array
    {
        $content = json_decode(file_get_contents(__DIR__ . '/content.json'), true, 64, JSON_THROW_ON_ERROR);
        return ['items' => $content['VETERAN_INFO']];
    }
}

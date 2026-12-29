<?php
declare(strict_types=1);

require_once __DIR__ . '/Directory.php';

final class Tasks
{
    private const PRIORITIES = ['low', 'normal', 'high'];
    private const STATUSES = ['new', 'progress', 'done'];

    public function __construct(private Database $db) {}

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

    public function descendantDepartments(string $name): array
    {
        $root = $this->db->one('SELECT id FROM departments WHERE name = ? COLLATE NOCASE', [$name]);
        if ($root === null) return [];
        $departments = $this->db->all('SELECT id, name, parent_id FROM departments');
        $children = [];
        $queue = [(int)$root['id']];
        $seen = [(int)$root['id'] => true];
        while ($queue) {
            $id = array_shift($queue);
            foreach ($departments as $department) {
                if ((int)$department['parent_id'] !== $id || isset($seen[(int)$department['id']])) continue;
                $seen[(int)$department['id']] = true;
                $queue[] = (int)$department['id'];
                $children[] = $department['name'];
            }
        }
        return $children;
    }

    public function subordinateIds(array $leader): array
    {
        if ($leader['role'] !== 'leader' || !$leader['department'] || !$leader['verified'] || $leader['blocked']) return [];
        $children = array_map('mb_strtolower', $this->descendantDepartments($leader['department']));
        $own = mb_strtolower($leader['department']);
        $ids = [];
        foreach ($this->db->all("SELECT id, role, department FROM users WHERE role IN ('employee', 'leader') AND verified = 1 AND blocked = 0 AND id != ?", [(int)$leader['id']]) as $user) {
            $department = mb_strtolower($user['department'] ?: '');
            if (($user['role'] === 'employee' && ($department === $own || in_array($department, $children, true))) || ($user['role'] === 'leader' && in_array($department, $children, true))) $ids[] = (int)$user['id'];
        }
        return $ids;
    }

    private function view(array $task): array
    {
        $owner = $this->db->one('SELECT * FROM users WHERE id = ?', [(int)$task['owner_id']]);
        $creator = $this->db->one('SELECT * FROM users WHERE id = ?', [(int)$task['creator_id']]);
        $today = date('Y-m-d');
        return [
            'id' => (int)$task['id'], 'title' => $task['title'], 'description' => $task['description'], 'due' => $task['due'], 'status' => $task['status'], 'priority' => $task['priority'],
            'created_at' => $task['created_at'], 'done_at' => $task['done_at'], 'overdue' => $task['due'] !== '' && $task['status'] !== 'done' && $task['due'] < $today,
            'owner' => $owner === null ? null : UserDirectory::userCard($owner), 'creator' => $creator === null ? null : UserDirectory::userCard($creator),
            'assigned' => (int)$task['owner_id'] !== (int)$task['creator_id'],
        ];
    }

    private function notify(int $userId, string $text, string $link): void
    {
        $this->db->run('INSERT INTO notifications (user_id, text, link, created_at) VALUES (?, ?, ?, ?)', [$userId, $text, $link, self::now()]);
    }

    public function list(array $user): array
    {
        $uid = (int)$user['id'];
        $mine = $this->db->all("SELECT * FROM tasks WHERE owner_id = ? ORDER BY CASE status WHEN 'done' THEN 1 ELSE 0 END, CASE WHEN due = '' THEN 1 ELSE 0 END, due, id DESC", [$uid]);
        $assigned = $this->db->all('SELECT * FROM tasks WHERE creator_id = ? AND owner_id != ? ORDER BY id DESC LIMIT 100', [$uid, $uid]);
        return ['mine' => array_map($this->view(...), $mine), 'assigned' => array_map($this->view(...), $assigned)];
    }

    public function create(array $user, array $body): array
    {
        $title = self::clean($body['title'] ?? null, 160);
        if (mb_strlen($title) < 2) throw new DomainException('Укажите название задачи', 400);
        $due = self::clean($body['due'] ?? null, 10);
        if ($due !== '' && !self::validDate($due)) throw new DomainException('Неверная дата', 400);
        $priority = in_array($body['priority'] ?? null, self::PRIORITIES, true) ? $body['priority'] : 'normal';
        $description = self::clean($body['description'] ?? null, 1000);
        $uid = (int)$user['id'];
        if (($body['owner_id'] ?? null) === 'all') {
            if ($user['role'] !== 'leader' || !$user['verified']) throw new DomainException('Назначать задачи другим может только подтверждённый руководитель', 403);
            $ids = $this->subordinateIds($user);
            if (!$ids) throw new DomainException('В подразделении нет подтверждённых сотрудников', 400);
            $this->db->transaction(function () use ($ids, $uid, $title, $description, $due, $priority): void {
                foreach ($ids as $id) {
                    $this->db->run("INSERT INTO tasks (owner_id, creator_id, title, description, due, status, priority, created_at) VALUES (?, ?, ?, ?, ?, 'new', ?, ?)", [$id, $uid, $title, $description, $due, $priority, self::now()]);
                    $this->notify($id, 'Новая задача от руководителя: «' . $title . '»' . ($due ? ' (срок: ' . $due . ')' : ''), '#/activity/tasks');
                }
            });
            return ['count' => count($ids)];
        }
        $owner = $uid;
        if (!empty($body['owner_id']) && (int)$body['owner_id'] !== $uid) {
            if ($user['role'] !== 'leader' || !$user['verified']) throw new DomainException('Назначать задачи другим может только подтверждённый руководитель', 403);
            if (!in_array((int)$body['owner_id'], $this->subordinateIds($user), true)) throw new DomainException('Сотрудник не из вашего подразделения', 403);
            $owner = (int)$body['owner_id'];
        }
        $id = $this->db->transaction(function () use ($owner, $uid, $title, $description, $due, $priority): int {
            $this->db->run("INSERT INTO tasks (owner_id, creator_id, title, description, due, status, priority, created_at) VALUES (?, ?, ?, ?, ?, 'new', ?, ?)", [$owner, $uid, $title, $description, $due, $priority, self::now()]);
            $id = $this->db->lastId();
            if ($owner !== $uid) $this->notify($owner, 'Новая задача от руководителя: «' . $title . '»' . ($due ? ' (срок: ' . $due . ')' : ''), '#/activity/tasks');
            return $id;
        });
        return ['task' => $this->view($this->db->one('SELECT * FROM tasks WHERE id = ?', [$id]))];
    }

    public function update(array $user, int $id, array $body): array
    {
        $task = $this->db->one('SELECT * FROM tasks WHERE id = ?', [$id]);
        $uid = (int)$user['id'];
        if ($task === null || ((int)$task['owner_id'] !== $uid && (int)$task['creator_id'] !== $uid)) throw new DomainException('Задача не найдена', 404);
        $title = $task['title']; $description = $task['description']; $due = $task['due']; $priority = $task['priority']; $status = $task['status']; $doneAt = $task['done_at'];
        if (array_key_exists('status', $body)) {
            if (!in_array($body['status'], self::STATUSES, true)) throw new DomainException('Неверный статус', 400);
            $status = $body['status'];
            $doneAt = $status === 'done' ? self::now() : null;
        }
        if ((int)$task['creator_id'] === $uid) {
            if (array_key_exists('title', $body)) { $title = self::clean($body['title'], 160); if (mb_strlen($title) < 2) throw new DomainException('Укажите название задачи', 400); }
            if (array_key_exists('description', $body)) $description = self::clean($body['description'], 1000);
            if (array_key_exists('due', $body)) { $due = self::clean($body['due'], 10); if ($due !== '' && !self::validDate($due)) throw new DomainException('Неверная дата', 400); }
            if (in_array($body['priority'] ?? null, self::PRIORITIES, true)) $priority = $body['priority'];
        }
        $this->db->transaction(function () use ($user, $task, $id, $uid, $title, $description, $due, $priority, $status, $doneAt): void {
            $this->db->run('UPDATE tasks SET title = ?, description = ?, due = ?, priority = ?, status = ?, done_at = ? WHERE id = ?', [$title, $description, $due, $priority, $status, $doneAt, $id]);
            if ($status === 'done' && $task['status'] !== 'done' && (int)$task['creator_id'] !== (int)$task['owner_id'] && (int)$task['owner_id'] === $uid) $this->notify((int)$task['creator_id'], ($user['full_name'] ?: $user['login']) . ' выполнил(а) задачу «' . $title . '»', '#/team/tasks');
        });
        return ['task' => $this->view($this->db->one('SELECT * FROM tasks WHERE id = ?', [$id]))];
    }

    public function delete(array $user, int $id): array
    {
        $task = $this->db->one('SELECT * FROM tasks WHERE id = ?', [$id]);
        if ($task === null || (int)$task['creator_id'] !== (int)$user['id']) throw new DomainException('Задача не найдена', 404);
        $this->db->run('DELETE FROM tasks WHERE id = ?', [$id]);
        return ['ok' => true];
    }

    public function calendar(array $user, string $requestedMonth): array
    {
        $month = preg_match('/^\d{4}-\d{2}$/', $requestedMonth) ? $requestedMonth : date('Y-m');
        $from = $month . '-01';
        $to = $month . '-31';
        $uid = (int)$user['id'];
        $items = [];
        foreach ($this->db->all('SELECT id, title, due, status, priority FROM tasks WHERE owner_id = ? AND due BETWEEN ? AND ?', [$uid, $from, $to]) as $task) {
            $items[] = ['date' => $task['due'], 'kind' => 'task', 'title' => $task['title'], 'done' => $task['status'] === 'done', 'high' => $task['priority'] === 'high', 'link' => '#/activity/tasks'];
        }
        foreach ($this->db->all('SELECT id, title, due, done FROM plan_items WHERE user_id = ? AND due BETWEEN ? AND ?', [$uid, $from, $to]) as $plan) {
            $items[] = ['date' => $plan['due'], 'kind' => 'plan', 'title' => $plan['title'], 'done' => (bool)$plan['done'], 'link' => '#/profile/plan'];
        }
        foreach ($this->db->all('SELECT e.id, e.title, e.date, e.place, (SELECT 1 FROM event_signups s WHERE s.event_id = e.id AND s.user_id = ?) AS joined FROM events e WHERE e.date BETWEEN ? AND ?', [$uid, $from, $to]) as $event) {
            $items[] = ['date' => $event['date'], 'kind' => 'event', 'title' => $event['title'], 'place' => $event['place'], 'joined' => (bool)$event['joined'], 'link' => '#/events'];
        }
        foreach ($this->db->all('SELECT id, title, expires FROM documents WHERE user_id = ? AND expires BETWEEN ? AND ?', [$uid, $from, $to]) as $document) {
            $items[] = ['date' => $document['expires'], 'kind' => 'doc', 'title' => 'Истекает: ' . $document['title'], 'link' => '#/activity/docs'];
        }
        usort($items, static fn(array $left, array $right): int => strcmp($left['date'], $right['date']));
        return ['month' => $month, 'items' => $items];
    }
}

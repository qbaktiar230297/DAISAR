<?php
declare(strict_types=1);

require_once __DIR__ . '/Database.php';

final class Reminders
{
    private array $exercises;
    private int $validDays;

    public function __construct(private Database $db)
    {
        $content = json_decode(file_get_contents(__DIR__ . '/content.json'), true, 64, JSON_THROW_ON_ERROR);
        $this->exercises = $content['EXERCISES'];
        $this->validDays = max(1, (int)(getenv('NORM_VALID_DAYS') ?: 180));
        $this->db->run('CREATE TABLE IF NOT EXISTS reminders (key TEXT PRIMARY KEY, created_at TEXT NOT NULL)');
    }

    private static function date(int $offset = 0): string { return date('Y-m-d', time() + $offset * 86400); }
    private static function format(string $date): string { return implode('.', array_reverse(explode('-', $date))); }
    private static function now(): string { return gmdate('Y-m-d\TH:i:s.000\Z'); }

    private function once(string $key, callable $send): int
    {
        if ($this->db->one('SELECT 1 FROM reminders WHERE key = ?', [$key])) return 0;
        return $this->db->transaction(function () use ($key, $send): int {
            $this->db->run('INSERT INTO reminders (key, created_at) VALUES (?, ?)', [$key, self::now()]);
            $send();
            return 1;
        });
    }

    private function notify(int $uid, string $text, string $link): void
    {
        $this->db->run('INSERT INTO notifications (user_id, text, link, created_at) VALUES (?, ?, ?, ?)', [$uid, $text, $link, self::now()]);
    }

    public function run(): int
    {
        $today = self::date(); $tomorrow = self::date(1); $in30 = self::date(30);
        $sent = 0;
        foreach ($this->db->all("SELECT id, owner_id, title, due FROM tasks WHERE status != 'done' AND due = ?", [$tomorrow]) as $task) {
            $sent += $this->once('task-soon:' . $task['id'] . ':' . $task['due'], fn() => $this->notify((int)$task['owner_id'], 'Завтра срок задачи «' . $task['title'] . '»', '#/activity/tasks'));
        }
        foreach ($this->db->all("SELECT id, owner_id, creator_id, title, due FROM tasks WHERE status != 'done' AND due != '' AND due < ?", [$today]) as $task) {
            $sent += $this->once('task-overdue:' . $task['id'] . ':' . $task['due'], function () use ($task): void {
                $this->notify((int)$task['owner_id'], 'Просрочена задача «' . $task['title'] . '» (срок ' . self::format($task['due']) . ')', '#/activity/tasks');
                if ($task['creator_id'] !== $task['owner_id']) $this->notify((int)$task['creator_id'], 'Сотрудник не выполнил в срок задачу «' . $task['title'] . '»', '#/team/tasks');
            });
        }
        foreach ($this->db->all("SELECT id, user_id, title, expires FROM documents WHERE expires != '' AND expires <= ?", [$in30]) as $doc) {
            $expired = $doc['expires'] < $today;
            $sent += $this->once('doc:' . $doc['id'] . ':' . $doc['expires'] . ':' . ($expired ? 'x' : 's'), fn() => $this->notify((int)$doc['user_id'], $expired ? 'Истёк срок действия документа «' . $doc['title'] . '»' : 'Срок действия документа «' . $doc['title'] . '» истекает ' . self::format($doc['expires']), '#/activity/docs'));
        }
        foreach ($this->db->all('SELECT e.id, e.title, e.place, s.user_id FROM events e JOIN event_signups s ON s.event_id = e.id WHERE e.date = ?', [$tomorrow]) as $event) {
            $sent += $this->once('event:' . $event['id'] . ':' . $event['user_id'], fn() => $this->notify((int)$event['user_id'], 'Завтра мероприятие «' . $event['title'] . '»' . ($event['place'] ? ' — ' . $event['place'] : ''), '#/events'));
        }
        foreach ($this->db->all('SELECT id, user_id, title, due FROM plan_items WHERE done = 0 AND due = ?', [$tomorrow]) as $plan) {
            $sent += $this->once('plan:' . $plan['id'] . ':' . $plan['due'], fn() => $this->notify((int)$plan['user_id'], 'Завтра срок цели плана: «' . $plan['title'] . '»', '#/profile/plan'));
        }
        foreach ($this->db->all("SELECT r.id, r.user_id, r.exercise, r.created_at FROM results r WHERE r.status = 'accepted' AND r.id = (SELECT MAX(id) FROM results WHERE user_id = r.user_id AND exercise = r.exercise AND status = 'accepted')") as $result) {
            $exercise = $this->exercises[$result['exercise']] ?? null;
            if ($exercise === null || $exercise['category'] !== 'sport') continue;
            $left = $this->validDays - (int)floor((time() - strtotime($result['created_at'])) / 86400);
            if ($left < 0) $sent += $this->once('norm-expired:' . $result['id'], fn() => $this->notify((int)$result['user_id'], 'Результат по нормативу «' . $exercise['title'] . '» устарел — пересдайте', '#/fitcard'));
            elseif ($left <= 14) $sent += $this->once('norm-soon:' . $result['id'], fn() => $this->notify((int)$result['user_id'], 'Через ' . $left . ' дн. истекает срок результата по нормативу «' . $exercise['title'] . '»', '#/fitcard'));
        }
        return $sent;
    }
}

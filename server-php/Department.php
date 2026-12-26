<?php
declare(strict_types=1);

require_once __DIR__ . '/Tasks.php';
require_once __DIR__ . '/Skills.php';

final class Department
{
    private const RULES = ['staff_plan' => [0, 5000], 'staff_actual' => [0, 5000], 'solve_rate' => [0, 100], 'prevention' => [0, 100000], 'appeals' => [0, 100], 'discipline' => [0, 1000]];
    private const PERIODS = ['month', 'quarter', 'year'];
    private Tasks $tasks;
    private Skills $skills;
    private array $requestTypes;

    public function __construct(private Database $db)
    {
        $this->tasks = new Tasks($db);
        $this->skills = new Skills($db);
        $content = json_decode(file_get_contents(__DIR__ . '/content.json'), true, 64, JSON_THROW_ON_ERROR);
        $this->requestTypes = array_column($content['REQUEST_TYPES'], 'title', 'id');
    }

    private static function now(): string { return (new DateTimeImmutable('now', new DateTimeZone('UTC')))->format('Y-m-d\TH:i:s.v\Z'); }
    private static function clean(mixed $value, int $max): string { return mb_substr(trim(is_scalar($value) ? (string)$value : ''), 0, $max); }

    private static function requireLeader(array $user): void
    {
        if ($user['role'] !== 'leader') throw new DomainException('Раздел доступен только руководителю', 403);
        if (!$user['verified']) throw new DomainException('Статус руководителя ожидает подтверждения кадровой службой', 403);
        if (!$user['department']) throw new DomainException('Укажите подразделение в профиле, чтобы работать с аналитикой', 400);
    }

    private function metricsFor(string $department, string $period): array
    {
        $out = [];
        foreach (self::RULES as $key => $_) $out[$key] = ['value' => 0, 'delta' => 0];
        $dep = $this->db->one('SELECT staff_plan FROM departments WHERE name = ?', [$department]);
        if ($dep !== null) $out['staff_plan']['value'] = (int)$dep['staff_plan'];
        foreach ($this->db->all('SELECT key, value, delta FROM metrics WHERE department = ? AND period = ?', [$department, $period]) as $row) $out[$row['key']] = ['value' => (float)$row['value'], 'delta' => (float)$row['delta']];
        $names = array_map('mb_strtolower', [$department, ...$this->tasks->descendantDepartments($department)]);
        $actual = 0;
        foreach ($this->db->all("SELECT department FROM users WHERE role = 'employee' AND verified = 1 AND blocked = 0") as $row) if (in_array(mb_strtolower($row['department'] ?: ''), $names, true)) $actual++;
        $out['staff_actual'] = ['value' => $actual, 'delta' => 0];
        return $out;
    }

    public function dashboard(array $user, string $requestedPeriod): array
    {
        self::requireLeader($user);
        $period = in_array($requestedPeriod, self::PERIODS, true) ? $requestedPeriod : 'month';
        $department = $user['department'];
        $ids = $this->tasks->subordinateIds($user);
        $members = [];
        if ($ids) {
            $marks = implode(', ', array_fill(0, count($ids), '?'));
            foreach ($this->db->all('SELECT * FROM users WHERE id IN (' . $marks . ') ORDER BY full_name COLLATE NOCASE', $ids) as $member) {
                $skills = $this->skills->compute((int)$member['id']);
                $counts = $this->db->one("SELECT SUM(CASE WHEN status != 'done' THEN 1 ELSE 0 END) AS open, SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS done FROM tasks WHERE owner_id = ?", [(int)$member['id']]);
                $members[] = ['user' => UserDirectory::userCard($member, true), 'pct' => [
                    'professional' => $skills['professional'], 'sport' => $skills['sport']['pct'], 'tests' => $skills['tests']['pct'], 'shooting' => $skills['shooting']['pct'],
                    'interview' => $skills['interview']['pct'], 'service' => $skills['service']['pct'], 'extra' => $skills['extra']['pct'],
                ], 'level' => $skills['level'], 'tasks' => ['open' => (int)$counts['open'], 'done' => (int)$counts['done']]];
            }
        }
        $series = [];
        foreach (['solve_rate', 'prevention'] as $key) $series[$key] = array_reverse($this->db->all('SELECT ym, value FROM metric_series WHERE department = ? AND key = ? ORDER BY ym DESC LIMIT 6', [$department, $key]));
        $requests = [];
        if ($ids) {
            $marks = implode(', ', array_fill(0, count($ids), '?'));
            foreach ($this->db->all("SELECT * FROM requests WHERE status = 'pending' AND user_id IN (" . $marks . ') ORDER BY id DESC', $ids) as $request) {
                $owner = $this->db->one('SELECT * FROM users WHERE id = ?', [(int)$request['user_id']]);
                $requests[] = [...$request, 'title' => $this->requestTypes[$request['type']] ?? $request['type'], 'user' => $owner === null ? null : UserDirectory::userCard($owner)];
            }
        }
        return ['department' => $department, 'children' => $this->tasks->descendantDepartments($department), 'period' => $period,
            'members' => $members, 'metrics' => $this->metricsFor($department, $period), 'series' => $series, 'requests' => $requests];
    }

    public function updateMetrics(array $user, array $body): array
    {
        self::requireLeader($user);
        $period = in_array($body['period'] ?? null, self::PERIODS, true) ? $body['period'] : 'month';
        $values = is_array($body['values'] ?? null) ? $body['values'] : [];
        $department = $user['department'];
        $ym = gmdate('Y-m');
        $this->db->transaction(function () use ($department, $period, $values, $ym): void {
            foreach ($values as $key => $input) {
                if (!isset(self::RULES[$key]) || !is_array($input)) continue;
                [$min, $max] = self::RULES[$key];
                $value = $input['value'] ?? null;
                if (!is_numeric($value) || $value < $min || $value > $max) throw new DomainException($key . ': допустимо от ' . $min . ' до ' . $max, 400);
                $delta = is_numeric($input['delta'] ?? null) ? max(-1000, min(1000, (float)$input['delta'])) : 0;
                $this->db->run('INSERT INTO metrics (department, key, period, value, delta, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(department, key, period) DO UPDATE SET value = excluded.value, delta = excluded.delta, updated_at = excluded.updated_at', [$department, $key, $period, (float)$value, $delta, self::now()]);
                if ($period === 'month' && in_array($key, ['solve_rate', 'prevention'], true)) $this->db->run('INSERT INTO metric_series (department, key, ym, value) VALUES (?, ?, ?, ?) ON CONFLICT(department, key, ym) DO UPDATE SET value = excluded.value', [$department, $key, $ym, (float)$value]);
            }
        });
        return ['metrics' => $this->metricsFor($department, $period)];
    }

    public function evaluate(array $user, array $body): array
    {
        self::requireLeader($user);
        $id = (int)($body['user_id'] ?? 0);
        if (!in_array($id, $this->tasks->subordinateIds($user), true)) throw new DomainException('Сотрудник не из вашего подразделения', 403);
        $score = $body['score'] ?? null;
        if (!is_numeric($score) || $score < 0 || $score > 100) throw new DomainException('Оценка собеседования: допустимо от 0 до 100', 400);
        $this->db->transaction(function () use ($user, $id, $score, $body): void {
            $target = $this->db->one('SELECT full_name, login FROM users WHERE id = ?', [$id]);
            $this->db->run('UPDATE users SET interview_score = ?, interview_note = ? WHERE id = ?', [(float)$score, self::clean($body['note'] ?? null, 500), $id]);
            $this->audit($user, 'interview.evaluate', $target['full_name'] ?: $target['login'], '', $id);
        });
        $this->notify($id, 'Руководитель оценил результаты собеседования: ' . $score . '%', '#/skills');
        return ['ok' => true];
    }

    public function decideRequest(array $user, int $id, array $body): array
    {
        self::requireLeader($user);
        $request = $this->db->one('SELECT * FROM requests WHERE id = ?', [$id]);
        if ($request === null || !in_array((int)$request['user_id'], $this->tasks->subordinateIds($user), true)) throw new DomainException('Заявка не найдена', 404);
        if ($request['status'] !== 'pending') throw new DomainException('Заявка уже рассмотрена', 400);
        $status = $body['status'] ?? null;
        if (!in_array($status, ['approved', 'rejected'], true)) throw new DomainException('Неверное решение', 400);
        $comment = self::clean($body['comment'] ?? null, 300);
        $title = $this->requestTypes[$request['type']] ?? $request['type'];
        $this->db->transaction(function () use ($user, $request, $id, $status, $comment): void {
            $changed = $this->db->run("UPDATE requests SET status = ?, comment = ?, decided_by = ?, decided_at = ? WHERE id = ? AND status = 'pending'", [$status, $comment, (int)$user['id'], self::now(), $id]);
            if (!$changed) throw new DomainException('Заявка уже рассмотрена', 400);
            $target = $this->db->one('SELECT full_name, login FROM users WHERE id = ?', [(int)$request['user_id']]);
            $this->audit($user, $status === 'approved' ? 'request.approve' : 'request.reject', $target['full_name'] ?: $target['login'], 'Заявка №' . $id, (int)$request['user_id']);
        });
        $this->notify((int)$request['user_id'], 'Заявка «' . $title . '» ' . ($status === 'approved' ? 'одобрена' : 'отклонена') . ($comment ? ': ' . $comment : ''), '#/activity/services');
        return ['ok' => true];
    }

    private function audit(array $user, string $action, string $target, string $detail, int $targetId): void
    {
        $this->db->run('INSERT INTO audit_log (actor_id, actor_name, action, target, detail, created_at, target_user_id) VALUES (?, ?, ?, ?, ?, ?, ?)', [(int)$user['id'], $user['full_name'] ?: $user['login'], $action, $target, $detail, self::now(), $targetId]);
    }

    private function notify(int $uid, string $text, string $link): void
    {
        $this->db->run('INSERT INTO notifications (user_id, text, link, created_at) VALUES (?, ?, ?, ?)', [$uid, $text, $link, self::now()]);
    }
}

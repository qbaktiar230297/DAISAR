<?php
declare(strict_types=1);

require_once __DIR__ . '/Skills.php';
require_once __DIR__ . '/Tasks.php';

final class DepartmentReadiness
{
    private Skills $skills;
    private Tasks $tasks;
    private int $validDays;

    public function __construct(private Database $db)
    {
        $this->skills = new Skills($db);
        $this->tasks = new Tasks($db);
        $this->validDays = max(1, (int)(getenv('NORM_VALID_DAYS') ?: 180));
        $this->db->run('CREATE TABLE IF NOT EXISTS reminders (key TEXT PRIMARY KEY, created_at TEXT NOT NULL)');
    }

    private static function checkLeader(array $user): void
    {
        if ($user['role'] !== 'leader') throw new DomainException('Раздел доступен только руководителю', 403);
        if (!$user['verified']) throw new DomainException('Статус руководителя ожидает подтверждения кадровой службой', 403);
    }

    private function person(array $user, bool $includeDocumentTitles = false): array
    {
        $reasons = [];
        $norms = [];
        $threshold = $this->skills->thresholds()['sat'];
        foreach ($this->skills->sportIds() as $id) {
            $ex = $this->skills->exercise($id);
            $row = $this->db->one("SELECT value, pct, created_at, reviewed_by FROM results WHERE user_id = ? AND exercise = ? AND status = 'accepted' ORDER BY id DESC LIMIT 1", [$user['id'], $id]);
            if ($row === null) {
                $reasons[] = ['level' => 'bad', 'text' => 'Нет результата: ' . $ex['title']];
                $norms[] = ['id' => $id, 'title' => $ex['title'], 'state' => 'none', 'pct' => null];
                continue;
            }
            $pct = $this->skills->pct($id, (float)$row['value']);
            $left = $this->validDays - (int)floor((time() - strtotime($row['created_at'])) / 86400);
            $state = $left < 0 ? 'expired' : ($left <= 14 ? 'soon' : 'valid');
            if ($state === 'expired') $reasons[] = ['level' => 'bad', 'text' => 'Устарел результат: ' . $ex['title']];
            elseif ($state === 'soon') $reasons[] = ['level' => 'warn', 'text' => 'Скоро истекает: ' . $ex['title'] . ' (' . $left . ' дн.)'];
            if ($pct < $threshold) $reasons[] = ['level' => 'bad', 'text' => 'Ниже порога: ' . $ex['title'] . ' (' . $this->skills->display($id, (float)$row['value']) . ')'];
            $norms[] = ['id' => $id, 'title' => $ex['title'], 'state' => $state, 'pct' => $pct, 'grade' => $this->skills->grade($pct), 'display' => $this->skills->display($id, (float)$row['value']), 'days_left' => $left, 'verified' => (bool)$row['reviewed_by'], 'below' => $pct < $threshold];
        }
        $documents = $this->db->all("SELECT title, expires FROM documents WHERE user_id = ? AND expires != ''", [$user['id']]);
        $today = gmdate('Y-m-d');
        $soon = gmdate('Y-m-d', time() + 30 * 86400);
        $expired = array_values(array_filter($documents, static fn(array $d): bool => $d['expires'] < $today));
        $expiring = array_values(array_filter($documents, static fn(array $d): bool => $d['expires'] >= $today && $d['expires'] <= $soon));
        if ($includeDocumentTitles) {
            foreach ($expired as $doc) $reasons[] = ['level' => 'bad', 'text' => 'Документ просрочен: ' . $doc['title']];
            foreach ($expiring as $doc) $reasons[] = ['level' => 'warn', 'text' => 'Документ истекает: ' . $doc['title'] . ' (' . implode('.', array_reverse(explode('-', $doc['expires']))) . ')'];
        } else {
            if ($expired) $reasons[] = ['level' => 'bad', 'text' => 'Просрочено документов: ' . count($expired)];
            if ($expiring) $reasons[] = ['level' => 'warn', 'text' => 'Скоро истекают документы: ' . count($expiring)];
        }
        $tests = $this->db->one('SELECT AVG(best) AS avg, COUNT(*) AS n FROM (SELECT MAX(score * 100.0 / total) AS best FROM quiz_attempts WHERE user_id = ? GROUP BY subject)', [$user['id']]);
        $sportPct = (int)round(array_sum(array_map(static fn(array $n): int => $n['pct'] ?? 0, $norms)) / max(1, count($norms)));
        $ready = count(array_filter($norms, static fn(array $n): bool => !in_array($n['state'], ['valid', 'soon'], true) || !empty($n['below']))) === 0 && !$expired;
        $severity = count(array_filter($reasons, static fn(array $r): bool => $r['level'] === 'bad')) * 10 + count(array_filter($reasons, static fn(array $r): bool => $r['level'] === 'warn'));
        if (!$includeDocumentTitles) $severity += 10 * max(0, count($expired) - 1) + max(0, count($expiring) - 1);
        return ['user' => UserDirectory::userCard($user, true), 'ready' => $ready, 'sport_pct' => $sportPct, 'norms' => $norms, 'docs' => ['expired' => count($expired), 'soon' => count($expiring), 'total' => count($documents)], 'tests_pct' => $tests['n'] ? (int)round($tests['avg']) : null, 'reasons' => $reasons, 'severity' => $severity];
    }

    public function dashboard(array $user): array
    {
        self::checkLeader($user);
        $people = [];
        foreach ($this->tasks->subordinateIds($user) as $id) {
            $person = $this->db->one('SELECT * FROM users WHERE id = ?', [$id]);
            if ($person !== null) $people[] = $this->person($person);
        }
        usort($people, static fn(array $a, array $b): int => ($b['severity'] <=> $a['severity']) ?: strcoll($a['user']['full_name'], $b['user']['full_name']));
        $n = count($people);
        $cells = array_merge([], ...array_map(static fn(array $p): array => $p['norms'], $people));
        $count = static fn(array $items, callable $predicate): int => count(array_filter($items, $predicate));
        $pct = static fn(int $a, int $b): int => $b ? (int)round($a / $b * 100) : 0;
        $ready = $count($people, static fn(array $p): bool => $p['ready']);
        $byDepartment = [];
        foreach ($people as $person) {
            $dep = $person['user']['department'] ?: '—';
            $byDepartment[$dep] ??= ['department' => $dep, 'total' => 0, 'ready' => 0, 'sport' => 0];
            $byDepartment[$dep]['total']++;
            $byDepartment[$dep]['ready'] += $person['ready'] ? 1 : 0;
            $byDepartment[$dep]['sport'] += $person['sport_pct'];
        }
        $departments = [];
        foreach ($byDepartment as $row) $departments[] = [...$row, 'sport' => (int)round($row['sport'] / $row['total']), 'ready_pct' => $pct($row['ready'], $row['total'])];
        usort($departments, static fn(array $a, array $b): int => $a['ready_pct'] <=> $b['ready_pct']);
        return ['department' => $user['department'], 'valid_days' => $this->validDays, 'totals' => ['people' => $n, 'ready' => $ready, 'ready_pct' => $pct($ready, $n), 'norms_valid_pct' => $pct($count($cells, static fn(array $c): bool => in_array($c['state'], ['valid', 'soon'], true)), count($cells)), 'norms_expired' => $count($cells, static fn(array $c): bool => $c['state'] === 'expired'), 'norms_missing' => $count($cells, static fn(array $c): bool => $c['state'] === 'none'), 'norms_soon' => $count($cells, static fn(array $c): bool => $c['state'] === 'soon'), 'docs_expired' => array_sum(array_column(array_column($people, 'docs'), 'expired')), 'docs_soon' => array_sum(array_column(array_column($people, 'docs'), 'soon')), 'sport_avg' => $n ? (int)round(array_sum(array_column($people, 'sport_pct')) / $n) : 0], 'departments' => $departments, 'columns' => array_map(fn(string $id): array => ['id' => $id, 'title' => $this->skills->exercise($id)['title']], $this->skills->sportIds()), 'people' => $people];
    }

    public function remind(array $user, array $body): array
    {
        self::checkLeader($user);
        $id = (int)($body['user_id'] ?? 0);
        if (!in_array($id, $this->tasks->subordinateIds($user), true)) throw new DomainException('Сотрудник не из вашего подчинения', 403);
        $target = $this->db->one('SELECT * FROM users WHERE id = ?', [$id]);
        if ($target === null) throw new DomainException('Сотрудник не из вашего подчинения', 403);
        $person = $this->person($target, true);
        if (!$person['reasons']) return ['ok' => true, 'sent' => false, 'message' => 'Замечаний нет — напоминание не нужно'];
        $key = 'lead-remind:' . $user['id'] . ':' . $id . ':' . gmdate('Y-m-d');
        if ($this->db->one('SELECT 1 FROM reminders WHERE key = ?', [$key])) return ['ok' => true, 'sent' => false, 'message' => 'Сегодня вы уже напоминали этому сотруднику'];
        $first = array_slice($person['reasons'], 0, 3);
        $text = 'Руководитель напоминает: ' . implode('; ', array_column($first, 'text')) . (count($person['reasons']) > 3 ? ' и ещё ' . (count($person['reasons']) - 3) : '');
        $this->db->transaction(function () use ($key, $id, $text): void {
            $now = gmdate('Y-m-d\TH:i:s.000\Z');
            $this->db->run('INSERT INTO reminders (key, created_at) VALUES (?, ?)', [$key, $now]);
            $this->db->run('INSERT INTO notifications (user_id, text, link, created_at) VALUES (?, ?, ?, ?)', [$id, $text, '#/fitcard', $now]);
        });
        return ['ok' => true, 'sent' => true];
    }
}

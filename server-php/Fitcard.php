<?php
declare(strict_types=1);

require_once __DIR__ . '/Skills.php';
require_once __DIR__ . '/Tasks.php';

final class Fitcard
{
    private Skills $skills;
    private Tasks $tasks;
    private int $validDays;

    public function __construct(private Database $db)
    {
        $this->skills = new Skills($db);
        $this->tasks = new Tasks($db);
        $this->validDays = max(1, (int)(getenv('NORM_VALID_DAYS') ?: 180));
    }

    private static function now(): string { return (new DateTimeImmutable('now', new DateTimeZone('UTC')))->format('Y-m-d\TH:i:s.v\Z'); }
    private static function clean(mixed $value, int $max): string { return mb_substr(trim(is_scalar($value) ? (string)$value : ''), 0, $max); }

    public function canReview(array $viewer, array $target): bool
    {
        if ((int)$viewer['id'] === (int)$target['id'] || $viewer['blocked'] || $target['blocked']) return false;
        if ($viewer['is_admin']) return true;
        return $viewer['role'] === 'leader' && $viewer['verified'] && in_array((int)$target['id'], $this->tasks->subordinateIds($viewer), true);
    }

    private function rowView(array $row, string $id, bool $includeReview = true): array
    {
        $pct = $this->skills->pct($id, (float)$row['value']);
        $reviewer = $includeReview && $row['reviewed_by'] ? $this->db->one('SELECT full_name, login FROM users WHERE id = ?', [$row['reviewed_by']]) : null;
        $sources = ['manual' => 'Вручную', 'ai' => 'По камере', 'target' => 'По фото мишени'];
        $view = ['id' => (int)$row['id'], 'value' => (float)$row['value'], 'display' => $this->skills->display($id, (float)$row['value']), 'pct' => $pct, 'grade' => $this->skills->grade($pct), 'created_at' => $row['created_at'], 'source' => $row['source'], 'source_label' => $row['reviewed_by'] && $row['status'] === 'accepted' ? 'Подтверждено инструктором' : ($sources[$row['source']] ?? 'Вручную'), 'status' => $row['status'], 'verified' => (bool)($row['reviewed_by'] && $row['status'] === 'accepted')];
        if ($includeReview) $view += ['reviewer' => $reviewer ? ($reviewer['full_name'] ?: $reviewer['login']) : null, 'review_note' => $row['review_note'] ?: '', 'workout_id' => $row['workout_id']];
        return $view;
    }

    private function valueForPct(string $id, int $pct): int|float
    {
        $norm = $this->skills->norm($id);
        $ex = $this->skills->exercise($id);
        $raw = $norm['worst'] + ($norm['best'] - $norm['worst']) * ($pct / 100);
        if (!empty($ex['lowerBetter'])) return $ex['input'] === 'mmss' ? (int)floor($raw) : floor($raw * 10) / 10;
        return in_array($ex['input'], ['time', 'reps'], true) ? (int)ceil($raw) : ceil($raw * 10) / 10;
    }

    private function buildCard(array $target, bool $includeReview): array
    {
        $items = [];
        foreach ([...$this->skills->sportIds(), 'pistol'] as $id) {
            $ex = $this->skills->exercise($id);
            $sql = 'SELECT * FROM results WHERE user_id = ? AND exercise = ?' . ($includeReview ? '' : " AND status = 'accepted'") . ' ORDER BY id DESC LIMIT 20';
            $rows = array_map(fn(array $row): array => $this->rowView($row, $id, $includeReview), $this->db->all($sql, [$target['id'], $id]));
            $accepted = array_values(array_filter($rows, static fn(array $row): bool => $row['status'] === 'accepted'));
            $current = $accepted[0] ?? null;
            $pending = current(array_filter($rows, static fn(array $row): bool => $row['status'] === 'pending')) ?: null;
            $best = null;
            foreach ($accepted as $row) if ($best === null || $row['pct'] > $best['pct']) $best = $row;
            $left = $current ? $this->validDays - (int)floor((time() - strtotime($current['created_at'])) / 86400) : null;
            $validity = ['state' => $left === null ? 'none' : ($left < 0 ? 'expired' : ($left <= 14 ? 'soon' : 'valid')), 'days_left' => $left];
            $thresholds = $this->skills->thresholds();
            $next = null;
            $steps = [['Удовлетворительно', $thresholds['sat']], ['Хорошо', $thresholds['good']], ['Отлично', $thresholds['excellent']]];
            foreach ($steps as $step) if ($current === null || $current['pct'] < $step[1]) { $next = $step; break; }
            $value = $next ? $this->valueForPct($id, (int)$next[1]) : null;
            $need = $next ? ['grade' => $next[0], 'value' => $value, 'display' => $this->skills->display($id, $value), 'delta' => $current ? abs($value - $current['value']) : null] : null;
            $items[] = ['id' => $id, 'title' => $ex['title'], 'unit' => $ex['unit'], 'input' => $ex['input'], 'lowerBetter' => !empty($ex['lowerBetter']), 'ai' => in_array($id, ['pushups', 'pullups', 'plank'], true), 'scan' => $id === 'pistol', 'hint' => $ex['hint'], 'marks' => array_map(fn(array $step): array => ['grade' => $step[0], 'value' => $this->valueForPct($id, (int)$step[1]), 'display' => $this->skills->display($id, $this->valueForPct($id, (int)$step[1]))], $steps), 'current' => $current, 'best' => $best && $best['id'] !== ($current['id'] ?? null) ? $best : null, 'pending' => $pending, 'need' => $need, 'validity' => $validity, 'trend' => array_map(static fn(array $row): array => ['pct' => $row['pct'], 'at' => $row['created_at']], array_reverse(array_slice($accepted, 0, 10))), 'history' => $rows];
        }
        $sk = $this->skills->compute((int)$target['id']);
        return ['user' => UserDirectory::userCard($target, $includeReview), 'sport_pct' => $sk['sport']['pct'], 'grade' => $this->skills->grade($sk['sport']['pct']), 'passed' => $sk['sport']['passed'], 'total' => $sk['sport']['total'], 'valid_days' => $this->validDays, 'valid_count' => count(array_filter($items, static fn(array $item): bool => in_array($item['validity']['state'], ['valid', 'soon'], true))), 'items' => $items];
    }

    public function card(array $user, mixed $requestedId): array
    {
        $id = $requestedId ? (int)$requestedId : (int)$user['id'];
        $target = $this->db->one('SELECT * FROM users WHERE id = ? AND blocked = 0', [$id]);
        if ($target === null) throw new DomainException('Пользователь не найден', 404);
        $me = $id === (int)$user['id'];
        $canReview = $this->canReview($user, $target);
        $visibility = json_decode($target['visibility'] ?: '{}', true) ?: [];
        if (!$me && !$canReview && ($visibility['skills'] ?? true) !== true) throw new DomainException('Показатели скрыты настройками приватности', 403);
        return ['card' => $this->buildCard($target, $me || $canReview), 'me' => $me, 'can_review' => $canReview];
    }

    public function record(array $user, array $body): array
    {
        $workout = $this->db->one('SELECT * FROM workouts WHERE id = ? AND user_id = ?', [(int)($body['workout_id'] ?? 0), (int)$user['id']]);
        if ($workout === null) throw new DomainException('Тренировка не найдена', 404);
        if ($workout['origin'] === 'video') throw new DomainException('Результаты по записи доступны в истории тренировок', 400);
        $id = in_array($workout['exercise'], ['pushups', 'pullups', 'plank'], true) ? $workout['exercise'] : null;
        if ($id === null) throw new DomainException('Для этого упражнения нет норматива', 400);
        if ($this->db->one('SELECT 1 FROM results WHERE workout_id = ?', [$workout['id']])) throw new DomainException('Результат этой тренировки уже записан', 409);
        $ex = $this->skills->exercise($id);
        if ($workout['reps'] < 1) throw new DomainException('В тренировке нет засчитанных повторений', 400);
        if ($workout['reps'] > $ex['max']) throw new DomainException('Результат выше допустимого значения', 400);
        if ($id === 'plank' && $workout['reps'] > $workout['duration_sec'] + 3) throw new DomainException('Время удержания не совпадает с длительностью тренировки', 400);
        if (time() - strtotime($workout['created_at']) > 2 * 86400) throw new DomainException('Результат можно записать в течение двух суток после тренировки', 400);
        $credit = !empty($body['credit']);
        if ($credit && $workout['mode'] !== 'strict') throw new DomainException('На зачёт принимаются только тренировки в строгом режиме', 400);
        $before = $this->skills->compute((int)$user['id']);
        $pct = $this->skills->pct($id, (float)$workout['reps']);
        $this->db->run('INSERT INTO results (user_id, exercise, value, pct, created_at, source, status, workout_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [$user['id'], $id, $workout['reps'], $pct, self::now(), 'ai', $credit ? 'pending' : 'accepted', $workout['id']]);
        $resultId = $this->db->lastId();
        if ($credit) $this->notifyReviewers($user, $ex['title'], $this->skills->display($id, (float)$workout['reps']));
        $after = $this->skills->compute((int)$user['id']);
        return ['id' => $resultId, 'status' => $credit ? 'pending' : 'accepted', 'result' => ['title' => $ex['title'], 'display' => $this->skills->display($id, (float)$workout['reps']), 'pct' => $pct], 'before' => $before['sport']['pct'], 'after' => $after['sport']['pct']];
    }

    private function notifyReviewers(array $user, string $title, string $display): void
    {
        foreach ($this->db->all("SELECT * FROM users WHERE verified = 1 AND blocked = 0 AND (is_admin = 1 OR role = 'leader')") as $reviewer) {
            if ($this->canReview($reviewer, $user)) $this->notify((int)$reviewer['id'], 'Зачёт: ' . ($user['full_name'] ?: $user['login']) . ' — «' . $title . '», ' . $display . '. Нужно подтверждение', '#/credits');
        }
    }

    private static function numeric(mixed $value): bool { return is_int($value) || is_float($value); }

    private function scoreSession(array $body): array
    {
        $center = $body['center'] ?? null;
        $radius = $body['radius'] ?? null;
        $targetMm = $body['target_mm'] ?? 500;
        $caliberMm = $body['caliber_mm'] ?? 9;
        $shots = $body['shots'] ?? null;
        if (!is_array($center) || !self::numeric($center['x'] ?? null) || !self::numeric($center['y'] ?? null)) throw new DomainException('Не отмечен центр мишени', 400);
        if (!self::numeric($radius) || $radius < .02 || $radius > 3) throw new DomainException('Не отмечен внешний край мишени', 400);
        if (!self::numeric($targetMm) || $targetMm < 50 || $targetMm > 2000) throw new DomainException('Неверный размер мишени', 400);
        if (!self::numeric($caliberMm) || $caliberMm < 3 || $caliberMm > 20) throw new DomainException('Неверный калибр', 400);
        if (!is_array($shots) || count($shots) !== 3) throw new DomainException('Отметьте ровно 3 пробоины', 400);
        $out = [];
        $total = 0;
        $bulletR = ($caliberMm / $targetMm) * $radius;
        foreach ($shots as $shot) {
            if (!is_array($shot) || !self::numeric($shot['x'] ?? null) || !self::numeric($shot['y'] ?? null)) throw new DomainException('Неверные координаты пробоины', 400);
            $dist = hypot($shot['x'] - $center['x'], $shot['y'] - $center['y']);
            $q = max(0, $dist - $bulletR) / $radius;
            $score = max(0, min(10, $q <= 0 ? 10 : 11 - (int)ceil($q * 10 - 1e-9)));
            $out[] = ['x' => $shot['x'], 'y' => $shot['y'], 'score' => $score, 'dist_r' => $dist / $radius];
            $total += $score;
        }
        return ['shots' => $out, 'total' => $total];
    }

    public function shooting(array $user, array $body): array
    {
        $file = $this->db->one("SELECT * FROM files WHERE id = ? AND user_id = ? AND kind = 'target_photo'", [(int)($body['file_id'] ?? 0), $user['id']]);
        if ($file === null) throw new DomainException('Загрузите фото мишени заново', 400);
        if ($this->db->one('SELECT 1 FROM shooting_sessions WHERE file_id = ?', [$file['id']])) throw new DomainException('Это фото уже использовано', 409);
        $score = $this->scoreSession($body);
        $credit = !empty($body['credit']);
        $before = $this->skills->compute((int)$user['id']);
        $pct = $this->skills->pct('pistol', $score['total']);
        $this->db->transaction(function () use ($user, $file, $score, $credit, $pct, $body, &$resultId): void {
            $this->db->run('INSERT INTO results (user_id, exercise, value, pct, created_at, source, status) VALUES (?, ?, ?, ?, ?, ?, ?)', [$user['id'], 'pistol', $score['total'], $pct, self::now(), 'target', $credit ? 'pending' : 'accepted']);
            $resultId = $this->db->lastId();
            $data = ['center' => $body['center'], 'radius' => $body['radius'], 'target_mm' => $body['target_mm'] ?? 500, 'caliber_mm' => $body['caliber_mm'] ?? 9, 'shots' => $score['shots'], 'total' => $score['total']];
            $this->db->run('INSERT INTO shooting_sessions (user_id, result_id, file_id, data, created_at) VALUES (?, ?, ?, ?, ?)', [$user['id'], $resultId, $file['id'], json_encode($data, JSON_UNESCAPED_UNICODE), self::now()]);
        });
        $ex = $this->skills->exercise('pistol');
        if ($credit) $this->notifyReviewers($user, $ex['title'], $this->skills->display('pistol', $score['total']));
        $after = $this->skills->compute((int)$user['id']);
        return ['id' => $resultId, 'status' => $credit ? 'pending' : 'accepted', 'total' => $score['total'], 'max' => 30, 'shots' => array_column($score['shots'], 'score'), 'result' => ['title' => $ex['title'], 'display' => $this->skills->display('pistol', $score['total']), 'pct' => $pct], 'before' => $before['shooting']['pct'], 'after' => $after['shooting']['pct']];
    }

    private function creditView(array $row): array
    {
        $id = $row['exercise'];
        $user = $this->db->one('SELECT * FROM users WHERE id = ?', [$row['user_id']]);
        $workout = $row['workout_id'] ? $this->db->one('SELECT mode, attempts, duration_sec, started_at FROM workouts WHERE id = ?', [$row['workout_id']]) : null;
        $session = $row['source'] === 'target' ? $this->db->one('SELECT * FROM shooting_sessions WHERE result_id = ?', [$row['id']]) : null;
        $target = $session ? json_decode($session['data'], true) : null;
        if ($target !== null) $target = ['photo' => $session['file_id'] ? '/files/' . $session['file_id'] : null, ...$target];
        return [...$this->rowView($row, $id), 'exercise' => $id, 'title' => $this->skills->exercise($id)['title'], 'user' => UserDirectory::userCard($user, true), 'workout' => $workout, 'target' => $target];
    }

    public function credits(array $user): array
    {
        if (!$user['is_admin'] && !($user['role'] === 'leader' && $user['verified'])) throw new DomainException('Раздел доступен руководителям и кадровой службе', 403);
        $pending = [];
        foreach ($this->db->all("SELECT * FROM results WHERE source IN ('ai','target') AND status = 'pending' ORDER BY id") as $row) {
            $target = $this->db->one('SELECT * FROM users WHERE id = ?', [$row['user_id']]);
            if ($target !== null && $this->canReview($user, $target)) $pending[] = $this->creditView($row);
        }
        $recent = [];
        foreach ($this->db->all("SELECT * FROM results WHERE source IN ('ai','target') AND status IN ('accepted','rejected') AND reviewed_by = ? ORDER BY reviewed_at DESC", [$user['id']]) as $row) {
            $target = $this->db->one('SELECT * FROM users WHERE id = ?', [$row['user_id']]);
            if ($target !== null && $this->canReview($user, $target)) $recent[] = $this->creditView($row);
            if (count($recent) >= 20) break;
        }
        return compact('pending', 'recent');
    }

    public function decide(array $user, int $id, array $body): array
    {
        $result = $this->db->one("SELECT * FROM results WHERE id = ? AND status = 'pending'", [$id]);
        $target = $result ? $this->db->one('SELECT * FROM users WHERE id = ?', [$result['user_id']]) : null;
        if ($target === null) throw new DomainException('Заявка на зачёт не найдена или уже рассмотрена', 404);
        if (!$this->canReview($user, $target)) throw new DomainException('Вы не можете подтверждать результаты этого сотрудника', 403);
        $status = $body['status'] ?? null;
        if (!in_array($status, ['accepted', 'rejected'], true)) throw new DomainException('Неверное решение', 400);
        $note = self::clean($body['note'] ?? null, 300);
        if ($status === 'rejected' && $note === '') throw new DomainException('Укажите причину отказа', 400);
        $this->db->transaction(function () use ($user, $target, $id, $status, $note): void {
            $changed = $this->db->run("UPDATE results SET status = ?, reviewed_by = ?, reviewed_at = ?, review_note = ? WHERE id = ? AND status = 'pending'", [$status, $user['id'], self::now(), $note, $id]);
            if (!$changed) throw new DomainException('Заявка на зачёт не найдена или уже рассмотрена', 404);
            $this->db->run('INSERT INTO audit_log (actor_id, actor_name, action, target, detail, created_at, target_user_id) VALUES (?, ?, ?, ?, ?, ?, ?)', [$user['id'], $user['full_name'] ?: $user['login'], $status === 'accepted' ? 'credit.approve' : 'credit.reject', $target['full_name'] ?: $target['login'], 'Результат №' . $id, self::now(), $target['id']]);
        });
        $title = $this->skills->exercise($result['exercise'])['title'];
        $message = $status === 'accepted' ? 'Зачёт по «' . $title . '» (' . $this->skills->display($result['exercise'], (float)$result['value']) . ') подтверждён: ' . ($user['full_name'] ?: $user['login']) : 'Зачёт по «' . $title . '» отклонён: ' . $note;
        $this->notify((int)$target['id'], $message, '#/fitcard');
        return ['ok' => true];
    }

    private function notify(int $id, string $message, string $link): void
    {
        $this->db->run('INSERT INTO notifications (user_id, text, link, created_at) VALUES (?, ?, ?, ?)', [$id, $message, $link, self::now()]);
    }
}

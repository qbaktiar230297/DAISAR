<?php
declare(strict_types=1);

require_once __DIR__ . '/Directory.php';

final class Skills
{
    private array $content;
    private array $norms;
    private array $thresholds;

    public function __construct(private Database $db)
    {
        $this->content = json_decode(file_get_contents(__DIR__ . '/content.json'), true, 64, JSON_THROW_ON_ERROR);
        $this->norms = $this->content['NORM_DEFAULTS'];
        $this->thresholds = $this->content['THRESHOLD_DEFAULTS'];
        foreach (['norms', 'thresholds'] as $key) {
            $row = $this->db->one('SELECT value FROM settings WHERE key = ?', [$key]);
            $saved = $row === null ? null : json_decode($row['value'], true);
            if (!is_array($saved)) continue;
            if ($key === 'norms') {
                foreach ($this->norms as $id => $default) {
                    $norm = $saved[$id] ?? null;
                    if (is_array($norm) && is_numeric($norm['best'] ?? null) && is_numeric($norm['worst'] ?? null) && $norm['best'] != $norm['worst']) $this->norms[$id] = ['best' => $norm['best'], 'worst' => $norm['worst']];
                }
            } else {
                $this->thresholds = array_replace($this->thresholds, array_intersect_key($saved, $this->thresholds));
            }
        }
    }

    private static function average(array $values): int
    {
        return count($values) ? (int)round(array_sum($values) / count($values)) : 0;
    }

    public function pct(string $id, int|float $value): int
    {
        $norm = $this->norms[$id];
        return (int)round(max(0, min(100, ($value - $norm['worst']) / ($norm['best'] - $norm['worst']) * 100)));
    }

    public function norm(string $id): array { return $this->norms[$id]; }
    public function thresholds(): array { return $this->thresholds; }
    public function exercise(string $id): array { return $this->content['EXERCISES'][$id]; }
    public function sportIds(): array { return $this->content['SPORT_IDS']; }

    public function grade(?int $pct): string
    {
        if ($pct === null) return '—';
        if ($pct >= $this->thresholds['excellent']) return 'Отлично';
        if ($pct >= $this->thresholds['good']) return 'Хорошо';
        if ($pct >= $this->thresholds['sat']) return 'Удовлетворительно';
        return 'Не сдан';
    }

    public function display(string $id, int|float|null $value): string
    {
        if ($value === null) return '—';
        $exercise = $this->content['EXERCISES'][$id];
        if ($exercise['input'] === 'mmss') return floor($value / 60) . ':' . str_pad((string)round(fmod($value, 60)), 2, '0', STR_PAD_LEFT) . ' мин.';
        if ($id === 'pistol') return $value . ' / 30';
        return (floor($value) == $value ? (string)$value : number_format($value, 1, '.', '')) . ' ' . $exercise['unit'];
    }

    private function exerciseItem(int $userId, string $id): array
    {
        $exercise = $this->content['EXERCISES'][$id];
        $row = $this->db->one("SELECT value, pct, created_at FROM results WHERE user_id = ? AND exercise = ? AND status = 'accepted' ORDER BY id DESC LIMIT 1", [$userId, $id]);
        $value = $row === null ? null : (float)$row['value'];
        if ($value !== null && floor($value) == $value) $value = (int)$value;
        $pct = $value === null ? null : $this->pct($id, $value);
        return [
            'id' => $id, 'title' => $exercise['title'], 'unit' => $exercise['unit'], 'target' => $this->norms[$id]['best'],
            'input' => $exercise['input'], 'lowerBetter' => (bool)($exercise['lowerBetter'] ?? false),
            'value' => $value, 'display' => $value === null ? null : $this->display($id, $value),
            'pct' => $pct, 'grade' => $pct === null ? null : $this->grade($pct), 'date' => $row['created_at'] ?? null,
            'hint' => $exercise['hint'], 'min' => $exercise['min'], 'max' => $exercise['max'],
        ];
    }

    private function courseProgress(int $userId): array
    {
        $rows = $this->db->all('SELECT course_id, done_lessons FROM user_courses WHERE user_id = ?', [$userId]);
        $map = [];
        foreach ($rows as $row) $map[$row['course_id']] = json_decode($row['done_lessons'], true) ?: [];
        $out = [];
        foreach ($this->content['COURSES'] as $course) {
            $done = $map[$course['id']] ?? [];
            $out[] = ['id' => $course['id'], 'started' => array_key_exists($course['id'], $map), 'done' => $done, 'pct' => (int)round(count($done) / max(1, count($course['lessons'])) * 100)];
        }
        return $out;
    }

    public function compute(int $userId): array
    {
        $user = $this->db->one('SELECT interview_score, interview_note FROM users WHERE id = ?', [$userId]);
        if ($user === null) throw new DomainException('Профиль не найден', 404);
        $sportItems = [];
        foreach ($this->content['SPORT_IDS'] as $id) $sportItems[] = $this->exerciseItem($userId, $id);
        $sport = ['pct' => self::average(array_map(static fn(array $row): int => $row['pct'] ?? 0, $sportItems)), 'items' => $sportItems, 'passed' => count(array_filter($sportItems, static fn(array $row): bool => $row['pct'] !== null)), 'total' => count($sportItems)];
        $testItems = [];
        foreach ($this->content['QUIZ'] as $subject => $quiz) {
            $attempt = $this->db->one('SELECT score, total, created_at FROM quiz_attempts WHERE user_id = ? AND subject = ? ORDER BY id DESC LIMIT 1', [$userId, $subject]);
            $pct = $attempt === null ? null : (int)round($attempt['score'] / max(1, $attempt['total']) * 100);
            $testItems[] = ['subject' => $subject, 'title' => $quiz['title'], 'score' => $attempt['score'] ?? null, 'total' => $attempt['total'] ?? count($quiz['questions']), 'pct' => $pct, 'grade' => $pct === null ? null : $this->grade($pct), 'date' => $attempt['created_at'] ?? null];
        }
        $tests = ['pct' => self::average(array_map(static fn(array $row): int => $row['pct'] ?? 0, $testItems)), 'items' => $testItems, 'passed' => count(array_filter($testItems, static fn(array $row): bool => $row['pct'] !== null)), 'total' => count($testItems)];
        $pistol = $this->exerciseItem($userId, 'pistol');
        $shooting = ['pct' => $pistol['pct'] ?? 0, 'items' => [$pistol], 'passed' => $pistol['pct'] === null ? 0 : 1, 'total' => 1];
        $score = $user['interview_score'] === null ? null : (int)$user['interview_score'];
        $interview = ['pct' => $score, 'grade' => $score === null ? null : ($score >= 85 ? 'Высокая' : ($score >= 60 ? 'Средняя' : 'Низкая')), 'note' => $user['interview_note'] ?: ''];
        $professional = self::average([$sport['pct'], $tests['pct'], $shooting['pct'], $score ?? 0]);
        $taskCounts = $this->db->one("SELECT COUNT(*) AS total, SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS done FROM tasks WHERE owner_id = ?", [$userId]);
        $totalTasks = (int)$taskCounts['total'];
        $doneTasks = (int)$taskCounts['done'];
        $service = ['pct' => $totalTasks ? (int)round($doneTasks / $totalTasks * 100) : null, 'tasks' => ['done' => $doneTasks, 'total' => $totalTasks]];
        $skills = $this->db->all('SELECT id, name, level FROM user_skills WHERE user_id = ? ORDER BY id', [$userId]);
        $courses = $this->courseProgress($userId);
        $started = array_values(array_filter($courses, static fn(array $course): bool => $course['started']));
        $parts = [];
        if ($skills) $parts[] = self::average(array_map(static fn(array $skill): int => (int)$skill['level'], $skills));
        if ($started) $parts[] = self::average(array_column($started, 'pct'));
        $extra = ['pct' => $parts ? self::average($parts) : 0, 'skills' => $skills, 'courses_started' => count($started), 'courses_total' => count($courses)];
        $levelParts = array_values(array_filter([$professional, $service['pct'], $extra['pct']], static fn($value): bool => $value !== null));
        $level = round(self::average($levelParts)) / 10;
        return compact('sport', 'tests', 'shooting', 'interview', 'professional', 'service', 'extra', 'level');
    }

    public function profileSkills(array $target, array $viewer): ?array
    {
        if ((int)$target['id'] === (int)$viewer['id']) return $this->compute((int)$target['id']);
        $visibility = json_decode($target['visibility'] ?: '{}', true) ?: [];
        if (($visibility['skills'] ?? true) !== true) return null;
        $skills = $this->compute((int)$target['id']);
        unset($skills['interview']['note']);
        return $skills;
    }

    public function getSkills(array $viewer, mixed $userId): array
    {
        $uid = $userId === null ? (int)$viewer['id'] : (int)$userId;
        $target = $this->db->one('SELECT * FROM users WHERE id = ? AND blocked = 0', [$uid]);
        if ($target === null) throw new DomainException('Профиль не найден', 404);
        $isMe = $uid === (int)$viewer['id'];
        $owner = UserDirectory::userCard($target, $isMe);
        $skills = $this->profileSkills($target, $viewer);
        return $skills === null ? ['hidden' => true, 'owner' => $owner] : ['skills' => $skills, 'owner' => $owner, 'is_me' => $isMe];
    }

    public function readiness(array $user): array
    {
        $uid = (int)$user['id'];
        $skills = $this->compute($uid);
        $courses = $this->courseProgress($uid);
        $documents = (int)$this->db->one('SELECT COUNT(*) AS n FROM documents WHERE user_id = ?', [$uid])['n'];
        $profile = json_decode($user['profile'] ?: '{}', true) ?: [];
        $checks = [$user['full_name'], $user['email'], $user['phone'], $user['iin'], $user['avatar_id'], $profile['birth_date'] ?? '', $profile['birth_place'] ?? '', $profile['address'] ?? '', $profile['education'] ?? '', $profile['specialty'] ?? '', $profile['height'] ?? '', $profile['weight'] ?? '', $profile['blood'] ?? '', $user['position'] ?: $user['department']];
        $parts = ['profile' => (int)round(count(array_filter($checks)) / count($checks) * 100), 'tests' => $skills['tests']['pct'], 'sport' => $skills['sport']['pct'], 'courses' => self::average(array_column($courses, 'pct')), 'documents' => min(100, $documents * 50)];
        return ['readiness' => ['pct' => self::average(array_values($parts)), 'parts' => $parts, 'skills' => $skills]];
    }

    public function saveResult(array $user, array $body): array
    {
        $id = $body['exercise'] ?? null;
        $exercise = is_string($id) ? ($this->content['EXERCISES'][$id] ?? null) : null;
        if ($exercise === null) throw new DomainException('Неизвестное упражнение', 400);
        $value = $body['value'] ?? null;
        if (!is_numeric($value) || (float)$value < $exercise['min'] || (float)$value > $exercise['max']) throw new DomainException($exercise['title'] . ': допустимо от ' . $exercise['min'] . ' до ' . $exercise['max'], 400);
        $value = $exercise['input'] === 'reps' ? round((float)$value) : round((float)$value, 1);
        $before = $this->compute((int)$user['id']);
        $pct = $this->pct($id, $value);
        $this->db->run('INSERT INTO results (user_id, exercise, value, pct, created_at) VALUES (?, ?, ?, ?, ?)', [(int)$user['id'], $id, $value, $pct, (new DateTimeImmutable('now', new DateTimeZone('UTC')))->format('Y-m-d\TH:i:s.v\Z')]);
        $after = $this->compute((int)$user['id']);
        $category = $exercise['category'] === 'sport' ? 'sport' : 'shooting';
        return ['result' => ['exercise' => $id, 'title' => $exercise['title'], 'value' => $value, 'display' => $this->display($id, $value), 'pct' => $pct, 'grade' => $this->grade($pct)], 'category' => $category, 'before' => $before[$category]['pct'], 'after' => $after[$category]['pct'], 'skills' => $after];
    }

    public function results(array $user, string $id): array
    {
        $exercise = $this->content['EXERCISES'][$id] ?? null;
        if ($exercise === null) throw new DomainException('Неизвестное упражнение', 400);
        $rows = $this->db->all('SELECT id, value, pct, created_at, source, status FROM results WHERE user_id = ? AND exercise = ? ORDER BY id DESC LIMIT 30', [(int)$user['id'], $id]);
        foreach ($rows as &$row) {
            $row['pct'] = $this->pct($id, (float)$row['value']);
            $row['display'] = $this->display($id, (float)$row['value']);
            $row['grade'] = $this->grade($row['pct']);
        }
        return ['exercise' => ['id' => $id, 'title' => $exercise['title'], 'unit' => $exercise['unit'], 'input' => $exercise['input'], 'target' => $this->norms[$id]['best'], 'hint' => $exercise['hint']], 'history' => $rows];
    }

    public function deleteResult(array $user, int $id): array
    {
        $result = $this->db->one('SELECT * FROM results WHERE id = ? AND user_id = ?', [$id, (int)$user['id']]);
        if ($result !== null && $result['reviewed_by'] !== null && $result['status'] === 'accepted') throw new DomainException('Подтверждённый инструктором результат удалить нельзя', 403);
        $this->db->run('DELETE FROM results WHERE id = ? AND user_id = ?', [$id, (int)$user['id']]);
        return ['ok' => true];
    }
}

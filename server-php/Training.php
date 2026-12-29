<?php
declare(strict_types=1);

final class Training
{
    private array $content;

    public function __construct(private Database $database)
    {
        $this->content = json_decode(file_get_contents(__DIR__ . '/content.json'), true, 64, JSON_THROW_ON_ERROR);
    }

    public function faq(): array
    {
        return ['items' => array_map(static fn(array $pair): array => ['q' => $pair[0], 'a' => $pair[1]], $this->content['FAQ'])];
    }

    public function npa(int $userId, string $query): array
    {
        $query = mb_strtolower(trim($query));
        $bookmarks = array_column($this->database->all("SELECT ref FROM bookmarks WHERE user_id = ? AND kind = 'npa'", [$userId]), 'ref');
        $items = array_values(array_filter($this->content['NPA'], static fn(array $item): bool => $query === '' || str_contains(mb_strtolower($item['title'] . ' ' . $item['desc'] . ' ' . $item['kind']), $query)));
        return ['items' => array_map(static fn(array $item): array => [...$item, 'bookmarked' => in_array($item['id'], $bookmarks, true)], $items)];
    }

    public function quizList(int $userId): array
    {
        $subjects = [];
        foreach ($this->content['QUIZ'] as $id => $quiz) {
            $last = $this->database->one('SELECT score, total, created_at FROM quiz_attempts WHERE user_id = ? AND subject = ? ORDER BY id DESC LIMIT 1', [$userId, $id]);
            $stats = $this->database->one('SELECT MAX(score) AS best, COUNT(*) AS attempts FROM quiz_attempts WHERE user_id = ? AND subject = ?', [$userId, $id]);
            $subjects[] = ['id' => $id, 'title' => $quiz['title'], 'desc' => $quiz['desc'], 'total' => count($quiz['questions']), 'last' => $last, 'best' => $stats['best'], 'attempts' => (int)$stats['attempts']];
        }
        return ['subjects' => $subjects];
    }

    public function quizQuestions(string $subject): array
    {
        $quiz = $this->content['QUIZ'][$subject] ?? null;
        if ($quiz === null) {
            throw new DomainException('Тест не найден', 404);
        }
        $questions = [];
        foreach ($quiz['questions'] as $id => $question) {
            $options = [];
            foreach ($question['o'] as $index => $text) {
                $options[] = ['i' => $index, 't' => $text];
            }
            shuffle($options);
            $questions[] = ['id' => $id, 'q' => $question['q'], 'options' => $options];
        }
        shuffle($questions);
        return ['id' => $subject, 'title' => $quiz['title'], 'questions' => $questions];
    }

    /** Тренировка без оценки: верный ответ и пояснение приходят сразу. all — вопросы всех тем. */
    public function quizPractice(string $subject): array
    {
        $chosen = $subject === 'all' ? $this->content['QUIZ'] : array_intersect_key($this->content['QUIZ'], [$subject => true]);
        if (!$chosen) {
            throw new DomainException('Тест не найден', 404);
        }
        $questions = [];
        foreach ($chosen as $topic => $quiz) {
            foreach ($quiz['questions'] as $id => $question) {
                $options = [];
                foreach ($question['o'] as $index => $text) {
                    $options[] = ['i' => $index, 't' => $text];
                }
                shuffle($options);
                $questions[] = ['id' => $topic . ':' . $id, 'topic' => $quiz['title'], 'q' => $question['q'], 'options' => $options, 'answer' => $question['a'], 'explanation' => $question['e']];
            }
        }
        return ['id' => $subject, 'title' => $subject === 'all' ? 'Все темы' : $chosen[$subject]['title'], 'questions' => $questions];
    }

    public function submitQuiz(int $userId, string $subject, array $body): array
    {
        $quiz = $this->content['QUIZ'][$subject] ?? null;
        if ($quiz === null) {
            throw new DomainException('Тест не найден', 404);
        }
        $selected = [];
        $answers = is_array($body['answers'] ?? null) ? $body['answers'] : [];
        foreach ($answers as $answer) {
            if (is_array($answer)) {
                $selected[(int)($answer['q'] ?? -1)] = (int)($answer['i'] ?? -1);
            }
        }
        $before = $this->testPercent($userId);
        $review = [];
        $score = 0;
        foreach ($quiz['questions'] as $id => $question) {
            $choice = $selected[$id] ?? null;
            $correct = $choice === $question['a'];
            $score += (int)$correct;
            $review[] = [
                'id' => $id, 'q' => $question['q'],
                'chosen' => $choice === null ? null : ($question['o'][$choice] ?? null),
                'correct' => $question['o'][$question['a']], 'ok' => $correct,
                'explanation' => $question['e'],
            ];
        }
        $total = count($quiz['questions']);
        $this->database->run('INSERT INTO quiz_attempts (user_id, subject, score, total, created_at) VALUES (?,?,?,?,?)', [$userId, $subject, $score, $total, gmdate('Y-m-d\TH:i:s.000\Z')]);
        $percent = (int)round($score / $total * 100);
        $thresholds = $this->content['THRESHOLDS'];
        $grade = $percent >= $thresholds['excellent'] ? 'Отлично' : ($percent >= $thresholds['good'] ? 'Хорошо' : ($percent >= $thresholds['sat'] ? 'Удовлетворительно' : 'Не сдан'));
        return ['score' => $score, 'total' => $total, 'pct' => $percent, 'grade' => $grade, 'review' => $review, 'before' => $before, 'after' => $this->testPercent($userId)];
    }

    /** Время чтения курса: около 160 слов в минуту. */
    private static function readingMinutes(array $course): int
    {
        return array_sum(array_map(static fn(array $lesson): int => max(1, (int)round(count(preg_split('/\s+/u', $lesson[2]['body'])) / 160)), $course['lessons']));
    }

    public function courses(int $userId): array
    {
        $progress = $this->courseProgress($userId);
        $items = [];
        foreach ($this->content['COURSES'] as $course) {
            $items[] = [
                'id' => $course['id'], 'title' => $course['title'], 'hours' => $course['hours'],
                'level' => $course['level'], 'icon' => $course['icon'], 'summary' => $course['summary'],
                'lessons' => count($course['lessons']), 'minutes' => self::readingMinutes($course), ...$progress[$course['id']],
            ];
        }
        return ['courses' => $items];
    }

    public function course(int $userId, string $courseId): array
    {
        $course = $this->findCourse($courseId);
        $lessons = array_map(static fn(array $lesson): array => ['title' => $lesson[0], 'text' => $lesson[1], 'body' => $lesson[2]['body'], 'check' => array_diff_key($lesson[2], ['body' => true])], $course['lessons']);
        return [
            'course' => [
                'id' => $course['id'], 'title' => $course['title'], 'hours' => $course['hours'],
                'level' => $course['level'], 'icon' => $course['icon'], 'summary' => $course['summary'], 'lessons' => $lessons,
            ],
            'progress' => $this->courseProgress($userId)[$courseId],
        ];
    }

    public function startCourse(int $userId, string $courseId): array
    {
        $this->findCourse($courseId);
        $this->database->run('INSERT OR IGNORE INTO user_courses (user_id, course_id, done_lessons, updated_at) VALUES (?,?,?,?)', [$userId, $courseId, '[]', gmdate('Y-m-d\TH:i:s.000\Z')]);
        return ['progress' => $this->courseProgress($userId)[$courseId]];
    }

    public function lesson(int $userId, string $courseId, array $body): array
    {
        $course = $this->findCourse($courseId);
        $index = filter_var($body['index'] ?? null, FILTER_VALIDATE_INT);
        if ($index === false || $index < 0 || $index >= count($course['lessons'])) {
            throw new DomainException('Неверный номер урока', 400);
        }
        $row = $this->database->one('SELECT done_lessons FROM user_courses WHERE user_id = ? AND course_id = ?', [$userId, $courseId]);
        $done = json_decode($row['done_lessons'] ?? '[]', true) ?: [];
        if (!empty($body['done'])) {
            $done[] = $index;
        } else {
            $done = array_values(array_diff($done, [$index]));
        }
        $done = array_values(array_unique($done));
        sort($done);
        $this->database->run('INSERT INTO user_courses (user_id, course_id, done_lessons, updated_at) VALUES (?,?,?,?) ON CONFLICT(user_id, course_id) DO UPDATE SET done_lessons = excluded.done_lessons, updated_at = excluded.updated_at', [
            $userId, $courseId, json_encode($done), gmdate('Y-m-d\TH:i:s.000\Z'),
        ]);
        return ['progress' => $this->courseProgress($userId)[$courseId]];
    }

    public function extraSkills(int $userId): array
    {
        return ['skills' => $this->database->all('SELECT id, name, level FROM user_skills WHERE user_id = ? ORDER BY id', [$userId])];
    }

    public function addExtraSkill(int $userId, array $body): array
    {
        $name = trim((string)($body['name'] ?? ''));
        $level = filter_var($body['level'] ?? 50, FILTER_VALIDATE_INT);
        if (mb_strlen($name) < 2 || mb_strlen($name) > 60 || $level === false || $level < 0 || $level > 100) {
            throw new DomainException('Проверьте название и уровень навыка', 400);
        }
        $id = $this->database->transaction(function () use ($userId, $name, $level): int {
            if ((int)$this->database->one('SELECT COUNT(*) AS n FROM user_skills WHERE user_id = ?', [$userId])['n'] >= 30) {
                throw new DomainException('Не более 30 навыков', 400);
            }
            $this->database->run('INSERT INTO user_skills (user_id, name, level) VALUES (?,?,?)', [$userId, $name, $level]);
            return $this->database->lastId();
        });
        return ['skill' => ['id' => $id, 'name' => $name, 'level' => $level]];
    }

    public function updateExtraSkill(int $userId, int $id, array $body): array
    {
        $skill = $this->database->one('SELECT * FROM user_skills WHERE id = ? AND user_id = ?', [$id, $userId]);
        if ($skill === null) {
            throw new DomainException('Навык не найден', 404);
        }
        $level = filter_var($body['level'] ?? null, FILTER_VALIDATE_INT);
        if ($level === false || $level < 0 || $level > 100) {
            throw new DomainException('Неверный уровень', 400);
        }
        $this->database->run('UPDATE user_skills SET level = ? WHERE id = ?', [$level, $id]);
        return ['skill' => ['id' => $id, 'name' => $skill['name'], 'level' => $level]];
    }

    public function deleteExtraSkill(int $userId, int $id): array
    {
        $this->database->run('DELETE FROM user_skills WHERE id = ? AND user_id = ?', [$id, $userId]);
        return ['ok' => true];
    }

    private function findCourse(string $id): array
    {
        foreach ($this->content['COURSES'] as $course) {
            if ($course['id'] === $id) {
                return $course;
            }
        }
        throw new DomainException('Курс не найден', 404);
    }

    private function courseProgress(int $userId): array
    {
        $rows = $this->database->all('SELECT course_id, done_lessons FROM user_courses WHERE user_id = ?', [$userId]);
        $saved = array_column($rows, 'done_lessons', 'course_id');
        $progress = [];
        foreach ($this->content['COURSES'] as $course) {
            $id = $course['id'];
            $done = json_decode($saved[$id] ?? '[]', true) ?: [];
            $progress[$id] = [
                'id' => $id, 'started' => array_key_exists($id, $saved), 'done' => $done,
                'pct' => (int)round(count($done) / count($course['lessons']) * 100),
            ];
        }
        return $progress;
    }

    private function testPercent(int $userId): int
    {
        $scores = [];
        foreach ($this->content['QUIZ'] as $subject => $_) {
            $last = $this->database->one('SELECT score, total FROM quiz_attempts WHERE user_id = ? AND subject = ? ORDER BY id DESC LIMIT 1', [$userId, $subject]);
            $scores[] = $last === null ? 0 : (int)round($last['score'] / $last['total'] * 100);
        }
        return (int)round(array_sum($scores) / count($scores));
    }
}

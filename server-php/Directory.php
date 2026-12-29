<?php
declare(strict_types=1);

final class UserDirectory
{
    private array $content;

    public function __construct(private Database $db)
    {
        $this->content = json_decode(file_get_contents(__DIR__ . '/content.json'), true, 64, JSON_THROW_ON_ERROR);
    }

    private static function lower(mixed $value): string
    {
        return mb_strtolower((string)($value ?? ''));
    }

    public static function serviceVisible(array $user): bool
    {
        $visibility = json_decode($user['visibility'] ?: '{}', true) ?: [];
        return !array_key_exists('service', $visibility) || $visibility['service'] === true;
    }

    public static function userCard(array $user, bool $includeService = false): array
    {
        $service = $includeService || self::serviceVisible($user);
        return [
            'id' => (int)$user['id'], 'role' => $user['role'], 'full_name' => $user['full_name'] ?: $user['login'], 'login' => $user['login'],
            'rank' => $service ? $user['rank'] : '', 'position' => $service ? $user['position'] : '', 'department' => $service ? $user['department'] : '',
            'avatar_url' => $user['avatar_id'] ? '/files/' . $user['avatar_id'] : null,
            'verified' => !in_array($user['role'], ['employee', 'leader'], true) || (bool)$user['verified'],
        ];
    }

    private function usersMatching(string $query, string $role, int $limit, int $viewerId): array
    {
        $roleFiltered = in_array($role, ['employee', 'candidate', 'leader', 'veteran'], true);
        $sql = $roleFiltered
            ? 'SELECT * FROM users WHERE role = ? AND blocked = 0 ORDER BY full_name COLLATE NOCASE'
            : 'SELECT * FROM users WHERE blocked = 0 ORDER BY full_name COLLATE NOCASE';
        $rows = $this->db->all($sql, $roleFiltered ? [$role] : []);
        $matches = [];
        foreach ($rows as $user) {
            $showService = (int)$user['id'] === $viewerId || self::serviceVisible($user);
            $fields = ['full_name', 'login'];
            if ($showService) array_push($fields, 'position', 'department');
            $found = $query === '';
            foreach ($fields as $field) if (str_contains(self::lower($user[$field]), $query)) { $found = true; break; }
            if ($found) $matches[] = $user;
            if (count($matches) >= $limit) break;
        }
        return $matches;
    }

    public function users(array $viewer, string $query, string $role): array
    {
        $query = self::lower(mb_substr(trim($query), 0, 60));
        $rows = $this->usersMatching($query, $role, 60, (int)$viewer['id']);
        return ['users' => array_map(static fn(array $row): array => self::userCard($row, (int)$row['id'] === (int)$viewer['id']), $rows)];
    }

    public function search(array $viewer, string $query): array
    {
        $query = self::lower(mb_substr(trim($query), 0, 60));
        $empty = ['people' => [], 'npa' => [], 'courses' => [], 'tasks' => [], 'awards' => [], 'notes' => [], 'vacancies' => []];
        if (mb_strlen($query) < 2) return $empty;
        $uid = (int)$viewer['id'];
        $people = $this->usersMatching($query, '', 6, $uid);
        $empty['people'] = array_map(static fn(array $row): array => self::userCard($row, (int)$row['id'] === $uid), $people);
        $vacancies = $this->db->all("SELECT id, title, organization, city FROM vacancies WHERE status = 'open' AND (deadline IS NULL OR deadline >= date('now')) ORDER BY id DESC LIMIT 300");
        foreach ($vacancies as $row) if ($this->has($query, $row, ['title', 'organization', 'city'])) $empty['vacancies'][] = $row;
        $empty['vacancies'] = array_slice($empty['vacancies'], 0, 5);
        foreach ($this->content['NPA'] as $row) if ($this->has($query, $row, ['title', 'desc', 'kind'])) $empty['npa'][] = ['id' => $row['id'], 'title' => $row['title'], 'kind' => $row['kind']];
        $empty['npa'] = array_slice($empty['npa'], 0, 5);
        foreach ($this->content['COURSES'] as $row) {
            $titles = array_map(static fn(array $lesson): string => (string)$lesson[0], $row['lessons']);
            if ($this->has($query, ['title' => $row['title'], 'summary' => $row['summary'], 'lessons' => implode(' ', $titles)], ['title', 'summary', 'lessons'])) $empty['courses'][] = ['id' => $row['id'], 'title' => $row['title']];
        }
        $empty['courses'] = array_slice($empty['courses'], 0, 5);
        foreach ($this->db->all('SELECT id, title, due, status FROM tasks WHERE owner_id = ? ORDER BY id DESC LIMIT 300', [$uid]) as $row) if ($this->has($query, $row, ['title'])) $empty['tasks'][] = $row;
        $empty['tasks'] = array_slice($empty['tasks'], 0, 5);
        foreach ($this->db->all('SELECT id, type, title, date FROM awards WHERE user_id = ? ORDER BY id DESC', [$uid]) as $row) if ($this->has($query, $row, ['title'])) $empty['awards'][] = $row;
        $empty['awards'] = array_slice($empty['awards'], 0, 5);
        foreach ($this->db->all('SELECT id, title, body FROM notes WHERE user_id = ? ORDER BY updated_at DESC LIMIT 300', [$uid]) as $row) {
            if ($this->has($query, $row, ['title', 'body'])) $empty['notes'][] = ['id' => (int)$row['id'], 'title' => $row['title'] ?: mb_substr($row['body'], 0, 60)];
        }
        $empty['notes'] = array_slice($empty['notes'], 0, 4);
        return $empty;
    }

    private function has(string $query, array $row, array $fields): bool
    {
        foreach ($fields as $field) if (str_contains(self::lower($row[$field] ?? ''), $query)) return true;
        return false;
    }
}

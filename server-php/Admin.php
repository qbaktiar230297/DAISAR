<?php
declare(strict_types=1);

require_once __DIR__ . '/Skills.php';

final class Admin
{
    private const ROLES = ['candidate' => 'Кандидат', 'employee' => 'Сотрудник', 'leader' => 'Руководитель', 'veteran' => 'Пенсионер'];

    public function __construct(private Database $db) {}

    private static function now(): string { return (new DateTimeImmutable('now', new DateTimeZone('UTC')))->format('Y-m-d\TH:i:s.v\Z'); }
    private static function clean(mixed $value, int $max): string { return mb_substr(trim(is_scalar($value) ? (string)$value : ''), 0, $max); }
    private static function requireAdmin(array $actor): void { if (!$actor['is_admin']) throw new DomainException('Раздел доступен только кадровой службе', 403); }
    private static function requestedRole(array $user): ?string { return $user['pending_role'] ?: (in_array($user['role'], ['employee', 'leader'], true) && !$user['verified'] ? $user['role'] : null); }

    private function audit(array $actor, string $action, string $target, string $detail = '', ?int $targetUserId = null): void
    {
        $this->db->run('INSERT INTO audit_log (actor_id, actor_name, action, target, detail, created_at, target_user_id) VALUES (?, ?, ?, ?, ?, ?, ?)', [$actor['id'], $actor['full_name'] ?: $actor['login'], $action, $target, $detail, self::now(), $targetUserId]);
    }

    private function notify(int $id, string $text, string $link): void
    {
        $this->db->run('INSERT INTO notifications (user_id, text, link, created_at) VALUES (?, ?, ?, ?)', [$id, $text, $link, self::now()]);
    }

    private function departmentByName(mixed $name): ?array
    {
        $value = self::clean($name, 160);
        foreach ($this->db->all('SELECT * FROM departments') as $dep) if (mb_strtolower($dep['name']) === mb_strtolower($value)) return $dep;
        return null;
    }

    private function userView(array $user, bool $includeDocuments = false): array
    {
        $documents = [];
        if ($includeDocuments) {
            foreach ($this->db->all("SELECT d.title, d.category, f.id AS fid, f.mime, f.name FROM documents d JOIN files f ON f.id = d.file_id AND f.user_id = d.user_id AND f.kind = 'document' WHERE d.user_id = ? AND d.share_with_hr = 1 ORDER BY d.id DESC", [$user['id']]) as $row) {
                $documents[] = ['title' => $row['title'], 'category' => $row['category'], 'url' => '/files/' . $row['fid'], 'mime' => $row['mime'], 'name' => $row['name']];
            }
        }
        $verifier = $user['verified_by'] ? $this->db->one('SELECT full_name, login FROM users WHERE id = ?', [$user['verified_by']]) : null;
        return ['user' => UserDirectory::userCard($user, true), 'requested_role' => self::requestedRole($user), 'pending_role' => $user['pending_role'], 'current_role' => $user['role'], 'department' => $user['department'], 'blocked' => (bool)$user['blocked'], 'iin' => $user['iin'], 'phone' => $user['phone'], 'email' => $user['email'], 'created_at' => $user['created_at'], 'note' => $user['verify_note'] ?: '', 'verified' => (bool)$user['verified'], 'verified_at' => $user['verified_at'] ?: null, 'verified_by' => $verifier ? ($verifier['full_name'] ?: $verifier['login']) : '', 'is_admin' => (bool)$user['is_admin'], 'documents' => $documents];
    }

    public function pending(array $actor): array
    {
        self::requireAdmin($actor);
        $rows = $this->db->all("SELECT * FROM users WHERE blocked = 0 AND (pending_role IS NOT NULL OR (verified = 0 AND role IN ('employee','leader'))) ORDER BY id");
        return ['items' => array_map(fn(array $row): array => $this->userView($row, true), $rows)];
    }

    public function verify(array $actor, int $id, array $body): array
    {
        self::requireAdmin($actor);
        $user = $this->db->one('SELECT * FROM users WHERE id = ?', [$id]);
        if ($user === null || $user['blocked']) throw new DomainException('Пользователь не найден', 404);
        $role = self::requestedRole($user);
        if ($role === null) throw new DomainException('Нет заявки на подтверждение', 400);
        if (!is_bool($body['approve'] ?? null)) throw new DomainException('Укажите решение по заявке', 400);
        $approve = $body['approve'];
        $comment = self::clean($body['comment'] ?? null, 300);
        if (!$approve && mb_strlen($comment) < 5) throw new DomainException('Укажите причину отклонения (не менее 5 символов)', 400);
        $department = $approve ? $this->departmentByName($user['department']) : null;
        if ($approve && $department === null) throw new DomainException('Перед подтверждением назначьте подразделение во вкладке «Пользователи»', 400);
        $this->db->transaction(function () use ($actor, $user, $role, $approve, $comment, $department): void {
            if ($approve) {
                $this->db->run('UPDATE users SET role = ?, department = ?, verified = 1, pending_role = NULL, verify_note = ?, verified_by = ?, verified_at = ? WHERE id = ?', [$role, $department['name'], $comment, $actor['id'], self::now(), $user['id']]);
                $this->audit($actor, 'verify.approve', $user['full_name'] ?: $user['login'], self::ROLES[$role] . ($comment ? ': ' . $comment : ''), (int)$user['id']);
            } elseif ($user['pending_role']) {
                $this->db->run('UPDATE users SET pending_role = NULL, verify_note = ?, verified_by = ?, verified_at = ? WHERE id = ?', [$comment, $actor['id'], self::now(), $user['id']]);
                $this->audit($actor, 'verify.reject', $user['full_name'] ?: $user['login'], self::ROLES[$role] . ': ' . $comment, (int)$user['id']);
            } else {
                $this->db->run("UPDATE users SET role = 'candidate', verified = 1, verify_note = ?, verified_by = ?, verified_at = ? WHERE id = ?", [$comment, $actor['id'], self::now(), $user['id']]);
                $this->audit($actor, 'verify.reject', $user['full_name'] ?: $user['login'], self::ROLES[$role] . ': ' . $comment, (int)$user['id']);
            }
            $this->db->run('UPDATE documents SET share_with_hr = 0 WHERE user_id = ? AND share_with_hr = 1', [$user['id']]);
        });
        $message = $approve ? 'Статус «' . self::ROLES[$role] . '» подтверждён кадровой службой' : ($user['pending_role'] ? 'Запрос на статус «' . self::ROLES[$role] . '» отклонён' : 'Статус «' . self::ROLES[$role] . '» не подтверждён, аккаунт переведён в статус «Кандидат»');
        $this->notify((int)$user['id'], $message . ($comment ? ': ' . $comment : ''), $approve ? '#/' : '#/settings');
        return ['ok' => true];
    }

    private function departmentView(array $dep): array
    {
        $parent = $dep['parent_id'] ? $this->db->one('SELECT name FROM departments WHERE id = ?', [$dep['parent_id']]) : null;
        return ['id' => (int)$dep['id'], 'name' => $dep['name'], 'staff_plan' => (int)$dep['staff_plan'], 'parent_id' => $dep['parent_id'] === null ? null : (int)$dep['parent_id'], 'parent' => $parent['name'] ?? null, 'children' => array_column($this->db->all('SELECT name FROM departments WHERE parent_id = ?', [$dep['id']]), 'name'), 'employees' => (int)$this->db->one("SELECT COUNT(*) AS n FROM users WHERE department = ? AND role = 'employee' AND verified = 1", [$dep['name']])['n'], 'leaders' => array_column($this->db->all("SELECT full_name FROM users WHERE department = ? AND role = 'leader' AND verified = 1", [$dep['name']]), 'full_name')];
    }

    private function parentId(array $body, ?array $dep): ?int
    {
        if (!array_key_exists('parent_id', $body)) return $dep['parent_id'] ?? null;
        if ($body['parent_id'] === null || $body['parent_id'] === '') return null;
        $parent = $this->db->one('SELECT * FROM departments WHERE id = ?', [(int)$body['parent_id']]);
        if ($parent === null) throw new DomainException('Вышестоящее подразделение не найдено', 400);
        if ($dep !== null) {
            $seen = [];
            while ($parent !== null) {
                if ((int)$parent['id'] === (int)$dep['id'] || isset($seen[$parent['id']])) throw new DomainException('Подразделение не может подчиняться самому себе или своему нижестоящему', 400);
                $seen[$parent['id']] = true;
                $parent = $parent['parent_id'] ? $this->db->one('SELECT * FROM departments WHERE id = ?', [$parent['parent_id']]) : null;
            }
        }
        return (int)$body['parent_id'];
    }

    public function departments(array $actor): array
    {
        self::requireAdmin($actor);
        return ['items' => array_map(fn(array $row): array => $this->departmentView($row), $this->db->all('SELECT * FROM departments ORDER BY name COLLATE NOCASE'))];
    }

    public function createDepartment(array $actor, array $body): array
    {
        self::requireAdmin($actor);
        $name = self::clean($body['name'] ?? null, 160);
        if (mb_strlen($name) < 3) throw new DomainException('Название слишком короткое', 400);
        if ($this->departmentByName($name)) throw new DomainException('Такое подразделение уже есть', 409);
        $plan = max(0, min(100000, (int)round((float)($body['staff_plan'] ?? 0))));
        $parent = $this->parentId($body, null);
        $this->db->run('INSERT INTO departments (name, staff_plan, parent_id, created_at) VALUES (?, ?, ?, ?)', [$name, $plan, $parent, self::now()]);
        $id = $this->db->lastId();
        $this->audit($actor, 'department.create', $name);
        return ['item' => $this->departmentView($this->db->one('SELECT * FROM departments WHERE id = ?', [$id]))];
    }

    public function updateDepartment(array $actor, int $id, array $body): array
    {
        self::requireAdmin($actor);
        $dep = $this->db->one('SELECT * FROM departments WHERE id = ?', [$id]);
        if ($dep === null) throw new DomainException('Подразделение не найдено', 404);
        $name = array_key_exists('name', $body) ? self::clean($body['name'], 160) : $dep['name'];
        if (mb_strlen($name) < 3) throw new DomainException('Название слишком короткое', 400);
        $found = $this->departmentByName($name);
        if ($found !== null && (int)$found['id'] !== $id) throw new DomainException('Такое подразделение уже есть', 409);
        $plan = array_key_exists('staff_plan', $body) ? max(0, min(100000, (int)round((float)$body['staff_plan']))) : (int)$dep['staff_plan'];
        $parent = $this->parentId($body, $dep);
        $this->db->transaction(function () use ($dep, $name, $plan, $parent, $id): void {
            $this->db->run('UPDATE departments SET name = ?, staff_plan = ?, parent_id = ? WHERE id = ?', [$name, $plan, $parent, $id]);
            if ($name !== $dep['name']) foreach (['users', 'metrics', 'metric_series', 'announcements'] as $table) $this->db->run('UPDATE ' . $table . ' SET department = ? WHERE department = ?', [$name, $dep['name']]);
        });
        $this->audit($actor, 'department.update', $dep['name'], $name !== $dep['name'] ? '→ ' . $name : 'план ' . $plan);
        return ['item' => $this->departmentView($this->db->one('SELECT * FROM departments WHERE id = ?', [$id]))];
    }

    public function deleteDepartment(array $actor, int $id): array
    {
        self::requireAdmin($actor);
        $dep = $this->db->one('SELECT * FROM departments WHERE id = ?', [$id]);
        if ($dep === null) throw new DomainException('Подразделение не найдено', 404);
        if ((int)$this->db->one('SELECT COUNT(*) AS n FROM users WHERE department = ?', [$dep['name']])['n'] > 0) throw new DomainException('В подразделении есть пользователи — сначала переведите их в другое', 409);
        $this->db->run('DELETE FROM departments WHERE id = ?', [$id]);
        $this->audit($actor, 'department.delete', $dep['name']);
        return ['ok' => true];
    }

    public function moveUser(array $actor, int $id, array $body): array
    {
        self::requireAdmin($actor);
        $user = $this->db->one('SELECT * FROM users WHERE id = ?', [$id]);
        if ($user === null) throw new DomainException('Пользователь не найден', 404);
        $department = $this->departmentByName($body['department'] ?? null);
        if ($department === null) throw new DomainException('Подразделение не найдено', 400);
        if ($department['name'] === $user['department']) return ['ok' => true];
        $this->db->transaction(function () use ($actor, $user, $department): void {
            $this->db->run('UPDATE users SET department = ? WHERE id = ?', [$department['name'], $user['id']]);
            $this->audit($actor, 'user.department', $user['full_name'] ?: $user['login'], ($user['department'] ?: '—') . ' → ' . $department['name'], (int)$user['id']);
        });
        $this->notify($id, 'Кадровая служба перевела вас в подразделение «' . $department['name'] . '»', '#/profile');
        return ['ok' => true];
    }

    public function blockUser(array $actor, int $id, array $body): array
    {
        self::requireAdmin($actor);
        $user = $this->db->one('SELECT * FROM users WHERE id = ?', [$id]);
        if ($user === null) throw new DomainException('Пользователь не найден', 404);
        if ((int)$user['id'] === (int)$actor['id']) throw new DomainException('Нельзя заблокировать себя', 400);
        if (!is_bool($body['blocked'] ?? null)) throw new DomainException('Укажите, нужно ли заблокировать аккаунт', 400);
        $blocked = $body['blocked'] ? 1 : 0;
        if ($blocked === (int)$user['blocked']) return ['ok' => true];
        $this->db->transaction(function () use ($actor, $user, $blocked, $body): void {
            $this->db->run('UPDATE users SET blocked = ? WHERE id = ?', [$blocked, $user['id']]);
            if ($blocked) {
                $this->db->run('DELETE FROM sessions WHERE user_id = ?', [$user['id']]);
                $this->db->run('DELETE FROM sign_in_devices WHERE user_id = ?', [$user['id']]);
            }
            $this->audit($actor, $blocked ? 'user.block' : 'user.unblock', $user['full_name'] ?: $user['login'], self::clean($body['reason'] ?? null, 300), (int)$user['id']);
        });
        return ['ok' => true];
    }

    public function resetTwoFactor(array $actor, int $id): array
    {
        self::requireAdmin($actor);
        $user = $this->db->one('SELECT * FROM users WHERE id = ?', [$id]);
        if ($user === null) throw new DomainException('Пользователь не найден', 404);
        require_once __DIR__ . '/TwoFactor.php';
        $second = new TwoFactor($this->db);
        if ($second->on($id)) $this->db->transaction(function () use ($actor, $user, $second, $id): void { $second->reset($id); $this->audit($actor, 'user.2fa_reset', $user['full_name'] ?: $user['login'], '', $id); });
        return ['ok' => true];
    }

    public function users(array $actor, mixed $query): array
    {
        self::requireAdmin($actor);
        $q = mb_strtolower(self::clean($query, 60));
        $rows = $q === '' ? $this->db->all('SELECT * FROM users ORDER BY id DESC LIMIT 80') : $this->db->all('SELECT * FROM users ORDER BY id DESC');
        if ($q !== '') $rows = array_slice(array_values(array_filter($rows, static function (array $row) use ($q): bool {
            foreach (['full_name', 'login', 'iin', 'department', 'email'] as $field) if (str_contains(mb_strtolower((string)($row[$field] ?? '')), $q)) return true;
            return false;
        })), 0, 80);
        return ['items' => array_map(fn(array $row): array => $this->userView($row), $rows)];
    }

    public function changeRole(array $actor, int $id, array $body): array
    {
        self::requireAdmin($actor);
        $user = $this->db->one('SELECT * FROM users WHERE id = ?', [$id]);
        if ($user === null) throw new DomainException('Пользователь не найден', 404);
        if ($id === (int)$actor['id']) throw new DomainException('Свой статус менять нельзя', 400);
        $role = $body['role'] ?? null;
        if (!is_string($role) || !isset(self::ROLES[$role])) throw new DomainException('Неверный статус', 400);
        if (in_array($role, ['employee', 'leader'], true) && $this->departmentByName($user['department']) === null) throw new DomainException('Перед назначением сотрудника или руководителя укажите действующее подразделение', 400);
        $this->db->transaction(function () use ($actor, $user, $role): void {
            $this->db->run('UPDATE users SET role = ?, verified = 1, pending_role = NULL, verified_by = ?, verified_at = ?, verify_note = ? WHERE id = ?', [$role, $actor['id'], self::now(), 'Статус установлен кадровой службой', $user['id']]);
            $this->db->run('UPDATE documents SET share_with_hr = 0 WHERE user_id = ? AND share_with_hr = 1', [$user['id']]);
            $this->audit($actor, 'user.role', $user['full_name'] ?: $user['login'], self::ROLES[$user['role']] . ' → ' . self::ROLES[$role], (int)$user['id']);
        });
        $this->notify($id, 'Кадровая служба установила статус «' . self::ROLES[$role] . '»', '#/');
        return ['ok' => true];
    }

    public function auditLog(array $actor, array $query): array
    {
        self::requireAdmin($actor);
        $where = [];
        $values = [];
        if (!empty($query['action'])) { $where[] = 'action = ?'; $values[] = self::clean($query['action'], 60); }
        if (isset($query['before'])) {
            if (!preg_match('/^[1-9][0-9]*$/', (string)$query['before'])) throw new DomainException('Неверная страница журнала', 400);
            $where[] = 'id < ?'; $values[] = (int)$query['before'];
        }
        $q = mb_strtolower(self::clean($query['q'] ?? null, 80));
        // SQLite on shared hosting may not have Node's audit_fold UDF. Filter after reading with case-folded PHP strings.
        $limit = isset($query['limit']) && ctype_digit((string)$query['limit']) && (int)$query['limit'] > 0 ? min(200, (int)$query['limit']) : 50;
        $sql = 'SELECT * FROM audit_log' . ($where ? ' WHERE ' . implode(' AND ', $where) : '') . ' ORDER BY id DESC';
        $rows = [];
        foreach ($this->db->all($sql, $values) as $row) {
            if ($q !== '' && !str_contains(mb_strtolower($row['actor_name']), $q) && !str_contains(mb_strtolower($row['target']), $q)) continue;
            $rows[] = $row;
            if (count($rows) > $limit) break;
        }
        $more = count($rows) > $limit;
        $items = array_slice($rows, 0, $limit);
        return ['items' => $items, 'next_before' => $more ? end($items)['id'] : null];
    }

    public function norms(array $actor): array
    {
        self::requireAdmin($actor);
        $skills = new Skills($this->db);
        $content = json_decode(file_get_contents(__DIR__ . '/content.json'), true, 64, JSON_THROW_ON_ERROR);
        $items = [];
        foreach ($content['EXERCISES'] as $id => $ex) {
            $norm = $skills->norm($id);
            $items[] = ['id' => $id, 'title' => $ex['title'], 'unit' => $ex['unit'], 'input' => $ex['input'], 'category' => $ex['category'], 'lowerBetter' => !empty($ex['lowerBetter']), 'min' => $ex['min'], 'max' => $ex['max'], 'best' => $norm['best'], 'worst' => $norm['worst'], 'default' => $content['NORM_DEFAULTS'][$id]];
        }
        return ['exercises' => $items, 'thresholds' => $skills->thresholds(), 'default_thresholds' => $content['THRESHOLD_DEFAULTS']];
    }

    public function updateNorms(array $actor, array $body): array
    {
        self::requireAdmin($actor);
        $content = json_decode(file_get_contents(__DIR__ . '/content.json'), true, 64, JSON_THROW_ON_ERROR);
        $skills = new Skills($this->db);
        $norms = [];
        foreach ($content['EXERCISES'] as $id => $ex) {
            $input = $body['norms'][$id] ?? null;
            if ($input === null) { $norms[$id] = $skills->norm($id); continue; }
            $best = $input['best'] ?? null; $worst = $input['worst'] ?? null;
            if (!is_numeric($best) || !is_numeric($worst) || $best < 0 || $worst < 0 || $best > 3600 || $worst > 3600) throw new DomainException($ex['title'] . ': введите числа от 0 до 3600', 400);
            if ($best == $worst) throw new DomainException($ex['title'] . ': значения «100%» и «0%» не должны совпадать', 400);
            if (!empty($ex['lowerBetter']) ? $best >= $worst : $best <= $worst) throw new DomainException($ex['title'] . ': неправильный порядок нормативов', 400);
            $norms[$id] = ['best' => (float)$best, 'worst' => (float)$worst];
        }
        $thresholds = $skills->thresholds();
        if (isset($body['thresholds'])) {
            $input = $body['thresholds'];
            foreach (['excellent', 'good', 'sat'] as $key) if (!isset($input[$key]) || !is_int($input[$key])) throw new DomainException('Пороги оценок: укажите целые числа', 400);
            if (!($input['sat'] > 0 && $input['sat'] < $input['good'] && $input['good'] < $input['excellent'] && $input['excellent'] <= 100)) throw new DomainException('Пороги оценок: 0 < «удовл.» < «хорошо» < «отлично» ≤ 100', 400);
            $thresholds = $input;
        }
        $this->db->transaction(function () use ($actor, $norms, $thresholds): void {
            foreach (['norms' => $norms, 'thresholds' => $thresholds] as $key => $value) $this->db->run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [$key, json_encode($value, JSON_UNESCAPED_UNICODE)]);
            $this->audit($actor, 'norms.update', 'нормативы', json_encode(['norms' => $norms, 'thresholds' => $thresholds], JSON_UNESCAPED_UNICODE));
        });
        return $this->norms($actor);
    }

    public function resetNorms(array $actor): array
    {
        self::requireAdmin($actor);
        $this->db->transaction(function () use ($actor): void {
            $this->db->run("DELETE FROM settings WHERE key IN ('norms','thresholds')");
            $this->audit($actor, 'norms.reset', 'нормативы');
        });
        return $this->norms($actor);
    }
}

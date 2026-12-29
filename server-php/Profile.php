<?php
declare(strict_types=1);

require_once __DIR__ . '/Auth.php';

final class Profile
{
    public function __construct(private Database $database, private Auth $auth) {}

    public function role(array $user, array $body): array
    {
        $names = ['candidate' => 'Кандидат', 'employee' => 'Сотрудник', 'leader' => 'Руководитель', 'veteran' => 'Пенсионер'];
        $requested = $body['role'] ?? null;
        $cancel = !empty($body['cancel']);
        if (!$cancel) {
            if (!is_string($requested) || !isset($names[$requested])) throw new DomainException('Выберите статус', 400);
            if ($requested === $user['role'] && !$user['pending_role']) throw new DomainException($user['verified'] ? 'Этот статус уже установлен' : 'Этот статус ожидает подтверждения кадровой службой', 400);
        }
        $staff = static fn(?string $role): bool => in_array($role, ['employee', 'leader'], true);
        $oldRequested = $staff($user['pending_role'] ?: null) ? $user['pending_role'] : ($staff($user['role']) && !$user['verified'] ? $user['role'] : null);
        $this->database->transaction(function () use ($user, $body, $names, $requested, $cancel, $staff, $oldRequested): void {
            if ($cancel || $requested === $user['role']) {
                $this->database->run('UPDATE users SET pending_role = NULL WHERE id = ?', [$user['id']]);
                if ($user['pending_role']) $this->auditRole($user, 'verify.withdraw', $names[$user['pending_role']]);
            } elseif ($staff($requested)) {
                $note = mb_substr(trim(is_scalar($body['comment'] ?? null) ? (string)$body['comment'] : ''), 0, 300);
                $this->database->run('UPDATE users SET pending_role = ?, verify_note = ? WHERE id = ?', [$requested, $note, $user['id']]);
                if ($user['pending_role'] !== $requested) $this->auditRole($user, 'verify.request', $names[$requested]);
                foreach ($this->database->all('SELECT id FROM users WHERE is_admin = 1') as $admin) {
                    $this->database->run('INSERT INTO notifications (user_id, text, link, created_at) VALUES (?, ?, ?, ?)', [$admin['id'], 'Запрос на статус «' . $names[$requested] . '»: ' . ($user['full_name'] ?: $user['login']), '#/admin', gmdate('Y-m-d\TH:i:s.000\Z')]);
                }
            } else {
                $this->database->run('UPDATE users SET role = ?, verified = 1, pending_role = NULL WHERE id = ?', [$requested, $user['id']]);
                if ($oldRequested) $this->auditRole($user, 'verify.withdraw', $names[$oldRequested]);
            }
            $fresh = $this->database->one('SELECT * FROM users WHERE id = ?', [$user['id']]);
            $newRequested = $staff($fresh['pending_role'] ?: null) ? $fresh['pending_role'] : ($staff($fresh['role']) && !$fresh['verified'] ? $fresh['role'] : null);
            if ($oldRequested !== $newRequested) $this->database->run('UPDATE documents SET share_with_hr = 0 WHERE user_id = ? AND share_with_hr = 1', [$user['id']]);
        });
        return ['user' => $this->auth->userView($this->database->one('SELECT * FROM users WHERE id = ?', [$user['id']]))];
    }

    private function auditRole(array $user, string $action, string $detail): void
    {
        $this->database->run('INSERT INTO audit_log (actor_id, actor_name, action, target, detail, created_at, target_user_id) VALUES (?, ?, ?, ?, ?, ?, ?)', [$user['id'], $user['full_name'] ?: $user['login'], $action, $user['full_name'] ?: $user['login'], $detail, gmdate('Y-m-d\TH:i:s.000\Z'), $user['id']]);
    }

    public function export(array $user): array
    {
        $id = (int)$user['id'];
        unset($user['pass_hash'], $user['pass_salt']);
        $user['profile'] = json_decode($user['profile'] ?: '{}', true) ?: [];
        $user['visibility'] = json_decode($user['visibility'] ?: '{}', true) ?: [];
        $queries = [
            'awards' => 'SELECT * FROM awards WHERE user_id = ?',
            'documents' => 'SELECT d.*, f.name AS file_name, f.mime, f.size FROM documents d LEFT JOIN files f ON f.id = d.file_id WHERE d.user_id = ?',
            'files' => 'SELECT id, kind, name, mime, size, created_at FROM files WHERE user_id = ?',
            'sport_and_shooting_results' => 'SELECT exercise, value, created_at FROM results WHERE user_id = ?',
            'ai_workouts' => 'SELECT exercise, variant, mode, reps, attempts, goal, duration_sec, started_at, pose_model, origin, vision_stats, set_no, misses FROM workouts WHERE user_id = ?',
            'quiz_attempts' => 'SELECT subject, score, total, created_at FROM quiz_attempts WHERE user_id = ?',
            'equipment' => 'SELECT id, code, title, holder, created_at FROM vision_equipment WHERE user_id = ?',
            'equipment_operations' => 'SELECT o.equipment_id, o.action, o.holder, o.created_at FROM vision_equipment_ops o JOIN vision_equipment e ON e.id = o.equipment_id WHERE e.user_id = ?',
            'room_counts' => 'SELECT room, count, reached_limit, created_at FROM vision_room_counts WHERE user_id = ?',
            'tasks' => 'SELECT * FROM tasks WHERE owner_id = ?',
            'notes' => 'SELECT * FROM notes WHERE user_id = ?',
            'plan' => 'SELECT * FROM plan_items WHERE user_id = ?',
            'courses' => 'SELECT course_id, done_lessons, updated_at FROM user_courses WHERE user_id = ?',
            'extra_skills' => 'SELECT name, level FROM user_skills WHERE user_id = ?',
            'requests' => 'SELECT * FROM requests WHERE user_id = ?',
            'bookmarks' => 'SELECT kind, ref, title FROM bookmarks WHERE user_id = ?',
            'messages' => 'SELECT from_id, to_id, body, created_at FROM messages WHERE from_id = ? OR to_id = ? ORDER BY id',
            'notifications' => 'SELECT text, link, created_at FROM notifications WHERE user_id = ?',
            'posts' => 'SELECT body, created_at FROM posts WHERE user_id = ?',
        ];
        $out = ['exported_at' => gmdate('Y-m-d\TH:i:s.000\Z'), 'user' => $user];
        foreach ($queries as $key => $sql) $out[$key] = $this->database->all($sql, $key === 'messages' ? [$id, $id] : [$id]);
        return $out;
    }

    public function visibility(array $user, array $body): array
    {
        $defaults = [
            'awards' => true, 'award_scans' => false, 'education' => true,
            'skills' => true, 'service' => true, 'contacts' => false,
            'biometrics' => false, 'medical' => false,
        ];
        $saved = json_decode($user['visibility'] ?: '{}', true) ?: [];
        $current = array_replace($defaults, array_intersect_key($saved, $defaults));
        $changed = false;
        foreach ($defaults as $key => $_) {
            if (!array_key_exists($key, $body)) {
                continue;
            }
            if (!is_bool($body[$key])) {
                throw new DomainException('Укажите видимость раздела', 400);
            }
            $changed = $changed || $current[$key] !== $body[$key];
            $current[$key] = $body[$key];
        }
        if ($changed) {
            $this->database->transaction(function () use ($user, $current): void {
                $this->database->run('UPDATE users SET visibility = ? WHERE id = ?', [json_encode($current), $user['id']]);
                $this->audit($user, 'privacy.update');
            });
        }
        return ['visibility' => $current];
    }

    public function onboarding(array $user, array $body): array
    {
        $step = max(1, min(7, (int)($body['step'] ?? 4) ?: 4));
        $done = !empty($body['done']) ? 1 : 0;
        $this->database->run('UPDATE users SET onboarding_step = ?, onboarded = ? WHERE id = ?', [$step, $done, $user['id']]);
        return ['ok' => true];
    }

    public function update(array $user, array $body): array
    {
        $groups = [
            ['last_name', 'first_name', 'middle_name', 'birth_date', 'birth_place'],
            ['address'],
            ['education', 'specialty', 'qualification', 'extra_education', 'experience', 'awards_text'],
            ['service_start', 'rank_date', 'badge_no', 'unit', 'prev_service', 'retire_date', 'service_years', 'desired_direction'],
            ['height', 'weight', 'blood', 'sport_rank', 'hobbies'],
            ['med_status', 'med_date', 'med_notes', 'allergies'],
            ['bio'],
        ];
        $allowed = array_flip(array_merge(...$groups));
        $profile = json_decode($user['profile'] ?: '{}', true) ?: [];
        $profileChanged = false;
        foreach (array_intersect_key($body, $allowed) as $key => $value) {
            $value = trim((string)($value ?? ''));
            $max = in_array($key, ['bio', 'med_notes', 'extra_education', 'experience', 'awards_text', 'hobbies', 'prev_service'], true) ? 1500 : 200;
            if (mb_strlen($value) > $max) {
                throw new DomainException('Слишком длинное значение', 400);
            }
            if (in_array($key, ['birth_date', 'med_date', 'service_start', 'rank_date', 'retire_date'], true) && $value !== '' && !preg_match('/^\d{4}-\d{2}-\d{2}$/', $value)) {
                throw new DomainException('Неверный формат даты', 400);
            }
            if ($key === 'height' && $value !== '' && ((float)$value < 80 || (float)$value > 250)) {
                throw new DomainException('Рост — от 80 до 250 см', 400);
            }
            if ($key === 'weight' && $value !== '' && ((float)$value < 25 || (float)$value > 300)) {
                throw new DomainException('Вес — от 25 до 300 кг', 400);
            }
            $profileChanged = $profileChanged || ($profile[$key] ?? '') !== $value;
            $profile[$key] = $value;
        }
        if (!empty($profile['birth_date']) && !empty($user['iin']) && $profile['birth_date'] !== Iin::birthDate($user['iin'])) {
            throw new DomainException('Дата рождения не совпадает с ИИН', 400);
        }
        $updates = ['profile' => json_encode($profile, JSON_UNESCAPED_UNICODE)];
        if (array_intersect(['last_name', 'first_name', 'middle_name'], array_keys($body))) {
            if (empty($profile['last_name']) || empty($profile['first_name'])) {
                throw new DomainException('Фамилия и имя обязательны', 400);
            }
            $updates['full_name'] = trim($profile['last_name'] . ' ' . $profile['first_name'] . ' ' . ($profile['middle_name'] ?? ''));
        }
        if (array_key_exists('email', $body)) {
            $email = strtolower(trim((string)$body['email']));
            if (!filter_var($email, FILTER_VALIDATE_EMAIL) || strlen($email) > 120) {
                throw new DomainException('Введите корректный e-mail', 400);
            }
            if ($this->database->one('SELECT 1 FROM users WHERE email = ? AND id != ?', [$email, $user['id']])) {
                throw new DomainException('Этот e-mail уже используется', 409);
            }
            $updates['email'] = $email;
            if ($email !== $user['email']) {
                $updates['email_verified'] = 0;
            }
        }
        if (array_key_exists('phone', $body)) {
            $digits = preg_replace('/\D/', '', (string)$body['phone']);
            if (strlen($digits) === 11 && ($digits[0] === '7' || $digits[0] === '8')) {
                $digits = substr($digits, 1);
            }
            if ($digits !== '' && strlen($digits) !== 10) {
                throw new DomainException('Телефон: формат +7 700 000 00 00', 400);
            }
            $updates['phone'] = $digits === '' ? '' : '+7' . $digits;
        }
        foreach (['rank' => 80, 'position' => 120, 'department' => 160] as $field => $max) {
            if (array_key_exists($field, $body)) {
                $updates[$field] = mb_substr(trim((string)$body[$field]), 0, $max);
            }
        }
        if (isset($updates['department']) && $updates['department'] !== $user['department'] && in_array($user['role'], ['employee', 'leader'], true)) {
            if ($user['verified']) {
                throw new DomainException('Подразделение меняет кадровая служба', 403);
            }
            $rows = $this->database->all('SELECT name FROM departments');
            if ($rows) {
                $match = null;
                foreach ($rows as $row) {
                    if (mb_strtolower($row['name']) === mb_strtolower($updates['department'])) {
                        $match = $row['name'];
                        break;
                    }
                }
                if ($match === null) {
                    throw new DomainException('Выберите подразделение из списка', 400);
                }
                $updates['department'] = $match;
            }
        }
        $changed = $profileChanged;
        foreach ($updates as $key => $value) {
            $changed = $changed || ($user[$key] ?? null) !== $value;
        }
        $this->database->transaction(function () use ($updates, $user, $changed): void {
            $assignments = implode(', ', array_map(static fn(string $key): string => $key . ' = ?', array_keys($updates)));
            $this->database->run('UPDATE users SET ' . $assignments . ' WHERE id = ?', [...array_values($updates), $user['id']]);
            if ($changed) {
                $this->audit($user, 'profile.update');
            }
        });
        $fresh = $this->database->one('SELECT * FROM users WHERE id = ?', [$user['id']]);
        return ['user' => $this->auth->userView($fresh), 'completeness' => $this->completeness($fresh)];
    }

    private function completeness(array $user): int
    {
        $profile = json_decode($user['profile'] ?: '{}', true) ?: [];
        $checks = [
            $user['full_name'], $user['email'], $user['phone'], $user['iin'], $user['avatar_id'],
            $profile['birth_date'] ?? '', $profile['birth_place'] ?? '', $profile['address'] ?? '',
            $profile['education'] ?? '', $profile['specialty'] ?? '', $profile['height'] ?? '',
            $profile['weight'] ?? '', $profile['blood'] ?? '', $user['position'] ?: $user['department'],
        ];
        return (int)round(count(array_filter($checks)) / count($checks) * 100);
    }

    private function audit(array $user, string $action): void
    {
        $this->database->run('INSERT INTO audit_log (actor_id, actor_name, action, target, detail, created_at, target_user_id) VALUES (?,?,?,?,?,?,?)', [
            $user['id'], $user['full_name'] ?: $user['login'], $action,
            $user['full_name'] ?: $user['login'], '', gmdate('Y-m-d\TH:i:s.000\Z'), $user['id'],
        ]);
    }
}

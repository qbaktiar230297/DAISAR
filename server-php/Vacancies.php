<?php
declare(strict_types=1);

require_once __DIR__ . '/Directory.php';

final class Vacancies
{
    private const CATEGORIES = ['it' => 'IT и связь', 'ops' => 'Оперативная служба', 'investigation' => 'Следствие и дознание', 'patrol' => 'Патрульная служба', 'legal' => 'Юриспруденция', 'hr' => 'Кадры и воспитательная работа', 'edu' => 'Образование и наука', 'medical' => 'Медицина', 'finance' => 'Финансы и тыл', 'logistics' => 'Транспорт и хозяйство', 'other' => 'Другое'];
    private const EMPLOYMENT = ['full' => 'Полная занятость', 'part' => 'Частичная занятость', 'contract' => 'По контракту', 'internship' => 'Стажировка'];
    private const EXPERIENCE = ['none' => 'Без опыта', '1-3' => 'От 1 до 3 лет', '3-6' => 'От 3 до 6 лет', '6+' => 'Более 6 лет'];
    private const APP_STATUS = ['new' => 'Новый', 'viewed' => 'Просмотрен', 'invited' => 'Приглашён', 'rejected' => 'Отклонён'];
    private const FIELDS = ['title', 'organization', 'department', 'category', 'city', 'employment', 'experience', 'education', 'positions', 'salary_from', 'salary_to', 'summary', 'duties', 'requirements', 'conditions', 'contact_name', 'contact_phone', 'contact_email', 'deadline'];

    public function __construct(private Database $db) {}

    private static function today(): string { return gmdate('Y-m-d'); }
    private static function now(): string { return (new DateTimeImmutable('now', new DateTimeZone('UTC')))->format('Y-m-d\TH:i:s.v\Z'); }
    private static function clean(mixed $value, int $max): string { return mb_substr(trim(is_scalar($value) ? (string)$value : ''), 0, $max); }
    private static function lower(mixed $value): string { return mb_strtolower((string)($value ?? '')); }
    private static function canPost(?array $user): bool { return $user !== null && ($user['is_admin'] || ($user['role'] === 'leader' && $user['verified'])); }
    private static function canManage(?array $user, array $vacancy): bool { return $user !== null && ($user['is_admin'] || (int)$vacancy['created_by'] === (int)$user['id']); }
    private static function isOpen(array $vacancy): bool { return $vacancy['status'] === 'open' && (!$vacancy['deadline'] || $vacancy['deadline'] >= self::today()); }
    private static function metaData(): array { return ['categories' => self::CATEGORIES, 'employment' => self::EMPLOYMENT, 'experience' => self::EXPERIENCE]; }

    private function view(array $v, ?array $user, bool $full = false): array
    {
        $manage = self::canManage($user, $v);
        $base = [
            'id' => (int)$v['id'], 'title' => $v['title'], 'organization' => $v['organization'], 'department' => $v['department'],
            'category' => $v['category'], 'category_label' => self::CATEGORIES[$v['category']] ?? self::CATEGORIES['other'],
            'city' => $v['city'], 'employment' => $v['employment'], 'employment_label' => self::EMPLOYMENT[$v['employment']] ?? null,
            'experience' => $v['experience'], 'experience_label' => self::EXPERIENCE[$v['experience']] ?? null,
            'education' => $v['education'], 'positions' => (int)$v['positions'], 'salary_from' => $v['salary_from'] === null ? null : (int)$v['salary_from'],
            'salary_to' => $v['salary_to'] === null ? null : (int)$v['salary_to'], 'summary' => $v['summary'], 'deadline' => $v['deadline'],
            'status' => $v['status'], 'expired' => (bool)$v['deadline'] && $v['deadline'] < self::today(), 'open' => self::isOpen($v),
            'views' => (int)$v['views'], 'created_at' => $v['created_at'], 'updated_at' => $v['updated_at'], 'mine' => $manage,
            'applied' => $user !== null && $this->db->one('SELECT 1 FROM vacancy_applications WHERE vacancy_id = ? AND user_id = ?', [(int)$v['id'], (int)$user['id']]) !== null,
        ];
        if ($manage) $base['applications'] = (int)$this->db->one('SELECT COUNT(*) AS n FROM vacancy_applications WHERE vacancy_id = ?', [(int)$v['id']])['n'];
        if ($full) foreach (['duties', 'requirements', 'conditions', 'contact_name', 'contact_phone', 'contact_email'] as $field) $base[$field] = $v[$field];
        return $base;
    }

    private static function facets(array $rows, string $key): array
    {
        $counts = [];
        foreach ($rows as $row) if ($row[$key]) $counts[$row[$key]] = ($counts[$row[$key]] ?? 0) + 1;
        arsort($counts);
        $result = [];
        foreach ($counts as $value => $count) $result[] = ['value' => (string)$value, 'n' => $count];
        return $result;
    }

    public function list(?array $user, array $query): array
    {
        $archive = ($query['archive'] ?? null) === '1' && $user !== null;
        $all = $this->db->all('SELECT * FROM vacancies ORDER BY id DESC');
        $base = array_values(array_filter($all, static fn(array $row): bool => $archive ? self::canManage($user, $row) : self::isOpen($row)));
        $categories = self::facets($base, 'category');
        foreach ($categories as &$category) $category['label'] = self::CATEGORIES[$category['value']] ?? $category['value'];
        unset($category);
        $facets = ['cities' => self::facets($base, 'city'), 'organizations' => self::facets($base, 'organization'), 'categories' => $categories];
        $needle = self::lower(trim((string)($query['q'] ?? '')));
        $list = $base;
        if ($needle !== '') $list = array_values(array_filter($list, static function (array $row) use ($needle): bool {
            foreach (['title', 'organization', 'department', 'summary', 'city', 'requirements', 'duties'] as $field) if (str_contains(self::lower($row[$field]), $needle)) return true;
            return false;
        }));
        foreach (['city', 'organization', 'category', 'employment', 'experience'] as $field) {
            $value = $query[$field] ?? null;
            if ($value !== null && $value !== '') $list = array_values(array_filter($list, static fn(array $row): bool => self::lower($row[$field]) === self::lower($value)));
        }
        $minimum = is_numeric($query['salary_min'] ?? null) ? (float)$query['salary_min'] : 0;
        if ($minimum > 0) $list = array_values(array_filter($list, static fn(array $row): bool => ($row['salary_to'] ?? $row['salary_from'] ?? 0) >= $minimum));
        if (($query['sort'] ?? null) === 'salary') usort($list, static fn(array $a, array $b): int => ($b['salary_to'] ?? $b['salary_from'] ?? -1) <=> ($a['salary_to'] ?? $a['salary_from'] ?? -1));
        $limit = max(1, min(50, (int)($query['limit'] ?? 20) ?: 20));
        $offset = max(0, (int)($query['offset'] ?? 0));
        return ['total' => count($list), 'items' => array_map(fn(array $row): array => $this->view($row, $user), array_slice($list, $offset, $limit)), 'facets' => $facets, 'meta' => self::metaData(), 'can_post' => self::canPost($user)];
    }

    public function meta(array $user): array
    {
        return [...self::metaData(), 'can_post' => self::canPost($user), 'org' => getenv('ORG_NAME') ?: 'МВД Республики Казахстан', 'department' => $user['department'] ?: ''];
    }

    public function myApplications(array $user): array
    {
        $rows = $this->db->all('SELECT a.*, v.title, v.organization, v.city, v.status AS vstatus, v.deadline FROM vacancy_applications a JOIN vacancies v ON v.id = a.vacancy_id WHERE a.user_id = ? ORDER BY a.id DESC', [(int)$user['id']]);
        $items = array_map(static fn(array $row): array => [
            'id' => (int)$row['id'], 'vacancy_id' => (int)$row['vacancy_id'], 'title' => $row['title'], 'organization' => $row['organization'], 'city' => $row['city'],
            'status' => $row['status'], 'status_label' => self::APP_STATUS[$row['status']] ?? $row['status'], 'created_at' => $row['created_at'],
            'vacancy_open' => $row['vstatus'] === 'open' && (!$row['deadline'] || $row['deadline'] >= self::today()),
        ], $rows);
        return ['items' => $items];
    }

    public function myPosted(array $user): array
    {
        $rows = $user['is_admin'] ? $this->db->all('SELECT * FROM vacancies ORDER BY id DESC') : $this->db->all('SELECT * FROM vacancies WHERE created_by = ? ORDER BY id DESC', [(int)$user['id']]);
        return ['items' => array_map(fn(array $row): array => $this->view($row, $user), $rows), 'can_post' => self::canPost($user)];
    }

    public function detail(?array $user, int $id): array
    {
        $vacancy = $this->db->one('SELECT * FROM vacancies WHERE id = ?', [$id]);
        if ($vacancy === null || ($vacancy['status'] !== 'open' && !self::canManage($user, $vacancy))) throw new DomainException('Вакансия не найдена', 404);
        if (!self::canManage($user, $vacancy)) $this->db->run('UPDATE vacancies SET views = views + 1 WHERE id = ?', [$id]);
        $similar = $this->db->all("SELECT * FROM vacancies WHERE status = 'open' AND id != ? AND (category = ? OR organization = ?) ORDER BY id DESC LIMIT 4", [$id, $vacancy['category'], $vacancy['organization']]);
        $similar = array_values(array_filter($similar, static fn(array $row): bool => !$row['deadline'] || $row['deadline'] >= self::today()));
        return ['item' => $this->view($this->db->one('SELECT * FROM vacancies WHERE id = ?', [$id]), $user, true), 'similar' => array_map(fn(array $row): array => $this->view($row, $user), $similar), 'meta' => self::metaData()];
    }

    private static function amount(mixed $value, string $name, int $maximum): ?int
    {
        if ($value === null || $value === '') return null;
        if (!is_numeric($value) || $value < 0 || $value > $maximum) throw new DomainException($name . ': допустимо от 0 до ' . $maximum, 400);
        return (int)$value;
    }

    private function parse(array $body): array
    {
        $title = self::clean($body['title'] ?? null, 140);
        $org = self::clean($body['organization'] ?? null, 160);
        if (mb_strlen($title) < 3) throw new DomainException('Укажите название должности', 400);
        if (mb_strlen($org) < 2) throw new DomainException('Укажите организацию или подразделение', 400);
        $from = self::amount($body['salary_from'] ?? null, 'Зарплата от', 100000000);
        $to = self::amount($body['salary_to'] ?? null, 'Зарплата до', 100000000);
        if ($from !== null && $to !== null && $to < $from) throw new DomainException('«Зарплата до» не может быть меньше «от»', 400);
        $deadline = empty($body['deadline']) ? null : mb_substr((string)$body['deadline'], 0, 10);
        if ($deadline !== null) {
            if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $deadline)) throw new DomainException('Неверная дата окончания приёма', 400);
            [$year, $month, $day] = array_map('intval', explode('-', $deadline));
            if (!checkdate($month, $day, $year)) throw new DomainException('Неверная дата окончания приёма', 400);
        }
        $email = self::clean($body['contact_email'] ?? null, 120);
        if ($email !== '' && !filter_var($email, FILTER_VALIDATE_EMAIL)) throw new DomainException('Неверный e-mail', 400);
        $positions = $body['positions'] ?? 1;
        if (!is_numeric($positions) || $positions < 1 || $positions > 1000) throw new DomainException('Количество мест: допустимо от 1 до 1000', 400);
        return [
            'title' => $title, 'organization' => $org, 'department' => self::clean($body['department'] ?? null, 160),
            'category' => isset(self::CATEGORIES[$body['category'] ?? '']) ? $body['category'] : 'other', 'city' => self::clean($body['city'] ?? null, 80),
            'employment' => isset(self::EMPLOYMENT[$body['employment'] ?? '']) ? $body['employment'] : 'full', 'experience' => isset(self::EXPERIENCE[$body['experience'] ?? '']) ? $body['experience'] : 'none',
            'education' => self::clean($body['education'] ?? null, 160), 'positions' => (int)$positions, 'salary_from' => $from, 'salary_to' => $to,
            'summary' => self::clean($body['summary'] ?? null, 400), 'duties' => self::clean($body['duties'] ?? null, 4000), 'requirements' => self::clean($body['requirements'] ?? null, 4000),
            'conditions' => self::clean($body['conditions'] ?? null, 4000), 'contact_name' => self::clean($body['contact_name'] ?? null, 120),
            'contact_phone' => self::clean($body['contact_phone'] ?? null, 40), 'contact_email' => $email, 'deadline' => $deadline,
        ];
    }

    private function requirePost(?array $user): array
    {
        if (!self::canPost($user)) throw new DomainException('Публиковать вакансии могут кадровая служба и подтверждённые руководители', 403);
        return $user;
    }

    public function create(?array $user, array $body): array
    {
        $user = $this->requirePost($user);
        $data = $this->parse($body);
        $at = self::now();
        $columns = implode(', ', self::FIELDS);
        $this->db->run('INSERT INTO vacancies (' . $columns . ', status, created_by, created_at, updated_at) VALUES (' . implode(', ', array_fill(0, 19, '?')) . ", 'open', ?, ?, ?)", [...array_values($data), (int)$user['id'], $at, $at]);
        return ['item' => $this->view($this->db->one('SELECT * FROM vacancies WHERE id = ?', [$this->db->lastId()]), $user, true)];
    }

    public function update(?array $user, int $id, array $body): array
    {
        $v = $this->db->one('SELECT * FROM vacancies WHERE id = ?', [$id]);
        if ($v === null) throw new DomainException('Вакансия не найдена', 404);
        if (!self::canManage($user, $v)) throw new DomainException('Нет прав на изменение этой вакансии', 403);
        if (count($body) === 1 && array_key_exists('status', $body)) {
            if (!in_array($body['status'], ['open', 'closed'], true)) throw new DomainException('Неверный статус', 400);
            $this->db->run('UPDATE vacancies SET status = ?, updated_at = ? WHERE id = ?', [$body['status'], self::now(), $id]);
        } else {
            $data = $this->parse(array_replace($v, $body));
            $set = implode(', ', array_map(static fn(string $field): string => $field . ' = ?', self::FIELDS));
            $this->db->run('UPDATE vacancies SET ' . $set . ', updated_at = ? WHERE id = ?', [...array_values($data), self::now(), $id]);
        }
        return ['item' => $this->view($this->db->one('SELECT * FROM vacancies WHERE id = ?', [$id]), $user, true)];
    }

    public function delete(?array $user, int $id): array
    {
        $v = $this->db->one('SELECT * FROM vacancies WHERE id = ?', [$id]);
        if ($v === null) return ['ok' => true];
        if (!self::canManage($user, $v)) throw new DomainException('Нет прав на удаление этой вакансии', 403);
        $this->db->run('DELETE FROM vacancies WHERE id = ?', [$id]);
        return ['ok' => true];
    }

    public function apply(array $user, int $id, array $body): array
    {
        $v = $this->db->one('SELECT * FROM vacancies WHERE id = ?', [$id]);
        if ($v === null || !self::isOpen($v)) throw new DomainException('Вакансия закрыта или не найдена', 404);
        if ((int)$v['created_by'] === (int)$user['id']) throw new DomainException('Нельзя откликнуться на собственную вакансию', 400);
        if ($this->db->one('SELECT 1 FROM vacancy_applications WHERE vacancy_id = ? AND user_id = ?', [$id, (int)$user['id']]) !== null) throw new DomainException('Вы уже откликнулись на эту вакансию', 409);
        $at = self::now();
        $this->db->transaction(function () use ($user, $v, $id, $body, $at): void {
            $this->db->run("INSERT INTO vacancy_applications (vacancy_id, user_id, message, status, created_at, updated_at) VALUES (?, ?, ?, 'new', ?, ?)", [$id, (int)$user['id'], self::clean($body['message'] ?? null, 1500), $at, $at]);
            if ($v['created_by']) $this->db->run('INSERT INTO notifications (user_id, text, link, created_at) VALUES (?, ?, ?, ?)', [(int)$v['created_by'], 'Новый отклик на вакансию «' . $v['title'] . '»: ' . ($user['full_name'] ?: $user['login']), '#/vacancies/' . $id . '/applications', $at]);
        });
        return ['ok' => true];
    }

    public function withdraw(array $user, int $id): array
    {
        $this->db->run('DELETE FROM vacancy_applications WHERE vacancy_id = ? AND user_id = ?', [$id, (int)$user['id']]);
        return ['ok' => true];
    }

    public function applications(array $user, int $id): array
    {
        $v = $this->db->one('SELECT * FROM vacancies WHERE id = ?', [$id]);
        if ($v === null) throw new DomainException('Вакансия не найдена', 404);
        if (!self::canManage($user, $v)) throw new DomainException('Отклики видит только автор вакансии', 403);
        $items = [];
        foreach ($this->db->all('SELECT * FROM vacancy_applications WHERE vacancy_id = ? ORDER BY id DESC', [$id]) as $application) {
            $target = $this->db->one('SELECT * FROM users WHERE id = ?', [(int)$application['user_id']]);
            if ($target === null) continue;
            $profile = json_decode($target['profile'] ?: '{}', true) ?: [];
            $items[] = ['id' => (int)$application['id'], 'status' => $application['status'], 'status_label' => self::APP_STATUS[$application['status']], 'message' => $application['message'], 'created_at' => $application['created_at'],
                'user' => [...UserDirectory::userCard($target), 'phone' => $target['phone'] ?: '', 'email' => $target['email'] ?: '', 'education' => $profile['education'] ?? '', 'specialty' => $profile['specialty'] ?? '', 'service_years' => $profile['service_years'] ?? '']];
        }
        return ['vacancy' => ['id' => $id, 'title' => $v['title']], 'items' => $items];
    }

    public function decide(array $user, int $id, array $body): array
    {
        $application = $this->db->one('SELECT * FROM vacancy_applications WHERE id = ?', [$id]);
        $vacancy = $application === null ? null : $this->db->one('SELECT * FROM vacancies WHERE id = ?', [(int)$application['vacancy_id']]);
        if ($application === null || $vacancy === null) throw new DomainException('Отклик не найден', 404);
        if (!self::canManage($user, $vacancy)) throw new DomainException('Нет прав', 403);
        $status = $body['status'] ?? null;
        if (!is_string($status) || !isset(self::APP_STATUS[$status])) throw new DomainException('Неверный статус', 400);
        if ($application['status'] === $status) return ['ok' => true];
        $this->db->transaction(function () use ($user, $application, $status): void {
            $changed = $this->db->run('UPDATE vacancy_applications SET status = ?, updated_at = ? WHERE id = ? AND status = ?', [$status, self::now(), (int)$application['id'], $application['status']]);
            if (!$changed) throw new DomainException('Статус отклика уже изменился. Обновите страницу.', 409);
            $target = $this->db->one('SELECT full_name, login FROM users WHERE id = ?', [(int)$application['user_id']]);
            $this->db->run('INSERT INTO audit_log (actor_id, actor_name, action, target, detail, created_at, target_user_id) VALUES (?, ?, ?, ?, ?, ?, ?)', [
                (int)$user['id'], $user['full_name'] ?: $user['login'], 'vacancy.application', $target['full_name'] ?: $target['login'], 'Отклик №' . $application['id'] . ' · ' . self::APP_STATUS[$status], self::now(), (int)$application['user_id'],
            ]);
        });
        if (in_array($status, ['invited', 'rejected'], true)) $this->db->run('INSERT INTO notifications (user_id, text, link, created_at) VALUES (?, ?, ?, ?)', [(int)$application['user_id'], 'Отклик на «' . $vacancy['title'] . '»: ' . mb_strtolower(self::APP_STATUS[$status]), '#/vacancies/mine', self::now()]);
        return ['ok' => true];
    }
}

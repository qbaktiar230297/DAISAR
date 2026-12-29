<?php
declare(strict_types=1);

require_once __DIR__ . '/Auth.php';
require_once __DIR__ . '/Records.php';
require_once __DIR__ . '/Skills.php';

final class ProfileView
{
    private const VISIBILITY = ['awards' => true, 'award_scans' => false, 'education' => true, 'skills' => true, 'service' => true, 'contacts' => false, 'biometrics' => false, 'medical' => false];
    private const GROUPS = [
        'about' => ['bio'], 'personal' => ['last_name', 'first_name', 'middle_name', 'birth_date', 'birth_place'],
        'education' => ['education', 'specialty', 'qualification', 'extra_education', 'experience', 'awards_text'],
        'service' => ['service_start', 'rank_date', 'badge_no', 'unit', 'prev_service', 'retire_date', 'service_years', 'desired_direction'],
        'biometrics' => ['height', 'weight', 'blood', 'sport_rank'], 'medical' => ['med_status', 'med_date', 'med_notes', 'allergies'],
    ];

    public function __construct(private Database $db, private string $dataDir) {}

    private static function pick(array $source, array $keys): array
    {
        $out = [];
        foreach ($keys as $key) $out[$key] = $source[$key] ?? '';
        return $out;
    }

    private function view(array $target, array $viewer, bool $preview): array
    {
        $isMe = !$preview && (int)$target['id'] === (int)$viewer['id'];
        if ($isMe) return (new Auth($this->db))->userView($target);
        $saved = json_decode($target['visibility'] ?: '{}', true) ?: [];
        $visibility = array_replace(self::VISIBILITY, array_intersect_key($saved, self::VISIBILITY));
        $stored = json_decode($target['profile'] ?: '{}', true) ?: [];
        $profile = [...self::pick($stored, self::GROUPS['about']), 'hobbies' => $stored['hobbies'] ?? ''];
        $hidden = [];
        foreach (['education', 'service', 'biometrics', 'medical'] as $section) {
            $keys = $section === 'service' ? ['service_start', 'rank_date', 'unit', 'prev_service', 'retire_date', 'service_years', 'desired_direction'] : self::GROUPS[$section];
            if ($visibility[$section]) $profile += self::pick($stored, $keys);
            else $hidden[] = $section;
        }
        if (!$visibility['awards']) unset($profile['awards_text']);
        if ($visibility['contacts']) $profile['address'] = '';
        else $hidden[] = 'contacts';
        return [...UserDirectory::userCard($target), 'is_me' => false, 'created_at' => $target['created_at'], 'profile' => $profile, 'hidden' => $hidden, 'show_contacts' => (bool)$visibility['contacts'], 'email' => $visibility['contacts'] ? $target['email'] : null, 'phone' => $visibility['contacts'] ? $target['phone'] : null];
    }

    private static function completeness(array $user): array
    {
        $stored = json_decode($user['profile'] ?: '{}', true) ?: [];
        $checks = [[$user['full_name'], 'ФИО'], [$user['email'], 'E-mail'], [$user['phone'], 'Телефон'], [$user['iin'], 'ИИН'], [$user['avatar_id'], 'Фото профиля', '#/profile'], [$stored['birth_date'] ?? null, 'Дата рождения'], [$stored['birth_place'] ?? null, 'Место рождения'], [$stored['address'] ?? null, 'Адрес проживания'], [$stored['education'] ?? null, 'Образование'], [$stored['specialty'] ?? null, 'Специальность'], [$stored['height'] ?? null, 'Рост'], [$stored['weight'] ?? null, 'Вес'], [$stored['blood'] ?? null, 'Группа крови'], [$user['position'] ?: $user['department'], 'Должность / подразделение']];
        $missing = [];
        foreach ($checks as $check) if (!$check[0]) $missing[] = ['label' => $check[1], 'link' => $check[2] ?? '#/profile/edit'];
        return [(int)round((count($checks) - count($missing)) / count($checks) * 100), $missing];
    }

    public function get(array $viewer, int $id, bool $preview): array
    {
        $target = $this->db->one('SELECT * FROM users WHERE id = ? AND blocked = 0', [$id]);
        if ($target === null) throw new DomainException('Профиль не найден', 404);
        $preview = $preview && $id === (int)$viewer['id'];
        $view = $this->view($target, $viewer, $preview);
        $visibility = array_replace(self::VISIBILITY, array_intersect_key(json_decode($target['visibility'] ?: '{}', true) ?: [], self::VISIBILITY));
        $canAwards = $view['is_me'] || $visibility['awards'];
        $counts = ['medal' => 0, 'prize' => 0, 'badge' => 0, 'certificate' => 0];
        $latest = [];
        if ($canAwards) {
            foreach ($this->db->all('SELECT type, COUNT(*) AS n FROM awards WHERE user_id = ? GROUP BY type', [$id]) as $row) $counts[$row['type']] = (int)$row['n'];
            $latest = array_slice((new Records($this->db, $this->dataDir))->awards($preview ? ['id' => -1] : $viewer, $id, null)['awards'], 0, 8);
        }
        $skills = (new Skills($this->db))->profileSkills($target, $preview ? ['id' => -1] : $viewer);
        $bookmarked = $this->db->one("SELECT 1 FROM bookmarks WHERE user_id = ? AND kind = 'user' AND ref = ?", [$viewer['id'], (string)$id]) !== null;
        $result = ['user' => $view, 'awards' => ['visible' => (bool)$canAwards, 'counts' => $counts, 'latest' => $latest], 'skills' => $skills, 'skills_visible' => $skills !== null, 'bookmarked' => $bookmarked];
        if ($view['is_me']) [$result['completeness'], $result['missing']] = self::completeness($target);
        return $result;
    }
}

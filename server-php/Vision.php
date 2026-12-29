<?php
declare(strict_types=1);

final class Vision
{
    public function __construct(private Database $db) {}

    private static function now(): string
    {
        return (new DateTimeImmutable('now', new DateTimeZone('UTC')))->format('Y-m-d\TH:i:s.v\Z');
    }

    private static function clean(mixed $value, int $max): string
    {
        return mb_substr(trim(is_scalar($value) ? (string)$value : ''), 0, $max);
    }

    private static function code(mixed $value): string
    {
        if (!is_string($value)) throw new DomainException('Укажите QR-код или номер.', 400);
        $code = trim($value);
        if (mb_strlen($code) < 1 || mb_strlen($code) > 180 || preg_match('/[\x00-\x1F\x7F]/', $code)) throw new DomainException('Укажите код длиной от 1 до 180 знаков.', 400);
        return $code;
    }

    public function inventory(array $user, mixed $requestedCode): array
    {
        $uid = (int)$user['id'];
        if (!$requestedCode) return ['items' => $this->db->all('SELECT id, code, title, holder, created_at FROM vision_equipment WHERE user_id = ? ORDER BY id DESC LIMIT 100', [$uid])];
        $item = $this->db->one('SELECT id, code, title, holder, created_at FROM vision_equipment WHERE user_id = ? AND code = ?', [$uid, self::code($requestedCode)]);
        $events = $item === null ? [] : $this->db->all('SELECT action, holder, created_at FROM vision_equipment_ops WHERE equipment_id = ? ORDER BY id DESC LIMIT 50', [(int)$item['id']]);
        return ['item' => $item, 'events' => $events];
    }

    public function addEquipment(array $user, array $body): array
    {
        $code = self::code($body['code'] ?? null);
        $title = self::clean($body['title'] ?? null, 120);
        if (mb_strlen($title) < 2) throw new DomainException('Укажите название оборудования.', 400);
        $changed = $this->db->run('INSERT INTO vision_equipment (user_id, code, title, created_at) VALUES (?, ?, ?, ?) ON CONFLICT (user_id, code) DO NOTHING', [(int)$user['id'], $code, $title, self::now()]);
        if (!$changed) throw new DomainException('Оборудование с этим кодом уже добавлено.', 409);
        return ['id' => $this->db->lastId()];
    }

    public function operation(array $user, int $id, array $body): array
    {
        $action = $body['action'] ?? null;
        if (!in_array($action, ['issue', 'return'], true)) throw new DomainException('Выберите выдачу или возврат.', 400);
        $target = $this->db->one('SELECT holder FROM vision_equipment WHERE user_id = ? AND id = ?', [(int)$user['id'], $id]);
        if ($target === null) throw new DomainException('Карточка оборудования не найдена.', 404);
        $holder = $action === 'issue' ? self::clean($body['holder'] ?? null, 100) : $target['holder'];
        if ($action === 'issue' && !$holder) throw new DomainException('Укажите, кому выдаётся оборудование.', 400);
        $this->db->transaction(function () use ($user, $id, $action, $holder): void {
            $changed = $action === 'issue'
                ? $this->db->run('UPDATE vision_equipment SET holder = ? WHERE id = ? AND user_id = ? AND holder IS NULL', [$holder, $id, (int)$user['id']])
                : ($holder ? $this->db->run('UPDATE vision_equipment SET holder = NULL WHERE id = ? AND user_id = ? AND holder = ?', [$id, (int)$user['id'], $holder]) : 0);
            if (!$changed) throw new DomainException('Операция уже выполнена или статус изменился. Откройте карточку заново.', 409);
            $this->db->run('INSERT INTO vision_equipment_ops (equipment_id, action, holder, created_at) VALUES (?, ?, ?, ?)', [$id, $action, $holder, self::now()]);
        });
        return ['ok' => true];
    }

    public function occupancy(array $user): array
    {
        return ['items' => $this->db->all('SELECT id, room, count, reached_limit, created_at FROM vision_room_counts WHERE user_id = ? ORDER BY id DESC LIMIT 100', [(int)$user['id']])];
    }

    public function recordOccupancy(array $user, array $body): array
    {
        $room = self::clean($body['room'] ?? null, 100);
        $count = $body['count'] ?? null;
        if ($room === '') throw new DomainException('Укажите зал или зону.', 400);
        if (!is_int($count) || $count < 0 || $count > 30 || !is_bool($body['reached_limit'] ?? null)) throw new DomainException('Некорректный результат подсчёта.', 400);
        $created = self::now();
        $this->db->run('INSERT INTO vision_room_counts (user_id, room, count, reached_limit, created_at) VALUES (?, ?, ?, ?, ?)', [(int)$user['id'], $room, $count, $body['reached_limit'] ? 1 : 0, $created]);
        return ['item' => ['id' => $this->db->lastId(), 'room' => $room, 'count' => $count, 'reached_limit' => $body['reached_limit'], 'created_at' => $created]];
    }
}

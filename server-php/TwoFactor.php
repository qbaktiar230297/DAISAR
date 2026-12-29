<?php
declare(strict_types=1);

/** Двухфакторный вход: те же таблицы и правила, что в server/twofactor.js. */
final class TwoFactor
{
    private const ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    private const STEP = 30;
    private const TICKET_SECONDS = 300;
    private const TRIES = 5;
    private const WRONG = 'Код не подошёл. Проверьте время на телефоне и введите новый код.';

    public function __construct(private readonly Database $db)
    {
        $this->db->run("CREATE TABLE IF NOT EXISTS two_factor (user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, secret TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 0, recovery TEXT NOT NULL DEFAULT '[]', last_step INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL)");
        $this->db->run('CREATE TABLE IF NOT EXISTS two_factor_tickets (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, remember INTEGER NOT NULL DEFAULT 0, expires_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0)');
    }

    private static function base32(string $bytes): string
    {
        $bits = ''; $out = '';
        foreach (str_split($bytes) as $byte) $bits .= str_pad(decbin(ord($byte)), 8, '0', STR_PAD_LEFT);
        for ($i = 0; $i + 5 <= strlen($bits); $i += 5) $out .= self::ABC[bindec(substr($bits, $i, 5))];
        return $out;
    }

    private static function codeAt(string $secret, int $step): string
    {
        $bits = ''; $key = '';
        foreach (str_split($secret) as $char) $bits .= str_pad(decbin((int)strpos(self::ABC, $char)), 5, '0', STR_PAD_LEFT);
        for ($i = 0; $i + 8 <= strlen($bits); $i += 8) $key .= chr(bindec(substr($bits, $i, 8)));
        $mac = hash_hmac('sha1', pack('J', $step), $key, true);
        $number = unpack('N', substr($mac, ord($mac[19]) & 15, 4))[1] & 0x7fffffff;
        return str_pad((string)($number % 1000000), 6, '0', STR_PAD_LEFT);
    }

    private function record(int $userId): ?array { return $this->db->one('SELECT * FROM two_factor WHERE user_id = ?', [$userId]); }
    public function on(int $userId): bool { return !empty($this->record($userId)['enabled']); }

    /** Один и тот же код дважды не принимается, резервный код после входа сгорает. */
    private function accept(array $row, mixed $input): bool
    {
        $value = preg_replace('/[^A-Z0-9]/', '', strtoupper(is_scalar($input) ? (string)$input : '')); $step = intdiv(time(), self::STEP);
        if (preg_match('/^\d{6}$/', $value)) {
            foreach ([$step, $step - 1, $step + 1] as $at) {
                if ($at > (int)$row['last_step'] && hash_equals(self::codeAt($row['secret'], $at), $value)) { $this->db->run('UPDATE two_factor SET last_step = ? WHERE user_id = ?', [$at, $row['user_id']]); return true; }
            }
            return false;
        }
        $left = json_decode($row['recovery'], true) ?: []; $hash = hash('sha256', $value);
        if (strlen($value) !== 10 || !in_array($hash, $left, true)) return false;
        $this->db->run('UPDATE two_factor SET recovery = ? WHERE user_id = ?', [json_encode(array_values(array_diff($left, [$hash]))), $row['user_id']]);
        return true;
    }

    private function notify(int $userId, string $text): void { $this->db->run('INSERT INTO notifications (user_id, text, link, created_at) VALUES (?, ?, ?, ?)', [$userId, $text, '#/settings', gmdate('Y-m-d\TH:i:s.000\Z')]); }

    public function status(array $user): array
    {
        $row = $this->record((int)$user['id']); $on = !empty($row['enabled']);
        return ['enabled' => $on, 'recovery_left' => $on ? count(json_decode($row['recovery'], true) ?: []) : 0];
    }

    public function setup(array $user, array $body = []): array
    {
        if ($this->on((int)$user['id'])) throw new DomainException('Двухфакторный вход уже включён', 400);
        $secret = self::base32(random_bytes(20));
        $this->db->run("INSERT INTO two_factor (user_id, secret, enabled, recovery, last_step, created_at) VALUES (?, ?, 0, '[]', 0, ?) ON CONFLICT(user_id) DO UPDATE SET secret = excluded.secret, enabled = 0, recovery = '[]', last_step = 0, created_at = excluded.created_at", [$user['id'], $secret, gmdate('Y-m-d\TH:i:s.000\Z')]);
        return ['secret' => $secret, 'uri' => 'otpauth://totp/DAISAR:' . rawurlencode($user['login']) . '?secret=' . $secret . '&issuer=DAISAR'];
    }

    public function enable(array $user, array $body): array
    {
        $row = $this->record((int)$user['id']);
        if ($row === null || $row['enabled']) throw new DomainException('Начните подключение заново', 400);
        if (!$this->accept($row, $body['code'] ?? null)) throw new DomainException(self::WRONG, 400);
        $codes = array_map(fn(): string => substr(self::base32(random_bytes(7)), 0, 10), range(1, 10));
        $this->db->run('UPDATE two_factor SET enabled = 1, recovery = ? WHERE user_id = ?', [json_encode(array_map(fn(string $code): string => hash('sha256', $code), $codes)), $user['id']]);
        $this->notify((int)$user['id'], 'Двухфакторный вход включён.');
        return ['recovery' => array_map(fn(string $code): string => substr($code, 0, 5) . '-' . substr($code, 5), $codes)];
    }

    public function disable(array $user, array $body): array
    {
        $row = $this->record((int)$user['id']);
        if ($row === null || !$row['enabled']) return ['ok' => true];
        if (!Auth::verifyPassword(is_string($body['password'] ?? null) ? $body['password'] : '', $user['pass_salt'], $user['pass_hash'])) throw new DomainException('Пароль указан неверно', 400);
        if (!$this->accept($row, $body['code'] ?? null)) throw new DomainException(self::WRONG, 400);
        $this->db->run('DELETE FROM two_factor WHERE user_id = ?', [$user['id']]);
        $this->notify((int)$user['id'], 'Двухфакторный вход выключен.');
        return ['ok' => true];
    }

    public function ticket(int $userId, bool $remember): string
    {
        $token = bin2hex(random_bytes(32));
        $this->db->run('DELETE FROM two_factor_tickets WHERE expires_at <= ?', [time() * 1000]);
        $this->db->run('INSERT INTO two_factor_tickets (token_hash, user_id, remember, expires_at, attempts) VALUES (?, ?, ?, ?, 0)', [hash('sha256', $token), $userId, $remember ? 1 : 0, (time() + self::TICKET_SECONDS) * 1000]);
        return $token;
    }

    /** Возвращает [id пользователя, запомнить ли]. */
    public function redeem(array $body): array
    {
        $hash = hash('sha256', is_string($body['ticket'] ?? null) ? $body['ticket'] : '');
        $ticket = $this->db->one('SELECT * FROM two_factor_tickets WHERE token_hash = ?', [$hash]);
        if ($ticket === null || (int)$ticket['expires_at'] <= time() * 1000 || (int)$ticket['attempts'] >= self::TRIES) {
            $this->db->run('DELETE FROM two_factor_tickets WHERE token_hash = ?', [$hash]);
            throw new DomainException('Время на ввод кода вышло. Войдите ещё раз.', 401);
        }
        $this->db->run('UPDATE two_factor_tickets SET attempts = attempts + 1 WHERE token_hash = ?', [$hash]);
        $row = $this->record((int)$ticket['user_id']);
        if ($row !== null && $row['enabled'] && !$this->accept($row, $body['code'] ?? null)) throw new DomainException(self::WRONG, 400);
        $this->db->run('DELETE FROM two_factor_tickets WHERE token_hash = ?', [$hash]);
        return [(int)$ticket['user_id'], (bool)$ticket['remember']];
    }

    public function reset(int $userId): void
    {
        $this->db->run('DELETE FROM two_factor WHERE user_id = ?', [$userId]);
        $this->notify($userId, 'Кадровая служба сбросила двухфакторный вход. Подключите его заново в настройках.');
    }
}

<?php
declare(strict_types=1);

require_once __DIR__ . '/Database.php';
require_once __DIR__ . '/Iin.php';
require_once __DIR__ . '/Mail.php';
require_once __DIR__ . '/Eds.php';

final class Auth
{
    private const SESSION_COOKIE = 'arlan_sid';
    private const DEVICE_COOKIE = 'arlan_browser';
    private const VISIBILITY = [
        'awards' => true, 'award_scans' => false, 'education' => true,
        'skills' => true, 'service' => true, 'contacts' => false,
        'biometrics' => false, 'medical' => false,
    ];
    private const PROFILE_GROUPS = [
        'personal' => ['last_name', 'first_name', 'middle_name', 'birth_date', 'birth_place'],
        'contacts' => ['address'],
        'education' => ['education', 'specialty', 'qualification', 'extra_education', 'experience', 'awards_text'],
        'service' => ['service_start', 'rank_date', 'badge_no', 'unit', 'prev_service', 'retire_date', 'service_years', 'desired_direction'],
        'biometrics' => ['height', 'weight', 'blood', 'sport_rank'],
        'medical' => ['med_status', 'med_date', 'med_notes', 'allergies'],
    ];

    public function __construct(private Database $database) {}

    public static function verifyPassword(string $password, string $salt, string $expected): bool
    {
        if (!function_exists('sodium_crypto_pwhash_scryptsalsa208sha256') || strlen($salt) !== 32 || strlen($expected) !== 128) {
            return false;
        }
        // Node.js crypto.scryptSync использует N=16384, r=8, p=1 и текстовый hex-salt.
        $hash = sodium_crypto_pwhash_scryptsalsa208sha256(64, $password, $salt, 524288, 16777216);
        return hash_equals($expected, bin2hex($hash));
    }

    public static function hashPassword(string $password): array
    {
        if (!function_exists('sodium_crypto_pwhash_scryptsalsa208sha256')) {
            throw new RuntimeException('На сервере не включён модуль sodium');
        }
        $salt = bin2hex(random_bytes(16));
        $hash = sodium_crypto_pwhash_scryptsalsa208sha256(64, $password, $salt, 524288, 16777216);
        return ['salt' => $salt, 'hash' => bin2hex($hash)];
    }

    public function currentUser(): ?array
    {
        $token = $_COOKIE[self::SESSION_COOKIE] ?? '';
        if (!is_string($token) || !preg_match('/^[a-f0-9]{64}$/', $token)) {
            return null;
        }
        $hash = hash('sha256', $token);
        $session = $this->database->one('SELECT user_id, expires_at, last_seen FROM sessions WHERE token_hash = ?', [$hash]);
        if ($session === null) {
            return null;
        }
        if ((int)$session['expires_at'] < time() * 1000) {
            $this->database->run('DELETE FROM sessions WHERE token_hash = ?', [$hash]);
            return null;
        }
        $user = $this->database->one('SELECT * FROM users WHERE id = ? AND blocked = 0', [$session['user_id']]);
        if ($user !== null && (empty($session['last_seen']) || time() - strtotime($session['last_seen']) > 300)) {
            $this->database->run('UPDATE sessions SET last_seen = ? WHERE token_hash = ?', [gmdate('Y-m-d\TH:i:s.000\Z'), $hash]);
        }
        return $user;
    }

    public function login(array $body): array
    {
        $identifier = trim((string)($body['login'] ?? ''));
        $password = (string)($body['password'] ?? '');
        if ($identifier === '' || $password === '') {
            throw new InvalidArgumentException('Введите логин и пароль');
        }
        $this->limitLogin($identifier);
        $user = $this->database->one('SELECT * FROM users WHERE login = ? OR email = ? OR (iin IS NOT NULL AND iin = ?)', [$identifier, $identifier, $identifier]);
        if ($user === null || !self::verifyPassword($password, $user['pass_salt'], $user['pass_hash'])) {
            throw new DomainException('Неверный логин или пароль', 401);
        }
        if ($user['blocked']) {
            throw new DomainException('Аккаунт заблокирован. Обратитесь в кадровую службу.', 403);
        }
        if (!empty($body['role']) && in_array($body['role'], ['employee', 'candidate', 'leader', 'veteran'], true) && $body['role'] !== $user['role']) {
            throw new DomainException('Выберите статус этого аккаунта на предыдущем экране.', 403);
        }
        $this->clearLoginLimit($identifier);
        $second = $this->twoFactor();
        if ($second->on((int)$user['id'])) return ['two_factor' => true, 'ticket' => $second->ticket((int)$user['id'], !empty($body['remember']))];

        return $this->issueSession($user, !empty($body['remember']));
    }

    public function twoFactor(): TwoFactor
    {
        require_once __DIR__ . '/TwoFactor.php';
        return new TwoFactor($this->database);
    }

    /** Второй шаг входа: код из приложения или резервный код. */
    public function loginSecond(array $body): array
    {
        $key = '2fa|' . hash('sha256', is_string($body['ticket'] ?? null) ? $body['ticket'] : '');
        $this->limitLogin($key, 6, 600);
        [$id, $remember] = $this->twoFactor()->redeem($body);
        $user = $this->database->one('SELECT * FROM users WHERE id = ?', [$id]);
        if ($user === null || $user['blocked']) throw new DomainException('Аккаунт заблокирован. Обратитесь в кадровую службу.', 403);
        $this->clearLoginLimit($key);
        return $this->issueSession($user, $remember);
    }

    public function twoFactorAction(array $user, string $action, array $body): array
    {
        $key = '2fa-me|' . $user['id'];
        if ($action !== 'setup') $this->limitLogin($key, 8, 600);
        $result = $this->twoFactor()->{$action}($user, $body);
        if ($action !== 'setup') $this->clearLoginLimit($key);
        return $result;
    }

    public function loginEds(array $identity, array $body, string $dataDir): array
    {
        $user = $this->database->one('SELECT * FROM users WHERE iin = ?', [$identity['iin']]);
        if ($user === null) {
            return ['registered' => false, 'identity' => $identity, 'ticket' => Eds::issueTicket($dataDir, $identity['iin'])];
        }
        if (!empty($body['role']) && in_array($body['role'], ['employee', 'candidate', 'leader', 'veteran'], true) && $body['role'] !== $user['role']) throw new DomainException('Выберите статус этого аккаунта на предыдущем экране.', 403);
        if ($user['blocked']) throw new DomainException('Аккаунт заблокирован. Обратитесь в кадровую службу.', 403);
        if (!$user['auth_eds']) $this->database->run('UPDATE users SET auth_eds = ? WHERE id = ?', [$identity['iin'], $user['id']]);
        return ['registered' => true] + $this->issueSession($user, !empty($body['remember']));
    }

    private function issueSession(array $user, bool $remember): array
    {
        $ttl = $remember ? 30 * 86400 : 12 * 3600;
        $token = bin2hex(random_bytes(32));
        $browser = $_COOKIE[self::DEVICE_COOKIE] ?? '';
        if (!is_string($browser) || !preg_match('/^[a-f0-9]{64}$/', $browser)) {
            $browser = bin2hex(random_bytes(32));
        }
        $deviceHash = hash('sha256', $browser);
        $now = gmdate('Y-m-d\TH:i:s.000\Z');
        $expires = time() * 1000 + $ttl * 1000;
        $ua = substr($_SERVER['HTTP_USER_AGENT'] ?? '', 0, 300);
        $ip = $_SERVER['REMOTE_ADDR'] ?? '';
        $this->database->transaction(function () use ($user, $deviceHash, $token, $now, $expires, $ua, $ip): void {
            $this->database->run('DELETE FROM sessions WHERE expires_at <= ?', [time() * 1000]);
            $this->database->run('DELETE FROM sign_in_devices WHERE user_id = ? AND expires_at <= ?', [$user['id'], time() * 1000]);
            $this->database->run('INSERT OR IGNORE INTO sign_in_devices (user_id, device_hash, expires_at) VALUES (?,?,?)', [$user['id'], $deviceHash, time() * 1000 + 180 * 86400 * 1000]);
            $this->database->run('UPDATE sign_in_devices SET expires_at = ? WHERE user_id = ? AND device_hash = ?', [time() * 1000 + 180 * 86400 * 1000, $user['id'], $deviceHash]);
            $this->database->run('DELETE FROM sessions WHERE user_id = ? AND device_hash = ?', [$user['id'], $deviceHash]);
            $this->database->run('INSERT INTO sessions (token_hash, user_id, expires_at, created_at, ua, ip, last_seen, device_hash) VALUES (?,?,?,?,?,?,?,?)', [hash('sha256', $token), $user['id'], $expires, $now, $ua, $ip, $now, $deviceHash]);
            $this->database->run('UPDATE users SET last_login = ? WHERE id = ?', [$now, $user['id']]);
        });
        $secure = !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off';
        setcookie(self::SESSION_COOKIE, $token, ['expires' => $remember ? time() + $ttl : 0, 'path' => '/', 'secure' => $secure, 'httponly' => true, 'samesite' => 'Lax']);
        setcookie(self::DEVICE_COOKIE, $browser, ['expires' => time() + 180 * 86400, 'path' => '/', 'secure' => $secure, 'httponly' => true, 'samesite' => 'Lax']);
        return ['user' => $this->userView($user)];
    }

    public function logout(): array
    {
        $token = $_COOKIE[self::SESSION_COOKIE] ?? '';
        if (is_string($token) && preg_match('/^[a-f0-9]{64}$/', $token)) {
            $this->database->run('DELETE FROM sessions WHERE token_hash = ?', [hash('sha256', $token)]);
        }
        setcookie(self::SESSION_COOKIE, '', ['expires' => 1, 'path' => '/', 'secure' => !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off', 'httponly' => true, 'samesite' => 'Lax']);
        return ['ok' => true];
    }

    private static function passwordError(mixed $password): ?string
    {
        if (!is_string($password) || strlen($password) < 8) return 'Пароль должен содержать не менее 8 символов';
        if (strlen($password) > 100) return 'Пароль слишком длинный';
        if (!preg_match('/[a-zа-яё]/u', $password)) return 'Добавьте хотя бы одну строчную букву';
        if (!preg_match('/[A-ZА-ЯЁ]/u', $password)) return 'Добавьте хотя бы одну заглавную букву';
        if (!preg_match('/\d/', $password)) return 'Добавьте хотя бы одну цифру';
        return null;
    }

    private function currentTokenHash(): string
    {
        $token = $_COOKIE[self::SESSION_COOKIE] ?? '';
        return is_string($token) && preg_match('/^[a-f0-9]{64}$/', $token) ? hash('sha256', $token) : '';
    }

    private function revokeOtherSessions(int $userId): int
    {
        $current = $this->currentTokenHash();
        $session = $this->database->one('SELECT device_hash FROM sessions WHERE user_id = ? AND token_hash = ?', [$userId, $current]);
        $this->database->run('DELETE FROM sign_in_devices WHERE user_id = ? AND device_hash IS NOT ?', [$userId, $session['device_hash'] ?? null]);
        return $this->database->run('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?', [$userId, $current]);
    }

    public function changePassword(array $user, array $body): array
    {
        $this->limitLogin('pwd|' . $user['id'], 6, 900);
        if (!self::verifyPassword((string)($body['current'] ?? ''), $user['pass_salt'], $user['pass_hash'])) {
            throw new DomainException('Текущий пароль указан неверно', 400);
        }
        $error = self::passwordError($body['next'] ?? null);
        if ($error !== null) throw new DomainException($error, 400);
        $hash = self::hashPassword($body['next']);
        $this->database->transaction(function () use ($user, $hash): void {
            $this->database->run('UPDATE users SET pass_hash = ?, pass_salt = ? WHERE id = ?', [$hash['hash'], $hash['salt'], (int)$user['id']]);
            $this->revokeOtherSessions((int)$user['id']);
        });
        $this->database->run('INSERT INTO notifications (user_id, text, link, created_at) VALUES (?, ?, ?, ?)', [(int)$user['id'], 'Пароль успешно изменён.', '#/settings', gmdate('Y-m-d\TH:i:s.000\Z')]);
        return ['ok' => true];
    }

    public function sessions(array $user): array
    {
        $rows = $this->database->all('SELECT token_hash, ua, ip, created_at, last_seen FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY COALESCE(last_seen, created_at) DESC', [(int)$user['id'], time() * 1000]);
        $items = [];
        foreach ($rows as $row) {
            $ua = $row['ua'];
            $browser = str_contains($ua, 'YaBrowser') ? 'Яндекс Браузер' : (str_contains($ua, 'Edg/') ? 'Edge' : (str_contains($ua, 'OPR/') ? 'Opera' : (str_contains($ua, 'Firefox/') ? 'Firefox' : (str_contains($ua, 'Chrome/') ? 'Chrome' : (str_contains($ua, 'Safari/') ? 'Safari' : 'Браузер')))));
            $os = str_contains($ua, 'Windows') ? 'Windows' : (str_contains($ua, 'Android') ? 'Android' : (preg_match('/iPhone|iPad/', $ua) ? 'iOS' : (str_contains($ua, 'Mac OS X') ? 'macOS' : (str_contains($ua, 'Linux') ? 'Linux' : ''))));
            $items[] = [
                'id' => substr($row['token_hash'], 0, 16),
                'current' => $row['token_hash'] === $this->currentTokenHash(),
                'device' => ['label' => $os !== '' ? $browser . ' · ' . $os : $browser, 'mobile' => (bool)preg_match('/Android|iPhone|iPad|Mobile/', $ua)],
                'ip' => $row['ip'], 'created_at' => $row['created_at'], 'last_seen' => $row['last_seen'] ?: $row['created_at'],
            ];
        }
        return ['items' => $items];
    }

    public function revokeSession(array $user, array $body): array
    {
        $id = $body['id'] ?? null;
        if (!is_string($id) || !preg_match('/^[a-f0-9]{16}$/', $id)) throw new DomainException('Неверный сеанс', 400);
        return $this->database->transaction(function () use ($user, $id): array {
            $session = $this->database->one('SELECT token_hash, device_hash FROM sessions WHERE user_id = ? AND substr(token_hash, 1, 16) = ? AND token_hash != ?', [(int)$user['id'], $id, $this->currentTokenHash()]);
            if ($session === null) return ['ok' => false];
            $this->database->run('DELETE FROM sessions WHERE token_hash = ?', [$session['token_hash']]);
            if ($session['device_hash'] !== null) $this->database->run('DELETE FROM sign_in_devices WHERE user_id = ? AND device_hash = ?', [(int)$user['id'], $session['device_hash']]);
            return ['ok' => true];
        });
    }

    public function revokeOthers(array $user): array
    {
        return ['closed' => $this->database->transaction(fn(): int => $this->revokeOtherSessions((int)$user['id']))];
    }

    public function deleteAccount(array $user, array $body, string $dataDir): array
    {
        $this->limitLogin('del|' . $user['id'], 5, 900);
        if ($user['is_demo']) throw new DomainException('Демо-аккаунты удалять нельзя', 403);
        if (!self::verifyPassword((string)($body['password'] ?? ''), $user['pass_salt'], $user['pass_hash'])) throw new DomainException('Неверный пароль', 400);
        $files = $this->database->all('SELECT path FROM files WHERE user_id = ?', [(int)$user['id']]);
        $this->database->run('DELETE FROM users WHERE id = ?', [(int)$user['id']]);
        $uploadDir = realpath($dataDir . '/uploads');
        if ($uploadDir !== false) {
            foreach ($files as $file) {
                $base = basename($file['path']);
                if ($base === '.' || $base === '..') continue;
                $target = $uploadDir . DIRECTORY_SEPARATOR . $base;
                if (is_file($target)) unlink($target);
            }
        }
        setcookie(self::SESSION_COOKIE, '', ['expires' => 1, 'path' => '/', 'secure' => !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off', 'httponly' => true, 'samesite' => 'Lax']);
        return ['ok' => true];
    }

    public function forgot(array $body): array
    {
        $identifier = mb_substr(trim(is_scalar($body['login'] ?? null) ? (string)$body['login'] : ''), 0, 120);
        $this->limitLogin('forgot|' . ($_SERVER['REMOTE_ADDR'] ?? ''), 6, 3600);
        $out = ['ok' => true, 'message' => 'Если аккаунт существует, код подтверждения отправлен.'];
        $user = $this->database->one('SELECT * FROM users WHERE login = ? OR email = ? OR (iin IS NOT NULL AND iin = ?)', [$identifier, $identifier, $identifier]);
        if ($user === null) return $out;
        $demo = getenv('ARLAN_DEMO_RESET') === '1';
        if (!Mail::configured() && !$demo) return ['ok' => true, 'message' => 'Отправка почты не настроена. Обратитесь в кадровую службу.'];
        $code = str_pad((string)random_int(0, 999999), 6, '0', STR_PAD_LEFT);
        $hash = hash('sha256', $user['id'] . ':' . $code);
        $this->database->transaction(function () use ($user, $hash): void {
            $this->database->run('UPDATE reset_codes SET used = 1 WHERE user_id = ?', [$user['id']]);
            $this->database->run('INSERT INTO reset_codes (user_id, code_hash, expires_at) VALUES (?, ?, ?)', [$user['id'], $hash, time() * 1000 + 15 * 60 * 1000]);
        });
        if (Mail::configured()) {
            Mail::sendCode($user['email'], $user['full_name'] ?: $user['login'], $code, 'reset');
            $email = $user['email'];
            $parts = explode('@', $email, 2);
            $out['message'] = 'Код отправлен на ' . mb_substr($parts[0], 0, 1) . '***@' . ($parts[1] ?? '') . '. Он действует 15 минут.';
        } else {
            $out['demo_code'] = $code;
            $out['message'] = 'Демо-режим: SMTP не настроен, код показан ниже.';
        }
        return $out;
    }

    public function reset(array $body): array
    {
        $identifier = mb_substr(trim(is_scalar($body['login'] ?? null) ? (string)$body['login'] : ''), 0, 120);
        $code = mb_substr(trim(is_scalar($body['code'] ?? null) ? (string)$body['code'] : ''), 0, 12);
        $this->limitLogin('reset|' . ($_SERVER['REMOTE_ADDR'] ?? '') . '|' . $identifier, 8, 900);
        $error = self::passwordError($body['password'] ?? null);
        if ($error !== null) throw new DomainException($error, 400);
        $user = $this->database->one('SELECT * FROM users WHERE login = ? OR email = ? OR (iin IS NOT NULL AND iin = ?)', [$identifier, $identifier, $identifier]);
        $record = $user ? $this->database->one('SELECT * FROM reset_codes WHERE user_id = ? AND used = 0 ORDER BY id DESC LIMIT 1', [$user['id']]) : null;
        if ($record === null || (int)$record['expires_at'] < time() * 1000) throw new DomainException('Код недействителен или истёк. Запросите новый.', 400);
        if ((int)$record['attempts'] >= 5) throw new DomainException('Превышено число попыток. Запросите новый код.', 400);
        if (!hash_equals($record['code_hash'], hash('sha256', $user['id'] . ':' . $code))) {
            $this->database->run('UPDATE reset_codes SET attempts = attempts + 1 WHERE id = ?', [$record['id']]);
            throw new DomainException('Неверный код', 400);
        }
        $password = self::hashPassword($body['password']);
        $this->database->transaction(function () use ($user, $record, $password): void {
            $this->database->run('UPDATE users SET pass_hash = ?, pass_salt = ? WHERE id = ?', [$password['hash'], $password['salt'], $user['id']]);
            $this->database->run('UPDATE reset_codes SET used = 1 WHERE id = ?', [$record['id']]);
            $this->database->run('DELETE FROM sessions WHERE user_id = ?', [$user['id']]);
            $this->database->run('DELETE FROM sign_in_devices WHERE user_id = ?', [$user['id']]);
        });
        $this->database->run('INSERT INTO notifications (user_id, text, link, created_at) VALUES (?, ?, ?, ?)', [$user['id'], 'Пароль был изменён. Если это были не вы — срочно смените пароль.', '#/settings', gmdate('Y-m-d\TH:i:s.000\Z')]);
        return ['ok' => true];
    }

    public function sendEmailCode(array $user): array
    {
        if (!Mail::configured()) throw new DomainException('Отправка почты не настроена на сервере', 503);
        if ($user['email_verified']) throw new DomainException('E-mail уже подтверждён', 400);
        $this->limitLogin('mailv|' . $user['id'], 5, 3600);
        $code = str_pad((string)random_int(0, 999999), 6, '0', STR_PAD_LEFT);
        $this->database->run('INSERT INTO email_codes (user_id, email, code_hash, expires_at, attempts) VALUES (?, ?, ?, ?, 0) ON CONFLICT(user_id) DO UPDATE SET email = excluded.email, code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0', [$user['id'], $user['email'], hash('sha256', $user['id'] . ':' . $code), time() * 1000 + 15 * 60 * 1000]);
        Mail::sendCode($user['email'], $user['full_name'] ?: $user['login'], $code, 'verify');
        return ['ok' => true, 'email' => $user['email']];
    }

    public function confirmEmailCode(array $user, array $body): array
    {
        $this->limitLogin('mailc|' . $user['id'], 10, 3600);
        $record = $this->database->one('SELECT * FROM email_codes WHERE user_id = ?', [$user['id']]);
        if ($record === null || $record['email'] !== $user['email'] || (int)$record['expires_at'] < time() * 1000) throw new DomainException('Код недействителен или истёк. Запросите новый.', 400);
        if ((int)$record['attempts'] >= 5) throw new DomainException('Превышено число попыток. Запросите новый код.', 400);
        $code = mb_substr(trim(is_scalar($body['code'] ?? null) ? (string)$body['code'] : ''), 0, 10);
        if (!hash_equals($record['code_hash'], hash('sha256', $user['id'] . ':' . $code))) {
            $this->database->run('UPDATE email_codes SET attempts = attempts + 1 WHERE user_id = ?', [$user['id']]);
            throw new DomainException('Неверный код', 400);
        }
        $this->database->transaction(function () use ($user): void {
            $this->database->run('UPDATE users SET email_verified = 1 WHERE id = ?', [$user['id']]);
            $this->database->run('DELETE FROM email_codes WHERE user_id = ?', [$user['id']]);
        });
        return ['ok' => true];
    }

    public function config(string $dataDir): array
    {
        $setupRequired = (int)$this->database->one('SELECT COUNT(*) AS n FROM users')['n'] === 0;
        if ($setupRequired && !getenv('ARLAN_SETUP_CODE')) {
            $this->initialCode($dataDir);
        }
        return [
            'demo' => false,
            'setup_required' => $setupRequired,
            'setup_code_source' => getenv('ARLAN_SETUP_CODE') ? 'configured' : 'private-file',
            'eds' => Eds::enabled(),
            'mail' => Mail::configured(),
            'ai' => getenv('AI_EXTERNAL_ALLOWED') === '1' && (bool)getenv('OPENAI_API_KEY') && (bool)ini_get('allow_url_fopen'),
            'org' => getenv('ORG_NAME') ?: 'МВД Республики Казахстан',
            'features' => ['fitness', 'vacancies', 'subordination', 'plank', 'fitcard', 'readiness', 'shooting', 'workout-idempotency-v1', 'workout-sets-v1'],
        ];
    }

    public function departments(): array
    {
        $rows = $this->database->all('SELECT name FROM departments ORDER BY name COLLATE NOCASE');
        $names = array_column($rows, 'name');
        return ['departments' => $names, 'strict' => count($names) > 0];
    }

    public function setup(array $body, string $dataDir): array
    {
        $this->limitLogin('initial-setup');
        if ((int)$this->database->one('SELECT COUNT(*) AS n FROM users')['n'] !== 0) {
            throw new DomainException('Первичная настройка уже выполнена', 409);
        }
        $codeFile = $dataDir . '/setup-code.txt';
        $expectedCode = $this->initialCode($dataDir);
        if (!hash_equals($expectedCode, trim((string)($body['code'] ?? '')))) {
            throw new DomainException('Неверный код настройки', 400);
        }
        $login = trim((string)($body['login'] ?? ''));
        $email = strtolower(trim((string)($body['email'] ?? '')));
        $first = trim((string)($body['first_name'] ?? ''));
        $last = trim((string)($body['last_name'] ?? ''));
        $middle = trim((string)($body['middle_name'] ?? ''));
        $password = (string)($body['password'] ?? '');
        if (!preg_match('/^[a-z0-9._-]{3,32}$/i', $login) || !filter_var($email, FILTER_VALIDATE_EMAIL) || $first === '' || $last === '') {
            throw new DomainException('Проверьте логин, e-mail и ФИО', 400);
        }
        if (strlen($password) < 8 || strlen($password) > 100 || !preg_match('/[a-zа-яё]/u', $password) || !preg_match('/[A-ZА-ЯЁ]/u', $password) || !preg_match('/\d/', $password)) {
            throw new DomainException('Пароль должен содержать не менее 8 символов, строчную и заглавную букву и цифру', 400);
        }
        $hash = self::hashPassword($password);
        $profile = ['last_name' => $last, 'first_name' => $first, 'middle_name' => $middle];
        $name = trim($last . ' ' . $first . ' ' . $middle);
        $department = trim((string)($body['department'] ?? '')) ?: 'Кадровая служба';
        $now = gmdate('Y-m-d\TH:i:s.000\Z');
        $this->database->transaction(function () use ($login, $email, $hash, $profile, $name, $department, $now): void {
            if ((int)$this->database->one('SELECT COUNT(*) AS n FROM users')['n'] !== 0) {
                throw new DomainException('Первичная настройка уже выполнена', 409);
            }
            $this->database->run("INSERT INTO users (login, email, phone, pass_hash, pass_salt, role, full_name, position, department, profile, visibility, onboarding_step, onboarded, verified, is_admin, email_verified, created_at) VALUES (?,?,?,?,?,'employee',?,?,?,?,?,7,1,1,1,0,?)", [
                $login, $email, '', $hash['hash'], $hash['salt'], $name, 'Администратор системы', $department,
                json_encode($profile, JSON_UNESCAPED_UNICODE), json_encode(self::VISIBILITY), $now,
            ]);
            $this->database->run('INSERT OR IGNORE INTO departments (name, staff_plan, created_at) VALUES (?,?,?)', [$department, 0, $now]);
        });
        if (is_file($codeFile)) {
            unlink($codeFile);
        }
        return $this->login(['login' => $login, 'password' => $password, 'remember' => true]);
    }

    public function register(array $body): array
    {
        $this->limitLogin('registration', 10, 3600);
        $role = (string)($body['role'] ?? '');
        if (!in_array($role, ['employee', 'candidate', 'leader', 'veteran'], true)) {
            throw new DomainException('Выберите статус', 400);
        }
        $login = trim((string)($body['login'] ?? ''));
        $email = strtolower(trim((string)($body['email'] ?? '')));
        $iin = trim((string)($body['iin'] ?? ''));
        $iinError = Iin::validationError($iin);
        $password = (string)($body['password'] ?? '');
        if (!preg_match('/^[a-z0-9._-]{3,32}$/i', $login)) {
            throw new DomainException('Логин: 3–32 символа, латиница, цифры, точка, дефис, подчёркивание', 400);
        }
        if (!filter_var($email, FILTER_VALIDATE_EMAIL) || strlen($email) > 120) {
            throw new DomainException('Введите корректный e-mail', 400);
        }
        if ($iinError !== null) {
            throw new DomainException($iinError, 400);
        }
        if (strlen($password) < 8 || strlen($password) > 100 || !preg_match('/[a-zа-яё]/u', $password) || !preg_match('/[A-ZА-ЯЁ]/u', $password) || !preg_match('/\d/', $password)) {
            throw new DomainException('Пароль должен содержать не менее 8 символов, строчную и заглавную букву и цифру', 400);
        }
        if (!empty($body['eds_ticket']) && !Eds::consumeTicket((string)(getenv('ARLAN_DATA') ?: dirname(__DIR__) . '/data'), $body['eds_ticket'], $iin)) {
            throw new DomainException('Подтверждение ЭЦП устарело. Повторите вход через ЭЦП.', 400);
        }
        $profile = $body['profile'] ?? [];
        if (!is_array($profile) || array_is_list($profile)) {
            throw new DomainException('Некорректный профиль', 400);
        }
        $allowedKeys = array_merge(['bio', 'hobbies'], ...array_values(self::PROFILE_GROUPS));
        $profile = array_intersect_key($profile, array_flip($allowedKeys));
        foreach ($profile as $key => &$value) {
            $value = trim((string)($value ?? ''));
            if (strlen($value) > 1500) {
                throw new DomainException('Слишком длинное значение', 400);
            }
        }
        unset($value);
        if (empty($profile['last_name']) || empty($profile['first_name'])) {
            throw new DomainException('Укажите фамилию и имя', 400);
        }
        $birth = Iin::birthDate($iin);
        if (!empty($profile['birth_date']) && $profile['birth_date'] !== $birth) {
            throw new DomainException('Дата рождения не совпадает с ИИН', 400);
        }
        $profile['birth_date'] = $birth;
        $phoneDigits = preg_replace('/\D/', '', (string)($body['phone'] ?? ''));
        if (strlen($phoneDigits) === 11 && ($phoneDigits[0] === '7' || $phoneDigits[0] === '8')) {
            $phoneDigits = substr($phoneDigits, 1);
        }
        if ($phoneDigits !== '' && strlen($phoneDigits) !== 10) {
            throw new DomainException('Телефон: формат +7 700 000 00 00', 400);
        }
        $phone = $phoneDigits === '' ? '' : '+7' . $phoneDigits;
        $department = trim((string)($body['department'] ?? ''));
        if (in_array($role, ['employee', 'leader'], true)) {
            $departments = $this->departments();
            if ($departments['strict'] && !in_array($department, $departments['departments'], true)) {
                throw new DomainException('Выберите подразделение из списка', 400);
            }
        }
        $staff = in_array($role, ['employee', 'leader'], true);
        $name = trim($profile['last_name'] . ' ' . $profile['first_name'] . ' ' . ($profile['middle_name'] ?? ''));
        $hash = self::hashPassword($password);
        $now = gmdate('Y-m-d\TH:i:s.000\Z');
        try {
            $id = $this->database->transaction(function () use ($login, $email, $iin, $phone, $hash, $role, $name, $body, $department, $profile, $staff, $now): int {
                $this->database->run('INSERT INTO users (login, email, iin, phone, pass_hash, pass_salt, role, full_name, rank, position, department, profile, visibility, onboarding_step, onboarded, verified, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,4,0,?,?)', [
                    $login, $email, $iin, $phone, $hash['hash'], $hash['salt'], $role, $name,
                    trim((string)($body['rank'] ?? '')), trim((string)($body['position'] ?? '')), $department,
                    json_encode($profile, JSON_UNESCAPED_UNICODE), json_encode(self::VISIBILITY), $staff ? 0 : 1, $now,
                ]);
                return $this->database->lastId();
            });
        } catch (PDOException $error) {
            if ($error->getCode() === '23000') {
                throw new DomainException('Логин, e-mail или ИИН уже зарегистрирован', 409);
            }
            throw $error;
        }
        $this->database->run('INSERT INTO notifications (user_id, text, link, created_at) VALUES (?,?,?,?)', [$id, 'Добро пожаловать в DAISAR! Завершите заполнение профиля, чтобы открыть все возможности.', '#/profile', $now]);
        if (!empty($body['eds_ticket'])) $this->database->run('UPDATE users SET auth_eds = ? WHERE id = ?', [$iin, $id]);
        return $this->login(['login' => $login, 'password' => $password, 'remember' => true]);
    }

    public function userView(array $user): array
    {
        $profile = json_decode($user['profile'] ?: '{}', true) ?: [];
        $stored = json_decode($user['visibility'] ?: '{}', true) ?: [];
        $visibility = array_replace(self::VISIBILITY, array_intersect_key($stored, self::VISIBILITY));
        $groups = array_merge(...array_values(self::PROFILE_GROUPS));
        $details = ['bio' => $profile['bio'] ?? '', 'hobbies' => $profile['hobbies'] ?? ''];
        foreach ($groups as $key) {
            $details[$key] = $profile[$key] ?? '';
        }
        return [
            'id' => (int)$user['id'], 'role' => $user['role'], 'full_name' => $user['full_name'] ?: $user['login'],
            'login' => $user['login'], 'rank' => $user['rank'], 'position' => $user['position'], 'department' => $user['department'],
            'avatar_url' => $user['avatar_id'] ? '/files/' . $user['avatar_id'] : null,
            'verified' => !in_array($user['role'], ['employee', 'leader'], true) || (bool)$user['verified'],
            'is_me' => true, 'created_at' => $user['created_at'], 'profile' => $details,
            'hidden' => [], 'show_contacts' => true, 'email' => $user['email'], 'phone' => $user['phone'],
            'email_verified' => (bool)$user['email_verified'], 'is_admin' => (bool)$user['is_admin'],
            'pending_role' => $user['pending_role'] ?: null, 'verify_note' => $user['verify_note'] ?: '',
            'iin' => $user['iin'], 'visibility' => $visibility, 'onboarded' => (bool)$user['onboarded'],
            'onboarding_step' => (int)$user['onboarding_step'], 'is_demo' => (bool)$user['is_demo'],
        ];
    }

    private function limitLogin(string $identifier, int $maximum = 8, int $window = 600): void
    {
        $file = $this->loginLimitFile($identifier);
        $handle = fopen($file, 'c+');
        if ($handle === false) {
            throw new RuntimeException('Не удалось проверить ограничение входа');
        }
        try {
            if (!flock($handle, LOCK_EX)) {
                throw new RuntimeException('Не удалось проверить ограничение входа');
            }
            $record = json_decode(stream_get_contents($handle), true);
            if (!is_array($record) || time() - ($record['first'] ?? 0) > $window) {
                $record = ['first' => time(), 'count' => 0];
            }
            if (++$record['count'] > $maximum) {
                throw new DomainException('Слишком много попыток. Повторите позже.', 429);
            }
            ftruncate($handle, 0);
            rewind($handle);
            fwrite($handle, json_encode($record));
            fflush($handle);
        } finally {
            flock($handle, LOCK_UN);
            fclose($handle);
        }
    }

    private function clearLoginLimit(string $identifier): void
    {
        $handle = fopen($this->loginLimitFile($identifier), 'c+');
        if ($handle === false) {
            return;
        }
        if (flock($handle, LOCK_EX)) {
            ftruncate($handle, 0);
            fflush($handle);
            flock($handle, LOCK_UN);
        }
        fclose($handle);
    }

    private function loginLimitFile(string $identifier): string
    {
        return sys_get_temp_dir() . '/daisar-login-' . hash('sha256', ($_SERVER['REMOTE_ADDR'] ?? '') . '|' . strtolower($identifier));
    }

    private function initialCode(string $dataDir): string
    {
        $configured = getenv('ARLAN_SETUP_CODE');
        if ($configured !== false && $configured !== '') {
            return $configured;
        }
        $file = $dataDir . '/setup-code.txt';
        $handle = @fopen($file, 'x');
        if ($handle !== false) {
            chmod($file, 0600);
            fwrite($handle, bin2hex(random_bytes(4)));
            fclose($handle);
        }
        $code = @file_get_contents($file);
        if ($code === false || trim($code) === '') {
            throw new RuntimeException('Не удалось создать код первичной настройки');
        }
        return trim($code);
    }
}

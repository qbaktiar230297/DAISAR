<?php
declare(strict_types=1);

final class Eds
{
    private static function stateDir(string $dataDir): string
    {
        $dir = rtrim($dataDir, '/\\') . '/eds-state';
        if (!is_dir($dir) && !mkdir($dir, 0700, true) && !is_dir($dir)) throw new RuntimeException('Не удалось подготовить вход через ЭЦП');
        return $dir;
    }

    private static function lock(string $dataDir, callable $operation): mixed
    {
        $file = fopen(self::stateDir($dataDir) . '/.lock', 'c');
        if ($file === false || !flock($file, LOCK_EX)) throw new RuntimeException('Не удалось обработать вход через ЭЦП');
        try { return $operation(self::stateDir($dataDir)); }
        finally { flock($file, LOCK_UN); fclose($file); }
    }

    private static function store(string $dataDir, string $kind, array $value): string
    {
        return self::lock($dataDir, static function (string $dir) use ($kind, $value): string {
            $token = bin2hex(random_bytes(24));
            $file = fopen($dir . '/' . $kind . '-' . hash('sha256', $token) . '.json', 'x');
            if ($file === false) throw new RuntimeException('Не удалось сохранить запрос ЭЦП');
            try { chmod(stream_get_meta_data($file)['uri'], 0600); fwrite($file, json_encode($value, JSON_THROW_ON_ERROR)); }
            finally { fclose($file); }
            return $token;
        });
    }

    private static function take(string $dataDir, string $kind, mixed $token): ?array
    {
        if (!is_string($token) || !preg_match('/^[a-f0-9]{48}$/', $token)) return null;
        return self::lock($dataDir, static function (string $dir) use ($kind, $token): ?array {
            $path = $dir . '/' . $kind . '-' . hash('sha256', $token) . '.json';
            if (!is_file($path)) return null;
            $record = json_decode((string)file_get_contents($path), true);
            unlink($path);
            return is_array($record) && ($record['exp'] ?? 0) >= time() ? $record : null;
        });
    }

    public static function rateLimit(string $dataDir, string $kind, string $ip, int $max): void
    {
        self::lock($dataDir, static function (string $dir) use ($kind, $ip, $max): void {
            $path = $dir . '/rate-' . hash('sha256', $kind . '|' . $ip) . '.json';
            $events = is_file($path) ? json_decode((string)file_get_contents($path), true) : [];
            if (!is_array($events)) $events = [];
            $events = array_values(array_filter($events, static fn($time): bool => is_int($time) && $time > time() - 600));
            if (count($events) >= $max) throw new DomainException('Слишком много запросов. Повторите позже.', 429);
            $events[] = time();
            file_put_contents($path, json_encode($events), LOCK_EX);
            chmod($path, 0600);
        });
    }

    public static function challenge(string $dataDir): array
    {
        if (!self::enabled()) throw new DomainException('Вход через ЭЦП не настроен на сервере', 503);
        $text = 'ARLAN-LOGIN:' . bin2hex(random_bytes(24)) . ':' . gmdate('Y-m-d\TH:i:s.000\Z');
        return ['id' => self::store($dataDir, 'challenge', ['text' => $text, 'exp' => time() + 300]), 'data' => base64_encode($text)];
    }

    public static function takeChallenge(string $dataDir, mixed $id): ?string
    {
        return self::take($dataDir, 'challenge', $id)['text'] ?? null;
    }

    public static function issueTicket(string $dataDir, string $iin): string
    {
        return self::store($dataDir, 'ticket', ['iin' => $iin, 'exp' => time() + 1800]);
    }

    public static function consumeTicket(string $dataDir, mixed $ticket, string $iin): bool
    {
        // A ticket for another IIN is not consumed, matching the original server contract.
        if (!is_string($ticket) || !preg_match('/^[a-f0-9]{48}$/', $ticket)) return false;
        return self::lock($dataDir, static function (string $dir) use ($ticket, $iin): bool {
            $path = $dir . '/ticket-' . hash('sha256', $ticket) . '.json';
            if (!is_file($path)) return false;
            $record = json_decode((string)file_get_contents($path), true);
            if (!is_array($record) || ($record['exp'] ?? 0) < time() || ($record['iin'] ?? null) !== $iin) return false;
            unlink($path);
            return true;
        });
    }

    private static function tlv(string $der, int &$offset): array
    {
        $size = strlen($der);
        if ($offset + 2 > $size) throw new DomainException('Подпись повреждена', 401);
        $tag = ord($der[$offset++]);
        $length = ord($der[$offset++]);
        if ($length & 0x80) {
            $count = $length & 0x7f;
            if ($count < 1 || $count > 4 || $offset + $count > $size) throw new DomainException('Подпись повреждена', 401);
            $length = 0;
            for ($i = 0; $i < $count; $i++) $length = ($length << 8) | ord($der[$offset++]);
        }
        if ($length > 1000000 || $offset + $length > $size) throw new DomainException('Подпись повреждена', 401);
        $start = $offset; $offset += $length;
        return [$tag, $start, $offset];
    }

    private static function signedContent(string $der): ?string
    {
        $offset = 0;
        [$tag, $begin, $end] = self::tlv($der, $offset);
        if ($tag !== 0x30 || $end !== strlen($der)) throw new DomainException('Неверный формат подписи', 401);
        $offset = $begin;
        [$tag, $begin, $end] = self::tlv($der, $offset);
        if ($tag !== 0x06 || substr($der, $begin, $end - $begin) !== hex2bin('2a864886f70d010702')) throw new DomainException('Ожидалась подпись CMS', 401);
        [$tag, $begin, $end] = self::tlv($der, $offset);
        if ($tag !== 0xa0) throw new DomainException('Подпись повреждена', 401);
        $offset = $begin;
        [$tag, $begin, $end] = self::tlv($der, $offset);
        if ($tag !== 0x30) throw new DomainException('Подпись повреждена', 401);
        $offset = $begin;
        self::tlv($der, $offset); // version
        self::tlv($der, $offset); // digestAlgorithms
        [$tag, $begin, $encapEnd] = self::tlv($der, $offset); // encapContentInfo
        if ($tag !== 0x30) throw new DomainException('Подпись повреждена', 401);
        $offset = $begin;
        [$tag, $begin, $end] = self::tlv($der, $offset);
        if ($tag !== 0x06 || substr($der, $begin, $end - $begin) !== hex2bin('2a864886f70d010701')) throw new DomainException('Неверный формат данных CMS', 401);
        if ($offset >= $encapEnd) return null;
        if (ord($der[$offset] ?? "\0") !== 0xa0) throw new DomainException('Неверный формат данных CMS', 401);
        [$tag, $begin, $contextEnd] = self::tlv($der, $offset);
        $offset = $begin;
        [$tag, $begin, $end] = self::tlv($der, $offset);
        if ($end !== $contextEnd) throw new DomainException('Неверный формат данных CMS', 401);
        if ($tag === 0x04) return substr($der, $begin, $end - $begin);
        if ($tag !== 0x24) throw new DomainException('Неверный формат данных CMS', 401);
        $offset = $begin; $content = '';
        while ($offset < $end) {
            [$chunkTag, $chunkStart, $chunkEnd] = self::tlv($der, $offset);
            if ($chunkTag !== 0x04 || $chunkEnd > $end) throw new DomainException('Неверный формат данных CMS', 401);
            $content .= substr($der, $chunkStart, $chunkEnd - $chunkStart);
        }
        return $content;
    }

    private static function trustDirectory(): string
    {
        return (string)(getenv('EDS_ROOTS_DIR') ?: dirname(__DIR__) . '/certs/nuc');
    }

    private static function pem(string $file): ?string
    {
        $raw = @file_get_contents($file);
        if ($raw === false || $raw === '') return null;
        if (str_contains($raw, '-----BEGIN CERTIFICATE-----')) return $raw;
        return "-----BEGIN CERTIFICATE-----\n" . chunk_split(base64_encode($raw), 64, "\n") . "-----END CERTIFICATE-----\n";
    }

    private static function certificates(): array
    {
        $roots = []; $intermediates = [];
        $files = @scandir(self::trustDirectory());
        if (!is_array($files)) return [$roots, $intermediates];
        foreach ($files as $name) {
            if (!preg_match('/\.(?:crt|cer|pem|der)$/i', $name)) continue;
            $pem = self::pem(self::trustDirectory() . '/' . $name);
            if ($pem === null) continue;
            foreach (preg_split('/(?=-----BEGIN CERTIFICATE-----)/', $pem) as $part) {
                if (!str_contains($part, '-----BEGIN CERTIFICATE-----')) continue;
                $cert = @openssl_x509_read($part);
                $details = $cert ? openssl_x509_parse($cert) : false;
                if (!is_array($details)) continue;
                $selfSigned = ($details['issuer'] ?? null) === ($details['subject'] ?? null) && openssl_x509_verify($cert, openssl_pkey_get_public($cert)) === 1;
                if ($selfSigned && !empty($details['extensions']['basicConstraints']) && str_contains($details['extensions']['basicConstraints'], 'CA:TRUE')) $roots[] = $part;
                elseif (!$selfSigned) $intermediates[] = $part;
            }
        }
        return [$roots, $intermediates];
    }

    public static function enabled(): bool
    {
        if (getenv('EDS_ENABLED') !== '1' || !function_exists('openssl_cms_verify')) return false;
        [$roots] = self::certificates();
        return count($roots) > 0;
    }

    public static function verify(string $cmsBase64, string $challenge): array
    {
        [$roots, $intermediates] = self::certificates();
        if (!$roots || !function_exists('openssl_cms_verify')) throw new DomainException('Вход через ЭЦП не настроен на сервере', 503);
        if (strlen($cmsBase64) > 1000000) throw new DomainException('Подпись повреждена', 401);
        $encoded = preg_replace('/\s+/', '', $cmsBase64);
        if (!preg_match('/^[A-Za-z0-9+\/]*={0,2}$/', $encoded)) throw new DomainException('Подпись повреждена', 401);
        $der = base64_decode($encoded, true);
        if ($der === false || strlen($der) < 100) throw new DomainException('Пустая подпись', 401);
        $folder = sys_get_temp_dir() . '/daisar-eds-' . bin2hex(random_bytes(12));
        if (!mkdir($folder, 0700)) throw new RuntimeException('Не удалось подготовить проверку ЭЦП');
        try {
            file_put_contents($folder . '/sig.der', $der);
            file_put_contents($folder . '/challenge', $challenge);
            file_put_contents($folder . '/roots.pem', implode("\n", $roots));
            file_put_contents($folder . '/intermediates.pem', implode("\n", $intermediates));
            $attached = self::signedContent($der);
            if ($attached !== null && !hash_equals($challenge, $attached)) throw new DomainException('Подписаны не те данные', 401);
            $ok = @openssl_cms_verify($attached === null ? $folder . '/challenge' : $folder . '/sig.der', OPENSSL_CMS_BINARY | ($attached === null ? OPENSSL_CMS_DETACHED : 0), $folder . '/signer.pem', [$folder . '/roots.pem'], $intermediates ? $folder . '/intermediates.pem' : null, $folder . '/verified', null, $attached === null ? $folder . '/sig.der' : null, OPENSSL_ENCODING_DER);
            if (!$ok) throw new DomainException('Подпись или цепочка доверия недействительна', 401);
            if (!hash_equals($challenge, (string)file_get_contents($folder . '/verified'))) throw new DomainException('Подписаны не те данные', 401);
            $signers = (string)file_get_contents($folder . '/signer.pem');
            if (substr_count($signers, '-----BEGIN CERTIFICATE-----') !== 1) throw new DomainException('Ожидался один подписант', 401);
            $cert = @openssl_x509_read($signers);
            $info = $cert ? openssl_x509_parse($cert) : false;
            if (!is_array($info) || ($info['validFrom_time_t'] ?? PHP_INT_MAX) > time() || ($info['validTo_time_t'] ?? 0) < time()) throw new DomainException('Срок действия сертификата истёк', 401);
            $key = $cert ? openssl_pkey_get_public($cert) : false;
            $keyDetails = $key ? openssl_pkey_get_details($key) : false;
            if (!is_array($keyDetails) || ($keyDetails['type'] ?? null) !== OPENSSL_KEYTYPE_RSA) throw new DomainException('Используйте RSA-ключ ЭЦП', 401);
            $subject = $info['subject'] ?? [];
            $serial = (string)($subject['serialNumber'] ?? '');
            if (!preg_match('/IIN(\d{12})/i', $serial, $match)) throw new DomainException('В сертификате нет ИИН', 401);
            $cn = trim((string)($subject['CN'] ?? ''));
            $last = trim((string)($subject['SN'] ?? explode(' ', $cn)[0]));
            $first = str_starts_with(mb_strtoupper($cn), mb_strtoupper($last)) ? trim(mb_substr($cn, mb_strlen($last))) : trim(explode(' ', $cn)[1] ?? '');
            return ['iin' => $match[1], 'last_name' => $last, 'first_name' => $first, 'middle_name' => trim((string)($subject['GN'] ?? ''))];
        } finally {
            foreach (['sig.der', 'challenge', 'roots.pem', 'intermediates.pem', 'signer.pem', 'verified'] as $name) if (is_file($folder . '/' . $name)) unlink($folder . '/' . $name);
            rmdir($folder);
        }
    }
}

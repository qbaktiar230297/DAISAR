<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/Eds.php';
require_once dirname(__DIR__) . '/Auth.php';

$dir = sys_get_temp_dir() . '/daisar-eds-test-' . bin2hex(random_bytes(8));
mkdir($dir, 0700);
$trust = $dir . '/trust'; mkdir($trust, 0700);
function ssl(array $args, string $cwd): void
{
    $proc = proc_open(['openssl', ...$args], [['pipe', 'r'], ['pipe', 'w'], ['pipe', 'w']], $pipes, $cwd);
    if (!is_resource($proc)) throw new RuntimeException('OpenSSL not available');
    fclose($pipes[0]); $stdout = stream_get_contents($pipes[1]); $stderr = stream_get_contents($pipes[2]); fclose($pipes[1]); fclose($pipes[2]);
    if (proc_close($proc) !== 0) throw new RuntimeException($stderr ?: $stdout);
}
try {
    file_put_contents($dir . '/leaf.ext', "basicConstraints=CA:FALSE\nkeyUsage=digitalSignature\n");
    foreach (['trusted', 'untrusted'] as $name) {
        ssl(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', "$name-root.key", '-out', "$name-root.pem", '-days', '2', '-subj', "/CN=$name root/C=KZ", '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign,cRLSign'], $dir);
        ssl(['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', "$name.key", '-out', "$name.csr", '-subj', "/C=KZ/CN=TEST PERSON/SN=TEST/GN=PERSON/serialNumber=IIN900314000000"], $dir);
        ssl(['x509', '-req', '-in', "$name.csr", '-CA', "$name-root.pem", '-CAkey', "$name-root.key", '-CAcreateserial', '-out', "$name.pem", '-days', '2', '-extfile', 'leaf.ext'], $dir);
    }
    copy($dir . '/trusted-root.pem', $trust . '/root.pem');
    putenv('EDS_ROOTS_DIR=' . $trust);
    putenv('EDS_ENABLED=0');
    if (Eds::enabled()) throw new RuntimeException('EDS activated without explicit opt-in');
    putenv('EDS_ENABLED=1');
    if (!Eds::enabled()) throw new RuntimeException('Trust root not detected');
    $challenge = 'DAISAR-LOGIN:synthetic-nonce';
    file_put_contents($dir . '/content', $challenge);
    foreach (['trusted', 'untrusted'] as $name) {
        foreach ([false, true] as $detached) {
            ssl(['cms', '-sign', '-in', 'content', '-signer', "$name.pem", '-inkey', "$name.key", '-outform', 'DER', '-binary', ...($detached ? [] : ['-nodetach']), '-out', 'sig.der'], $dir);
            $signature = base64_encode((string)file_get_contents($dir . '/sig.der'));
            if ($name === 'trusted') {
                try { $result = Eds::verify($signature, $challenge); }
                catch (Throwable $error) { $openssl = []; while ($detail = openssl_error_string()) $openssl[] = $detail; throw new RuntimeException($error->getMessage() . ': ' . implode('; ', $openssl), 0, $error); }
                if ($result['iin'] !== '900314000000') throw new RuntimeException('Signer identity mismatch');
                try { Eds::verify($signature, 'different challenge'); throw new RuntimeException('Wrong challenge accepted'); }
                catch (DomainException $error) { if ($error->getCode() !== 401) throw $error; }
                $damaged = (string)file_get_contents($dir . '/sig.der');
                $damaged[strlen($damaged) - 40] = chr(ord($damaged[strlen($damaged) - 40]) ^ 0xff);
                try { Eds::verify(base64_encode($damaged), $challenge); throw new RuntimeException('Damaged signature accepted'); }
                catch (DomainException $error) { if ($error->getCode() !== 401) throw $error; }
            } else {
                try { Eds::verify($signature, $challenge); throw new RuntimeException('Untrusted signer accepted'); }
                catch (DomainException $error) { if ($error->getCode() !== 401) throw $error; }
            }
        }
    }
    $challengeState = Eds::challenge($dir);
    $bytes = Eds::takeChallenge($dir, $challengeState['id']);
    if ($bytes === null || $bytes !== base64_decode($challengeState['data']) || Eds::takeChallenge($dir, $challengeState['id']) !== null) throw new RuntimeException('Challenge was not single use');
    $ticket = Eds::issueTicket($dir, '900314000000');
    if (Eds::consumeTicket($dir, $ticket, 'other') || !Eds::consumeTicket($dir, $ticket, '900314000000') || Eds::consumeTicket($dir, $ticket, '900314000000')) throw new RuntimeException('Ticket validation failed');
    $db = new Database($dir . '/database/arlan.db');
    $db->run("INSERT INTO users (login, email, pass_hash, pass_salt, role, iin, verified, created_at) VALUES ('synthetic-eds', 'eds@example.invalid', 'unused', 'unused', 'candidate', '900314000000', 1, '2026-01-01T00:00:00.000Z')");
    $auth = new Auth($db);
    $login = $auth->loginEds(['iin' => '900314000000', 'last_name' => 'TEST', 'first_name' => 'PERSON', 'middle_name' => ''], ['role' => 'candidate'], $dir);
    if (($login['registered'] ?? null) !== true || (int)$db->one('SELECT COUNT(*) AS n FROM sessions')['n'] !== 1) throw new RuntimeException('EDS login did not create a session');
    try { $auth->loginEds(['iin' => '900314000000'], ['role' => 'leader'], $dir); throw new RuntimeException('Wrong role accepted'); }
    catch (DomainException $error) { if ($error->getCode() !== 403) throw $error; }
    $iin = null;
    for ($digit = 0; $digit < 10; $digit++) {
        $candidate = '0101013' . '0000' . $digit;
        if (Iin::validationError($candidate) === null) { $iin = $candidate; break; }
    }
    if ($iin === null) throw new RuntimeException('Synthetic IIN construction failed');
    $new = $auth->loginEds(['iin' => $iin, 'last_name' => 'TEST', 'first_name' => 'NEW', 'middle_name' => ''], [], $dir);
    if (($new['registered'] ?? true) !== false || empty($new['ticket'])) throw new RuntimeException('Registration ticket not issued');
    putenv('ARLAN_DATA=' . $dir);
    $registration = ['role' => 'candidate', 'login' => 'synthetic-new', 'email' => 'synthetic-new@example.invalid', 'iin' => $iin, 'password' => 'Passw0rdX', 'profile' => ['last_name' => 'TEST', 'first_name' => 'NEW']];
    try { $auth->register($registration + ['eds_ticket' => 'invalid']); throw new RuntimeException('Invalid ticket accepted'); }
    catch (DomainException $error) { if ($error->getCode() !== 400) throw $error; }
    $auth->register($registration + ['eds_ticket' => $new['ticket']]);
    if ($db->one('SELECT auth_eds FROM users WHERE iin = ?', [$iin])['auth_eds'] !== $iin) throw new RuntimeException('EDS identity not linked to registration');
    echo "EDS synthetic CMS verification: OK\n";
} finally {
    putenv('EDS_ROOTS_DIR');
    putenv('EDS_ENABLED');
    putenv('ARLAN_DATA');
    // This folder contains only generated test keys and certificates.
    $files = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($dir, FilesystemIterator::SKIP_DOTS), RecursiveIteratorIterator::CHILD_FIRST);
    foreach ($files as $file) $file->isDir() ? rmdir($file->getPathname()) : unlink($file->getPathname());
    rmdir($dir);
}

<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/Database.php';
require_once dirname(__DIR__) . '/Ai.php';

$base = sys_get_temp_dir() . '/daisar-php-ai-' . bin2hex(random_bytes(8));
mkdir($base, 0700);
$fake = <<<'PHP'
<?php
$body = json_decode(file_get_contents('php://input'), true);
file_put_contents(__DIR__ . '/request.json', json_encode(['body' => $body, 'headers' => getallheaders()]));
if (!empty($body['stream'])) {
  header('Content-Type: text/event-stream');
  echo "data: {\"choices\":[{\"delta\":{\"content\":\"Привет\"}}]}\n\n";
  echo "data: [DONE]\n\n";
} else {
  header('Content-Type: application/json');
  echo json_encode(['choices' => [['message' => ['content' => 'Тестовый ответ']]]]);
}
PHP;
file_put_contents($base . '/index.php', $fake);
$socket = stream_socket_server('tcp://127.0.0.1:0', $errno, $error);
if ($socket === false) throw new RuntimeException($error);
$address = stream_socket_get_name($socket, false); fclose($socket);
$port = (int)substr(strrchr($address, ':'), 1);
$process = proc_open(['php', '-S', '127.0.0.1:' . $port, '-t', $base], [['pipe', 'r'], ['file', $base . '/server.log', 'a'], ['file', $base . '/server.log', 'a']], $pipes);
if (!is_resource($process)) throw new RuntimeException('Fake server did not start');
try {
    for ($attempt = 0; $attempt < 30; $attempt++) {
        $ready = @file_get_contents('http://127.0.0.1:' . $port . '/health');
        if ($ready !== false) break;
        usleep(100000);
    }
    putenv('OPENAI_API_KEY=test-only-key');
    putenv('AI_EXTERNAL_ALLOWED=0');
    if (Ai::enabled()) throw new RuntimeException('External AI enabled without explicit opt-in');
    putenv('AI_EXTERNAL_ALLOWED=1');
    putenv('OPENAI_BASE_URL=http://127.0.0.1:' . $port);
    $db = new Database($base . '/database/test.db');
    $id = random_int(100000, 2000000000);
    $db->run("INSERT INTO users (id, login, email, pass_hash, pass_salt, role, iin, verified, created_at) VALUES (?, 'synthetic', 'synthetic@example.invalid', 'unused', 'unused', 'candidate', '123456789012', 1, '2026-01-01T00:00:00.000Z')", [$id]);
    $user = $db->one('SELECT * FROM users WHERE id = ?', [$id]);
    $ai = new Ai($db);
    $prompt = $ai->systemPrompt($user);
    if (str_contains($prompt, '123456789012') || str_contains($prompt, 'synthetic@example.invalid')) throw new RuntimeException('Sensitive data leaked into prompt');
    $history = Ai::cleanHistory([['role' => 'system', 'content' => 'evil'], ['role' => 'assistant', 'content' => 'ok']], 'hello');
    if (count($history) !== 2 || $history[0]['role'] !== 'assistant') throw new RuntimeException('History was not filtered');
    $plan = $ai->plan($user, ['focus' => 'Выносливость']);
    if ($plan['text'] !== 'Тестовый ответ') throw new RuntimeException('Plan response failed');
    $request = json_decode(file_get_contents($base . '/request.json'), true);
    if (($request['body']['stream'] ?? true) !== false || !str_contains(json_encode($request['body'], JSON_UNESCAPED_UNICODE), 'Выносливость')) throw new RuntimeException('Plan request wrong');
    ob_start(); $ai->chat($user, ['message' => 'Привет', 'history' => [['role' => 'system', 'content' => 'evil']]]); $stream = ob_get_clean();
    if (!str_contains($stream, 'Привет') || !str_contains($stream, '"done":true')) throw new RuntimeException('Chat stream failed');
    echo "ai synthetic transport smoke: OK\n";
} finally {
    proc_terminate($process); proc_close($process);
    putenv('OPENAI_API_KEY'); putenv('OPENAI_BASE_URL'); putenv('AI_EXTERNAL_ALLOWED');
}

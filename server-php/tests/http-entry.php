<?php
declare(strict_types=1);

$base = sys_get_temp_dir() . '/daisar-php-http-' . bin2hex(random_bytes(8));
mkdir($base, 0700);
mkdir($base . '/trust', 0700);
$socket = stream_socket_server('tcp://127.0.0.1:0', $errno, $error);
if ($socket === false) throw new RuntimeException($error);
$address = stream_socket_get_name($socket, false);
fclose($socket);
$port = (int)substr(strrchr($address, ':'), 1);
$command = ['php', '-S', '127.0.0.1:' . $port, '-t', dirname(__DIR__, 2) . '/public', dirname(__DIR__) . '/router.php'];
$process = proc_open($command, [['pipe', 'r'], ['file', $base . '/server.log', 'a'], ['file', $base . '/server.log', 'a']], $pipes, null, array_merge(getenv(), ['ARLAN_DATA' => $base, 'ARLAN_SETUP_CODE' => 'synthetic-only', 'EDS_ROOTS_DIR' => $base . '/trust']));
if (!is_resource($process)) throw new RuntimeException('PHP test server did not start');
try {
    $url = 'http://127.0.0.1:' . $port;
    for ($attempt = 0; $attempt < 30; $attempt++) {
        if (@file_get_contents($url . '/api/meta') !== false) break;
        usleep(100000);
    }
    $meta = json_decode((string)file_get_contents($url . '/api/meta'), true);
    if (!is_array($meta)) throw new RuntimeException('Meta endpoint failed');
    $public = json_decode((string)file_get_contents($url . '/api/public-url'), true);
    if ($public !== ['url' => null]) throw new RuntimeException('Public URL contract failed');
    $context = stream_context_create(['http' => ['ignore_errors' => true]]);
    $eds = json_decode((string)file_get_contents($url . '/api/auth/eds/status', false, $context), true);
    if ($eds !== ['enabled' => false]) throw new RuntimeException('EDS fail-closed status failed');
    $health = json_decode((string)file_get_contents($url . '/api/auth/config', false, $context), true);
    if (($health['eds'] ?? null) !== false || ($health['setup_required'] ?? null) !== true) throw new RuntimeException('Auth config failed');
    $unknown = (string)file_get_contents($url . '/api/unknown-route', false, $context);
    if (!str_contains($unknown, 'ещё не перенесён')) throw new RuntimeException('Unsupported API was not rejected');
    $patch = stream_context_create(['http' => ['method' => 'PATCH', 'header' => 'Content-Type: application/json', 'content' => '{}', 'ignore_errors' => true]]);
    $rejected = (string)file_get_contents($url . '/api/me/visibility', false, $patch);
    if (!str_contains($http_response_header[0] ?? '', '403') || !str_contains($rejected, 'Запрос отклонён')) throw new RuntimeException('PATCH without CSRF header was not rejected');
    $headers = get_headers($url . '/api/meta');
    if (!is_array($headers) || !array_filter($headers, static fn(string $header): bool => stripos($header, 'X-Content-Type-Options: nosniff') === 0)) throw new RuntimeException('Security headers missing');
    foreach (['/vendor/mediapipe/vision_bundle.mjs' => 'javascript', '/vendor/mediapipe/wasm/vision_wasm_internal.wasm' => 'application/wasm', '/vendor/mediapipe/models/pose_landmarker_heavy.task' => 'application/octet-stream'] as $asset => $type) {
        $head = stream_context_create(['http' => ['method' => 'HEAD', 'ignore_errors' => true]]);
        file_get_contents($url . $asset, false, $head);
        $headers = implode("\n", $http_response_header ?? []);
        if (!str_contains($headers, '200') || !str_contains(strtolower($headers), strtolower($type))) throw new RuntimeException('Model asset headers wrong: ' . $asset);
    }
    echo "PHP HTTP entry smoke: OK\n";
} finally {
    proc_terminate($process);
    proc_close($process);
}

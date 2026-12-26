<?php
declare(strict_types=1);

$root = dirname(__DIR__, 2);
$routes = [];
foreach (array_merge(glob($root . '/server/routes/*.js') ?: [], [$root . '/server/phone.js']) as $file) {
    preg_match_all("/r\\('(?<method>GET|POST|PUT|PATCH|DELETE)',\\s*'(?<path>\\/api\\/[^']+)'/", (string)file_get_contents($file), $matches, PREG_SET_ORDER);
    foreach ($matches as $match) $routes[$match['method'] . ' ' . $match['path']] = [$match['method'], $match['path']];
}
$base = sys_get_temp_dir() . '/daisar-php-routes-' . bin2hex(random_bytes(8));
mkdir($base, 0700); mkdir($base . '/trust', 0700);
$socket = stream_socket_server('tcp://127.0.0.1:0', $errno, $error);
if ($socket === false) throw new RuntimeException($error);
$address = stream_socket_get_name($socket, false); fclose($socket);
$port = (int)substr(strrchr($address, ':'), 1);
$process = proc_open(['php', '-S', '127.0.0.1:' . $port, '-t', $root . '/public', dirname(__DIR__) . '/router.php'], [['pipe', 'r'], ['file', $base . '/server.log', 'a'], ['file', $base . '/server.log', 'a']], $pipes, null, array_merge(getenv(), ['ARLAN_DATA' => $base, 'ARLAN_SETUP_CODE' => 'synthetic-only', 'EDS_ROOTS_DIR' => $base . '/trust', 'OPENAI_API_KEY' => '', 'AI_EXTERNAL_ALLOWED' => '0']));
if (!is_resource($process)) throw new RuntimeException('PHP test server did not start');
try {
    $url = 'http://127.0.0.1:' . $port;
    for ($attempt = 0; $attempt < 30; $attempt++) {
        if (@file_get_contents($url . '/api/meta') !== false) break;
        usleep(100000);
    }
    $missing = [];
    foreach ($routes as [$method, $path]) {
        $concrete = preg_replace('/:\w+/', '1', $path);
        $context = stream_context_create(['http' => ['method' => $method, 'header' => "X-Requested-With: arlan\r\nContent-Type: application/json", 'content' => in_array($method, ['GET', 'DELETE'], true) ? '' : '{}', 'ignore_errors' => true, 'timeout' => 10]]);
        $body = @file_get_contents($url . $concrete, false, $context);
        $status = preg_match('/^HTTP\/\S+\s+(\d+)/', $http_response_header[0] ?? '', $match) ? (int)$match[1] : 0;
        if ($status === 503 && is_string($body) && str_contains($body, 'Маршрут ещё не перенесён')) $missing[] = "$method $path";
        elseif ($status === 0) throw new RuntimeException("No HTTP response for $method $path");
    }
    if ($missing) throw new RuntimeException("PHP routes missing:\n" . implode("\n", $missing));
    echo 'PHP route audit: ' . count($routes) . " Node routes handled\n";
} finally {
    proc_terminate($process); proc_close($process);
}

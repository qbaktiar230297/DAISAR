<?php
declare(strict_types=1);

ini_set('display_errors', '0');
ini_set('log_errors', '1');

// Первая точка входа для локальной проверки PHP-переноса.
// Не подключать к публичному домену до переноса авторизации и остальных маршрутов.
$public = dirname(__DIR__) . '/public';
$path = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH);
$path = is_string($path) ? $path : '/';

header('X-Content-Type-Options: nosniff');
header('X-Frame-Options: DENY');
header('Referrer-Policy: same-origin');
header("Content-Security-Policy: default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' wss://127.0.0.1:13579 wss://localhost:13579 http://127.0.0.1:1984; object-src 'none'; worker-src 'self'; manifest-src 'self'; base-uri 'self'; form-action 'self'");
if (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') header('Strict-Transport-Security: max-age=31536000');

function daisarDecodeJson(string $input): array
{
    if (trim($input) === '') return [];
    $value = json_decode($input, false, 32, JSON_THROW_ON_ERROR);
    if (!$value instanceof stdClass) throw new InvalidArgumentException('Некорректный запрос');
    return json_decode($input, true, 32, JSON_THROW_ON_ERROR);
}

if ($path === '/api/meta') {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'GET') {
        http_response_code(405);
        echo json_encode(['error' => 'Метод не поддерживается'], JSON_UNESCAPED_UNICODE);
        return true;
    }
    readfile(__DIR__ . '/meta.json');
    return true;
}

if ($path === '/api/legal') {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'GET') {
        http_response_code(405);
        echo json_encode(['error' => 'Метод не поддерживается'], JSON_UNESCAPED_UNICODE);
        return true;
    }
    $custom = dirname(__DIR__) . '/legal/privacy.txt';
    $text = is_file($custom) ? file_get_contents($custom) : file_get_contents(__DIR__ . '/legal-default.txt');
    echo json_encode(['privacy' => $text, 'org' => getenv('ORG_NAME') ?: '', 'contact' => getenv('CONTACT_EMAIL') ?: ''], JSON_UNESCAPED_UNICODE);
    return true;
}

if ($path === '/api/public-url') {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'GET') {
        http_response_code(405);
        echo json_encode(['error' => 'Метод не поддерживается'], JSON_UNESCAPED_UNICODE);
    } else {
        // На постоянном PHP-хостинге временного локального туннеля нет.
        echo json_encode(['url' => null]);
    }
    return true;
}

if ($path === '/api/auth/eds/status') {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    require_once __DIR__ . '/Eds.php';
    echo json_encode(['enabled' => Eds::enabled()]);
    return true;
}

if ($path === '/api/auth/eds/challenge' || $path === '/api/auth/eds/login') {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    try {
        if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') throw new DomainException('Метод не поддерживается', 405);
        if (($_SERVER['HTTP_X_REQUESTED_WITH'] ?? '') !== 'arlan') throw new DomainException('Запрос отклонён', 403);
        require_once __DIR__ . '/Auth.php';
        $dataDir = getenv('ARLAN_DATA') ?: dirname(__DIR__) . '/data';
        if (!Eds::enabled()) throw new DomainException('Вход через ЭЦП не настроен на сервере', 503);
        Eds::rateLimit($dataDir, $path === '/api/auth/eds/challenge' ? 'challenge' : 'login', $_SERVER['REMOTE_ADDR'] ?? '', $path === '/api/auth/eds/challenge' ? 30 : 15);
        if ($path === '/api/auth/eds/challenge') $result = Eds::challenge($dataDir);
        else {
            $input = file_get_contents('php://input', false, null, 0, 1000001);
            if ($input === false || strlen($input) > 1000000) throw new DomainException('Запрос слишком большой', 413);
            $body = daisarDecodeJson($input);
            $bytes = Eds::takeChallenge($dataDir, $body['id'] ?? null);
            if ($bytes === null) throw new DomainException('Запрос устарел. Повторите вход через ЭЦП.', 400);
            $who = Eds::verify((string)($body['signature'] ?? ''), $bytes);
            $result = (new Auth(new Database($dataDir . '/arlan.db')))->loginEds($who, $body, $dataDir);
        }
        echo json_encode($result, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
    } catch (JsonException | InvalidArgumentException $error) {
        http_response_code(400);
        echo json_encode(['error' => 'Некорректный запрос'], JSON_UNESCAPED_UNICODE);
    } catch (DomainException $error) {
        http_response_code($error->getCode() ?: 400);
        echo json_encode(['error' => $error->getMessage()], JSON_UNESCAPED_UNICODE);
    } catch (Throwable $error) {
        error_log('[DAISAR PHP] ' . $error->getMessage());
        http_response_code(503);
        echo json_encode(['error' => 'Сервис временно недоступен'], JSON_UNESCAPED_UNICODE);
    }
    return true;
}

$authRoutes = [
    'GET /api/auth/me',
    'POST /api/auth/login',
    'POST /api/auth/2fa',
    'GET /api/me/2fa',
    'POST /api/me/2fa/setup',
    'POST /api/me/2fa/enable',
    'POST /api/me/2fa/disable',
    'POST /api/auth/logout',
    'POST /api/setup',
    'POST /api/auth/register',
    'POST /api/auth/forgot',
    'POST /api/auth/reset',
    'GET /api/auth/config',
    'GET /api/departments',
    'GET /api/me/sessions',
    'GET /api/me/export',
    'POST /api/me/sessions/revoke',
    'POST /api/me/sessions/revoke-others',
    'POST /api/auth/password',
    'POST /api/me/email/send',
    'POST /api/me/email/confirm',
    'POST /api/auth/delete',
    'PATCH /api/me/visibility',
    'PATCH /api/me/onboarding',
    'PATCH /api/me',
    'POST /api/me/role',
];
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
if (in_array($method . ' ' . $path, $authRoutes, true)) {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    try {
        if ($method !== 'GET' && ($_SERVER['HTTP_X_REQUESTED_WITH'] ?? '') !== 'arlan') {
            throw new DomainException('Запрос отклонён', 403);
        }
        $dataDir = getenv('ARLAN_DATA') ?: dirname(__DIR__) . '/data';
        require_once __DIR__ . '/Auth.php';
        $database = new Database($dataDir . '/arlan.db');
        $auth = new Auth($database);
        if ($path === '/api/auth/me') {
            $user = $auth->currentUser();
            $result = ['user' => $user === null ? null : $auth->userView($user)];
        } elseif ($path === '/api/auth/config') {
            $result = $auth->config($dataDir);
        } elseif ($path === '/api/departments') {
            $result = $auth->departments();
        } elseif ($path === '/api/auth/logout') {
            $result = $auth->logout();
        } elseif ($path === '/api/me/2fa') {
            $user = $auth->currentUser();
            if ($user === null) throw new DomainException('Требуется вход в систему', 401);
            $result = $auth->twoFactor()->status($user);
        } elseif ($path === '/api/me/sessions' || $path === '/api/me/sessions/revoke-others') {
            $user = $auth->currentUser();
            if ($user === null) throw new DomainException('Требуется вход в систему', 401);
            $result = $path === '/api/me/sessions' ? $auth->sessions($user) : $auth->revokeOthers($user);
        } elseif ($path === '/api/me/export') {
            $user = $auth->currentUser();
            if ($user === null) throw new DomainException('Требуется вход в систему', 401);
            require_once __DIR__ . '/Profile.php';
            header('Content-Disposition: attachment; filename="daisar-' . preg_replace('/[^a-zA-Z0-9_-]/', '-', $user['login']) . '-' . gmdate('Y-m-d') . '.json"');
            $result = (new Profile($database, $auth))->export($user);
        } else {
            $input = file_get_contents('php://input', false, null, 0, 1000001);
            if ($input === false || strlen($input) > 1000000) {
                throw new DomainException('Запрос слишком большой', 413);
            }
            $body = daisarDecodeJson($input);
            if (!is_array($body)) {
                throw new InvalidArgumentException('Некорректный запрос');
            }
            $result = match ($path) {
                '/api/setup' => $auth->setup($body, $dataDir),
                '/api/auth/register' => $auth->register($body),
                '/api/auth/2fa' => $auth->loginSecond($body),
                '/api/me/2fa/setup', '/api/me/2fa/enable', '/api/me/2fa/disable' => $auth->twoFactorAction($auth->currentUser() ?? throw new DomainException('Требуется вход в систему', 401), basename($path), $body),
                '/api/auth/forgot' => $auth->forgot($body),
                '/api/auth/reset' => $auth->reset($body),
                '/api/me/email/send', '/api/me/email/confirm' => (function () use ($path, $auth, $body): array {
                    $user = $auth->currentUser();
                    if ($user === null) throw new DomainException('Требуется вход в систему', 401);
                    return $path === '/api/me/email/send' ? $auth->sendEmailCode($user) : $auth->confirmEmailCode($user, $body);
                })(),
                '/api/auth/password', '/api/auth/delete', '/api/me/sessions/revoke' => (function () use ($path, $auth, $body, $dataDir): array {
                    $user = $auth->currentUser();
                    if ($user === null) throw new DomainException('Требуется вход в систему', 401);
                    return match ($path) {
                        '/api/auth/password' => $auth->changePassword($user, $body),
                        '/api/auth/delete' => $auth->deleteAccount($user, $body, $dataDir),
                        default => $auth->revokeSession($user, $body),
                    };
                })(),
                '/api/me', '/api/me/visibility', '/api/me/onboarding', '/api/me/role' => (function () use ($path, $auth, $body, $database): array {
                    $user = $auth->currentUser();
                    if ($user === null) {
                        throw new DomainException('Требуется вход в систему', 401);
                    }
                    require_once __DIR__ . '/Profile.php';
                    $profile = new Profile($database, $auth);
                    return match ($path) {
                        '/api/me' => $profile->update($user, $body),
                        '/api/me/visibility' => $profile->visibility($user, $body),
                        '/api/me/role' => $profile->role($user, $body),
                        default => $profile->onboarding($user, $body),
                    };
                })(),
                default => $auth->login($body),
            };
        }
        echo json_encode($result, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
    } catch (JsonException | InvalidArgumentException $error) {
        http_response_code(400);
        echo json_encode(['error' => 'Некорректный запрос'], JSON_UNESCAPED_UNICODE);
    } catch (DomainException $error) {
        http_response_code($error->getCode() ?: 400);
        echo json_encode(['error' => $error->getMessage()], JSON_UNESCAPED_UNICODE);
    } catch (Throwable $error) {
        error_log('[DAISAR PHP] ' . $error->getMessage());
        http_response_code(503);
        echo json_encode(['error' => 'Сервис временно недоступен'], JSON_UNESCAPED_UNICODE);
    }
    return true;
}

if (in_array($path, ['/api/faq', '/api/npa', '/api/quiz', '/api/courses', '/api/extra-skills'], true) || preg_match('#^/api/(quiz|courses|extra-skills)/([^/]+)(?:/(lesson|start))?/?$#', $path)) {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    try {
        if (!in_array($method, ['GET', 'POST', 'PATCH', 'DELETE'], true)) {
            throw new DomainException('Метод не поддерживается', 405);
        }
        if ($method !== 'GET' && ($_SERVER['HTTP_X_REQUESTED_WITH'] ?? '') !== 'arlan') {
            throw new DomainException('Запрос отклонён', 403);
        }
        require_once __DIR__ . '/Auth.php';
        require_once __DIR__ . '/Training.php';
        $dataDir = getenv('ARLAN_DATA') ?: dirname(__DIR__) . '/data';
        $database = new Database($dataDir . '/arlan.db');
        $user = (new Auth($database))->currentUser();
        if ($user === null) {
            throw new DomainException('Требуется вход в систему', 401);
        }
        $training = new Training($database);
        if ($path === '/api/faq' && $method === 'GET') {
            $result = $training->faq();
        } elseif ($path === '/api/npa' && $method === 'GET') {
            $result = $training->npa((int)$user['id'], (string)($_GET['q'] ?? ''));
        } elseif ($path === '/api/quiz' && $method === 'GET') {
            $result = $training->quizList((int)$user['id']);
        } elseif ($path === '/api/courses' && $method === 'GET') {
            $result = $training->courses((int)$user['id']);
        } elseif ($path === '/api/extra-skills') {
            if ($method === 'GET') {
                $result = $training->extraSkills((int)$user['id']);
            } elseif ($method === 'POST') {
                $input = file_get_contents('php://input', false, null, 0, 1000001);
                if ($input === false || strlen($input) > 1000000) {
                    throw new DomainException('Запрос слишком большой', 413);
                }
                $body = daisarDecodeJson($input);
                if (!is_array($body)) {
                    throw new InvalidArgumentException('Некорректный запрос');
                }
                $result = $training->addExtraSkill((int)$user['id'], $body);
            } else {
                throw new DomainException('Метод не поддерживается', 405);
            }
        } elseif (preg_match('#^/api/extra-skills/(\d+)/?$#', $path, $match)) {
            $id = (int)$match[1];
            if ($method === 'DELETE') {
                $result = $training->deleteExtraSkill((int)$user['id'], $id);
            } elseif ($method === 'PATCH') {
                $input = file_get_contents('php://input', false, null, 0, 1000001);
                if ($input === false || strlen($input) > 1000000) {
                    throw new DomainException('Запрос слишком большой', 413);
                }
                $body = daisarDecodeJson($input);
                if (!is_array($body)) {
                    throw new InvalidArgumentException('Некорректный запрос');
                }
                $result = $training->updateExtraSkill((int)$user['id'], $id, $body);
            } else {
                throw new DomainException('Метод не поддерживается', 405);
            }
        } elseif (preg_match('#^/api/quiz/([^/]+)/?$#', $path, $match)) {
            $subject = rawurldecode($match[1]);
            $input = $method === 'POST' ? file_get_contents('php://input', false, null, 0, 1000001) : '';
            if ($input === false || strlen($input) > 1000000) {
                throw new DomainException('Запрос слишком большой', 413);
            }
            $body = $method === 'POST' ? daisarDecodeJson($input) : [];
            if (!is_array($body)) {
                throw new InvalidArgumentException('Некорректный запрос');
            }
            $result = $method === 'POST' ? $training->submitQuiz((int)$user['id'], $subject, $body) : (empty($_GET['practice']) ? $training->quizQuestions($subject) : $training->quizPractice($subject));
        } elseif (preg_match('#^/api/courses/([^/]+)(?:/(lesson|start))?/?$#', $path, $match)) {
            $id = rawurldecode($match[1]);
            $action = $match[2] ?? '';
            if ($method === 'GET' && $action === '') {
                $result = $training->course((int)$user['id'], $id);
            } elseif ($method === 'POST' && $action === 'start') {
                $result = $training->startCourse((int)$user['id'], $id);
            } elseif ($method === 'POST' && $action === 'lesson') {
                $input = file_get_contents('php://input', false, null, 0, 1000001);
                if ($input === false || strlen($input) > 1000000) {
                    throw new DomainException('Запрос слишком большой', 413);
                }
                $body = daisarDecodeJson($input);
                if (!is_array($body)) {
                    throw new InvalidArgumentException('Некорректный запрос');
                }
                $result = $training->lesson((int)$user['id'], $id, $body);
            } else {
                throw new DomainException('Метод не поддерживается', 405);
            }
        } else {
            throw new DomainException('Метод не поддерживается', 405);
        }
        echo json_encode($result, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
    } catch (JsonException | InvalidArgumentException $error) {
        http_response_code(400);
        echo json_encode(['error' => 'Некорректный запрос'], JSON_UNESCAPED_UNICODE);
    } catch (DomainException $error) {
        http_response_code($error->getCode() ?: 400);
        echo json_encode(['error' => $error->getMessage()], JSON_UNESCAPED_UNICODE);
    } catch (Throwable $error) {
        error_log('[DAISAR PHP] ' . $error->getMessage());
        http_response_code(503);
        echo json_encode(['error' => 'Сервис временно недоступен'], JSON_UNESCAPED_UNICODE);
    }
    return true;
}

if (in_array($path, ['/api/workouts', '/api/workouts/keyed'], true) || preg_match('#^/api/workouts/\d+$#', $path)) {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    try {
        if ($method !== 'GET' && ($_SERVER['HTTP_X_REQUESTED_WITH'] ?? '') !== 'arlan') throw new DomainException('Запрос отклонён', 403);
        require_once __DIR__ . '/Auth.php';
        require_once __DIR__ . '/Fitness.php';
        $dataDir = getenv('ARLAN_DATA') ?: dirname(__DIR__) . '/data';
        $database = new Database($dataDir . '/arlan.db');
        $user = (new Auth($database))->currentUser();
        if ($user === null) throw new DomainException('Требуется вход в систему', 401);
        $fitness = new Fitness($database);
        $versioned = $path === '/api/workouts/keyed';
        if ($method === 'GET' && ($path === '/api/workouts' || $versioned)) {
            $result = $fitness->history($user, $versioned, $_GET['limit'] ?? 300);
        } elseif ($method === 'POST' && ($path === '/api/workouts' || $versioned)) {
            $input = file_get_contents('php://input', false, null, 0, 1000001);
            if ($input === false || strlen($input) > 1000000) throw new DomainException('Запрос слишком большой', 413);
            $body = daisarDecodeJson($input);
            if (!is_array($body)) throw new InvalidArgumentException('Некорректный запрос');
            $result = $fitness->save($user, $body, $versioned);
        } elseif ($method === 'DELETE' && preg_match('#^/api/workouts/(\d+)$#', $path, $match)) {
            $result = $fitness->delete($user, (int)$match[1]);
        } else {
            throw new DomainException('Метод не поддерживается', 405);
        }
        echo json_encode($result, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
    } catch (JsonException | InvalidArgumentException $error) {
        http_response_code(400);
        echo json_encode(['error' => 'Некорректный запрос'], JSON_UNESCAPED_UNICODE);
    } catch (DomainException $error) {
        http_response_code($error->getCode() ?: 400);
        echo json_encode(['error' => $error->getMessage()], JSON_UNESCAPED_UNICODE);
    } catch (Throwable $error) {
        error_log('[DAISAR PHP] ' . $error->getMessage());
        http_response_code(503);
        echo json_encode(['error' => 'Сервис временно недоступен'], JSON_UNESCAPED_UNICODE);
    }
    return true;
}

if (in_array($path, ['/api/notes', '/api/plan', '/api/counters', '/api/notifications', '/api/notifications/read', '/api/notifications/clear', '/api/bookmarks', '/api/requests'], true)
    || preg_match('#^/api/(notes|plan|requests)/\d+$#', $path)) {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    try {
        if ($method !== 'GET' && ($_SERVER['HTTP_X_REQUESTED_WITH'] ?? '') !== 'arlan') throw new DomainException('Запрос отклонён', 403);
        require_once __DIR__ . '/Auth.php';
        require_once __DIR__ . '/WorkBasics.php';
        $dataDir = getenv('ARLAN_DATA') ?: dirname(__DIR__) . '/data';
        $database = new Database($dataDir . '/arlan.db');
        $user = (new Auth($database))->currentUser();
        if ($user === null) throw new DomainException('Требуется вход в систему', 401);
        $body = [];
        if ($method !== 'GET' && $method !== 'DELETE') {
            $input = file_get_contents('php://input', false, null, 0, 1000001);
            if ($input === false || strlen($input) > 1000000) throw new DomainException('Запрос слишком большой', 413);
            $body = daisarDecodeJson($input);
            if (!is_array($body)) throw new InvalidArgumentException('Некорректный запрос');
        }
        echo json_encode((new WorkBasics($database))->handle($method, $path, $user, $body), JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
    } catch (JsonException | InvalidArgumentException $error) {
        http_response_code(400);
        echo json_encode(['error' => 'Некорректный запрос'], JSON_UNESCAPED_UNICODE);
    } catch (DomainException $error) {
        http_response_code($error->getCode() ?: 400);
        echo json_encode(['error' => $error->getMessage()], JSON_UNESCAPED_UNICODE);
    } catch (Throwable $error) {
        error_log('[DAISAR PHP] ' . $error->getMessage());
        http_response_code(503);
        echo json_encode(['error' => 'Сервис временно недоступен'], JSON_UNESCAPED_UNICODE);
    }
    return true;
}

if ($path === '/api/announcements' || preg_match('#^/api/announcements/\d+$#', $path)) {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    try {
        if ($method !== 'GET' && ($_SERVER['HTTP_X_REQUESTED_WITH'] ?? '') !== 'arlan') throw new DomainException('Запрос отклонён', 403);
        require_once __DIR__ . '/Auth.php';
        require_once __DIR__ . '/News.php';
        $dataDir = getenv('ARLAN_DATA') ?: dirname(__DIR__) . '/data';
        $database = new Database($dataDir . '/arlan.db');
        $user = (new Auth($database))->currentUser();
        if ($user === null) throw new DomainException('Требуется вход в систему', 401);
        $news = new News($database);
        if ($method === 'GET' && $path === '/api/announcements') {
            $result = $news->list($user, $_GET['limit'] ?? 30);
        } elseif ($method === 'POST' && $path === '/api/announcements') {
            $input = file_get_contents('php://input', false, null, 0, 1000001);
            if ($input === false || strlen($input) > 1000000) throw new DomainException('Запрос слишком большой', 413);
            $body = daisarDecodeJson($input);
            if (!is_array($body)) throw new InvalidArgumentException('Некорректный запрос');
            $result = $news->create($user, $body);
        } elseif ($method === 'DELETE' && preg_match('#^/api/announcements/(\d+)$#', $path, $match)) {
            $result = $news->delete($user, (int)$match[1]);
        } else {
            throw new DomainException('Метод не поддерживается', 405);
        }
        echo json_encode($result, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
    } catch (JsonException | InvalidArgumentException $error) {
        http_response_code(400);
        echo json_encode(['error' => 'Некорректный запрос'], JSON_UNESCAPED_UNICODE);
    } catch (DomainException $error) {
        http_response_code($error->getCode() ?: 400);
        echo json_encode(['error' => $error->getMessage()], JSON_UNESCAPED_UNICODE);
    } catch (Throwable $error) {
        error_log('[DAISAR PHP] ' . $error->getMessage());
        http_response_code(503);
        echo json_encode(['error' => 'Сервис временно недоступен'], JSON_UNESCAPED_UNICODE);
    }
    return true;
}

if ($path === '/api/users' || $path === '/api/search' || preg_match('#^/api/users/\d+$#', $path)) {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    try {
        if ($method !== 'GET') throw new DomainException('Метод не поддерживается', 405);
        require_once __DIR__ . '/Auth.php';
        require_once __DIR__ . '/Directory.php';
        $dataDir = getenv('ARLAN_DATA') ?: dirname(__DIR__) . '/data';
        $database = new Database($dataDir . '/arlan.db');
        $user = (new Auth($database))->currentUser();
        if ($user === null) throw new DomainException('Требуется вход в систему', 401);
        $directory = new UserDirectory($database);
        if ($path === '/api/users') $result = $directory->users($user, (string)($_GET['q'] ?? ''), (string)($_GET['role'] ?? ''));
        elseif ($path === '/api/search') $result = $directory->search($user, (string)($_GET['q'] ?? ''));
        else {
            require_once __DIR__ . '/ProfileView.php';
            $result = (new ProfileView($database, $dataDir))->get($user, (int)basename($path), ($_GET['public'] ?? '') === '1');
        }
        echo json_encode($result, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
    } catch (DomainException $error) {
        http_response_code($error->getCode() ?: 400);
        echo json_encode(['error' => $error->getMessage()], JSON_UNESCAPED_UNICODE);
    } catch (Throwable $error) {
        error_log('[DAISAR PHP] ' . $error->getMessage());
        http_response_code(503);
        echo json_encode(['error' => 'Сервис временно недоступен'], JSON_UNESCAPED_UNICODE);
    }
    return true;
}

if (in_array($path, ['/api/skills', '/api/readiness', '/api/results'], true) || preg_match('#^/api/results/\d+$#', $path)) {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    try {
        if ($method !== 'GET' && ($_SERVER['HTTP_X_REQUESTED_WITH'] ?? '') !== 'arlan') throw new DomainException('Запрос отклонён', 403);
        require_once __DIR__ . '/Auth.php';
        require_once __DIR__ . '/Skills.php';
        $dataDir = getenv('ARLAN_DATA') ?: dirname(__DIR__) . '/data';
        $database = new Database($dataDir . '/arlan.db');
        $user = (new Auth($database))->currentUser();
        if ($user === null) throw new DomainException('Требуется вход в систему', 401);
        $skills = new Skills($database);
        if ($path === '/api/skills' && $method === 'GET') $result = $skills->getSkills($user, $_GET['user'] ?? null);
        elseif ($path === '/api/readiness' && $method === 'GET') $result = $skills->readiness($user);
        elseif ($path === '/api/results' && $method === 'GET') $result = $skills->results($user, (string)($_GET['exercise'] ?? ''));
        elseif ($path === '/api/results' && $method === 'POST') {
            $input = file_get_contents('php://input', false, null, 0, 1000001);
            if ($input === false || strlen($input) > 1000000) throw new DomainException('Запрос слишком большой', 413);
            $body = daisarDecodeJson($input);
            if (!is_array($body)) throw new InvalidArgumentException('Некорректный запрос');
            $result = $skills->saveResult($user, $body);
        } elseif ($method === 'DELETE' && preg_match('#^/api/results/(\d+)$#', $path, $match)) $result = $skills->deleteResult($user, (int)$match[1]);
        else throw new DomainException('Метод не поддерживается', 405);
        echo json_encode($result, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
    } catch (JsonException | InvalidArgumentException $error) {
        http_response_code(400);
        echo json_encode(['error' => 'Некорректный запрос'], JSON_UNESCAPED_UNICODE);
    } catch (DomainException $error) {
        http_response_code($error->getCode() ?: 400);
        echo json_encode(['error' => $error->getMessage()], JSON_UNESCAPED_UNICODE);
    } catch (Throwable $error) {
        error_log('[DAISAR PHP] ' . $error->getMessage());
        http_response_code(503);
        echo json_encode(['error' => 'Сервис временно недоступен'], JSON_UNESCAPED_UNICODE);
    }
    return true;
}

if (in_array($path, ['/api/messages', '/api/messages/threads'], true) || preg_match('#^/api/messages/with/\d+$#', $path)) {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    try {
        if ($method !== 'GET' && ($_SERVER['HTTP_X_REQUESTED_WITH'] ?? '') !== 'arlan') throw new DomainException('Запрос отклонён', 403);
        require_once __DIR__ . '/Auth.php';
        require_once __DIR__ . '/Messages.php';
        $dataDir = getenv('ARLAN_DATA') ?: dirname(__DIR__) . '/data';
        $database = new Database($dataDir . '/arlan.db');
        $user = (new Auth($database))->currentUser();
        if ($user === null) throw new DomainException('Требуется вход в систему', 401);
        $messages = new Messages($database);
        if ($path === '/api/messages/threads' && $method === 'GET') $result = $messages->threads($user);
        elseif ($method === 'GET' && preg_match('#^/api/messages/with/(\d+)$#', $path, $match)) $result = $messages->with($user, (int)$match[1], $_GET['after'] ?? 0);
        elseif ($path === '/api/messages' && $method === 'POST') {
            $input = file_get_contents('php://input', false, null, 0, 1000001);
            if ($input === false || strlen($input) > 1000000) throw new DomainException('Запрос слишком большой', 413);
            $body = daisarDecodeJson($input);
            if (!is_array($body)) throw new InvalidArgumentException('Некорректный запрос');
            $result = $messages->send($user, $body);
        } else throw new DomainException('Метод не поддерживается', 405);
        echo json_encode($result, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
    } catch (JsonException | InvalidArgumentException $error) {
        http_response_code(400);
        echo json_encode(['error' => 'Некорректный запрос'], JSON_UNESCAPED_UNICODE);
    } catch (DomainException $error) {
        http_response_code($error->getCode() ?: 400);
        echo json_encode(['error' => $error->getMessage()], JSON_UNESCAPED_UNICODE);
    } catch (Throwable $error) {
        error_log('[DAISAR PHP] ' . $error->getMessage());
        http_response_code(503);
        echo json_encode(['error' => 'Сервис временно недоступен'], JSON_UNESCAPED_UNICODE);
    }
    return true;
}

if ($path === '/api/tasks' || $path === '/api/calendar' || preg_match('#^/api/tasks/\d+$#', $path)) {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    try {
        if ($method !== 'GET' && ($_SERVER['HTTP_X_REQUESTED_WITH'] ?? '') !== 'arlan') throw new DomainException('Запрос отклонён', 403);
        require_once __DIR__ . '/Auth.php';
        require_once __DIR__ . '/Tasks.php';
        $dataDir = getenv('ARLAN_DATA') ?: dirname(__DIR__) . '/data';
        $database = new Database($dataDir . '/arlan.db');
        $user = (new Auth($database))->currentUser();
        if ($user === null) throw new DomainException('Требуется вход в систему', 401);
        $tasks = new Tasks($database);
        if ($path === '/api/tasks' && $method === 'GET') $result = $tasks->list($user);
        elseif ($path === '/api/calendar' && $method === 'GET') $result = $tasks->calendar($user, (string)($_GET['month'] ?? ''));
        elseif ($method === 'DELETE' && preg_match('#^/api/tasks/(\d+)$#', $path, $match)) $result = $tasks->delete($user, (int)$match[1]);
        elseif (in_array($method, ['POST', 'PATCH'], true)) {
            $input = file_get_contents('php://input', false, null, 0, 1000001);
            if ($input === false || strlen($input) > 1000000) throw new DomainException('Запрос слишком большой', 413);
            $body = daisarDecodeJson($input);
            if (!is_array($body)) throw new InvalidArgumentException('Некорректный запрос');
            if ($method === 'POST' && $path === '/api/tasks') $result = $tasks->create($user, $body);
            elseif ($method === 'PATCH' && preg_match('#^/api/tasks/(\d+)$#', $path, $match)) $result = $tasks->update($user, (int)$match[1], $body);
            else throw new DomainException('Метод не поддерживается', 405);
        } else throw new DomainException('Метод не поддерживается', 405);
        echo json_encode($result, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
    } catch (JsonException | InvalidArgumentException $error) {
        http_response_code(400);
        echo json_encode(['error' => 'Некорректный запрос'], JSON_UNESCAPED_UNICODE);
    } catch (DomainException $error) {
        http_response_code($error->getCode() ?: 400);
        echo json_encode(['error' => $error->getMessage()], JSON_UNESCAPED_UNICODE);
    } catch (Throwable $error) {
        error_log('[DAISAR PHP] ' . $error->getMessage());
        http_response_code(503);
        echo json_encode(['error' => 'Сервис временно недоступен'], JSON_UNESCAPED_UNICODE);
    }
    return true;
}

if ($path === '/api/files' || preg_match('#^/(api/)?files/\d+$#', $path)) {
    header('Cache-Control: no-store');
    try {
        require_once __DIR__ . '/Auth.php';
        require_once __DIR__ . '/Files.php';
        $dataDir = getenv('ARLAN_DATA') ?: dirname(__DIR__) . '/data';
        $database = new Database($dataDir . '/arlan.db');
        $user = (new Auth($database))->currentUser();
        $files = new Files($database, $dataDir);
        if ($method === 'GET' && preg_match('#^/files/(\d+)$#', $path, $match)) {
            $files->serve($user, (int)$match[1], array_key_exists('download', $_GET));
            return true;
        }
        header('Content-Type: application/json; charset=utf-8');
        if ($method !== 'GET' && ($_SERVER['HTTP_X_REQUESTED_WITH'] ?? '') !== 'arlan') throw new DomainException('Запрос отклонён', 403);
        if ($user === null) throw new DomainException('Требуется вход в систему', 401);
        if ($path === '/api/files' && $method === 'POST') {
            $body = file_get_contents('php://input', false, null, 0, 12 * 1024 * 1024 + 1);
            if ($body === false || strlen($body) > 12 * 1024 * 1024) throw new DomainException('Файл или запрос слишком большой', 413);
            $result = $files->upload($user, (string)($_GET['kind'] ?? ''), (string)($_GET['name'] ?? ''), $body);
        } elseif ($method === 'DELETE' && preg_match('#^/api/files/(\d+)$#', $path, $match)) $result = $files->delete($user, (int)$match[1]);
        else throw new DomainException('Метод не поддерживается', 405);
        echo json_encode($result, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
    } catch (DomainException $error) {
        http_response_code($error->getCode() ?: 400);
        echo json_encode(['error' => $error->getMessage()], JSON_UNESCAPED_UNICODE);
    } catch (Throwable $error) {
        error_log('[DAISAR PHP] ' . $error->getMessage());
        http_response_code(503);
        echo json_encode(['error' => 'Сервис временно недоступен'], JSON_UNESCAPED_UNICODE);
    }
    return true;
}

if (in_array($path, ['/api/me/avatar', '/api/awards', '/api/documents'], true) || preg_match('#^/api/(awards|documents)/\d+$#', $path)) {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    try {
        if ($method !== 'GET' && ($_SERVER['HTTP_X_REQUESTED_WITH'] ?? '') !== 'arlan') throw new DomainException('Запрос отклонён', 403);
        require_once __DIR__ . '/Auth.php';
        require_once __DIR__ . '/Records.php';
        $dataDir = getenv('ARLAN_DATA') ?: dirname(__DIR__) . '/data';
        $database = new Database($dataDir . '/arlan.db');
        $user = (new Auth($database))->currentUser();
        if ($user === null) throw new DomainException('Требуется вход в систему', 401);
        $records = new Records($database, $dataDir);
        $body = [];
        if ($method === 'POST' || $method === 'PATCH') {
            $input = file_get_contents('php://input', false, null, 0, 1000001);
            if ($input === false || strlen($input) > 1000000) throw new DomainException('Запрос слишком большой', 413);
            $body = daisarDecodeJson($input);
        }
        if ($path === '/api/me/avatar' && $method === 'POST') $result = $records->avatar($user, $body);
        elseif ($path === '/api/awards' && $method === 'GET') $result = $records->awards($user, $_GET['user'] ?? null, $_GET['type'] ?? null);
        elseif ($path === '/api/awards' && $method === 'POST') $result = $records->addAward($user, $body);
        elseif ($path === '/api/documents' && $method === 'GET') $result = $records->documents($user, $_GET['user'] ?? null);
        elseif ($path === '/api/documents' && $method === 'POST') $result = $records->addDocument($user, $body);
        elseif (preg_match('#^/api/awards/(\d+)$#', $path, $match)) {
            $result = match ($method) {
                'PATCH' => $records->updateAward($user, (int)$match[1], $body),
                'DELETE' => $records->deleteAward($user, (int)$match[1]),
                default => throw new DomainException('Метод не поддерживается', 405),
            };
        } elseif (preg_match('#^/api/documents/(\d+)$#', $path, $match)) {
            $result = match ($method) {
                'PATCH' => $records->shareDocument($user, (int)$match[1], $body),
                'DELETE' => $records->deleteDocument($user, (int)$match[1]),
                default => throw new DomainException('Метод не поддерживается', 405),
            };
        } else throw new DomainException('Метод не поддерживается', 405);
        echo json_encode($result, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
    } catch (JsonException | InvalidArgumentException $error) {
        http_response_code(400);
        echo json_encode(['error' => 'Некорректный запрос'], JSON_UNESCAPED_UNICODE);
    } catch (DomainException $error) {
        http_response_code($error->getCode() ?: 400);
        echo json_encode(['error' => $error->getMessage()], JSON_UNESCAPED_UNICODE);
    } catch (Throwable $error) {
        error_log('[DAISAR PHP] ' . $error->getMessage());
        http_response_code(503);
        echo json_encode(['error' => 'Сервис временно недоступен'], JSON_UNESCAPED_UNICODE);
    }
    return true;
}

if (in_array($path, ['/api/posts', '/api/events', '/api/info'], true) || preg_match('#^/api/(posts|events)/\d+(?:/(like|comments|signup)(?:/\d+)?)?$#', $path)) {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    try {
        if ($method !== 'GET' && ($_SERVER['HTTP_X_REQUESTED_WITH'] ?? '') !== 'arlan') throw new DomainException('Запрос отклонён', 403);
        require_once __DIR__ . '/Auth.php';
        require_once __DIR__ . '/Social.php';
        $dataDir = getenv('ARLAN_DATA') ?: dirname(__DIR__) . '/data';
        $database = new Database($dataDir . '/arlan.db');
        $user = (new Auth($database))->currentUser();
        if ($user === null) throw new DomainException('Требуется вход в систему', 401);
        $social = new Social($database);
        $body = [];
        if ($method === 'POST') {
            $input = file_get_contents('php://input', false, null, 0, 1000001);
            if ($input === false || strlen($input) > 1000000) throw new DomainException('Запрос слишком большой', 413);
            $body = daisarDecodeJson($input);
        }
        if ($path === '/api/posts' && $method === 'GET') $result = $social->posts($user);
        elseif ($path === '/api/posts' && $method === 'POST') $result = $social->createPost($user, $body);
        elseif ($path === '/api/events' && $method === 'GET') $result = $social->events($user);
        elseif ($path === '/api/events' && $method === 'POST') $result = $social->createEvent($user, $body);
        elseif ($path === '/api/info' && $method === 'GET') $result = $social->info();
        elseif ($method === 'DELETE' && preg_match('#^/api/posts/(\d+)$#', $path, $match)) $result = $social->deletePost($user, (int)$match[1]);
        elseif ($method === 'POST' && preg_match('#^/api/posts/(\d+)/like$#', $path, $match)) $result = $social->like($user, (int)$match[1]);
        elseif ($method === 'GET' && preg_match('#^/api/posts/(\d+)/comments$#', $path, $match)) $result = $social->comments($user, (int)$match[1]);
        elseif ($method === 'POST' && preg_match('#^/api/posts/(\d+)/comments$#', $path, $match)) $result = $social->addComment($user, (int)$match[1], $body);
        elseif ($method === 'DELETE' && preg_match('#^/api/posts/(\d+)/comments/(\d+)$#', $path, $match)) $result = $social->deleteComment($user, (int)$match[1], (int)$match[2]);
        elseif ($method === 'POST' && preg_match('#^/api/events/(\d+)/signup$#', $path, $match)) $result = $social->signup($user, (int)$match[1]);
        elseif ($method === 'DELETE' && preg_match('#^/api/events/(\d+)$#', $path, $match)) $result = $social->deleteEvent($user, (int)$match[1]);
        else throw new DomainException('Метод не поддерживается', 405);
        echo json_encode($result, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
    } catch (JsonException | InvalidArgumentException $error) {
        http_response_code(400);
        echo json_encode(['error' => 'Некорректный запрос'], JSON_UNESCAPED_UNICODE);
    } catch (DomainException $error) {
        http_response_code($error->getCode() ?: 400);
        echo json_encode(['error' => $error->getMessage()], JSON_UNESCAPED_UNICODE);
    } catch (Throwable $error) {
        error_log('[DAISAR PHP] ' . $error->getMessage());
        http_response_code(503);
        echo json_encode(['error' => 'Сервис временно недоступен'], JSON_UNESCAPED_UNICODE);
    }
    return true;
}

if (str_starts_with($path, '/api/vacancies')) {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    try {
        if ($method !== 'GET' && ($_SERVER['HTTP_X_REQUESTED_WITH'] ?? '') !== 'arlan') throw new DomainException('Запрос отклонён', 403);
        require_once __DIR__ . '/Auth.php';
        require_once __DIR__ . '/Vacancies.php';
        $dataDir = getenv('ARLAN_DATA') ?: dirname(__DIR__) . '/data';
        $database = new Database($dataDir . '/arlan.db');
        $user = (new Auth($database))->currentUser();
        $vacancies = new Vacancies($database);
        $body = [];
        if ($method === 'POST' || $method === 'PATCH') {
            $input = file_get_contents('php://input', false, null, 0, 1000001);
            if ($input === false || strlen($input) > 1000000) throw new DomainException('Запрос слишком большой', 413);
            $body = daisarDecodeJson($input);
        }
        if ($path === '/api/vacancies' && $method === 'GET') $result = $vacancies->list($user, $_GET);
        elseif (preg_match('#^/api/vacancies/(\d+)$#', $path, $match) && $method === 'GET') $result = $vacancies->detail($user, (int)$match[1]);
        else {
            if ($user === null) throw new DomainException('Требуется вход в систему', 401);
            if ($path === '/api/vacancies/meta' && $method === 'GET') $result = $vacancies->meta($user);
            elseif ($path === '/api/vacancies/my/applications' && $method === 'GET') $result = $vacancies->myApplications($user);
            elseif ($path === '/api/vacancies/my/posted' && $method === 'GET') $result = $vacancies->myPosted($user);
            elseif ($path === '/api/vacancies' && $method === 'POST') $result = $vacancies->create($user, $body);
            elseif (preg_match('#^/api/vacancies/(\d+)$#', $path, $match)) {
                $result = match ($method) {
                    'PATCH' => $vacancies->update($user, (int)$match[1], $body),
                    'DELETE' => $vacancies->delete($user, (int)$match[1]),
                    default => throw new DomainException('Метод не поддерживается', 405),
                };
            } elseif (preg_match('#^/api/vacancies/(\d+)/apply$#', $path, $match)) {
                $result = match ($method) {
                    'POST' => $vacancies->apply($user, (int)$match[1], $body),
                    'DELETE' => $vacancies->withdraw($user, (int)$match[1]),
                    default => throw new DomainException('Метод не поддерживается', 405),
                };
            } elseif ($method === 'GET' && preg_match('#^/api/vacancies/(\d+)/applications$#', $path, $match)) $result = $vacancies->applications($user, (int)$match[1]);
            elseif ($method === 'PATCH' && preg_match('#^/api/vacancies/applications/(\d+)$#', $path, $match)) $result = $vacancies->decide($user, (int)$match[1], $body);
            else throw new DomainException('Не найдено', 404);
        }
        echo json_encode($result, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
    } catch (JsonException | InvalidArgumentException $error) {
        http_response_code(400);
        echo json_encode(['error' => 'Некорректный запрос'], JSON_UNESCAPED_UNICODE);
    } catch (DomainException $error) {
        http_response_code($error->getCode() ?: 400);
        echo json_encode(['error' => $error->getMessage()], JSON_UNESCAPED_UNICODE);
    } catch (Throwable $error) {
        error_log('[DAISAR PHP] ' . $error->getMessage());
        http_response_code(503);
        echo json_encode(['error' => 'Сервис временно недоступен'], JSON_UNESCAPED_UNICODE);
    }
    return true;
}

if (str_starts_with($path, '/api/vision/')) {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    try {
        if ($method !== 'GET' && ($_SERVER['HTTP_X_REQUESTED_WITH'] ?? '') !== 'arlan') throw new DomainException('Запрос отклонён', 403);
        require_once __DIR__ . '/Auth.php';
        require_once __DIR__ . '/Vision.php';
        $dataDir = getenv('ARLAN_DATA') ?: dirname(__DIR__) . '/data';
        $database = new Database($dataDir . '/arlan.db');
        $user = (new Auth($database))->currentUser();
        if ($user === null) throw new DomainException('Требуется вход в систему', 401);
        $vision = new Vision($database);
        $body = [];
        if ($method === 'POST') {
            $input = file_get_contents('php://input', false, null, 0, 1000001);
            if ($input === false || strlen($input) > 1000000) throw new DomainException('Запрос слишком большой', 413);
            $body = daisarDecodeJson($input);
        }
        if ($path === '/api/vision/inventory' && $method === 'GET') $result = $vision->inventory($user, $_GET['code'] ?? null);
        elseif ($path === '/api/vision/inventory' && $method === 'POST') $result = $vision->addEquipment($user, $body);
        elseif ($method === 'POST' && preg_match('#^/api/vision/inventory/(\d+)/operation$#', $path, $match)) $result = $vision->operation($user, (int)$match[1], $body);
        elseif ($path === '/api/vision/occupancy' && $method === 'GET') $result = $vision->occupancy($user);
        elseif ($path === '/api/vision/occupancy' && $method === 'POST') $result = $vision->recordOccupancy($user, $body);
        else throw new DomainException('Не найдено', 404);
        echo json_encode($result, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
    } catch (JsonException | InvalidArgumentException $error) {
        http_response_code(400);
        echo json_encode(['error' => 'Некорректный запрос'], JSON_UNESCAPED_UNICODE);
    } catch (DomainException $error) {
        http_response_code($error->getCode() ?: 400);
        echo json_encode(['error' => $error->getMessage()], JSON_UNESCAPED_UNICODE);
    } catch (Throwable $error) {
        error_log('[DAISAR PHP] ' . $error->getMessage());
        http_response_code(503);
        echo json_encode(['error' => 'Сервис временно недоступен'], JSON_UNESCAPED_UNICODE);
    }
    return true;
}

if (str_starts_with($path, '/api/admin/')) {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    try {
        if ($method !== 'GET' && ($_SERVER['HTTP_X_REQUESTED_WITH'] ?? '') !== 'arlan') throw new DomainException('Запрос отклонён', 403);
        require_once __DIR__ . '/Auth.php';
        require_once __DIR__ . '/Admin.php';
        $dataDir = getenv('ARLAN_DATA') ?: dirname(__DIR__) . '/data';
        $database = new Database($dataDir . '/arlan.db');
        $user = (new Auth($database))->currentUser();
        if ($user === null) throw new DomainException('Требуется вход в систему', 401);
        $admin = new Admin($database);
        $body = [];
        if ($method !== 'GET' && $method !== 'DELETE') {
            $input = file_get_contents('php://input', false, null, 0, 1000001);
            if ($input === false || strlen($input) > 1000000) throw new DomainException('Запрос слишком большой', 413);
            $body = daisarDecodeJson($input);
        }
        if ($path === '/api/admin/pending' && $method === 'GET') $result = $admin->pending($user);
        elseif ($path === '/api/admin/departments' && $method === 'GET') $result = $admin->departments($user);
        elseif ($path === '/api/admin/departments' && $method === 'POST') $result = $admin->createDepartment($user, $body);
        elseif ($method === 'PATCH' && preg_match('#^/api/admin/departments/(\d+)$#', $path, $match)) $result = $admin->updateDepartment($user, (int)$match[1], $body);
        elseif ($method === 'DELETE' && preg_match('#^/api/admin/departments/(\d+)$#', $path, $match)) $result = $admin->deleteDepartment($user, (int)$match[1]);
        elseif ($method === 'POST' && preg_match('#^/api/admin/verify/(\d+)$#', $path, $match)) $result = $admin->verify($user, (int)$match[1], $body);
        elseif ($method === 'POST' && preg_match('#^/api/admin/users/(\d+)/department$#', $path, $match)) $result = $admin->moveUser($user, (int)$match[1], $body);
        elseif ($method === 'POST' && preg_match('#^/api/admin/users/(\d+)/2fa$#', $path, $match)) $result = $admin->resetTwoFactor($user, (int)$match[1]);
        elseif ($method === 'POST' && preg_match('#^/api/admin/users/(\d+)/block$#', $path, $match)) $result = $admin->blockUser($user, (int)$match[1], $body);
        elseif ($method === 'POST' && preg_match('#^/api/admin/users/(\d+)/role$#', $path, $match)) $result = $admin->changeRole($user, (int)$match[1], $body);
        elseif ($path === '/api/admin/users' && $method === 'GET') $result = $admin->users($user, $_GET['q'] ?? null);
        elseif ($path === '/api/admin/audit' && $method === 'GET') $result = $admin->auditLog($user, $_GET);
        elseif ($path === '/api/admin/norms' && $method === 'GET') $result = $admin->norms($user);
        elseif ($path === '/api/admin/norms' && $method === 'PUT') $result = $admin->updateNorms($user, $body);
        elseif ($path === '/api/admin/norms/reset' && $method === 'POST') $result = $admin->resetNorms($user);
        else throw new DomainException('Не найдено', 404);
        echo json_encode($result, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
    } catch (JsonException | InvalidArgumentException $error) {
        http_response_code(400);
        echo json_encode(['error' => 'Некорректный запрос'], JSON_UNESCAPED_UNICODE);
    } catch (DomainException $error) {
        http_response_code($error->getCode() ?: 400);
        echo json_encode(['error' => $error->getMessage()], JSON_UNESCAPED_UNICODE);
    } catch (Throwable $error) {
        error_log('[DAISAR PHP] ' . $error->getMessage());
        http_response_code(503);
        echo json_encode(['error' => 'Сервис временно недоступен'], JSON_UNESCAPED_UNICODE);
    }
    return true;
}

if ($path === '/api/dept/readiness' || $path === '/api/dept/readiness/remind') {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    try {
        if ($method !== 'GET' && ($_SERVER['HTTP_X_REQUESTED_WITH'] ?? '') !== 'arlan') throw new DomainException('Запрос отклонён', 403);
        require_once __DIR__ . '/Auth.php';
        require_once __DIR__ . '/DepartmentReadiness.php';
        $dataDir = getenv('ARLAN_DATA') ?: dirname(__DIR__) . '/data';
        $database = new Database($dataDir . '/arlan.db');
        $user = (new Auth($database))->currentUser();
        if ($user === null) throw new DomainException('Требуется вход в систему', 401);
        $readiness = new DepartmentReadiness($database);
        if ($path === '/api/dept/readiness' && $method === 'GET') $result = $readiness->dashboard($user);
        elseif ($path === '/api/dept/readiness/remind' && $method === 'POST') {
            $input = file_get_contents('php://input', false, null, 0, 1000001);
            if ($input === false || strlen($input) > 1000000) throw new DomainException('Запрос слишком большой', 413);
            $result = $readiness->remind($user, daisarDecodeJson($input));
        } else throw new DomainException('Не найдено', 404);
        echo json_encode($result, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
    } catch (JsonException | InvalidArgumentException $error) {
        http_response_code(400);
        echo json_encode(['error' => 'Некорректный запрос'], JSON_UNESCAPED_UNICODE);
    } catch (DomainException $error) {
        http_response_code($error->getCode() ?: 400);
        echo json_encode(['error' => $error->getMessage()], JSON_UNESCAPED_UNICODE);
    } catch (Throwable $error) {
        error_log('[DAISAR PHP] ' . $error->getMessage());
        http_response_code(503);
        echo json_encode(['error' => 'Сервис временно недоступен'], JSON_UNESCAPED_UNICODE);
    }
    return true;
}

if (str_starts_with($path, '/api/dept')) {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    try {
        if ($method !== 'GET' && ($_SERVER['HTTP_X_REQUESTED_WITH'] ?? '') !== 'arlan') throw new DomainException('Запрос отклонён', 403);
        require_once __DIR__ . '/Auth.php';
        require_once __DIR__ . '/Department.php';
        $dataDir = getenv('ARLAN_DATA') ?: dirname(__DIR__) . '/data';
        $database = new Database($dataDir . '/arlan.db');
        $user = (new Auth($database))->currentUser();
        if ($user === null) throw new DomainException('Требуется вход в систему', 401);
        $department = new Department($database);
        $body = [];
        if ($method !== 'GET') {
            $input = file_get_contents('php://input', false, null, 0, 1000001);
            if ($input === false || strlen($input) > 1000000) throw new DomainException('Запрос слишком большой', 413);
            $body = daisarDecodeJson($input);
        }
        if ($path === '/api/dept' && $method === 'GET') $result = $department->dashboard($user, $_GET['period'] ?? 'month');
        elseif ($path === '/api/dept/metrics' && $method === 'PUT') $result = $department->updateMetrics($user, $body);
        elseif ($path === '/api/dept/evaluate' && $method === 'POST') $result = $department->evaluate($user, $body);
        elseif ($method === 'POST' && preg_match('#^/api/dept/requests/(\d+)/decide$#', $path, $match)) $result = $department->decideRequest($user, (int)$match[1], $body);
        else throw new DomainException('Не найдено', 404);
        echo json_encode($result, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
    } catch (JsonException | InvalidArgumentException $error) {
        http_response_code(400);
        echo json_encode(['error' => 'Некорректный запрос'], JSON_UNESCAPED_UNICODE);
    } catch (DomainException $error) {
        http_response_code($error->getCode() ?: 400);
        echo json_encode(['error' => $error->getMessage()], JSON_UNESCAPED_UNICODE);
    } catch (Throwable $error) {
        error_log('[DAISAR PHP] ' . $error->getMessage());
        http_response_code(503);
        echo json_encode(['error' => 'Сервис временно недоступен'], JSON_UNESCAPED_UNICODE);
    }
    return true;
}

if ($path === '/api/fitcard' || $path === '/api/fitcard/record' || $path === '/api/shooting/record' || $path === '/api/credits' || preg_match('#^/api/credits/\d+/decide$#', $path)) {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    try {
        if ($method !== 'GET' && ($_SERVER['HTTP_X_REQUESTED_WITH'] ?? '') !== 'arlan') throw new DomainException('Запрос отклонён', 403);
        require_once __DIR__ . '/Auth.php';
        require_once __DIR__ . '/Fitcard.php';
        $dataDir = getenv('ARLAN_DATA') ?: dirname(__DIR__) . '/data';
        $database = new Database($dataDir . '/arlan.db');
        $user = (new Auth($database))->currentUser();
        if ($user === null) throw new DomainException('Требуется вход в систему', 401);
        $fitcard = new Fitcard($database);
        $body = [];
        if ($method === 'POST') {
            $input = file_get_contents('php://input', false, null, 0, 1000001);
            if ($input === false || strlen($input) > 1000000) throw new DomainException('Запрос слишком большой', 413);
            $body = daisarDecodeJson($input);
        }
        if ($path === '/api/fitcard' && $method === 'GET') $result = $fitcard->card($user, $_GET['user'] ?? null);
        elseif ($path === '/api/fitcard/record' && $method === 'POST') $result = $fitcard->record($user, $body);
        elseif ($path === '/api/shooting/record' && $method === 'POST') $result = $fitcard->shooting($user, $body);
        elseif ($path === '/api/credits' && $method === 'GET') $result = $fitcard->credits($user);
        elseif ($method === 'POST' && preg_match('#^/api/credits/(\d+)/decide$#', $path, $match)) $result = $fitcard->decide($user, (int)$match[1], $body);
        else throw new DomainException('Не найдено', 404);
        echo json_encode($result, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
    } catch (JsonException | InvalidArgumentException $error) {
        http_response_code(400);
        echo json_encode(['error' => 'Некорректный запрос'], JSON_UNESCAPED_UNICODE);
    } catch (DomainException $error) {
        http_response_code($error->getCode() ?: 400);
        echo json_encode(['error' => $error->getMessage()], JSON_UNESCAPED_UNICODE);
    } catch (Throwable $error) {
        error_log('[DAISAR PHP] ' . $error->getMessage());
        http_response_code(503);
        echo json_encode(['error' => 'Сервис временно недоступен'], JSON_UNESCAPED_UNICODE);
    }
    return true;
}

if (in_array($path, ['/api/ai/explain', '/api/ai/plan', '/api/ai/chat'], true)) {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    try {
        if ($method !== 'POST') throw new DomainException('Метод не поддерживается', 405);
        if (($_SERVER['HTTP_X_REQUESTED_WITH'] ?? '') !== 'arlan') throw new DomainException('Запрос отклонён', 403);
        require_once __DIR__ . '/Auth.php';
        require_once __DIR__ . '/Ai.php';
        $dataDir = getenv('ARLAN_DATA') ?: dirname(__DIR__) . '/data';
        $database = new Database($dataDir . '/arlan.db');
        $user = (new Auth($database))->currentUser();
        if ($user === null) throw new DomainException('Требуется вход в систему', 401);
        $input = file_get_contents('php://input', false, null, 0, 1000001);
        if ($input === false || strlen($input) > 1000000) throw new DomainException('Запрос слишком большой', 413);
        $body = daisarDecodeJson($input);
        $ai = new Ai($database);
        if ($path === '/api/ai/chat') $ai->chat($user, $body);
        else echo json_encode($path === '/api/ai/explain' ? $ai->explain($user, $body) : $ai->plan($user, $body), JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
    } catch (JsonException | InvalidArgumentException $error) {
        http_response_code(400);
        echo json_encode(['error' => 'Некорректный запрос'], JSON_UNESCAPED_UNICODE);
    } catch (DomainException $error) {
        http_response_code($error->getCode() ?: 400);
        echo json_encode(['error' => $error->getMessage()], JSON_UNESCAPED_UNICODE);
    } catch (Throwable $error) {
        error_log('[DAISAR PHP] ' . $error->getMessage());
        http_response_code(503);
        echo json_encode(['error' => 'Сервис временно недоступен'], JSON_UNESCAPED_UNICODE);
    }
    return true;
}

if ($path === '/api/assistant') {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    try {
        if ($method !== 'POST') throw new DomainException('Метод не поддерживается', 405);
        if (($_SERVER['HTTP_X_REQUESTED_WITH'] ?? '') !== 'arlan') throw new DomainException('Запрос отклонён', 403);
        require_once __DIR__ . '/Auth.php';
        require_once __DIR__ . '/Assistant.php';
        $dataDir = getenv('ARLAN_DATA') ?: dirname(__DIR__) . '/data';
        $database = new Database($dataDir . '/arlan.db');
        $user = (new Auth($database))->currentUser();
        if ($user === null) throw new DomainException('Требуется вход в систему', 401);
        $input = file_get_contents('php://input', false, null, 0, 1000001);
        if ($input === false || strlen($input) > 1000000) throw new DomainException('Запрос слишком большой', 413);
        echo json_encode((new Assistant($database))->answer($user, daisarDecodeJson($input)), JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
    } catch (JsonException | InvalidArgumentException $error) {
        http_response_code(400);
        echo json_encode(['error' => 'Некорректный запрос'], JSON_UNESCAPED_UNICODE);
    } catch (DomainException $error) {
        http_response_code($error->getCode() ?: 400);
        echo json_encode(['error' => $error->getMessage()], JSON_UNESCAPED_UNICODE);
    } catch (Throwable $error) {
        error_log('[DAISAR PHP] ' . $error->getMessage());
        http_response_code(503);
        echo json_encode(['error' => 'Сервис временно недоступен'], JSON_UNESCAPED_UNICODE);
    }
    return true;
}

if (str_starts_with($path, '/api/') || str_starts_with($path, '/files/')) {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    http_response_code(503);
    echo json_encode(['error' => 'Маршрут ещё не перенесён на PHP'], JSON_UNESCAPED_UNICODE);
    return true;
}

$file = realpath($public . $path);
if ($file !== false && str_starts_with($file, $public . DIRECTORY_SEPARATOR) && is_file($file)) {
    if (preg_match('/\.(?:task|onnx|tflite)$/i', $file)) {
        if (!in_array($method, ['GET', 'HEAD'], true)) { http_response_code(405); return true; }
        header('Content-Type: application/octet-stream');
        header('Content-Length: ' . filesize($file));
        header('Cache-Control: public, max-age=86400');
        if ($method === 'GET') readfile($file);
        return true;
    }
    return false;
}

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'GET') {
    http_response_code(405);
    return true;
}

header('Content-Type: text/html; charset=utf-8');
header('Cache-Control: no-cache');
readfile($public . '/index.html');
return true;

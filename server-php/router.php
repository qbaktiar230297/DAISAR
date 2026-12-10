<?php
declare(strict_types=1);

// Первая точка входа для локальной проверки PHP-переноса.
// Не подключать к публичному домену до переноса авторизации и остальных маршрутов.
$public = dirname(__DIR__) . '/public';
$path = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH);
$path = is_string($path) ? $path : '/';

header('X-Content-Type-Options: nosniff');
header('X-Frame-Options: DENY');
header('Referrer-Policy: same-origin');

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

$authRoutes = [
    'GET /api/auth/me',
    'POST /api/auth/login',
    'POST /api/auth/logout',
    'POST /api/setup',
    'POST /api/auth/register',
    'GET /api/auth/config',
    'GET /api/departments',
    'GET /api/me/sessions',
    'POST /api/me/sessions/revoke',
    'POST /api/me/sessions/revoke-others',
    'POST /api/auth/password',
    'POST /api/auth/delete',
    'PATCH /api/me/visibility',
    'PATCH /api/me/onboarding',
    'PATCH /api/me',
];
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
if (in_array($method . ' ' . $path, $authRoutes, true)) {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    try {
        if ($method === 'POST' && ($_SERVER['HTTP_X_REQUESTED_WITH'] ?? '') !== 'arlan') {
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
        } elseif ($path === '/api/me/sessions' || $path === '/api/me/sessions/revoke-others') {
            $user = $auth->currentUser();
            if ($user === null) throw new DomainException('Требуется вход в систему', 401);
            $result = $path === '/api/me/sessions' ? $auth->sessions($user) : $auth->revokeOthers($user);
        } else {
            $input = file_get_contents('php://input', false, null, 0, 1000001);
            if ($input === false || strlen($input) > 1000000) {
                throw new DomainException('Запрос слишком большой', 413);
            }
            $body = json_decode($input, true, 32, JSON_THROW_ON_ERROR);
            if (!is_array($body) || array_is_list($body)) {
                throw new InvalidArgumentException('Некорректный запрос');
            }
            $result = match ($path) {
                '/api/setup' => $auth->setup($body, $dataDir),
                '/api/auth/register' => $auth->register($body),
                '/api/auth/password', '/api/auth/delete', '/api/me/sessions/revoke' => (function () use ($path, $auth, $body, $dataDir): array {
                    $user = $auth->currentUser();
                    if ($user === null) throw new DomainException('Требуется вход в систему', 401);
                    return match ($path) {
                        '/api/auth/password' => $auth->changePassword($user, $body),
                        '/api/auth/delete' => $auth->deleteAccount($user, $body, $dataDir),
                        default => $auth->revokeSession($user, $body),
                    };
                })(),
                '/api/me', '/api/me/visibility', '/api/me/onboarding' => (function () use ($path, $auth, $body, $database): array {
                    $user = $auth->currentUser();
                    if ($user === null) {
                        throw new DomainException('Требуется вход в систему', 401);
                    }
                    require_once __DIR__ . '/Profile.php';
                    $profile = new Profile($database, $auth);
                    return match ($path) {
                        '/api/me' => $profile->update($user, $body),
                        '/api/me/visibility' => $profile->visibility($user, $body),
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
                $body = json_decode($input, true, 32, JSON_THROW_ON_ERROR);
                if (!is_array($body) || array_is_list($body)) {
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
                $body = json_decode($input, true, 32, JSON_THROW_ON_ERROR);
                if (!is_array($body) || array_is_list($body)) {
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
            $body = $method === 'POST' ? json_decode($input, true, 32, JSON_THROW_ON_ERROR) : [];
            if (!is_array($body) || array_is_list($body)) {
                throw new InvalidArgumentException('Некорректный запрос');
            }
            $result = $method === 'POST' ? $training->submitQuiz((int)$user['id'], $subject, $body) : $training->quizQuestions($subject);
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
                $body = json_decode($input, true, 32, JSON_THROW_ON_ERROR);
                if (!is_array($body) || array_is_list($body)) {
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
            $body = json_decode($input, true, 32, JSON_THROW_ON_ERROR);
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

if (in_array($path, ['/api/notes', '/api/plan', '/api/counters', '/api/notifications', '/api/notifications/read', '/api/notifications/clear', '/api/bookmarks'], true)
    || preg_match('#^/api/(notes|plan)/\d+$#', $path)) {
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
            $body = json_decode($input, true, 32, JSON_THROW_ON_ERROR);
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
            $body = json_decode($input, true, 32, JSON_THROW_ON_ERROR);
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

if ($path === '/api/users' || $path === '/api/search') {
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
        $result = $path === '/api/users' ? $directory->users($user, (string)($_GET['q'] ?? ''), (string)($_GET['role'] ?? '')) : $directory->search($user, (string)($_GET['q'] ?? ''));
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
            $body = json_decode($input, true, 32, JSON_THROW_ON_ERROR);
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

if (str_starts_with($path, '/api/') || str_starts_with($path, '/files/')) {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    http_response_code(503);
    echo json_encode(['error' => 'Маршрут ещё не перенесён на PHP'], JSON_UNESCAPED_UNICODE);
    return true;
}

$file = realpath($public . $path);
if ($file !== false && str_starts_with($file, $public . DIRECTORY_SEPARATOR) && is_file($file)) {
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

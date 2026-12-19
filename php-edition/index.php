<?php
declare(strict_types=1);

/**
 * SHOOF LIVE — PHP 8.2+ Edition REST API Entry Point
 * Mirrors the Node.js REST API contract for Apache/Nginx/cPanel shared hosting.
 * Upload this folder alongside the built frontend assets from /dist.
 */

header('Content-Type: application/json; charset=utf-8');
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: strict-origin-when-cross-origin');

require_once __DIR__ . '/src/Database.php';

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$uri = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
$basePath = rtrim(dirname($_SERVER['SCRIPT_NAME'] ?? ''), '/');
if ($basePath !== '' && str_starts_with($uri, $basePath)) {
    $uri = substr($uri, strlen($basePath)) ?: '/';
}

try {
    $drivers = ShoofDatabase::detectDrivers();

    if ($uri === '/api/health') {
        echo json_encode([
            'ok' => true,
            'edition' => 'php',
            'version' => '2.4.0',
            'php_version' => PHP_VERSION,
            'drivers' => $drivers,
            'timestamp' => gmdate('c'),
        ], JSON_UNESCAPED_UNICODE);
        exit;
    }

    if ($uri === '/api/installer/detect-environment') {
        echo json_encode([
            'ok' => true,
            'environment' => [
                'edition' => 'php',
                'runtime' => 'PHP ' . PHP_VERSION,
                'phpVersionOk' => version_compare(PHP_VERSION, '8.2.0', '>='),
                'storageWritable' => is_writable(__DIR__ . '/data') || is_writable(__DIR__),
                'drivers' => $drivers,
            ],
        ], JSON_UNESCAPED_UNICODE);
        exit;
    }

    if ($uri === '/api/movies' && $method === 'GET') {
        $pdo = ShoofDatabase::connectFromEnv();
        $rows = $pdo->query('SELECT * FROM movies WHERE is_published = 1 ORDER BY release_year DESC, id DESC LIMIT 50')->fetchAll();
        echo json_encode(['ok' => true, 'movies' => $rows], JSON_UNESCAPED_UNICODE);
        exit;
    }

    if ($uri === '/api/series' && $method === 'GET') {
        $pdo = ShoofDatabase::connectFromEnv();
        $rows = $pdo->query('SELECT * FROM series WHERE is_published = 1 ORDER BY is_featured DESC, release_year DESC LIMIT 50')->fetchAll();
        echo json_encode(['ok' => true, 'series' => $rows], JSON_UNESCAPED_UNICODE);
        exit;
    }

    if ($uri === '/api/categories' && $method === 'GET') {
        $pdo = ShoofDatabase::connectFromEnv();
        echo json_encode([
            'ok' => true,
            'categories' => $pdo->query('SELECT * FROM categories ORDER BY sort_order ASC')->fetchAll(),
            'genres' => $pdo->query('SELECT * FROM genres ORDER BY name_en ASC')->fetchAll(),
        ], JSON_UNESCAPED_UNICODE);
        exit;
    }

    http_response_code(404);
    echo json_encode(['ok' => false, 'error' => 'Endpoint not found in PHP edition router.', 'path' => $uri]);
} catch (Throwable $e) {
    http_response_code(500);
    echo json_encode([
        'ok' => false,
        'error' => 'Server configuration required. Complete /php-edition/install/ setup or configure DB environment variables.',
    ]);
}

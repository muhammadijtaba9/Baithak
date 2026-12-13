<?php
$uri = urldecode((string)parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH));

if (str_starts_with($uri, '/api/')) {
    $apiRoot = realpath(__DIR__ . '/api');
    $target = realpath(__DIR__ . $uri);
    $bootstrap = realpath(__DIR__ . '/api/bootstrap.php');
    if (
        $apiRoot !== false &&
        $target !== false &&
        str_starts_with($target, $apiRoot . DIRECTORY_SEPARATOR) &&
        $target !== $bootstrap &&
        str_ends_with(strtolower($target), '.php') &&
        is_file($target)
    ) {
        require $target;
        return true;
    }
    http_response_code(404);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode(['ok' => false, 'error' => 'API endpoint not found']);
    return true;
}

if (preg_match('#^/uploads/(img_[a-f0-9]+\.(?:jpg|jpeg|png|webp|gif))$#i', $uri, $m)) {
    $diskFile = __DIR__ . '/public/uploads/' . $m[1];
    if (!is_file($diskFile)) {
        $_GET['file'] = $m[1];
        require __DIR__ . '/api/media.php';
        return true;
    }
}

$publicRoot = realpath(__DIR__ . '/public');
$publicFile = realpath(__DIR__ . '/public' . $uri);
if (
    $uri !== '/' &&
    $publicRoot !== false &&
    $publicFile !== false &&
    str_starts_with($publicFile, $publicRoot . DIRECTORY_SEPARATOR) &&
    is_file($publicFile)
) {
    $ext = strtolower(pathinfo($publicFile, PATHINFO_EXTENSION));
    if ($ext === 'php') {
        http_response_code(403);
        return true;
    }
    $types = [
        'css'   => 'text/css; charset=utf-8',
        'js'    => 'application/javascript; charset=utf-8',
        'json'  => 'application/json; charset=utf-8',
        'png'   => 'image/png',
        'jpg'   => 'image/jpeg',
        'jpeg'  => 'image/jpeg',
        'webp'  => 'image/webp',
        'gif'   => 'image/gif',
        'avif'  => 'image/avif',
        'svg'   => 'image/svg+xml',
        'ico'   => 'image/x-icon',
        'woff'  => 'font/woff',
        'woff2' => 'font/woff2',
    ];
    if (isset($types[$ext])) {
        header('Content-Type: ' . $types[$ext]);
    }
    header('X-Content-Type-Options: nosniff');
    header('X-Frame-Options: SAMEORIGIN');
    readfile($publicFile);
    return true;
}

header('X-Content-Type-Options: nosniff');
header('X-Frame-Options: SAMEORIGIN');
header('Referrer-Policy: strict-origin-when-cross-origin');
require __DIR__ . '/public/index.html';
return true;

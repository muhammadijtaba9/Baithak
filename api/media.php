<?php
declare(strict_types=1);
require_once dirname(__DIR__) . '/config/database.php';

$file = basename(trim((string)($_GET['file'] ?? '')));
if (!preg_match('/^img_[a-f0-9]+\.(jpg|jpeg|png|webp|gif)$/i', $file)) {
    http_response_code(404);
    exit('Not found');
}

$diskPath = dirname(__DIR__) . '/public/uploads/' . $file;
if (is_file($diskPath)) {
    $ext = strtolower(pathinfo($diskPath, PATHINFO_EXTENSION));
    $mimes = [
        'jpg' => 'image/jpeg',
        'jpeg' => 'image/jpeg',
        'png' => 'image/png',
        'webp' => 'image/webp',
        'gif' => 'image/gif',
    ];
    header('Content-Type: ' . ($mimes[$ext] ?? 'application/octet-stream'));
    header('X-Content-Type-Options: nosniff');
    header('Cache-Control: public, max-age=31536000, immutable');
    readfile($diskPath);
    exit;
}

$db = DB::get();
$doc = $db->media->findOne(['_id' => $file]);
if (!$doc) {
    http_response_code(404);
    exit('Not found');
}
$arr = (array)$doc;
$raw = base64_decode((string)($arr['data'] ?? ''), true);
if ($raw === false) {
    http_response_code(404);
    exit('Not found');
}
$mime = (string)($arr['mime'] ?? 'image/jpeg');
header('Content-Type: ' . $mime);
header('X-Content-Type-Options: nosniff');
header('Cache-Control: public, max-age=31536000, immutable');
echo $raw;
exit;

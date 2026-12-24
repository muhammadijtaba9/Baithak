<?php
declare(strict_types=1);

// Prevent direct HTTP execution of bootstrap.php (e.g., on Vercel)
if (realpath((string)($_SERVER['SCRIPT_FILENAME'] ?? '')) === __FILE__) {
    http_response_code(404);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode(['ok' => false, 'error' => 'API endpoint not found']);
    exit;
}

// Prevent PHP warnings/notices from corrupting JSON responses
ini_set('display_errors', '0');
error_reporting(E_ALL);

set_exception_handler(function (Throwable $e): void {
    if (!headers_sent()) {
        http_response_code(500);
        header('Content-Type: application/json; charset=utf-8');
    }
    echo json_encode([
        'ok' => false,
        'error' => 'Internal server error.'
    ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
});

require_once dirname(__DIR__) . '/config/database.php';

class MongoSessionHandler implements SessionHandlerInterface {
    private string $lastReadId = '';
    private string $lastReadData = '';
    private int $lastUpdatedAt = 0;

    public function __construct(private object $db) {}

    public function open(string $path, string $name): bool { return true; }
    public function close(): bool { return true; }

    public function read(string $id): string|false {
        $doc = $this->db->sessions->findOne(['_id' => $id]);
        if (!$doc) {
            $this->lastReadId = $id;
            $this->lastReadData = '';
            $this->lastUpdatedAt = 0;
            return '';
        }
        $arr = (array)$doc;
        if (isset($arr['expiresAt']) && (int)$arr['expiresAt'] < time()) {
            $this->db->sessions->deleteOne(['_id' => $id]);
            $this->lastReadId = $id;
            $this->lastReadData = '';
            $this->lastUpdatedAt = 0;
            return '';
        }
        $data = (string)($arr['data'] ?? '');
        $this->lastReadId = $id;
        $this->lastReadData = $data;
        $this->lastUpdatedAt = (int)($arr['updatedAt'] ?? 0);
        return $data;
    }

    public function write(string $id, string $data): bool {
        $now = time();
        if ($id === $this->lastReadId && $data === $this->lastReadData && $this->lastUpdatedAt > 0 && ($now - $this->lastUpdatedAt) < 3600) {
            return true;
        }
        $expiresAt = $now + 604800; // 7 days
        $this->db->sessions->updateOne(
            ['_id' => $id],
            ['$set' => ['data' => $data, 'expiresAt' => $expiresAt, 'updatedAt' => $now]],
            ['upsert' => true]
        );
        $this->lastReadId = $id;
        $this->lastReadData = $data;
        $this->lastUpdatedAt = $now;
        return true;
    }

    public function destroy(string $id): bool {
        $this->db->sessions->deleteOne(['_id' => $id]);
        return true;
    }

    public function gc(int $max_lifetime): int|false {
        $this->db->sessions->deleteMany(['expiresAt' => ['$lt' => time()]]);
        return 1;
    }
}

if (session_status() === PHP_SESSION_NONE) {
    ini_set('session.use_strict_mode', '1');
    ini_set('session.use_only_cookies', '1');

    $dbForSession = DB::get();
    if (!DB::isFallback()) {
        session_set_save_handler(new MongoSessionHandler($dbForSession), true);
    } else {
        $savePath = session_save_path();
        if ($savePath === '' || !@is_dir($savePath) || !@is_writable($savePath)) {
            $fallbackSessDir = baithakStorageDir() . '/sessions';
            if (!is_dir($fallbackSessDir)) {
                @mkdir($fallbackSessDir, 0775, true);
            }
            if (is_dir($fallbackSessDir) && is_writable($fallbackSessDir)) {
                session_save_path($fallbackSessDir);
            }
        }
    }

    $isHttps = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
        || strtolower((string)($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '')) === 'https';

    session_set_cookie_params([
        'lifetime' => 0,
        'path' => '/',
        'secure' => $isHttps,
        'httponly' => true,
        'samesite' => 'Lax',
    ]);
    @session_start();
}

if (empty($_SESSION['csrf_token'])) {
    $_SESSION['csrf_token'] = bin2hex(random_bytes(32));
}

if (!headers_sent()) {
    header('Content-Type: application/json; charset=utf-8');
    header('X-Content-Type-Options: nosniff');
    header('X-Frame-Options: SAMEORIGIN');
    header('Referrer-Policy: strict-origin-when-cross-origin');
    header('Cache-Control: no-store, private');
}

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'OPTIONS') {
    http_response_code(204);
    exit;
}

function jsonOut(array $data, int $status = 200): never {
    if (!headers_sent()) {
        http_response_code($status);
        header('Content-Type: application/json; charset=utf-8');
    }
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function getJsonBody(): array {
    $raw = file_get_contents('php://input');
    if (!$raw) return [];
    $decoded = json_decode($raw, true);
    return is_array($decoded) ? $decoded : [];
}

function requirePost(): void {
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'POST') {
        jsonOut(['ok' => false, 'error' => 'Method not allowed. Use POST.'], 405);
    }
}

function csrfToken(): string {
    if (empty($_SESSION['csrf_token'])) {
        $_SESSION['csrf_token'] = bin2hex(random_bytes(32));
    }
    return (string)$_SESSION['csrf_token'];
}

function requireCsrf(): void {
    $provided = (string)($_SERVER['HTTP_X_CSRF_TOKEN'] ?? '');
    $expected = (string)($_SESSION['csrf_token'] ?? '');
    if ($expected === '' || $provided === '' || !hash_equals($expected, $provided)) {
        jsonOut(['ok' => false, 'error' => 'Invalid or missing security token. Please refresh the page.'], 403);
    }
}

function isAuthenticated(): bool {
    return !empty($_SESSION['user_id']) && is_string($_SESSION['user_id']);
}

function currentUserId(): string {
    $uid = $_SESSION['user_id'] ?? '';
    return is_string($uid) ? $uid : '';
}

function checkRateLimit(string $bucket, int $maxHits = 10, int $windowSec = 300): void {
    $file = baithakStorageDir() . '/rate_limits.json';
    $now = time();
    $data = [];
    if (file_exists($file)) {
        $decoded = json_decode((string)@file_get_contents($file), true);
        if (is_array($decoded)) $data = $decoded;
    }
    $key = md5($bucket . '|' . ($_SERVER['REMOTE_ADDR'] ?? 'local'));
    $hits = array_values(array_filter(
        (array)($data[$key] ?? []),
        fn($ts) => is_int($ts) && ($now - $ts) < $windowSec
    ));
    if (count($hits) >= $maxHits) {
        jsonOut(['ok' => false, 'error' => 'Too many attempts. Please wait a few minutes and try again.'], 429);
    }
    $hits[] = $now;
    $data[$key] = $hits;
    if (count($data) > 500) {
        $data = array_slice($data, -200, null, true);
    }
    @file_put_contents($file, json_encode($data), LOCK_EX);
}

/**
 * Recursively convert MongoDB BSON types into plain JSON-serializable PHP values.
 */
function normalizeBson(mixed $val): mixed {
    if ($val instanceof MongoDB\BSON\UTCDateTime) {
        return $val->toDateTime()->format(DateTimeInterface::ATOM);
    }
    if ($val instanceof MongoDB\BSON\ObjectId) {
        return (string)$val;
    }
    if ($val instanceof MongoDB\Model\BSONArray) {
        $out = [];
        foreach ($val as $item) {
            $out[] = normalizeBson($item);
        }
        return $out;
    }
    if ($val instanceof MongoDB\Model\BSONDocument || $val instanceof stdClass) {
        $out = [];
        foreach ((array)$val as $k => $v) {
            $out[$k] = normalizeBson($v);
        }
        return $out;
    }
    if (is_array($val)) {
        $out = [];
        foreach ($val as $k => $v) {
            $out[$k] = normalizeBson($v);
        }
        return $out;
    }
    return $val;
}

function normalizeDoc(array|object $doc): array {
    $arr = normalizeBson($doc);
    if (!is_array($arr)) {
        return [];
    }
    if (isset($arr['_id'])) {
        $arr['id'] = (string)$arr['_id'];
    }
    return $arr;
}

function normalizeAvatarRatio(string $r): string {
    $r = trim($r);
    return in_array($r, ['circle', '1:1', '4:5', '3:4', '4:3'], true) ? $r : 'circle';
}

function normalizePostImageRatio(string $r): string {
    $r = trim($r);
    return in_array($r, ['auto', '1:1', '4:5', '4:3', '16:9', '3:4'], true) ? $r : 'auto';
}

function normalizePostImageFocus(string $f): string {
    $f = strtolower(trim($f));
    return in_array($f, ['center', 'top', 'bottom'], true) ? $f : 'center';
}

function getSpotifyOAuthSession(?array $user = null): ?array {
    $oauth = $_SESSION['spotify_oauth'] ?? null;
    if (!is_array($oauth) || empty($oauth['access_token'])) {
        if ($user && !empty($user['spotifyOAuth']) && is_array($user['spotifyOAuth']) && !empty($user['spotifyOAuth']['access_token'])) {
            $oauth = $user['spotifyOAuth'];
            $_SESSION['spotify_oauth'] = $oauth;
        } else {
            return null;
        }
    }
    return $oauth;
}

function isSpotifyProductPremium(string $product): bool {
    $p = strtolower(trim($product));
    if ($p === 'free' || $p === 'open') return false;
    return true;
}

function isVerifiedHandle(string $handle): bool {
    $h = strtolower(ltrim(trim($handle), '@'));
    return in_array($h, ['ijtaba', 'humaira', 'x1hzz', 'arhm'], true);
}

/**
 * Full safe user object for the currently authenticated user only (never password or raw OAuth tokens).
 */
function sanitizeUser(array|object|null $u): ?array {
    if ($u === null) return null;
    $arr = normalizeDoc($u);
    unset($arr['password'], $arr['spotifyOAuth']);
    $arr['isPrivate'] = !empty($arr['isPrivate']);
    $arr['verified'] = (bool)($arr['verified'] ?? false) || isVerifiedHandle((string)($arr['handle'] ?? ''));
    $arr['avatarRatio'] = normalizeAvatarRatio((string)($arr['avatarRatio'] ?? 'circle'));
    $arr['followers'] = array_values((array)($arr['followers'] ?? []));
    $arr['following'] = array_values((array)($arr['following'] ?? []));
    $arr['followRequests'] = array_values((array)($arr['followRequests'] ?? []));
    return $arr;
}

/**
 * Public-safe user projection for viewing/searching other users (never exposes email or role).
 */
function sanitizePublicUser(array|object|null $u, string $viewerId = ''): ?array {
    if ($u === null) return null;
    $arr = normalizeDoc($u);
    $id = (string)($arr['id'] ?? $arr['_id'] ?? '');
    $isPrivate = !empty($arr['isPrivate']);
    $followers = array_values((array)($arr['followers'] ?? []));
    $following = array_values((array)($arr['following'] ?? []));
    $followRequests = array_values((array)($arr['followRequests'] ?? []));
    $canView = !$isPrivate || ($viewerId !== '' && ($viewerId === $id || in_array($viewerId, $followers, true)));
    return [
        'id' => $id,
        'name' => (string)($arr['name'] ?? 'Member'),
        'handle' => (string)($arr['handle'] ?? '@member'),
        'bio' => (string)($arr['bio'] ?? ''),
        'color' => (string)($arr['color'] ?? '#0E8A8C'),
        'avatar' => (string)($arr['avatar'] ?? ''),
        'avatarRatio' => normalizeAvatarRatio((string)($arr['avatarRatio'] ?? 'circle')),
        'verified' => (bool)($arr['verified'] ?? false) || isVerifiedHandle((string)($arr['handle'] ?? '')),
        'isPrivate' => $isPrivate,
        'deactivated' => !empty($arr['deactivated']),
        'followersCount' => count($followers),
        'followingCount' => count($following),
        'followers' => $canView ? $followers : [],
        'following' => $canView ? $following : [],
        'hasPendingRequest' => ($viewerId !== '' && in_array($viewerId, $followRequests, true)),
        'canViewContent' => $canView,
        'createdAt' => $arr['createdAt'] ?? null,
    ];
}

function buildUserPrivacyIndex(object $db, ?array $preloadedUsers = null): array {
    $index = [];
    $rows = $preloadedUsers ?? $db->users->find([]);
    foreach ($rows as $u) {
        $arr = normalizeDoc($u);
        $id = (string)($arr['id'] ?? $arr['_id'] ?? '');
        if ($id === '') continue;
        $index[$id] = [
            'isPrivate' => !empty($arr['isPrivate']),
            'deactivated' => !empty($arr['deactivated']),
            'followers' => array_values((array)($arr['followers'] ?? [])),
        ];
    }
    return $index;
}

function canViewAuthorId(string $authorId, string $viewerId, array $privacyIndex): bool {
    if ($authorId === '' || $authorId === $viewerId) return true;
    if (!isset($privacyIndex[$authorId])) return true;
    if (!empty($privacyIndex[$authorId]['deactivated'])) return false;
    if (empty($privacyIndex[$authorId]['isPrivate'])) return true;
    return in_array($viewerId, $privacyIndex[$authorId]['followers'], true);
}

function canViewPostDoc(array|object $doc, string $viewerId, array $privacyIndex): bool {
    $arr = normalizeDoc($doc);
    if (!empty($arr['anonymous'])) return true;
    return canViewAuthorId((string)($arr['authorId'] ?? ''), $viewerId, $privacyIndex);
}

function resolveCurrentUser(object $db): array {
    $uid = currentUserId();
    if ($uid === '') {
        jsonOut(['ok' => false, 'loggedOut' => true, 'error' => 'Authentication required.'], 401);
    }
    $user = $db->users->findOne(['_id' => $uid]);
    if (!$user) {
        $_SESSION = [];
        jsonOut(['ok' => false, 'loggedOut' => true, 'error' => 'Session expired. Please sign in again.'], 401);
    }
    return normalizeDoc($user);
}

function sanitizeSafeUrl(string $url): string {
    $url = trim($url);
    if ($url === '') return '';
    if (str_starts_with($url, '/uploads/')) return $url;
    if (preg_match('#^https?://#i', $url)) return $url;
    return '';
}

function normalizeTrack(mixed $track): ?array {
    if ($track instanceof MongoDB\Model\BSONDocument || $track instanceof stdClass) {
        $track = (array)$track;
    }
    if (!is_array($track) || empty($track['title'])) {
        return null;
    }

    $durationMs = max(0, (int)($track['durationMs'] ?? 0));
    $startSec = null;
    $endSec = null;
    if (isset($track['startSec']) && $track['startSec'] !== '' && $track['startSec'] !== null && is_numeric($track['startSec'])) {
        $startSec = max(0, (int)round((float)$track['startSec']));
    }
    if (isset($track['endSec']) && $track['endSec'] !== '' && $track['endSec'] !== null && is_numeric($track['endSec'])) {
        $endSec = max(0, (int)round((float)$track['endSec']));
    }
    if ($startSec !== null && $endSec !== null && $endSec <= $startSec) {
        $endSec = $startSec + 5;
    }
    if ($endSec !== null && $startSec === null) {
        $startSec = 0;
    }

    $ytId = trim((string)($track['youtubeId'] ?? ''));
    if ($ytId !== '' && !preg_match('/^[a-zA-Z0-9_-]{11}$/', $ytId)) {
        $ytId = '';
    }
    $ytCandidates = [];
    if (!empty($track['youtubeCandidates']) && is_array($track['youtubeCandidates'])) {
        foreach ($track['youtubeCandidates'] as $cid) {
            if (is_string($cid) && preg_match('/^[a-zA-Z0-9_-]{11}$/', $cid) && !in_array($cid, $ytCandidates, true)) {
                $ytCandidates[] = $cid;
                if (count($ytCandidates) >= 5) break;
            }
        }
    }
    if ($ytId !== '' && !in_array($ytId, $ytCandidates, true)) {
        array_unshift($ytCandidates, $ytId);
    }

    $source = strtolower(trim((string)($track['source'] ?? '')));
    if (!in_array($source, ['spotify', 'youtube', 'preview'], true)) {
        $source = '';
    }

    return [
        'id' => trim((string)($track['id'] ?? '')),
        'uri' => trim((string)($track['uri'] ?? '')),
        'title' => trim((string)($track['title'] ?? '')),
        'artist' => trim((string)($track['artist'] ?? '')),
        'album' => trim((string)($track['album'] ?? '')),
        'albumArt' => sanitizeSafeUrl((string)($track['albumArt'] ?? '')),
        'previewUrl' => sanitizeSafeUrl((string)($track['previewUrl'] ?? '')),
        'spotifyUrl' => sanitizeSafeUrl((string)($track['spotifyUrl'] ?? '')),
        'durationMs' => $durationMs,
        'startSec' => $startSec,
        'endSec' => $endSec,
        'source' => $source,
        'youtubeId' => $ytId,
        'youtubeCandidates' => $ytCandidates,
    ];
}

function formatPostForViewer(array|object $doc, string $viewerId): array {
    $p = normalizeDoc($doc);
    $isMine = ((string)($p['authorId'] ?? '') === $viewerId);
    $isAnon = !empty($p['anonymous']);
    $p['isMine'] = $isMine;
    if ($isAnon && !$isMine) {
        $p['authorId'] = '';
    }
    if (!$isAnon && isVerifiedHandle((string)($p['authorHandle'] ?? ''))) {
        $p['verified'] = true;
    }
    $p['likes'] = array_values((array)($p['likes'] ?? []));
    $p['savedBy'] = array_values((array)($p['savedBy'] ?? []));
    $p['tags'] = array_values((array)($p['tags'] ?? []));
    $p['images'] = array_values((array)($p['images'] ?? []));
    $p['imageRatio'] = normalizePostImageRatio((string)($p['imageRatio'] ?? 'auto'));
    $p['imageFocus'] = normalizePostImageFocus((string)($p['imageFocus'] ?? 'center'));
    $p['authorAvatarRatio'] = $isAnon ? 'circle' : normalizeAvatarRatio((string)($p['authorAvatarRatio'] ?? 'circle'));
    $rawComments = array_values((array)($p['comments'] ?? []));
    $p['comments'] = array_map(function ($c): array {
        $ca = normalizeDoc($c);
        $ca['likes'] = array_values((array)($ca['likes'] ?? []));
        return $ca;
    }, $rawComments);
    $p['track'] = normalizeTrack($p['track'] ?? null);
    return $p;
}

function uid(string $prefix = 'id'): string {
    return $prefix . '_' . bin2hex(random_bytes(6));
}

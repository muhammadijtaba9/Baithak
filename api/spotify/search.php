<?php
declare(strict_types=1);
require_once dirname(__DIR__) . '/bootstrap.php';

$db = DB::get();
resolveCurrentUser($db);

function spotifyTokenCachePath(): string {
    return baithakStorageDir() . '/spotify_token.json';
}

function getSpotifyAccessToken(bool $forceRefresh = false): string {
    $cacheFile = spotifyTokenCachePath();
    if (!$forceRefresh && file_exists($cacheFile)) {
        $cached = json_decode((string)file_get_contents($cacheFile), true);
        if (is_array($cached) && !empty($cached['access_token']) && ($cached['expires_at'] ?? 0) > time() + 60) {
            return (string)$cached['access_token'];
        }
    }

    $clientId = (string)env('SPOTIFY_CLIENT_ID', '');
    $clientSecret = (string)env('SPOTIFY_CLIENT_SECRET', '');
    if ($clientId === '' || $clientSecret === '') {
        jsonOut(['ok' => false, 'error' => 'Spotify credentials missing in .env'], 500);
    }

    $ch = curl_init('https://accounts.spotify.com/api/token');
    curl_setopt_array($ch, [
        CURLOPT_POST => true,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_HTTPHEADER => [
            'Authorization: Basic ' . base64_encode($clientId . ':' . $clientSecret),
            'Content-Type: application/x-www-form-urlencoded'
        ],
        CURLOPT_POSTFIELDS => 'grant_type=client_credentials',
        CURLOPT_IPRESOLVE => CURL_IPRESOLVE_V4,
        CURLOPT_CONNECTTIMEOUT => 4,
        CURLOPT_TIMEOUT => 6
    ]);
    $res = curl_exec($ch);
    $curlErr = curl_error($ch);
    $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);

    if ($res === false) {
        jsonOut([
            'ok' => false,
            'error' => 'Spotify token network error: ' . ($curlErr !== '' ? $curlErr : 'cURL request failed')
        ], 502);
    }

    $data = json_decode((string)$res, true);
    if ($code !== 200 || empty($data['access_token'])) {
        jsonOut([
            'ok' => false,
            'error' => 'Spotify token request failed: ' . ($data['error_description'] ?? $data['error'] ?? ('HTTP ' . $code))
        ], 502);
    }

    $storageDir = dirname($cacheFile);
    if (!is_dir($storageDir)) {
        @mkdir($storageDir, 0775, true);
    }
    if (is_dir($storageDir) && is_writable($storageDir)) {
        @file_put_contents($cacheFile, json_encode([
            'access_token' => $data['access_token'],
            'expires_at' => time() + (int)($data['expires_in'] ?? 3600)
        ]));
    }

    return (string)$data['access_token'];
}

function spotifySearchRequest(string $query, string $token, int $limit = 10): array {
    $url = 'https://api.spotify.com/v1/search?type=track&limit=' . $limit . '&q=' . rawurlencode($query);
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_HTTPHEADER => [
            'Authorization: Bearer ' . $token
        ],
        CURLOPT_IPRESOLVE => CURL_IPRESOLVE_V4,
        CURLOPT_CONNECTTIMEOUT => 4,
        CURLOPT_TIMEOUT => 6
    ]);
    $res = curl_exec($ch);
    $curlErr = curl_error($ch);
    $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);

    return [$code, $res, $curlErr];
}

$q = trim((string)($_GET['q'] ?? ''));
if ($q === '') {
    $q = 'Taimour Baig';
}
$limit = max(1, min(20, (int)($_GET['limit'] ?? 10)));

$searchCacheFile = baithakStorageDir() . '/spotify_search_cache.json';
$cacheKey = md5(strtolower($q) . ':' . $limit);
$searchCache = [];
if (file_exists($searchCacheFile)) {
    $decodedCache = json_decode((string)@file_get_contents($searchCacheFile), true);
    if (is_array($decodedCache)) {
        $searchCache = $decodedCache;
        $entry = $searchCache[$cacheKey] ?? null;
        if (is_array($entry) && (time() - (int)($entry['ts'] ?? 0)) < 300 && isset($entry['tracks'])) {
            jsonOut(['ok' => true, 'tracks' => $entry['tracks'], 'cached' => true]);
        }
    }
}

$token = getSpotifyAccessToken(false);
[$code, $res, $curlErr] = spotifySearchRequest($q, $token, $limit);

if ($code === 401) {
    @unlink(spotifyTokenCachePath());
    $token = getSpotifyAccessToken(true);
    [$code, $res, $curlErr] = spotifySearchRequest($q, $token, $limit);
}

if ($res === false) {
    jsonOut([
        'ok' => false,
        'error' => 'Spotify search network error: ' . ($curlErr !== '' ? $curlErr : 'cURL request failed')
    ], 502);
}

$data = json_decode((string)$res, true);
if ($code !== 200 || !isset($data['tracks']['items'])) {
    $msg = $data['error']['message'] ?? ('HTTP ' . $code);
    jsonOut(['ok' => false, 'error' => 'Spotify search failed (' . $msg . ')'], 502);
}

$tracks = [];
foreach ($data['tracks']['items'] as $item) {
    $artists = array_map(fn($a) => $a['name'], $item['artists'] ?? []);
    $images = $item['album']['images'] ?? [];
    $albumArt = $images[1]['url'] ?? ($images[0]['url'] ?? '');
    $tracks[] = [
        'id' => $item['id'] ?? '',
        'uri' => $item['uri'] ?? '',
        'title' => $item['name'] ?? '',
        'artist' => implode(', ', $artists),
        'album' => $item['album']['name'] ?? '',
        'albumArt' => $albumArt,
        'previewUrl' => $item['preview_url'] ?? '',
        'spotifyUrl' => $item['external_urls']['spotify'] ?? '',
        'durationMs' => $item['duration_ms'] ?? 0
    ];
}

$searchCache[$cacheKey] = ['ts' => time(), 'tracks' => $tracks];
if (count($searchCache) > 80) {
    $searchCache = array_slice($searchCache, -50, null, true);
}
$storageDir = dirname($searchCacheFile);
if (!is_dir($storageDir)) {
    @mkdir($storageDir, 0775, true);
}
@file_put_contents($searchCacheFile, json_encode($searchCache));

jsonOut(['ok' => true, 'tracks' => $tracks]);

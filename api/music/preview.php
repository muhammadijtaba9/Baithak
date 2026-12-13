<?php
declare(strict_types=1);
require_once dirname(__DIR__) . '/bootstrap.php';

$db = DB::get();
resolveCurrentUser($db);

$title = trim((string)($_GET['title'] ?? ''));
$artist = trim((string)($_GET['artist'] ?? ''));
$q = trim((string)($_GET['q'] ?? trim($title . ' ' . $artist)));
$wantFull = ($_GET['full'] ?? '1') !== '0';

if ($q === '') {
    jsonOut(['ok' => false, 'error' => 'Track query is required'], 422);
}

$cacheFile = baithakStorageDir() . '/audio_preview_cache.json';
$cacheKey = md5('v3|' . strtolower($q));
$cache = [];
if (file_exists($cacheFile)) {
    $decoded = json_decode((string)@file_get_contents($cacheFile), true);
    if (is_array($decoded)) {
        $cache = $decoded;
        $hit = $cache[$cacheKey] ?? null;
        if (
            is_array($hit) &&
            (time() - (int)($hit['ts'] ?? 0)) < 86400 &&
            (!empty($hit['previewUrl']) || !empty($hit['youtubeId'])) &&
            (!$wantFull || isset($hit['youtubeCandidates']))
        ) {
            jsonOut([
                'ok' => true,
                'previewUrl' => (string)($hit['previewUrl'] ?? ''),
                'youtubeId' => (string)($hit['youtubeId'] ?? ''),
                'youtubeCandidates' => array_values((array)($hit['youtubeCandidates'] ?? [])),
                'youtubeDurationSec' => (int)($hit['youtubeDurationSec'] ?? 0),
                'source' => (string)($hit['source'] ?? 'cache')
            ]);
        }
    }
}

function fetchHttpRaw(string $url, int $timeout = 6): array {
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_CONNECTTIMEOUT => 3,
        CURLOPT_TIMEOUT => $timeout,
        CURLOPT_IPRESOLVE => CURL_IPRESOLVE_V4,
        CURLOPT_FOLLOWLOCATION => true,
        CURLOPT_USERAGENT => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
    ]);
    $res = curl_exec($ch);
    $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    return [$code, is_string($res) ? $res : ''];
}

function fetchJsonUrl(string $url): ?array {
    [$code, $res] = fetchHttpRaw($url, 5);
    if ($code !== 200 || $res === '') return null;
    $data = json_decode($res, true);
    return is_array($data) ? $data : null;
}

function parseDurationTextToSec(string $text): int {
    $parts = array_reverse(array_map('intval', explode(':', trim($text))));
    $sec = 0;
    $mult = 1;
    foreach ($parts as $p) {
        $sec += $p * $mult;
        $mult *= 60;
    }
    return $sec;
}

function collectYouTubeVideoRenderers(mixed $node, array &$out, int $limit = 16): void {
    if (!is_array($node) || count($out) >= $limit) return;
    if (isset($node['videoRenderer']) && is_array($node['videoRenderer'])) {
        $out[] = $node['videoRenderer'];
        return;
    }
    foreach ($node as $child) {
        if (is_array($child)) {
            collectYouTubeVideoRenderers($child, $out, $limit);
            if (count($out) >= $limit) return;
        }
    }
}

function scoreYouTubeCandidate(string $vidTitle, int $durSec, string $targetTitle, string $targetArtist, int $orderIdx): int {
    $score = max(0, 20 - $orderIdx);
    $lowerVid = strtolower($vidTitle);
    $lowerTitle = strtolower($targetTitle);
    $lowerArtist = strtolower($targetArtist);

    if ($lowerTitle !== '' && str_contains($lowerVid, $lowerTitle)) {
        $score += 40;
    } else {
        $words = array_filter(preg_split('/[\s\-\(\)\[\],]+/', $lowerTitle) ?: [], fn($w) => strlen($w) >= 3);
        foreach ($words as $w) {
            if (str_contains($lowerVid, $w)) $score += 10;
        }
    }

    if ($lowerArtist !== '') {
        $artists = array_filter(preg_split('/[,&]+/', $lowerArtist) ?: []);
        foreach ($artists as $a) {
            $a = trim($a);
            if ($a !== '' && str_contains($lowerVid, $a)) $score += 12;
        }
    }

    if (str_contains($lowerVid, 'lyrics') || str_contains($lowerVid, 'audio')) $score += 8;
    if (str_contains($lowerVid, 'slowed') || str_contains($lowerVid, 'reverb') || str_contains($lowerVid, 'mashup')) $score -= 25;
    if (str_contains($lowerVid, 'playlist') || str_contains($lowerVid, 'jukebox') || str_contains($lowerVid, '1 hour')) $score -= 40;
    if ($durSec > 0 && ($durSec < 60 || $durSec > 660)) $score -= 35;

    return $score;
}

function findYouTubeFullCandidates(string $query, string $title = '', string $artist = ''): array {
    [$code, $html] = fetchHttpRaw('https://www.youtube.com/results?search_query=' . rawurlencode(trim($query)), 6);
    if ($code !== 200 || $html === '') {
        return ['ids' => [], 'durationSec' => 0];
    }

    $scored = [];
    if (preg_match('/var ytInitialData\s*=\s*(\{.+?\});<\/script>/s', $html, $jm)) {
        $ytData = json_decode($jm[1], true);
        if (is_array($ytData)) {
            $renderers = [];
            collectYouTubeVideoRenderers($ytData, $renderers, 16);
            $seen = [];
            foreach ($renderers as $idx => $vr) {
                $vid = (string)($vr['videoId'] ?? '');
                if (!preg_match('/^[a-zA-Z0-9_-]{11}$/', $vid) || isset($seen[$vid])) continue;
                $seen[$vid] = true;

                $runs = $vr['title']['runs'] ?? [];
                $vidTitle = '';
                foreach ($runs as $r) {
                    $vidTitle .= (string)($r['text'] ?? '');
                }
                if ($vidTitle === '') {
                    $vidTitle = (string)($vr['title']['simpleText'] ?? '');
                }
                $lenText = (string)($vr['lengthText']['simpleText'] ?? '');
                $durSec = $lenText !== '' ? parseDurationTextToSec($lenText) : 0;

                if ($durSec > 0 && ($durSec < 45 || $durSec > 900)) {
                    continue;
                }
                $scored[] = [
                    'id' => $vid,
                    'dur' => $durSec,
                    'score' => scoreYouTubeCandidate($vidTitle, $durSec, $title, $artist, $idx),
                    'idx' => $idx
                ];
            }
        }
    }

    if (!empty($scored)) {
        usort($scored, fn($a, $b) => ($b['score'] <=> $a['score']) ?: ($a['idx'] <=> $b['idx']));
        $top = array_slice($scored, 0, 5);
        return [
            'ids' => array_map(fn($x) => $x['id'], $top),
            'durationSec' => (int)($top[0]['dur'] ?? 0)
        ];
    }

    if (preg_match_all('/"videoId":"([a-zA-Z0-9_-]{11})"/', $html, $m)) {
        $ids = array_slice(array_values(array_unique($m[1])), 0, 5);
        return ['ids' => $ids, 'durationSec' => 0];
    }

    return ['ids' => [], 'durationSec' => 0];
}

$previewUrl = (string)($cache[$cacheKey]['previewUrl'] ?? '');
$source = (string)($cache[$cacheKey]['source'] ?? '');
$youtubeCandidates = array_values((array)($cache[$cacheKey]['youtubeCandidates'] ?? []));
$youtubeId = (string)($cache[$cacheKey]['youtubeId'] ?? '');
$youtubeDurationSec = (int)($cache[$cacheKey]['youtubeDurationSec'] ?? 0);

if ($previewUrl === '') {
    $itData = fetchJsonUrl('https://itunes.apple.com/search?media=music&entity=song&limit=3&term=' . rawurlencode($q));
    if (!empty($itData['results'][0]['previewUrl'])) {
        $previewUrl = (string)$itData['results'][0]['previewUrl'];
        $source = 'itunes';
    }
}

if ($previewUrl === '') {
    $dzData = fetchJsonUrl('https://api.deezer.com/search?limit=3&q=' . rawurlencode($q));
    if (!empty($dzData['data'][0]['preview'])) {
        $previewUrl = (string)$dzData['data'][0]['preview'];
        $source = 'deezer';
    }
}

if ($wantFull && empty($youtubeCandidates)) {
    $yt = findYouTubeFullCandidates($q, $title !== '' ? $title : $q, $artist);
    if (!empty($yt['ids'])) {
        $youtubeCandidates = $yt['ids'];
        $youtubeId = $youtubeCandidates[0];
        $youtubeDurationSec = (int)$yt['durationSec'];
        if ($source === '') $source = 'youtube';
    }
}

if ($previewUrl !== '' || $youtubeId !== '') {
    $cache[$cacheKey] = [
        'ts' => time(),
        'previewUrl' => $previewUrl,
        'youtubeId' => $youtubeId,
        'youtubeCandidates' => $youtubeCandidates,
        'youtubeDurationSec' => $youtubeDurationSec,
        'source' => $source
    ];
    if (count($cache) > 150) {
        $cache = array_slice($cache, -100, null, true);
    }
    @file_put_contents($cacheFile, json_encode($cache), LOCK_EX);
}

jsonOut([
    'ok' => true,
    'previewUrl' => $previewUrl,
    'youtubeId' => $youtubeId,
    'youtubeCandidates' => $youtubeCandidates,
    'youtubeDurationSec' => $youtubeDurationSec,
    'source' => $source
]);

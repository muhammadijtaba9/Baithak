<?php
declare(strict_types=1);
require_once dirname(__DIR__) . '/bootstrap.php';

$db = DB::get();
$user = resolveCurrentUser($db);
$uid = $user['id'];
$action = (string)($_GET['action'] ?? 'status');

$isHttps = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
    || strtolower((string)($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '')) === 'https';
$host = (string)($_SERVER['HTTP_HOST'] ?? '127.0.0.1:8000');
$redirectUri = ($isHttps ? 'https' : 'http') . '://' . $host . '/api/spotify/callback.php';

if ($action === 'disconnect') {
    requirePost();
    requireCsrf();
    unset($_SESSION['spotify_oauth'], $_SESSION['spotify_user_token']);
    $db->users->updateOne(['_id' => $uid], [
        '$set' => [
            'spotifyLinked' => false,
            'spotifyProduct' => '',
            'spotifyName' => '',
            'spotifyOAuth' => null
        ]
    ]);
    jsonOut([
        'ok' => true,
        'connected' => false,
        'isPremium' => false,
        'product' => '',
        'displayName' => '',
        'accessToken' => '',
        'redirectUri' => $redirectUri
    ]);
}

if ($action === 'mark_free') {
    requirePost();
    requireCsrf();
    $oauth = getSpotifyOAuthSession($user);
    if (is_array($oauth)) {
        $oauth['product'] = 'free';
        $_SESSION['spotify_oauth'] = $oauth;
        $db->users->updateOne(['_id' => $uid], [
            '$set' => [
                'spotifyProduct' => 'free',
                'spotifyOAuth' => $oauth
            ]
        ]);
    }
    jsonOut(['ok' => true, 'isPremium' => false, 'product' => 'free']);
}

$oauth = getSpotifyOAuthSession($user);
if (!is_array($oauth) || empty($oauth['access_token'])) {
    jsonOut([
        'ok' => true,
        'connected' => false,
        'isPremium' => false,
        'product' => '',
        'displayName' => '',
        'accessToken' => '',
        'redirectUri' => $redirectUri
    ]);
}

$expiresAt = (int)($oauth['expires_at'] ?? 0);
if ($expiresAt <= time() + 60 && !empty($oauth['refresh_token'])) {
    $clientId = (string)env('SPOTIFY_CLIENT_ID', '');
    $clientSecret = (string)env('SPOTIFY_CLIENT_SECRET', '');
    if ($clientId !== '' && $clientSecret !== '') {
        $ch = curl_init('https://accounts.spotify.com/api/token');
        curl_setopt_array($ch, [
            CURLOPT_POST => true,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_HTTPHEADER => [
                'Authorization: Basic ' . base64_encode($clientId . ':' . $clientSecret),
                'Content-Type: application/x-www-form-urlencoded'
            ],
            CURLOPT_POSTFIELDS => http_build_query([
                'grant_type' => 'refresh_token',
                'refresh_token' => (string)$oauth['refresh_token']
            ]),
            CURLOPT_IPRESOLVE => CURL_IPRESOLVE_V4,
            CURLOPT_TIMEOUT => 8
        ]);
        $res = curl_exec($ch);
        curl_close($ch);
        $data = json_decode((string)$res, true);
        if (!empty($data['access_token'])) {
            $oauth['access_token'] = (string)$data['access_token'];
            if (!empty($data['refresh_token'])) {
                $oauth['refresh_token'] = (string)$data['refresh_token'];
            }
            $oauth['expires_at'] = time() + (int)($data['expires_in'] ?? 3600);
            $_SESSION['spotify_oauth'] = $oauth;
            $db->users->updateOne(['_id' => $uid], ['$set' => ['spotifyOAuth' => $oauth]]);
        }
    }
}

$product = strtolower((string)($oauth['product'] ?? ''));
$isPremium = isSpotifyProductPremium($product);

jsonOut([
    'ok' => true,
    'connected' => true,
    'isPremium' => $isPremium,
    'product' => $product,
    'displayName' => (string)($oauth['display_name'] ?? 'Spotify User'),
    'accessToken' => $isPremium ? (string)$oauth['access_token'] : '',
    'redirectUri' => $redirectUri
]);

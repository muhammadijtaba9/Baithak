<?php
declare(strict_types=1);
require_once dirname(__DIR__) . '/bootstrap.php';

$db = DB::get();
$user = resolveCurrentUser($db);
$uid = $user['id'];

if (!empty($_GET['error'])) {
    header('Location: /?spotify_error=' . rawurlencode('Spotify authorization denied: ' . (string)$_GET['error']));
    exit;
}

$code = trim((string)($_GET['code'] ?? ''));
$returnedState = trim((string)($_GET['state'] ?? ''));
$expectedState = (string)($_SESSION['spotify_oauth_state'] ?? '');
if ($code === '' || $expectedState === '' || !hash_equals($expectedState, $returnedState)) {
    header('Location: /?spotify_error=' . rawurlencode('Invalid Spotify authorization state. Please try connecting again.'));
    exit;
}
unset($_SESSION['spotify_oauth_state']);

$clientId = (string)env('SPOTIFY_CLIENT_ID', '');
$clientSecret = (string)env('SPOTIFY_CLIENT_SECRET', '');
if ($clientId === '' || $clientSecret === '') {
    header('Location: /?spotify_error=' . rawurlencode('Spotify credentials missing on server.'));
    exit;
}

$isHttps = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
    || strtolower((string)($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '')) === 'https';
$host = (string)($_SERVER['HTTP_HOST'] ?? '127.0.0.1:8000');
$redirectUri = (string)($_SESSION['spotify_redirect_uri'] ?? (($isHttps ? 'https' : 'http') . '://' . $host . '/api/spotify/callback.php'));
unset($_SESSION['spotify_redirect_uri']);

$ch = curl_init('https://accounts.spotify.com/api/token');
curl_setopt_array($ch, [
    CURLOPT_POST => true,
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_HTTPHEADER => [
        'Authorization: Basic ' . base64_encode($clientId . ':' . $clientSecret),
        'Content-Type: application/x-www-form-urlencoded'
    ],
    CURLOPT_POSTFIELDS => http_build_query([
        'grant_type' => 'authorization_code',
        'code' => $code,
        'redirect_uri' => $redirectUri
    ]),
    CURLOPT_IPRESOLVE => CURL_IPRESOLVE_V4,
    CURLOPT_TIMEOUT => 10
]);
$res = curl_exec($ch);
$curlErr = curl_error($ch);
curl_close($ch);

if ($res === false) {
    header('Location: /?spotify_error=' . rawurlencode('Spotify network error: ' . $curlErr));
    exit;
}

$data = json_decode((string)$res, true);
if (empty($data['access_token'])) {
    $errMsg = (string)($data['error_description'] ?? $data['error'] ?? 'Token exchange failed');
    header('Location: /?spotify_error=' . rawurlencode('Spotify connect failed: ' . $errMsg));
    exit;
}

$accessToken = (string)$data['access_token'];
$refreshToken = (string)($data['refresh_token'] ?? '');
$expiresAt = time() + (int)($data['expires_in'] ?? 3600);

// Fetch user profile to confirm Spotify access and tier (handling 2026 /v1/me omitting `product`)
$meCh = curl_init('https://api.spotify.com/v1/me');
curl_setopt_array($meCh, [
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_HTTPHEADER => ['Authorization: Bearer ' . $accessToken],
    CURLOPT_IPRESOLVE => CURL_IPRESOLVE_V4,
    CURLOPT_TIMEOUT => 8
]);
$meRes = curl_exec($meCh);
$meCode = (int)curl_getinfo($meCh, CURLINFO_HTTP_CODE);
curl_close($meCh);

if ($meCode === 401 || $meCode === 403) {
    $errBody = json_decode((string)$meRes, true);
    $detail = is_array($errBody) ? (string)($errBody['error']['message'] ?? '') : '';
    $msg = $meCode === 403
        ? 'Spotify blocked this account (HTTP 403). If your Spotify app is in Development Mode, add this Spotify account under Users & Access in the Spotify Developer Dashboard.'
        : ('Spotify authorization failed (HTTP ' . $meCode . ($detail !== '' ? ': ' . $detail : '') . ').');
    header('Location: /?spotify_error=' . rawurlencode($msg));
    exit;
}

$me = json_decode((string)$meRes, true);
if (!is_array($me) || $meCode < 200 || $meCode >= 300) {
    header('Location: /?spotify_error=' . rawurlencode('Could not read your Spotify profile (HTTP ' . $meCode . '). Please try connecting again.'));
    exit;
}

$rawProduct = strtolower(trim((string)($me['product'] ?? '')));
if ($rawProduct === 'free' || $rawProduct === 'open') {
    $product = 'free';
} elseif ($rawProduct !== '') {
    $product = 'premium';
} else {
    // Spotify 2026 /v1/me omits `product`; probe playback endpoint — 403 PREMIUM_REQUIRED indicates Free, 200/204 allows SDK check
    $plCh = curl_init('https://api.spotify.com/v1/me/player');
    curl_setopt_array($plCh, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_HTTPHEADER => ['Authorization: Bearer ' . $accessToken],
        CURLOPT_IPRESOLVE => CURL_IPRESOLVE_V4,
        CURLOPT_TIMEOUT => 6
    ]);
    $plRes = curl_exec($plCh);
    $plCode = (int)curl_getinfo($plCh, CURLINFO_HTTP_CODE);
    curl_close($plCh);
    $plData = json_decode((string)$plRes, true);
    $plReason = strtoupper((string)($plData['error']['reason'] ?? ''));
    if ($plCode === 403 && ($plReason === 'PREMIUM_REQUIRED' || str_contains(strtolower((string)($plData['error']['message'] ?? '')), 'premium'))) {
        $product = 'free';
    } else {
        $product = 'premium';
    }
}
$displayName = trim((string)($me['display_name'] ?? $me['id'] ?? 'Spotify User'));

$oauthData = [
    'access_token' => $accessToken,
    'refresh_token' => $refreshToken,
    'expires_at' => $expiresAt,
    'product' => $product,
    'display_name' => $displayName,
    'spotify_id' => (string)($me['id'] ?? '')
];
$_SESSION['spotify_oauth'] = $oauthData;

$db->users->updateOne(['_id' => $uid], [
    '$set' => [
        'spotifyLinked' => true,
        'spotifyProduct' => $product,
        'spotifyName' => $displayName,
        'spotifyOAuth' => $oauthData
    ]
]);

header('Location: /?spotify=connected&tier=' . rawurlencode($product));
exit;

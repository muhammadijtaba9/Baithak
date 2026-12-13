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

// Fetch user profile to detect Premium vs Free tier
$meCh = curl_init('https://api.spotify.com/v1/me');
curl_setopt_array($meCh, [
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_HTTPHEADER => ['Authorization: Bearer ' . $accessToken],
    CURLOPT_IPRESOLVE => CURL_IPRESOLVE_V4,
    CURLOPT_TIMEOUT => 8
]);
$meRes = curl_exec($meCh);
curl_close($meCh);
$me = json_decode((string)$meRes, true);
$product = strtolower((string)($me['product'] ?? 'free'));
$displayName = trim((string)($me['display_name'] ?? $me['id'] ?? 'Spotify User'));

$_SESSION['spotify_oauth'] = [
    'access_token' => $accessToken,
    'refresh_token' => $refreshToken,
    'expires_at' => $expiresAt,
    'product' => $product,
    'display_name' => $displayName,
    'spotify_id' => (string)($me['id'] ?? '')
];

$db->users->updateOne(['_id' => $uid], [
    '$set' => [
        'spotifyLinked' => true,
        'spotifyProduct' => $product,
        'spotifyName' => $displayName
    ]
]);

header('Location: /?spotify=connected&tier=' . rawurlencode($product));
exit;

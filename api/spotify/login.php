<?php
declare(strict_types=1);
require_once dirname(__DIR__) . '/bootstrap.php';

$db = DB::get();
resolveCurrentUser($db);

$clientId = (string)env('SPOTIFY_CLIENT_ID', '');
if ($clientId === '') {
    jsonOut(['ok' => false, 'error' => 'Spotify Client ID is missing in environment config.'], 500);
}

$isHttps = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
    || strtolower((string)($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '')) === 'https';
$host = (string)($_SERVER['HTTP_HOST'] ?? '127.0.0.1:8000');
$dynamicCallback = ($isHttps ? 'https' : 'http') . '://' . $host . '/api/spotify/callback.php';

$envRedirect = trim((string)env('SPOTIFY_REDIRECT_URI', ''));
$redirectUri = $dynamicCallback;
if ($envRedirect !== '') {
    $envHost = (string)(parse_url($envRedirect, PHP_URL_HOST) ?? '');
    $envPort = parse_url($envRedirect, PHP_URL_PORT);
    $curHost = (string)(parse_url($dynamicCallback, PHP_URL_HOST) ?? '');
    $curPort = parse_url($dynamicCallback, PHP_URL_PORT);
    if ($envHost === $curHost && $envPort === $curPort) {
        $redirectUri = $envRedirect;
    }
}

$oauthState = bin2hex(random_bytes(16));
$_SESSION['spotify_oauth_state'] = $oauthState;
$_SESSION['spotify_redirect_uri'] = $redirectUri;

$scopes = implode(' ', [
    'streaming',
    'user-read-email',
    'user-read-private',
    'user-modify-playback-state',
    'user-read-playback-state'
]);

$authUrl = 'https://accounts.spotify.com/authorize?' . http_build_query([
    'response_type' => 'code',
    'client_id' => $clientId,
    'scope' => $scopes,
    'redirect_uri' => $redirectUri,
    'state' => $oauthState,
    'show_dialog' => 'true'
]);

header('Location: ' . $authUrl);
exit;

<?php
declare(strict_types=1);
require_once __DIR__ . '/bootstrap.php';
require_once dirname(__DIR__) . '/config/mailer.php';

$db = DB::get();
$action = (string)($_GET['action'] ?? 'me');
$body = getJsonBody();

if ($action === 'me') {
    if (!isAuthenticated()) {
        jsonOut(['ok' => true, 'loggedOut' => true, 'user' => null, 'csrfToken' => csrfToken()]);
    }
    $user = resolveCurrentUser($db);
    jsonOut(['ok' => true, 'user' => sanitizeUser($user), 'csrfToken' => csrfToken()]);
}

if ($action === 'login') {
    requirePost();
    checkRateLimit('login', 12, 300);

    $email = strtolower(trim((string)($body['email'] ?? '')));
    $pass = (string)($body['password'] ?? '');
    if ($email === '' || $pass === '') {
        jsonOut(['ok' => false, 'error' => 'Email and password are required.'], 422);
    }
    $user = $db->users->findOne(['email' => $email]);
    if (!$user || !password_verify($pass, (string)($user['password'] ?? ''))) {
        jsonOut(['ok' => false, 'error' => 'Invalid email or password.'], 401);
    }

    $userArr = normalizeDoc($user);
    $uid = (string)($userArr['id'] ?? $userArr['_id'] ?? '');
    $reactivated = false;
    if (!empty($userArr['deactivated'])) {
        $db->users->updateOne(['_id' => $uid], ['$set' => ['deactivated' => false]]);
        $user = $db->users->findOne(['_id' => $uid]);
        $reactivated = true;
    }

    session_regenerate_id(true);
    $_SESSION['user_id'] = $uid;
    $_SESSION['csrf_token'] = bin2hex(random_bytes(32));
    jsonOut([
        'ok' => true,
        'reactivated' => $reactivated,
        'user' => sanitizeUser($user),
        'csrfToken' => csrfToken()
    ]);
}

if ($action === 'register') {
    requirePost();
    checkRateLimit('register', 10, 600);

    $name = trim((string)($body['name'] ?? ''));
    $rawHandle = (string)($body['handle'] ?? '');
    $cleanHandle = ltrim(strtolower((string)preg_replace('/[^a-zA-Z0-9._]/', '', $rawHandle)), '@');
    $handle = '@' . $cleanHandle;
    $email = strtolower(trim((string)($body['email'] ?? '')));
    $pass = (string)($body['password'] ?? '');

    if ($name === '' || strlen($cleanHandle) < 2 || strlen($pass) < 6) {
        jsonOut(['ok' => false, 'error' => 'Please enter a valid name, handle (2+ chars), and password (6+ chars).'], 422);
    }

    [$validEmail, $emailErr] = validateRealEmail($email);
    if (!$validEmail) {
        jsonOut(['ok' => false, 'error' => $emailErr], 422);
    }

    if ($db->users->findOne(['email' => $email])) {
        jsonOut(['ok' => false, 'error' => 'Email already registered.'], 409);
    }
    if ($db->users->findOne(['handle' => $handle])) {
        jsonOut(['ok' => false, 'error' => 'Handle already taken.'], 409);
    }

    $otp = (string)random_int(100000, 999999);
    $now = time();

    // Remove any older pending registration for this email
    $db->pending_verifications->deleteOne(['email' => $email]);

    $pendingDoc = [
        '_id' => uid('pv'),
        'name' => $name,
        'handle' => $handle,
        'email' => $email,
        'passwordHash' => password_hash($pass, PASSWORD_BCRYPT),
        'otpHash' => password_hash($otp, PASSWORD_BCRYPT),
        'attempts' => 0,
        'expiresAt' => $now + 600,
        'resendAfter' => $now + 30,
        'createdAt' => new MongoDB\BSON\UTCDateTime()
    ];
    $db->pending_verifications->insertOne($pendingDoc);

    $mailRes = sendVerificationEmail($email, $name, $otp);
    if (!$mailRes['ok']) {
        jsonOut(['ok' => false, 'error' => $mailRes['error'] ?? 'Could not send verification email.'], 502);
    }

    jsonOut([
        'ok' => true,
        'requiresVerification' => true,
        'email' => $email,
        'delivery' => $mailRes['delivery'] ?? 'outbox'
    ]);
}

if ($action === 'verify_email') {
    requirePost();
    checkRateLimit('verify_email', 15, 600);

    $email = strtolower(trim((string)($body['email'] ?? '')));
    $code = trim((string)($body['code'] ?? ''));
    if ($email === '' || !preg_match('/^\d{6}$/', $code)) {
        jsonOut(['ok' => false, 'error' => 'Enter your email and the 6-digit verification code.'], 422);
    }

    $pending = $db->pending_verifications->findOne(['email' => $email]);
    if (!$pending) {
        jsonOut(['ok' => false, 'error' => 'No pending verification found for this email. Please sign up again.'], 404);
    }
    $p = normalizeDoc($pending);
    if (time() > (int)($p['expiresAt'] ?? 0)) {
        $db->pending_verifications->deleteOne(['email' => $email]);
        jsonOut(['ok' => false, 'error' => 'Verification code expired. Please register again.'], 410);
    }

    $attempts = (int)($p['attempts'] ?? 0);
    if ($attempts >= 5) {
        $db->pending_verifications->deleteOne(['email' => $email]);
        jsonOut(['ok' => false, 'error' => 'Too many invalid codes. Please register again.'], 429);
    }

    if (!password_verify($code, (string)($p['otpHash'] ?? ''))) {
        $db->pending_verifications->updateOne(['email' => $email], ['$set' => ['attempts' => $attempts + 1]]);
        $left = 4 - $attempts;
        jsonOut(['ok' => false, 'error' => 'Invalid verification code.' . ($left > 0 ? " ($left attempts left)" : '')], 422);
    }

    if ($db->users->findOne(['email' => $email])) {
        $db->pending_verifications->deleteOne(['email' => $email]);
        jsonOut(['ok' => false, 'error' => 'Email is already registered.'], 409);
    }
    if ($db->users->findOne(['handle' => $p['handle']])) {
        $db->pending_verifications->deleteOne(['email' => $email]);
        jsonOut(['ok' => false, 'error' => 'Handle was just claimed by another user. Please choose another.'], 409);
    }

    $id = uid('u');
    $colors = ['#0E8A8C', '#F2A93B', '#137A63', '#266D8A', '#D98A1E'];
    $doc = [
        '_id' => $id,
        'name' => $p['name'],
        'handle' => $p['handle'],
        'email' => $email,
        'emailVerified' => true,
        'password' => $p['passwordHash'],
        'bio' => 'New to Baithak — finding my circle.',
        'color' => $colors[array_rand($colors)],
        'avatar' => '',
        'avatarRatio' => 'circle',
        'verified' => false,
        'role' => 'member',
        'isPrivate' => false,
        'followers' => [],
        'following' => ['u_demo'],
        'followRequests' => [],
        'createdAt' => new MongoDB\BSON\UTCDateTime()
    ];
    $db->users->insertOne($doc);
    $db->pending_verifications->deleteOne(['email' => $email]);

    session_regenerate_id(true);
    $_SESSION['user_id'] = $id;
    $_SESSION['csrf_token'] = bin2hex(random_bytes(32));
    jsonOut(['ok' => true, 'user' => sanitizeUser($doc), 'csrfToken' => csrfToken()], 201);
}

if ($action === 'resend_code') {
    requirePost();
    checkRateLimit('resend_code', 6, 600);

    $email = strtolower(trim((string)($body['email'] ?? '')));
    $pending = $db->pending_verifications->findOne(['email' => $email]);
    if (!$pending) {
        jsonOut(['ok' => false, 'error' => 'No pending verification for this email.'], 404);
    }
    $p = normalizeDoc($pending);
    if (time() < (int)($p['resendAfter'] ?? 0)) {
        $wait = (int)$p['resendAfter'] - time();
        jsonOut(['ok' => false, 'error' => "Please wait {$wait}s before requesting a new code."], 429);
    }

    $otp = (string)random_int(100000, 999999);
    $now = time();
    $db->pending_verifications->updateOne(
        ['email' => $email],
        ['$set' => [
            'otpHash' => password_hash($otp, PASSWORD_BCRYPT),
            'attempts' => 0,
            'expiresAt' => $now + 600,
            'resendAfter' => $now + 30
        ]]
    );
    $mailRes = sendVerificationEmail($email, (string)$p['name'], $otp);
    if (!$mailRes['ok']) {
        jsonOut(['ok' => false, 'error' => $mailRes['error'] ?? 'Could not send email.'], 502);
    }
    jsonOut(['ok' => true, 'delivery' => $mailRes['delivery'] ?? 'outbox']);
}

if ($action === 'update_profile') {
    requirePost();
    requireCsrf();
    $currentUser = resolveCurrentUser($db);
    $uid = $currentUser['id'];
    $update = [];
    if (isset($body['name'])) {
        $name = trim((string)$body['name']);
        if ($name === '') {
            jsonOut(['ok' => false, 'error' => 'Display name cannot be empty.'], 422);
        }
        $update['name'] = $name;
    }
    if (isset($body['bio'])) {
        $update['bio'] = mb_substr(trim((string)$body['bio']), 0, 280);
    }
    if (isset($body['color'])) {
        $color = trim((string)$body['color']);
        if (!preg_match('/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/', $color)) {
            jsonOut(['ok' => false, 'error' => 'Invalid hex color value.'], 422);
        }
        $update['color'] = $color;
    }
    if (array_key_exists('avatar', $body)) {
        $avatar = trim((string)$body['avatar']);
        if ($avatar !== '' && !preg_match('#^/uploads/img_[a-f0-9]+\.(jpg|jpeg|png|webp|gif)$#i', $avatar)) {
            jsonOut(['ok' => false, 'error' => 'Invalid profile picture URL.'], 422);
        }
        $update['avatar'] = $avatar;
    }
    if (array_key_exists('avatarRatio', $body)) {
        $update['avatarRatio'] = normalizeAvatarRatio((string)$body['avatarRatio']);
    }
    if (array_key_exists('isPrivate', $body)) {
        $wasPrivate = !empty($currentUser['isPrivate']);
        $newPrivate = (bool)$body['isPrivate'];
        $update['isPrivate'] = $newPrivate;
        if ($wasPrivate && !$newPrivate) {
            $pendingReqs = array_values((array)($currentUser['followRequests'] ?? []));
            foreach ($pendingReqs as $reqId) {
                if (is_string($reqId) && $reqId !== '' && $reqId !== $uid) {
                    $db->users->updateOne(['_id' => $uid], ['$addToSet' => ['followers' => $reqId]]);
                    $db->users->updateOne(['_id' => $reqId], ['$addToSet' => ['following' => $uid]]);
                }
            }
            $update['followRequests'] = [];
            $db->notifications->updateMany(
                ['userId' => $uid, 'type' => 'follow_request'],
                ['$set' => ['unread' => false, 'resolved' => true]]
            );
        }
    }
    if (!empty($update)) {
        $db->users->updateOne(['_id' => $uid], ['$set' => $update]);

        $postSync = [];
        $storySync = [];
        if (isset($update['name'])) {
            $postSync['authorName'] = $update['name'];
            $storySync['userName'] = $update['name'];
            $db->rooms->updateMany(['hostId' => $uid], ['$set' => ['hostName' => $update['name']]]);
        }
        if (isset($update['color'])) {
            $postSync['authorColor'] = $update['color'];
            $storySync['userColor'] = $update['color'];
        }
        if (array_key_exists('avatar', $update)) {
            $postSync['authorAvatar'] = $update['avatar'];
            $storySync['userAvatar'] = $update['avatar'];
        }
        if (array_key_exists('avatarRatio', $update)) {
            $postSync['authorAvatarRatio'] = $update['avatarRatio'];
            $storySync['userAvatarRatio'] = $update['avatarRatio'];
        }
        if (!empty($postSync)) {
            $db->posts->updateMany(
                ['authorId' => $uid, 'anonymous' => ['$ne' => true]],
                ['$set' => $postSync]
            );
        }
        if (!empty($storySync)) {
            $db->stories->updateMany(['userId' => $uid], ['$set' => $storySync]);
        }
    }
    $user = $db->users->findOne(['_id' => $uid]);
    jsonOut(['ok' => true, 'user' => sanitizeUser($user)]);
}

function verifyOtpRecord(object $collection, array $filter, string $code, string $notFoundMsg, string $expiredMsg): array {
    $pending = $collection->findOne($filter);
    if (!$pending) {
        jsonOut(['ok' => false, 'error' => $notFoundMsg], 404);
    }
    $p = normalizeDoc($pending);
    if (time() > (int)($p['expiresAt'] ?? 0)) {
        $collection->deleteOne($filter);
        jsonOut(['ok' => false, 'error' => $expiredMsg], 410);
    }
    $attempts = (int)($p['attempts'] ?? 0);
    if ($attempts >= 5) {
        $collection->deleteOne($filter);
        jsonOut(['ok' => false, 'error' => 'Too many invalid codes. Please request a new one.'], 429);
    }
    if (!password_verify($code, (string)($p['otpHash'] ?? ''))) {
        $collection->updateOne($filter, ['$set' => ['attempts' => $attempts + 1]]);
        $left = 4 - $attempts;
        jsonOut(['ok' => false, 'error' => 'Invalid verification code.' . ($left > 0 ? " ($left attempts left)" : '')], 422);
    }
    return $p;
}

if ($action === 'forgot_password') {
    requirePost();
    checkRateLimit('forgot_password', 8, 600);

    $email = strtolower(trim((string)($body['email'] ?? '')));
    if (!filter_var($email, FILTER_VALIDATE_EMAIL)) {
        jsonOut(['ok' => false, 'error' => 'Please enter a valid email address.'], 422);
    }
    $targetUser = $db->users->findOne(['email' => $email]);
    if (!$targetUser) {
        jsonOut(['ok' => false, 'error' => 'No account found for this email address.'], 404);
    }
    $uArr = normalizeDoc($targetUser);

    $existing = $db->password_resets->findOne(['email' => $email]);
    if ($existing) {
        $ex = normalizeDoc($existing);
        if (time() < (int)($ex['resendAfter'] ?? 0)) {
            $wait = (int)$ex['resendAfter'] - time();
            jsonOut(['ok' => false, 'error' => "Please wait {$wait}s before requesting another code."], 429);
        }
    }

    $otp = (string)random_int(100000, 999999);
    $now = time();
    $db->password_resets->deleteOne(['email' => $email]);
    $db->password_resets->insertOne([
        '_id' => uid('pr'),
        'email' => $email,
        'userId' => (string)($uArr['id'] ?? $uArr['_id'] ?? ''),
        'otpHash' => password_hash($otp, PASSWORD_BCRYPT),
        'attempts' => 0,
        'expiresAt' => $now + 600,
        'resendAfter' => $now + 30,
        'createdAt' => new MongoDB\BSON\UTCDateTime()
    ]);

    $mailRes = sendPasswordResetEmail($email, (string)($uArr['name'] ?? 'Member'), $otp);
    if (!$mailRes['ok']) {
        jsonOut(['ok' => false, 'error' => $mailRes['error'] ?? 'Could not send reset email.'], 502);
    }

    jsonOut([
        'ok' => true,
        'email' => $email,
        'delivery' => $mailRes['delivery'] ?? 'outbox'
    ]);
}

if ($action === 'reset_password') {
    requirePost();
    checkRateLimit('reset_password', 12, 600);

    $email = strtolower(trim((string)($body['email'] ?? '')));
    $code = trim((string)($body['code'] ?? ''));
    $newPass = (string)($body['newPassword'] ?? '');

    if ($email === '' || !preg_match('/^\d{6}$/', $code)) {
        jsonOut(['ok' => false, 'error' => 'Enter your email and the 6-digit reset code.'], 422);
    }
    if (strlen($newPass) < 6) {
        jsonOut(['ok' => false, 'error' => 'New password must be at least 6 characters.'], 422);
    }

    verifyOtpRecord(
        $db->password_resets,
        ['email' => $email],
        $code,
        'No pending password reset found for this email.',
        'Reset code expired. Please request a new code.'
    );

    $targetUser = $db->users->findOne(['email' => $email]);
    if (!$targetUser) {
        $db->password_resets->deleteOne(['email' => $email]);
        jsonOut(['ok' => false, 'error' => 'Account not found.'], 404);
    }

    $db->users->updateOne(
        ['email' => $email],
        ['$set' => ['password' => password_hash($newPass, PASSWORD_BCRYPT)]]
    );
    $db->password_resets->deleteOne(['email' => $email]);

    jsonOut(['ok' => true, 'message' => 'Password updated! You can now sign in.']);
}

if ($action === 'request_email_change') {
    requirePost();
    requireCsrf();
    checkRateLimit('email_change', 8, 600);

    $currentUser = resolveCurrentUser($db);
    $uid = $currentUser['id'];
    $newEmail = strtolower(trim((string)($body['newEmail'] ?? '')));
    $password = (string)($body['password'] ?? '');

    if ($password === '' || !password_verify($password, (string)($currentUser['password'] ?? ''))) {
        jsonOut(['ok' => false, 'error' => 'Current password is incorrect.'], 401);
    }

    [$validEmail, $emailErr] = validateRealEmail($newEmail);
    if (!$validEmail) {
        jsonOut(['ok' => false, 'error' => $emailErr], 422);
    }
    if ($newEmail === strtolower((string)($currentUser['email'] ?? ''))) {
        jsonOut(['ok' => false, 'error' => 'New email must be different from your current email.'], 422);
    }
    if ($db->users->findOne(['email' => $newEmail])) {
        jsonOut(['ok' => false, 'error' => 'That email is already linked to another account.'], 409);
    }

    $otp = (string)random_int(100000, 999999);
    $now = time();
    $db->pending_email_changes->deleteOne(['userId' => $uid]);
    $db->pending_email_changes->insertOne([
        '_id' => uid('ec'),
        'userId' => $uid,
        'newEmail' => $newEmail,
        'otpHash' => password_hash($otp, PASSWORD_BCRYPT),
        'attempts' => 0,
        'expiresAt' => $now + 600,
        'resendAfter' => $now + 30,
        'createdAt' => new MongoDB\BSON\UTCDateTime()
    ]);

    $mailRes = sendEmailChangeCode($newEmail, (string)($currentUser['name'] ?? 'Member'), $otp);
    if (!$mailRes['ok']) {
        jsonOut(['ok' => false, 'error' => $mailRes['error'] ?? 'Could not send verification email.'], 502);
    }

    jsonOut([
        'ok' => true,
        'newEmail' => $newEmail,
        'delivery' => $mailRes['delivery'] ?? 'outbox'
    ]);
}

if ($action === 'verify_email_change') {
    requirePost();
    requireCsrf();
    checkRateLimit('verify_email_change', 12, 600);

    $currentUser = resolveCurrentUser($db);
    $uid = $currentUser['id'];
    $code = trim((string)($body['code'] ?? ''));

    if (!preg_match('/^\d{6}$/', $code)) {
        jsonOut(['ok' => false, 'error' => 'Enter the 6-digit verification code.'], 422);
    }

    $p = verifyOtpRecord(
        $db->pending_email_changes,
        ['userId' => $uid],
        $code,
        'No pending email change found. Please start again.',
        'Verification code expired. Please request a new code.'
    );

    $newEmail = (string)($p['newEmail'] ?? '');
    $existing = $db->users->findOne(['email' => $newEmail]);
    if ($existing) {
        $existingArr = normalizeDoc($existing);
        if (($existingArr['id'] ?? '') !== $uid) {
            $db->pending_email_changes->deleteOne(['userId' => $uid]);
            jsonOut(['ok' => false, 'error' => 'That email was just claimed by another account.'], 409);
        }
    }

    $db->users->updateOne(
        ['_id' => $uid],
        ['$set' => ['email' => $newEmail, 'emailVerified' => true]]
    );
    $db->pending_email_changes->deleteOne(['userId' => $uid]);

    $fresh = $db->users->findOne(['_id' => $uid]);
    jsonOut(['ok' => true, 'user' => sanitizeUser($fresh)]);
}

function clearSessionAndCookie(): void {
    $_SESSION = [];
    if (ini_get('session.use_cookies')) {
        $params = session_get_cookie_params();
        setcookie(
            session_name(),
            '',
            time() - 42000,
            $params['path'],
            $params['domain'],
            $params['secure'],
            $params['httponly']
        );
    }
    if (session_status() === PHP_SESSION_ACTIVE) {
        session_destroy();
    }
}

if ($action === 'deactivate_account') {
    requirePost();
    requireCsrf();
    $currentUser = resolveCurrentUser($db);
    $uid = $currentUser['id'];
    $password = (string)($body['password'] ?? '');
    if ($password === '' || !password_verify($password, (string)($currentUser['password'] ?? ''))) {
        jsonOut(['ok' => false, 'error' => 'Incorrect password.'], 401);
    }
    $db->users->updateOne(['_id' => $uid], ['$set' => ['deactivated' => true]]);
    clearSessionAndCookie();
    jsonOut(['ok' => true, 'deactivated' => true]);
}

if ($action === 'delete_account') {
    requirePost();
    requireCsrf();
    $currentUser = resolveCurrentUser($db);
    $uid = $currentUser['id'];
    $password = (string)($body['password'] ?? '');
    if ($password === '' || !password_verify($password, (string)($currentUser['password'] ?? ''))) {
        jsonOut(['ok' => false, 'error' => 'Incorrect password.'], 401);
    }

    $db->posts->deleteMany(['authorId' => $uid]);
    $db->stories->deleteMany(['userId' => $uid]);
    $db->notifications->deleteMany(['userId' => $uid]);
    $db->notifications->deleteMany(['fromUserId' => $uid]);
    $db->rooms->deleteMany(['hostId' => $uid]);
    $db->messages->deleteMany(['fromId' => $uid]);
    $db->messages->deleteMany(['toId' => $uid]);
    $db->pending_email_changes->deleteMany(['userId' => $uid]);

    $db->users->updateMany([], ['$pull' => ['followers' => $uid]]);
    $db->users->updateMany([], ['$pull' => ['following' => $uid]]);
    $db->users->updateMany([], ['$pull' => ['followRequests' => $uid]]);
    $db->circles->updateMany([], ['$pull' => ['members' => $uid]]);
    $db->rooms->updateMany([], ['$pull' => ['participants' => $uid]]);
    $db->rooms->updateMany([], ['$pull' => ['moderators' => $uid]]);
    $db->rooms->updateMany([], ['$pull' => ['joinRequests' => $uid]]);

    $db->users->deleteOne(['_id' => $uid]);
    clearSessionAndCookie();
    jsonOut(['ok' => true, 'deleted' => true]);
}

if ($action === 'logout') {
    requirePost();
    if (isAuthenticated()) {
        requireCsrf();
    }
    clearSessionAndCookie();
    jsonOut(['ok' => true, 'loggedOut' => true]);
}

jsonOut(['ok' => false, 'error' => 'Unknown auth action'], 400);

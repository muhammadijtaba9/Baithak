<?php
declare(strict_types=1);
require_once __DIR__ . '/bootstrap.php';

$db = DB::get();
$action = (string)($_GET['action'] ?? 'bootstrap');
$body = getJsonBody();

if ($action === 'bootstrap') {
    if (!isAuthenticated()) {
        jsonOut([
            'ok' => true,
            'loggedOut' => true,
            'csrfToken' => csrfToken(),
            'user' => null,
            'users' => [],
            'stories' => [],
            'rooms' => [],
            'circles' => [],
            'notifications' => [],
            'posts' => []
        ]);
    }
    $user = resolveCurrentUser($db);
    $uid = $user['id'];
    purgeExpiredRooms($db);
    purgeExpiredStories($db);

    $rawUsers = iterator_to_array($db->users->find([], ['projection' => ['password' => 0, 'spotifyOAuth' => 0]]));
    $privacyIndex = buildUserPrivacyIndex($db, $rawUsers);

    $nowMs = (int)round(microtime(true) * 1000);
    $stories = [];
    foreach ($db->stories->find([], ['sort' => ['createdAt' => -1], 'limit' => 30]) as $d) {
        $s = formatStoryDocForViewer($d, $uid);
        $exp = isset($s['expiresAtMs']) ? (int)$s['expiresAtMs'] : 0;
        if ($exp > 0 && $nowMs >= $exp) continue;
        if (!canViewAuthorId((string)($s['userId'] ?? ''), $uid, $privacyIndex)) {
            continue;
        }
        $stories[] = $s;
    }

    $rooms = [];
    foreach ($db->rooms->find([], ['sort' => ['createdAt' => -1], 'limit' => 25]) as $d) {
        $r = formatRoomDocForViewer($d, $uid);
        $exp = isset($r['expiresAtMs']) ? (int)$r['expiresAtMs'] : 0;
        if ($exp > 0 && $nowMs >= $exp) continue;
        $rooms[] = $r;
    }

    $circles = array_map(function ($d) {
        $a = normalizeDoc($d);
        $a['members'] = array_values((array)($a['members'] ?? []));
        return $a;
    }, iterator_to_array($db->circles->find()));

    // Public-safe projection for active users (never exposes private email, role, or deactivated accounts)
    $users = [];
    foreach ($rawUsers as $u) {
        $pu = sanitizePublicUser($u, $uid);
        if (!$pu || (!empty($pu['deactivated']) && $pu['id'] !== $uid)) continue;
        $users[] = $pu;
    }

    $notifications = array_map(
        fn($n) => normalizeDoc($n),
        iterator_to_array($db->notifications->find(['userId' => $uid], ['sort' => ['_id' => -1], 'limit' => 30]))
    );

    $spotifySess = getSpotifyOAuthSession($user);
    $isHttps = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
        || strtolower((string)($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '')) === 'https';
    $host = (string)($_SERVER['HTTP_HOST'] ?? '127.0.0.1:8000');
    $spProduct = is_array($spotifySess) ? strtolower((string)($spotifySess['product'] ?? '')) : '';
    $spotifyStatus = [
        'connected' => is_array($spotifySess) && !empty($spotifySess['access_token']),
        'isPremium' => is_array($spotifySess) && !empty($spotifySess['access_token']) && isSpotifyProductPremium($spProduct),
        'product' => $spProduct,
        'displayName' => is_array($spotifySess) ? (string)($spotifySess['display_name'] ?? '') : '',
        'redirectUri' => ($isHttps ? 'https' : 'http') . '://' . $host . '/api/spotify/callback.php'
    ];

    $payload = [
        'ok' => true,
        'csrfToken' => csrfToken(),
        'user' => sanitizeUser($user),
        'spotify' => $spotifyStatus,
        'users' => $users,
        'stories' => $stories,
        'rooms' => $rooms,
        'circles' => $circles,
        'notifications' => $notifications,
        'dmThreads' => buildDmThreadsForUser($db, $uid)
    ];

    if (!empty($_GET['withPosts'])) {
        $posts = [];
        foreach ($db->posts->find([], ['sort' => ['createdAt' => -1], 'limit' => 40]) as $doc) {
            if (!canViewPostDoc($doc, $uid, $privacyIndex)) continue;
            $posts[] = formatPostForViewer($doc, $uid);
            if (count($posts) >= 30) break;
        }
        $payload['posts'] = $posts;
    }

    jsonOut($payload);
}

$user = resolveCurrentUser($db);
$uid = $user['id'];

if ($action === 'feed_poll') {
    $mood = trim((string)($_GET['mood'] ?? 'All'));
    $filter = [];
    if ($mood !== '' && $mood !== 'All') {
        $filter['mood'] = $mood;
    }
    $privacyIndex = buildUserPrivacyIndex($db);
    $posts = [];
    foreach ($db->posts->find($filter, ['sort' => ['createdAt' => -1], 'limit' => 40]) as $doc) {
        if (!canViewPostDoc($doc, $uid, $privacyIndex)) continue;
        $posts[] = formatPostForViewer($doc, $uid);
        if (count($posts) >= 30) break;
    }
    $nowMs = (int)round(microtime(true) * 1000);
    $stories = [];
    foreach ($db->stories->find([], ['sort' => ['createdAt' => -1], 'limit' => 30]) as $d) {
        $s = formatStoryDocForViewer($d, $uid);
        $exp = isset($s['expiresAtMs']) ? (int)$s['expiresAtMs'] : 0;
        if ($exp > 0 && $nowMs >= $exp) continue;
        if (!canViewAuthorId((string)($s['userId'] ?? ''), $uid, $privacyIndex)) continue;
        $stories[] = $s;
    }
    $notifications = array_map(
        fn($n) => normalizeDoc($n),
        iterator_to_array($db->notifications->find(['userId' => $uid], ['sort' => ['_id' => -1], 'limit' => 30]))
    );
    jsonOut([
        'ok' => true,
        'posts' => $posts,
        'stories' => $stories,
        'notifications' => $notifications,
        'dmThreads' => buildDmThreadsForUser($db, $uid)
    ]);
}

if ($action === 'search') {
    $q = trim((string)($_GET['q'] ?? ''));
    if ($q === '') {
        jsonOut(['ok' => true, 'users' => [], 'posts' => [], 'circles' => []]);
    }
    $regex = new MongoDB\BSON\Regex(preg_quote($q, '/'), 'i');
    $cleanQ = ltrim($q, '#@');
    $cleanRegex = $cleanQ !== '' ? new MongoDB\BSON\Regex(preg_quote($cleanQ, '/'), 'i') : $regex;

    $privacyIndex = buildUserPrivacyIndex($db);
    $matchedUsers = [];
    foreach ($db->users->find([
        '$or' => [
            ['name' => $regex],
            ['handle' => $regex],
            ['handle' => $cleanRegex],
            ['bio' => $regex]
        ]
    ], ['limit' => 25]) as $uDoc) {
        $pu = sanitizePublicUser($uDoc, $uid);
        if (!$pu || !empty($pu['deactivated'])) continue;
        $matchedUsers[] = $pu;
    }

    $matchedPosts = [];
    foreach ($db->posts->find([
        '$or' => [
            ['text' => $regex],
            ['circle' => $regex],
            ['tags' => $cleanRegex],
            ['authorName' => $regex],
            ['authorHandle' => $regex]
        ]
    ], ['sort' => ['createdAt' => -1], 'limit' => 50]) as $pDoc) {
        if (!canViewPostDoc($pDoc, $uid, $privacyIndex)) continue;
        $matchedPosts[] = formatPostForViewer($pDoc, $uid);
        if (count($matchedPosts) >= 30) break;
    }

    $matchedCircles = [];
    foreach ($db->circles->find([
        '$or' => [
            ['name' => $regex],
            ['description' => $regex]
        ]
    ], ['limit' => 15]) as $cDoc) {
        $c = normalizeDoc($cDoc);
        $c['members'] = array_values((array)($c['members'] ?? []));
        $matchedCircles[] = $c;
    }

    jsonOut([
        'ok' => true,
        'users' => $matchedUsers,
        'posts' => $matchedPosts,
        'circles' => $matchedCircles
    ]);
}

if ($action === 'user_profile') {
    $targetId = trim((string)($_GET['userId'] ?? ''));
    if ($targetId === '') {
        jsonOut(['ok' => false, 'error' => 'User ID is required'], 422);
    }
    $target = $db->users->findOne(['_id' => $targetId]);
    if (!$target && str_starts_with($targetId, '@')) {
        $target = $db->users->findOne(['handle' => strtolower($targetId)]);
    }
    if (!$target) {
        jsonOut(['ok' => false, 'error' => 'User not found'], 404);
    }
    $publicUser = sanitizePublicUser($target, $uid);
    if (!empty($publicUser['deactivated']) && $publicUser['id'] !== $uid) {
        jsonOut(['ok' => false, 'error' => 'This account is currently deactivated.'], 404);
    }
    $actualId = $publicUser['id'];
    $rawFollowers = array_values((array)($target['followers'] ?? []));
    $isFollowing = ($actualId !== $uid && in_array($uid, $rawFollowers, true));
    $canView = !empty($publicUser['canViewContent']);

    $posts = [];
    $followerUsers = [];
    $followingUsers = [];
    if ($canView) {
        $postFilter = ($actualId === $uid)
            ? ['authorId' => $actualId]
            : ['authorId' => $actualId, 'anonymous' => ['$ne' => true]];
        foreach ($db->posts->find($postFilter, ['sort' => ['createdAt' => -1], 'limit' => 50]) as $doc) {
            $posts[] = formatPostForViewer($doc, $uid);
        }
        $followerIdSet = array_flip($publicUser['followers'] ?? []);
        $followingIdSet = array_flip($publicUser['following'] ?? []);
        if (!empty($followerIdSet) || !empty($followingIdSet)) {
            foreach ($db->users->find([]) as $uDoc) {
                $pu = sanitizePublicUser($uDoc, $uid);
                $puId = $pu['id'] ?? '';
                if ($puId !== '' && isset($followerIdSet[$puId])) {
                    $followerUsers[] = $pu;
                }
                if ($puId !== '' && isset($followingIdSet[$puId])) {
                    $followingUsers[] = $pu;
                }
            }
        }
    }

    jsonOut([
        'ok' => true,
        'profile' => $publicUser,
        'isSelf' => ($actualId === $uid),
        'isFollowing' => $isFollowing,
        'hasPendingRequest' => !empty($publicUser['hasPendingRequest']),
        'canViewContent' => $canView,
        'followerUsers' => $followerUsers,
        'followingUsers' => $followingUsers,
        'posts' => $posts
    ]);
}

if ($action === 'toggle_follow') {
    requirePost();
    requireCsrf();
    $targetId = trim((string)($body['userId'] ?? ''));
    if ($targetId === '' || $targetId === $uid) {
        jsonOut(['ok' => false, 'error' => 'Invalid target user'], 422);
    }
    $target = $db->users->findOne(['_id' => $targetId]);
    if (!$target) {
        jsonOut(['ok' => false, 'error' => 'User not found'], 404);
    }
    $followers = array_values((array)($target['followers'] ?? []));
    $requests = array_values((array)($target['followRequests'] ?? []));
    $isPrivate = !empty($target['isPrivate']);

    if (in_array($uid, $followers, true)) {
        $db->users->updateOne(['_id' => $targetId], ['$pull' => ['followers' => $uid]]);
        $db->users->updateOne(['_id' => $uid], ['$pull' => ['following' => $targetId]]);
        $status = 'none';
        $following = false;
        $requested = false;
    } elseif ($isPrivate) {
        if (in_array($uid, $requests, true)) {
            $db->users->updateOne(['_id' => $targetId], ['$pull' => ['followRequests' => $uid]]);
            $db->notifications->deleteMany([
                'userId' => $targetId,
                'type' => 'follow_request',
                'fromUserId' => $uid
            ]);
            $status = 'none';
            $following = false;
            $requested = false;
        } else {
            $db->users->updateOne(['_id' => $targetId], ['$addToSet' => ['followRequests' => $uid]]);
            $db->notifications->deleteMany([
                'userId' => $targetId,
                'type' => 'follow_request',
                'fromUserId' => $uid
            ]);
            $db->notifications->insertOne([
                '_id' => uid('n'),
                'userId' => $targetId,
                'type' => 'follow_request',
                'fromUserId' => $uid,
                'fromName' => (string)($user['name'] ?? 'Member'),
                'fromHandle' => (string)($user['handle'] ?? '@member'),
                'text' => ($user['name'] ?? 'Member') . ' (' . ($user['handle'] ?? '@member') . ') requested to follow you',
                'time' => date('g:i A'),
                'unread' => true,
                'createdAt' => new MongoDB\BSON\UTCDateTime()
            ]);
            $status = 'requested';
            $following = false;
            $requested = true;
        }
    } else {
        $db->users->updateOne(['_id' => $targetId], ['$addToSet' => ['followers' => $uid]]);
        $db->users->updateOne(['_id' => $uid], ['$addToSet' => ['following' => $targetId]]);
        $db->notifications->insertOne([
            '_id' => uid('n'),
            'userId' => $targetId,
            'type' => 'follow',
            'fromUserId' => $uid,
            'text' => ($user['name'] ?? 'Member') . ' (' . ($user['handle'] ?? '@member') . ') started following you',
            'time' => date('g:i A'),
            'unread' => true,
            'createdAt' => new MongoDB\BSON\UTCDateTime()
        ]);
        $status = 'following';
        $following = true;
        $requested = false;
    }

    $updated = $db->users->findOne(['_id' => $targetId]);
    $updatedPublic = $updated ? sanitizePublicUser($updated, $uid) : null;
    jsonOut([
        'ok' => true,
        'status' => $status,
        'following' => $following,
        'requested' => $requested,
        'followersCount' => $updatedPublic ? $updatedPublic['followersCount'] : 0,
        'followers' => $updatedPublic ? $updatedPublic['followers'] : [],
        'profile' => $updatedPublic
    ]);
}

if ($action === 'respond_follow_request') {
    requirePost();
    requireCsrf();

    $requesterId = trim((string)($body['requesterId'] ?? ''));
    $decision = trim((string)($body['decision'] ?? ''));
    if ($requesterId === '' || !in_array($decision, ['accept', 'decline'], true)) {
        jsonOut(['ok' => false, 'error' => 'Valid requester and decision (accept/decline) are required.'], 422);
    }

    $requester = $db->users->findOne(['_id' => $requesterId]);
    $db->users->updateOne(['_id' => $uid], ['$pull' => ['followRequests' => $requesterId]]);

    if ($decision === 'accept' && $requester) {
        $db->users->updateOne(['_id' => $uid], ['$addToSet' => ['followers' => $requesterId]]);
        $db->users->updateOne(['_id' => $requesterId], ['$addToSet' => ['following' => $uid]]);
        $db->notifications->insertOne([
            '_id' => uid('n'),
            'userId' => $requesterId,
            'type' => 'follow_accepted',
            'fromUserId' => $uid,
            'text' => ($user['name'] ?? 'Member') . ' accepted your follow request',
            'time' => date('g:i A'),
            'unread' => true,
            'createdAt' => new MongoDB\BSON\UTCDateTime()
        ]);
    }

    $db->notifications->deleteMany([
        'userId' => $uid,
        'type' => 'follow_request',
        'fromUserId' => $requesterId
    ]);

    $freshUser = $db->users->findOne(['_id' => $uid]);
    $notifications = array_map(
        fn($n) => normalizeDoc($n),
        iterator_to_array($db->notifications->find(['userId' => $uid], ['sort' => ['_id' => -1]]))
    );
    jsonOut([
        'ok' => true,
        'decision' => $decision,
        'user' => sanitizeUser($freshUser),
        'notifications' => $notifications
    ]);
}

function formatStoryDoc(array|object $d): array {
    $s = normalizeDoc($d);
    $s['seenBy'] = array_values((array)($s['seenBy'] ?? []));
    $s['likes'] = array_values((array)($s['likes'] ?? []));
    $s['replies'] = array_values((array)($s['replies'] ?? []));
    if (empty($s['expiresAtMs']) && !empty($s['createdAt'])) {
        $ts = strtotime((string)$s['createdAt']);
        if ($ts !== false) {
            $s['expiresAtMs'] = ($ts + 86400) * 1000;
        }
    }
    return $s;
}

function formatStoryDocForViewer(array|object $d, string $viewerId): array {
    $s = formatStoryDoc($d);
    if ((string)($s['userId'] ?? '') !== $viewerId) {
        $s['seenBy'] = in_array($viewerId, $s['seenBy'], true) ? [$viewerId] : [];
    }
    return $s;
}

function purgeExpiredStories(object $db, bool $force = false): void {
    $flag = baithakStorageDir() . '/purge_stories.flag';
    $now = time();
    if (!$force && file_exists($flag) && ($now - (int)@file_get_contents($flag)) < 60) {
        return;
    }
    @file_put_contents($flag, (string)$now);
    $nowMs = (int)round(microtime(true) * 1000);
    if (!DB::isFallback()) {
        $db->stories->deleteMany(['expiresAtMs' => ['$gt' => 0, '$lte' => $nowMs]]);
        return;
    }
    foreach ($db->stories->find([]) as $sDoc) {
        $s = formatStoryDoc($sDoc);
        $exp = isset($s['expiresAtMs']) ? (int)$s['expiresAtMs'] : 0;
        if ($exp > 0 && $nowMs >= $exp) {
            $sId = (string)($s['id'] ?? $s['_id'] ?? '');
            if ($sId !== '') {
                $db->stories->deleteOne(['_id' => $sId]);
            }
        }
    }
}

if ($action === 'create_story') {
    requirePost();
    requireCsrf();
    purgeExpiredStories($db);

    $caption = trim((string)($body['caption'] ?? ''));
    $image = trim((string)($body['image'] ?? ''));
    if ($image !== '' && !preg_match('#^/uploads/img_[a-f0-9]+\.(jpg|jpeg|png|webp|gif)$#i', $image)) {
        $image = '';
    }
    $bg = 'linear-gradient(135deg, #0E8A8C, #F2A93B)';
    if ($caption === '' && $image === '') {
        jsonOut(['ok' => false, 'error' => 'Add a caption or image for your story.'], 422);
    }

    $nowMs = (int)round(microtime(true) * 1000);
    $doc = [
        '_id' => uid('s'),
        'userId' => $uid,
        'userName' => $user['name'] ?? 'Member',
        'userColor' => $user['color'] ?? '#0E8A8C',
        'userAvatar' => (string)($user['avatar'] ?? ''),
        'userAvatarRatio' => normalizeAvatarRatio((string)($user['avatarRatio'] ?? 'circle')),
        'caption' => mb_substr($caption, 0, 240),
        'bg' => $bg,
        'image' => $image,
        'seenBy' => [],
        'likes' => [],
        'replies' => [],
        'expiresAtMs' => $nowMs + 86400000,
        'createdAt' => new MongoDB\BSON\UTCDateTime()
    ];
    $db->stories->insertOne($doc);
    jsonOut(['ok' => true, 'story' => formatStoryDocForViewer($doc, $uid)], 201);
}

if ($action === 'view_story') {
    requirePost();
    requireCsrf();
    purgeExpiredStories($db);

    $storyId = trim((string)($body['storyId'] ?? ''));
    if ($storyId === '') {
        jsonOut(['ok' => false, 'error' => 'Story ID is required.'], 422);
    }
    $storyDoc = $db->stories->findOne(['_id' => $storyId]);
    if (!$storyDoc) {
        jsonOut(['ok' => false, 'expired' => true, 'error' => 'Story expired or not found.'], 404);
    }
    $s = formatStoryDoc($storyDoc);
    if (!canViewAuthorId((string)($s['userId'] ?? ''), $uid, buildUserPrivacyIndex($db))) {
        jsonOut(['ok' => false, 'error' => 'This story belongs to a private account.'], 403);
    }
    $db->stories->updateOne(['_id' => $storyId], ['$addToSet' => ['seenBy' => $uid]]);
    $updated = $db->stories->findOne(['_id' => $storyId]);
    jsonOut(['ok' => true, 'story' => formatStoryDocForViewer($updated, $uid)]);
}

if ($action === 'like_story') {
    requirePost();
    requireCsrf();
    purgeExpiredStories($db);

    $storyId = trim((string)($body['storyId'] ?? ''));
    if ($storyId === '') {
        jsonOut(['ok' => false, 'error' => 'Story ID is required.'], 422);
    }
    $storyDoc = $db->stories->findOne(['_id' => $storyId]);
    if (!$storyDoc) {
        jsonOut(['ok' => false, 'expired' => true, 'error' => 'Story expired or not found.'], 404);
    }
    $s = formatStoryDoc($storyDoc);
    if (!canViewAuthorId((string)($s['userId'] ?? ''), $uid, buildUserPrivacyIndex($db))) {
        jsonOut(['ok' => false, 'error' => 'This story belongs to a private account.'], 403);
    }
    $likes = $s['likes'];
    if (in_array($uid, $likes, true)) {
        $db->stories->updateOne(['_id' => $storyId], ['$pull' => ['likes' => $uid]]);
        $liked = false;
    } else {
        $db->stories->updateOne(['_id' => $storyId], ['$addToSet' => ['likes' => $uid]]);
        $liked = true;
        $authorId = (string)($s['userId'] ?? '');
        if ($authorId !== '' && $authorId !== $uid) {
            $db->notifications->insertOne([
                '_id' => uid('n'),
                'userId' => $authorId,
                'type' => 'story_like',
                'fromUserId' => $uid,
                'text' => ($user['name'] ?? 'Member') . ' liked your story',
                'time' => date('g:i A'),
                'unread' => true,
                'createdAt' => new MongoDB\BSON\UTCDateTime()
            ]);
        }
    }
    $updated = $db->stories->findOne(['_id' => $storyId]);
    $formatted = formatStoryDocForViewer($updated, $uid);
    jsonOut(['ok' => true, 'liked' => $liked, 'likes' => $formatted['likes'], 'story' => $formatted]);
}

if ($action === 'reply_story') {
    requirePost();
    requireCsrf();
    purgeExpiredStories($db);

    $storyId = trim((string)($body['storyId'] ?? ''));
    $text = trim((string)($body['text'] ?? ''));
    if ($storyId === '' || $text === '') {
        jsonOut(['ok' => false, 'error' => 'Story ID and reply text are required.'], 422);
    }
    $storyDoc = $db->stories->findOne(['_id' => $storyId]);
    if (!$storyDoc) {
        jsonOut(['ok' => false, 'expired' => true, 'error' => 'Story expired or not found.'], 404);
    }
    $s = formatStoryDoc($storyDoc);
    if (!canViewAuthorId((string)($s['userId'] ?? ''), $uid, buildUserPrivacyIndex($db))) {
        jsonOut(['ok' => false, 'error' => 'This story belongs to a private account.'], 403);
    }
    $reply = [
        'id' => uid('sr'),
        'userId' => $uid,
        'userName' => (string)($user['name'] ?? 'Member'),
        'userColor' => (string)($user['color'] ?? '#0E8A8C'),
        'text' => mb_substr($text, 0, 500),
        'time' => date('g:i A'),
        'createdAt' => gmdate('c')
    ];
    $db->stories->updateOne(['_id' => $storyId], [
        '$push' => ['replies' => $reply],
        '$addToSet' => ['seenBy' => $uid]
    ]);
    $authorId = (string)($s['userId'] ?? '');
    if ($authorId !== '' && $authorId !== $uid) {
        $db->notifications->insertOne([
            '_id' => uid('n'),
            'userId' => $authorId,
            'type' => 'story_reply',
            'fromUserId' => $uid,
            'text' => ($user['name'] ?? 'Member') . ' replied to your story: "' . mb_substr($text, 0, 60) . '"',
            'time' => date('g:i A'),
            'unread' => true,
            'createdAt' => new MongoDB\BSON\UTCDateTime()
        ]);
    }
    $updated = $db->stories->findOne(['_id' => $storyId]);
    jsonOut(['ok' => true, 'reply' => $reply, 'story' => formatStoryDocForViewer($updated, $uid)]);
}

if ($action === 'delete_story') {
    requirePost();
    requireCsrf();
    $storyId = trim((string)($body['storyId'] ?? ''));
    if ($storyId === '') {
        jsonOut(['ok' => false, 'error' => 'Story ID is required.'], 422);
    }
    $storyDoc = $db->stories->findOne(['_id' => $storyId]);
    if (!$storyDoc) {
        jsonOut(['ok' => true]);
    }
    $s = formatStoryDoc($storyDoc);
    if ((string)($s['userId'] ?? '') !== $uid) {
        jsonOut(['ok' => false, 'error' => 'Only the story author can delete this story.'], 403);
    }
    $db->stories->deleteOne(['_id' => $storyId]);
    jsonOut(['ok' => true, 'deletedStoryId' => $storyId]);
}

if ($action === 'create_room') {
    requirePost();
    requireCsrf();
    purgeExpiredRooms($db);

    $title = trim((string)($body['title'] ?? ''));
    $topic = trim((string)($body['topic'] ?? ''));
    if ($topic === '') {
        $topic = 'Late Night Chill';
    }
    if ($title === '') {
        jsonOut(['ok' => false, 'error' => 'Room title is required'], 422);
    }

    $colors = ['teal', 'saffron', 'blue'];
    $track = normalizeTrack($body['track'] ?? null);
    $perm = (string)($body['musicPermission'] ?? 'host_only');
    if (!in_array($perm, ['host_only', 'moderators', 'everyone'], true)) {
        $perm = 'host_only';
    }
    $requireApproval = array_key_exists('requireApproval', $body) ? (bool)$body['requireApproval'] : true;
    $durationMinutes = max(0, min(1440, (int)($body['durationMinutes'] ?? 0)));
    $nowMs = (int)round(microtime(true) * 1000);
    $expiresAtMs = $durationMinutes > 0 ? ($nowMs + ($durationMinutes * 60000)) : null;

    $doc = [
        '_id' => uid('r'),
        'title' => mb_substr($title, 0, 120),
        'topic' => mb_substr($topic, 0, 60),
        'color' => $colors[array_rand($colors)],
        'hostId' => $uid,
        'hostName' => $user['name'] ?? 'Host',
        'live' => true,
        'requireApproval' => $requireApproval,
        'durationMinutes' => $durationMinutes > 0 ? $durationMinutes : null,
        'expiresAtMs' => $expiresAtMs,
        'musicPermission' => $perm,
        'moderators' => [$uid],
        'participants' => [$uid],
        'joinRequests' => [],
        'nowPlaying' => $track,
        'playback' => $track ? [
            'isPlaying' => true,
            'positionSec' => 0.0,
            'updatedAtMs' => $nowMs,
            'updatedBy' => $uid,
            'track' => $track
        ] : null,
        'messages' => [
            ['id' => uid('rm'), 'userId' => $uid, 'userName' => $user['name'] ?? 'Host', 'text' => 'Room is live! Pull up a chair.', 'time' => date('g:i A'), 'createdAt' => gmdate('c')]
        ],
        'createdAt' => new MongoDB\BSON\UTCDateTime()
    ];
    $db->rooms->insertOne($doc);
    jsonOut(['ok' => true, 'room' => formatRoomDocForViewer($doc, $uid)], 201);
}

function purgeExpiredRooms(object $db, bool $force = false): void {
    $flag = baithakStorageDir() . '/purge_rooms.flag';
    $now = time();
    if (!$force && file_exists($flag) && ($now - (int)@file_get_contents($flag)) < 60) {
        return;
    }
    @file_put_contents($flag, (string)$now);
    $nowMs = (int)round(microtime(true) * 1000);
    if (!DB::isFallback()) {
        $db->rooms->deleteMany(['expiresAtMs' => ['$gt' => 0, '$lte' => $nowMs]]);
        return;
    }
    foreach ($db->rooms->find([]) as $rDoc) {
        $r = normalizeDoc($rDoc);
        $exp = isset($r['expiresAtMs']) ? (int)$r['expiresAtMs'] : 0;
        if ($exp > 0 && $nowMs >= $exp) {
            $rId = (string)($r['id'] ?? $r['_id'] ?? '');
            if ($rId !== '') {
                $db->rooms->deleteOne(['_id' => $rId]);
            }
        }
    }
}

function formatRoomDoc(array|object $d): array {
    $room = normalizeDoc($d);
    $room['participants'] = array_values((array)($room['participants'] ?? []));
    $room['moderators'] = array_values((array)($room['moderators'] ?? []));
    $room['joinRequests'] = array_values((array)($room['joinRequests'] ?? []));
    $room['requireApproval'] = !empty($room['requireApproval']);
    $room['durationMinutes'] = isset($room['durationMinutes']) && (int)$room['durationMinutes'] > 0 ? (int)$room['durationMinutes'] : null;
    $room['expiresAtMs'] = isset($room['expiresAtMs']) && (int)$room['expiresAtMs'] > 0 ? (int)$room['expiresAtMs'] : null;
    $room['musicPermission'] = (string)($room['musicPermission'] ?? 'everyone');
    $room['messages'] = array_values((array)($room['messages'] ?? []));
    $room['nowPlaying'] = normalizeTrack($room['nowPlaying'] ?? null);
    if (!empty($room['playback']) && is_array($room['playback'])) {
        $room['playback']['track'] = normalizeTrack($room['playback']['track'] ?? null);
    } else {
        $room['playback'] = null;
    }
    return $room;
}

function formatRoomDocForViewer(array|object $d, string $uid): array {
    $room = formatRoomDoc($d);
    $isHost = ((string)($room['hostId'] ?? '') === $uid);
    $isJoined = in_array($uid, $room['participants'], true);
    if (!$isHost && !$isJoined) {
        // Users who left or are not yet approved must not see room chat or playback
        $room['messages'] = [];
        $room['nowPlaying'] = null;
        $room['playback'] = null;
        $room['joinRequests'] = in_array($uid, $room['joinRequests'], true) ? [$uid] : [];
    }
    return $room;
}

function canUserControlRoomMusic(array $room, string $uid): bool {
    if ((string)($room['hostId'] ?? '') === $uid) return true;
    $perm = (string)($room['musicPermission'] ?? 'everyone');
    if ($perm === 'everyone') return true;
    if ($perm === 'moderators') {
        $mods = array_values((array)($room['moderators'] ?? []));
        return in_array($uid, $mods, true);
    }
    return false;
}

function roomResponsePayload(array $room, string $uid): array {
    $reqs = array_values((array)($room['joinRequests'] ?? []));
    return [
        'ok' => true,
        'room' => $room,
        'serverTimeMs' => (int)round(microtime(true) * 1000),
        'isHost' => ((string)($room['hostId'] ?? '') === $uid),
        'isJoined' => in_array($uid, $room['participants'] ?? [], true),
        'hasPendingRequest' => in_array($uid, $reqs, true),
        'canControlMusic' => canUserControlRoomMusic($room, $uid)
    ];
}

if ($action === 'room_state') {
    purgeExpiredRooms($db);
    $roomId = trim((string)($_GET['roomId'] ?? ''));
    if ($roomId === '') {
        jsonOut(['ok' => false, 'error' => 'Room ID is required'], 422);
    }
    $roomDoc = $db->rooms->findOne(['_id' => $roomId]);
    if (!$roomDoc) {
        jsonOut(['ok' => false, 'expired' => true, 'error' => 'Room has ended or expired.'], 404);
    }
    $room = formatRoomDocForViewer($roomDoc, $uid);
    jsonOut(roomResponsePayload($room, $uid));
}

if ($action === 'join_room') {
    requirePost();
    requireCsrf();
    purgeExpiredRooms($db);
    $roomId = trim((string)($body['roomId'] ?? ''));
    if ($roomId === '') {
        jsonOut(['ok' => false, 'error' => 'Room ID is required'], 422);
    }
    $roomDoc = $db->rooms->findOne(['_id' => $roomId]);
    if (!$roomDoc) {
        jsonOut(['ok' => false, 'expired' => true, 'error' => 'Room not found or session expired.'], 404);
    }
    $room = formatRoomDoc($roomDoc);
    $isHost = ((string)($room['hostId'] ?? '') === $uid);
    $isJoined = in_array($uid, $room['participants'], true);

    if ($isHost || $isJoined || empty($room['requireApproval'])) {
        $db->rooms->updateOne(['_id' => $roomId], ['$addToSet' => ['participants' => $uid]]);
        $db->rooms->updateOne(['_id' => $roomId], ['$pull' => ['joinRequests' => $uid]]);
        $updated = $db->rooms->findOne(['_id' => $roomId]);
        $payload = roomResponsePayload(formatRoomDocForViewer($updated, $uid), $uid);
        $payload['pendingApproval'] = false;
        jsonOut($payload);
    }

    if (in_array($uid, $room['joinRequests'], true)) {
        $db->rooms->updateOne(['_id' => $roomId], ['$pull' => ['joinRequests' => $uid]]);
        $updated = $db->rooms->findOne(['_id' => $roomId]);
        $payload = roomResponsePayload(formatRoomDocForViewer($updated, $uid), $uid);
        $payload['pendingApproval'] = false;
        $payload['requestCancelled'] = true;
        jsonOut($payload);
    }

    $db->rooms->updateOne(['_id' => $roomId], ['$addToSet' => ['joinRequests' => $uid]]);
    $hostId = (string)($room['hostId'] ?? '');
    if ($hostId !== '' && $hostId !== $uid) {
        $db->notifications->insertOne([
            '_id' => uid('n'),
            'userId' => $hostId,
            'type' => 'room_join_request',
            'fromUserId' => $uid,
            'roomId' => $roomId,
            'text' => ($user['name'] ?? 'Member') . ' requested to join room "' . ($room['title'] ?? 'Baithak Room') . '"',
            'time' => date('g:i A'),
            'unread' => true,
            'createdAt' => new MongoDB\BSON\UTCDateTime()
        ]);
    }
    $updated = $db->rooms->findOne(['_id' => $roomId]);
    $payload = roomResponsePayload(formatRoomDocForViewer($updated, $uid), $uid);
    $payload['pendingApproval'] = true;
    jsonOut($payload);
}

if ($action === 'room_join_decision') {
    requirePost();
    requireCsrf();
    purgeExpiredRooms($db);

    $roomId = trim((string)($body['roomId'] ?? ''));
    $targetId = trim((string)($body['targetUserId'] ?? ''));
    $decision = trim((string)($body['decision'] ?? ''));
    if ($roomId === '' || $targetId === '' || !in_array($decision, ['approve', 'decline'], true)) {
        jsonOut(['ok' => false, 'error' => 'Valid room, user, and decision are required.'], 422);
    }
    $roomDoc = $db->rooms->findOne(['_id' => $roomId]);
    if (!$roomDoc) {
        jsonOut(['ok' => false, 'expired' => true, 'error' => 'Room not found or expired.'], 404);
    }
    $room = formatRoomDoc($roomDoc);
    if ((string)($room['hostId'] ?? '') !== $uid) {
        jsonOut(['ok' => false, 'error' => 'Only the room host can approve or decline requests.'], 403);
    }

    $db->rooms->updateOne(['_id' => $roomId], ['$pull' => ['joinRequests' => $targetId]]);
    if ($decision === 'approve' && $db->users->findOne(['_id' => $targetId])) {
        $db->rooms->updateOne(['_id' => $roomId], ['$addToSet' => ['participants' => $targetId]]);
        $db->notifications->insertOne([
            '_id' => uid('n'),
            'userId' => $targetId,
            'type' => 'room_approved',
            'roomId' => $roomId,
            'text' => ($user['name'] ?? 'Host') . ' approved your request to join "' . ($room['title'] ?? 'Baithak Room') . '"',
            'time' => date('g:i A'),
            'unread' => true,
            'createdAt' => new MongoDB\BSON\UTCDateTime()
        ]);
    }
    $updated = $db->rooms->findOne(['_id' => $roomId]);
    jsonOut(roomResponsePayload(formatRoomDocForViewer($updated, $uid), $uid));
}

if ($action === 'room_manage_member') {
    requirePost();
    requireCsrf();
    purgeExpiredRooms($db);

    $roomId = trim((string)($body['roomId'] ?? ''));
    $targetId = trim((string)($body['targetUserId'] ?? ''));
    $mode = trim((string)($body['mode'] ?? ''));
    if ($roomId === '' || $targetId === '' || !in_array($mode, ['add', 'kick'], true)) {
        jsonOut(['ok' => false, 'error' => 'Valid room, member, and mode (add/kick) are required.'], 422);
    }
    $roomDoc = $db->rooms->findOne(['_id' => $roomId]);
    if (!$roomDoc) {
        jsonOut(['ok' => false, 'expired' => true, 'error' => 'Room not found or expired.'], 404);
    }
    $room = formatRoomDoc($roomDoc);
    if ((string)($room['hostId'] ?? '') !== $uid) {
        jsonOut(['ok' => false, 'error' => 'Only the room host can add or kick members.'], 403);
    }
    if ($targetId === (string)($room['hostId'] ?? '')) {
        jsonOut(['ok' => false, 'error' => 'Host cannot be removed from their own room.'], 422);
    }

    if ($mode === 'add') {
        if (!$db->users->findOne(['_id' => $targetId])) {
            jsonOut(['ok' => false, 'error' => 'Member not found.'], 404);
        }
        $db->rooms->updateOne(['_id' => $roomId], ['$addToSet' => ['participants' => $targetId]]);
        $db->rooms->updateOne(['_id' => $roomId], ['$pull' => ['joinRequests' => $targetId]]);
    } else {
        $db->rooms->updateOne(['_id' => $roomId], ['$pull' => ['participants' => $targetId]]);
        $db->rooms->updateOne(['_id' => $roomId], ['$pull' => ['moderators' => $targetId]]);
        $db->rooms->updateOne(['_id' => $roomId], ['$pull' => ['joinRequests' => $targetId]]);
    }
    $updated = $db->rooms->findOne(['_id' => $roomId]);
    jsonOut(roomResponsePayload(formatRoomDocForViewer($updated, $uid), $uid));
}

if ($action === 'delete_room') {
    requirePost();
    requireCsrf();
    $roomId = trim((string)($body['roomId'] ?? ''));
    if ($roomId === '') {
        jsonOut(['ok' => false, 'error' => 'Room ID is required'], 422);
    }
    $roomDoc = $db->rooms->findOne(['_id' => $roomId]);
    if (!$roomDoc) {
        jsonOut(['ok' => true, 'deletedRoomId' => $roomId]);
    }
    $room = formatRoomDoc($roomDoc);
    if ((string)($room['hostId'] ?? '') !== $uid) {
        jsonOut(['ok' => false, 'error' => 'Only the room host can delete this room.'], 403);
    }
    $db->rooms->deleteOne(['_id' => $roomId]);
    jsonOut(['ok' => true, 'deletedRoomId' => $roomId]);
}

if ($action === 'leave_room') {
    requirePost();
    requireCsrf();
    purgeExpiredRooms($db);
    $roomId = trim((string)($body['roomId'] ?? ''));
    if ($roomId === '') {
        jsonOut(['ok' => false, 'error' => 'Room ID is required'], 422);
    }
    $roomDoc = $db->rooms->findOne(['_id' => $roomId]);
    if (!$roomDoc) {
        jsonOut(['ok' => true, 'leftRoomId' => $roomId, 'isJoined' => false, 'room' => null]);
    }
    $db->rooms->updateOne(['_id' => $roomId], ['$pull' => ['participants' => $uid]]);
    $updated = $db->rooms->findOne(['_id' => $roomId]);
    jsonOut(roomResponsePayload(formatRoomDocForViewer($updated, $uid), $uid));
}

if ($action === 'room_playback') {
    requirePost();
    requireCsrf();
    purgeExpiredRooms($db);

    $roomId = trim((string)($body['roomId'] ?? ''));
    if ($roomId === '') {
        jsonOut(['ok' => false, 'error' => 'Room ID is required'], 422);
    }
    $roomDoc = $db->rooms->findOne(['_id' => $roomId]);
    if (!$roomDoc) {
        jsonOut(['ok' => false, 'expired' => true, 'error' => 'Room not found or expired'], 404);
    }
    $room = formatRoomDoc($roomDoc);
    if ((string)($room['hostId'] ?? '') !== $uid && !in_array($uid, $room['participants'], true)) {
        jsonOut(['ok' => false, 'error' => 'Join this room first to control music.'], 403);
    }
    if (!canUserControlRoomMusic($room, $uid)) {
        jsonOut(['ok' => false, 'error' => 'Only the room admin or selected moderators can control music here.'], 403);
    }

    $track = normalizeTrack($body['track'] ?? ($room['nowPlaying'] ?? null));
    if ($track === null) {
        jsonOut(['ok' => false, 'error' => 'No track selected for playback.'], 422);
    }
    // Live rooms always play the full song rather than post clip ranges
    $track['startSec'] = null;
    $track['endSec'] = null;

    $isPlaying = array_key_exists('isPlaying', $body) ? (bool)$body['isPlaying'] : true;
    $positionSec = max(0.0, (float)($body['positionSec'] ?? 0.0));
    $nowMs = (int)round(microtime(true) * 1000);

    $playback = [
        'isPlaying' => $isPlaying,
        'positionSec' => $positionSec,
        'updatedAtMs' => $nowMs,
        'updatedBy' => $uid,
        'track' => $track
    ];

    $update = [
        '$set' => [
            'nowPlaying' => $track,
            'playback' => $playback
        ],
        '$addToSet' => ['participants' => $uid]
    ];
    if (!empty($body['announce'])) {
        $update['$push'] = [
            'messages' => [
                'id' => uid('rm'),
                'userId' => $uid,
                'userName' => $user['name'] ?? 'Host',
                'text' => 'Now playing: ' . $track['title'] . ($track['artist'] !== '' ? ' — ' . $track['artist'] : ''),
                'time' => date('g:i A'),
                'createdAt' => gmdate('c')
            ]
        ];
    }

    $db->rooms->updateOne(['_id' => $roomId], $update);
    jsonOut(['ok' => true, 'playback' => $playback, 'nowPlaying' => $track, 'serverTimeMs' => $nowMs]);
}

if ($action === 'room_settings') {
    requirePost();
    requireCsrf();
    purgeExpiredRooms($db);

    $roomId = trim((string)($body['roomId'] ?? ''));
    if ($roomId === '') {
        jsonOut(['ok' => false, 'error' => 'Room ID is required'], 422);
    }
    $roomDoc = $db->rooms->findOne(['_id' => $roomId]);
    if (!$roomDoc) {
        jsonOut(['ok' => false, 'expired' => true, 'error' => 'Room not found or expired'], 404);
    }
    $room = normalizeDoc($roomDoc);
    if ((string)($room['hostId'] ?? '') !== $uid) {
        jsonOut(['ok' => false, 'error' => 'Only the room admin can change room music permissions.'], 403);
    }

    $perm = (string)($body['musicPermission'] ?? $room['musicPermission'] ?? 'everyone');
    if (!in_array($perm, ['host_only', 'moderators', 'everyone'], true)) {
        jsonOut(['ok' => false, 'error' => 'Invalid music permission mode.'], 422);
    }

    $rawMods = is_array($body['moderators'] ?? null) ? $body['moderators'] : ($room['moderators'] ?? [$uid]);
    $mods = [$uid];
    foreach ($rawMods as $mId) {
        if (is_string($mId) && $mId !== '' && !in_array($mId, $mods, true)) {
            if ($db->users->findOne(['_id' => $mId])) {
                $mods[] = $mId;
            }
        }
    }

    $setFields = ['musicPermission' => $perm, 'moderators' => $mods];
    if (array_key_exists('requireApproval', $body)) {
        $setFields['requireApproval'] = (bool)$body['requireApproval'];
    }
    if (array_key_exists('durationMinutes', $body)) {
        $durMin = max(0, min(1440, (int)$body['durationMinutes']));
        $setFields['durationMinutes'] = $durMin > 0 ? $durMin : null;
        $setFields['expiresAtMs'] = $durMin > 0 ? ((int)round(microtime(true) * 1000) + ($durMin * 60000)) : null;
    }

    $db->rooms->updateOne(
        ['_id' => $roomId],
        ['$set' => $setFields]
    );
    $updated = $db->rooms->findOne(['_id' => $roomId]);
    jsonOut([
        'ok' => true,
        'musicPermission' => $perm,
        'moderators' => $mods,
        'room' => formatRoomDocForViewer($updated, $uid)
    ]);
}

if ($action === 'room_message') {
    requirePost();
    requireCsrf();
    purgeExpiredRooms($db);

    $roomId = trim((string)($body['roomId'] ?? ''));
    $text = trim((string)($body['text'] ?? ''));
    $track = normalizeTrack($body['track'] ?? null);
    if ($roomId === '' || ($text === '' && $track === null)) {
        jsonOut(['ok' => false, 'error' => 'Room ID and message or valid track are required'], 422);
    }

    $roomDoc = $db->rooms->findOne(['_id' => $roomId]);
    if (!$roomDoc) {
        jsonOut(['ok' => false, 'expired' => true, 'error' => 'Room not found or expired'], 404);
    }
    $room = formatRoomDoc($roomDoc);
    if ((string)($room['hostId'] ?? '') !== $uid && !in_array($uid, $room['participants'], true)) {
        jsonOut(['ok' => false, 'error' => 'Join this room first before chatting.'], 403);
    }

    if ($track !== null && !canUserControlRoomMusic($room, $uid)) {
        jsonOut(['ok' => false, 'error' => 'Only the room admin or moderators can queue songs. Request tracks in chat!'], 403);
    }

    $msg = [
        'id' => uid('rm'),
        'userId' => $uid,
        'userName' => $user['name'] ?? 'Member',
        'text' => $text !== '' ? mb_substr($text, 0, 1000) : ('Queued track: ' . $track['title'] . ($track['artist'] !== '' ? ' — ' . $track['artist'] : '')),
        'time' => date('g:i A'),
        'createdAt' => gmdate('c')
    ];
    $update = ['$push' => ['messages' => $msg], '$addToSet' => ['participants' => $uid]];
    $nowMs = (int)round(microtime(true) * 1000);
    if ($track !== null) {
        $track['startSec'] = null;
        $track['endSec'] = null;
        $playback = [
            'isPlaying' => true,
            'positionSec' => 0.0,
            'updatedAtMs' => $nowMs,
            'updatedBy' => $uid,
            'track' => $track
        ];
        $update['$set'] = ['nowPlaying' => $track, 'playback' => $playback];
    }
    $db->rooms->updateOne(['_id' => $roomId], $update);
    jsonOut(['ok' => true, 'message' => $msg, 'nowPlaying' => $track, 'serverTimeMs' => $nowMs]);
}

if ($action === 'toggle_circle') {
    requirePost();
    requireCsrf();

    $circleId = trim((string)($body['circleId'] ?? ''));
    if ($circleId === '') {
        jsonOut(['ok' => false, 'error' => 'Circle ID is required'], 422);
    }
    $circle = $db->circles->findOne(['_id' => $circleId]);
    if (!$circle) {
        jsonOut(['ok' => false, 'error' => 'Circle not found'], 404);
    }
    $members = array_values((array)($circle['members'] ?? []));
    if (in_array($uid, $members, true)) {
        $db->circles->updateOne(['_id' => $circleId], ['$pull' => ['members' => $uid]]);
        $joined = false;
    } else {
        $db->circles->updateOne(['_id' => $circleId], ['$addToSet' => ['members' => $uid]]);
        $joined = true;
    }
    jsonOut(['ok' => true, 'joined' => $joined]);
}

if ($action === 'create_circle') {
    requirePost();
    requireCsrf();

    $name = trim((string)($body['name'] ?? ''));
    $desc = trim((string)($body['description'] ?? ''));
    $icon = trim((string)($body['icon'] ?? '✨'));
    if ($name === '') {
        jsonOut(['ok' => false, 'error' => 'Circle name is required.'], 422);
    }
    if ($icon === '') $icon = '✨';

    $cleanName = mb_substr($name, 0, 60);
    foreach ($db->circles->find([]) as $existing) {
        $ex = normalizeDoc($existing);
        if (mb_strtolower((string)($ex['name'] ?? '')) === mb_strtolower($cleanName)) {
            jsonOut(['ok' => false, 'error' => 'A circle with this name already exists.'], 409);
        }
    }

    $doc = [
        '_id' => uid('c'),
        'name' => $cleanName,
        'description' => mb_substr($desc !== '' ? $desc : 'A Baithak community circle.', 0, 200),
        'icon' => mb_substr($icon, 0, 8),
        'creatorId' => $uid,
        'members' => [$uid],
        'createdAt' => new MongoDB\BSON\UTCDateTime()
    ];
    $db->circles->insertOne($doc);
    $circle = normalizeDoc($doc);
    $circle['members'] = array_values((array)($circle['members'] ?? []));
    jsonOut(['ok' => true, 'circle' => $circle], 201);
}

function buildDmThreadsForUser(object $db, string $uid): array {
    $cursor = $db->messages->find(
        ['$or' => [['fromId' => $uid], ['toId' => $uid]]],
        ['sort' => ['createdAt' => -1], 'limit' => 250]
    );
    $threads = [];
    $seenPeers = [];
    foreach ($cursor as $doc) {
        $m = normalizeDoc($doc);
        $fromId = (string)($m['fromId'] ?? '');
        $toId = (string)($m['toId'] ?? '');
        $peerId = ($fromId === $uid) ? $toId : $fromId;
        if ($peerId === '' || $peerId === $uid || isset($seenPeers[$peerId])) {
            continue;
        }
        $seenPeers[$peerId] = true;
        $threads[] = [
            'peerId' => $peerId,
            'lastMsgId' => (string)($m['id'] ?? $m['_id'] ?? ''),
            'lastText' => (string)($m['text'] ?? ''),
            'lastFromId' => $fromId,
            'lastTime' => (string)($m['time'] ?? ''),
            'createdAt' => $m['createdAt'] ?? null,
        ];
    }
    return $threads;
}

if ($action === 'dm_threads') {
    jsonOut(['ok' => true, 'threads' => buildDmThreadsForUser($db, $uid)]);
}

if ($action === 'messages') {
    $peerId = trim((string)($_GET['peerId'] ?? ''));
    if ($peerId === '') {
        jsonOut(['ok' => true, 'messages' => []]);
    }
    $peer = $db->users->findOne(['_id' => $peerId]);
    if (!$peer) {
        jsonOut(['ok' => false, 'error' => 'Conversation partner not found'], 404);
    }
    $pair = [$uid, $peerId];
    sort($pair);
    $threadKey = implode('__', $pair);
    $cursor = $db->messages->find(['threadKey' => $threadKey], ['sort' => ['createdAt' => 1]]);
    $msgs = array_map(fn($m) => normalizeDoc($m), iterator_to_array($cursor));
    jsonOut(['ok' => true, 'messages' => $msgs]);
}

if ($action === 'send_message') {
    requirePost();
    requireCsrf();

    $peerId = trim((string)($body['peerId'] ?? ''));
    $text = trim((string)($body['text'] ?? ''));
    if ($peerId === '' || $text === '') {
        jsonOut(['ok' => false, 'error' => 'Recipient and message required'], 422);
    }
    if ($peerId === $uid) {
        jsonOut(['ok' => false, 'error' => 'Cannot send a direct message to yourself'], 422);
    }
    $peer = $db->users->findOne(['_id' => $peerId]);
    if (!$peer) {
        jsonOut(['ok' => false, 'error' => 'Recipient user not found'], 404);
    }

    $pair = [$uid, $peerId];
    sort($pair);
    $threadKey = implode('__', $pair);
    $doc = [
        '_id' => uid('m'),
        'threadKey' => $threadKey,
        'fromId' => $uid,
        'toId' => $peerId,
        'text' => mb_substr($text, 0, 2000),
        'time' => date('g:i A'),
        'createdAt' => new MongoDB\BSON\UTCDateTime()
    ];
    $db->messages->insertOne($doc);
    jsonOut([
        'ok' => true,
        'message' => normalizeDoc($doc),
        'threads' => buildDmThreadsForUser($db, $uid)
    ], 201);
}

if ($action === 'unsend_message') {
    requirePost();
    requireCsrf();

    $messageId = trim((string)($body['messageId'] ?? ''));
    if ($messageId === '') {
        jsonOut(['ok' => false, 'error' => 'Message ID required'], 422);
    }
    $msg = $db->messages->findOne(['_id' => $messageId]);
    if (!$msg) {
        jsonOut(['ok' => false, 'error' => 'Message not found'], 404);
    }
    $m = normalizeDoc($msg);
    if ((string)($m['fromId'] ?? '') !== $uid) {
        jsonOut(['ok' => false, 'error' => 'You can only unsend your own messages'], 403);
    }
    $db->messages->deleteOne(['_id' => $messageId]);
    jsonOut([
        'ok' => true,
        'messageId' => $messageId,
        'threads' => buildDmThreadsForUser($db, $uid)
    ]);
}

if ($action === 'like_message') {
    requirePost();
    requireCsrf();

    $messageId = trim((string)($body['messageId'] ?? ''));
    if ($messageId === '') {
        jsonOut(['ok' => false, 'error' => 'Message ID required'], 422);
    }
    $msg = $db->messages->findOne(['_id' => $messageId]);
    if (!$msg) {
        jsonOut(['ok' => false, 'error' => 'Message not found'], 404);
    }
    $m = normalizeDoc($msg);
    if ((string)($m['fromId'] ?? '') !== $uid && (string)($m['toId'] ?? '') !== $uid) {
        jsonOut(['ok' => false, 'error' => 'Forbidden'], 403);
    }
    $likes = array_values((array)($m['likes'] ?? []));
    $idx = array_search($uid, $likes, true);
    if ($idx !== false) {
        array_splice($likes, (int)$idx, 1);
    } else {
        $likes[] = $uid;
    }
    $db->messages->updateOne(['_id' => $messageId], ['$set' => ['likes' => $likes]]);
    jsonOut(['ok' => true, 'messageId' => $messageId, 'likes' => $likes]);
}

if ($action === 'forward_message') {
    requirePost();
    requireCsrf();

    $messageId = trim((string)($body['messageId'] ?? ''));
    $peerId = trim((string)($body['peerId'] ?? ''));
    if ($messageId === '' || $peerId === '') {
        jsonOut(['ok' => false, 'error' => 'Message and recipient required'], 422);
    }
    if ($peerId === $uid) {
        jsonOut(['ok' => false, 'error' => 'Cannot forward a message to yourself'], 422);
    }
    $msg = $db->messages->findOne(['_id' => $messageId]);
    if (!$msg) {
        jsonOut(['ok' => false, 'error' => 'Message not found'], 404);
    }
    $m = normalizeDoc($msg);
    if ((string)($m['fromId'] ?? '') !== $uid && (string)($m['toId'] ?? '') !== $uid) {
        jsonOut(['ok' => false, 'error' => 'Forbidden'], 403);
    }
    $peer = $db->users->findOne(['_id' => $peerId]);
    if (!$peer) {
        jsonOut(['ok' => false, 'error' => 'Recipient user not found'], 404);
    }
    $text = trim((string)($m['text'] ?? ''));
    if ($text === '') {
        jsonOut(['ok' => false, 'error' => 'Cannot forward empty message'], 422);
    }

    $pair = [$uid, $peerId];
    sort($pair);
    $threadKey = implode('__', $pair);
    $doc = [
        '_id' => uid('m'),
        'threadKey' => $threadKey,
        'fromId' => $uid,
        'toId' => $peerId,
        'text' => mb_substr($text, 0, 2000),
        'forwarded' => true,
        'time' => date('g:i A'),
        'createdAt' => new MongoDB\BSON\UTCDateTime()
    ];
    $db->messages->insertOne($doc);
    jsonOut([
        'ok' => true,
        'message' => normalizeDoc($doc),
        'threads' => buildDmThreadsForUser($db, $uid)
    ], 201);
}

if ($action === 'mark_notifications_read') {
    requirePost();
    requireCsrf();
    $db->notifications->updateMany(['userId' => $uid], ['$set' => ['unread' => false]]);
    jsonOut(['ok' => true]);
}

if ($action === 'upload') {
    requirePost();
    requireCsrf();

    if (empty($_FILES['file'])) {
        jsonOut(['ok' => false, 'error' => 'No file uploaded'], 400);
    }
    $file = $_FILES['file'];
    $errCode = (int)($file['error'] ?? UPLOAD_ERR_NO_FILE);
    if ($errCode !== UPLOAD_ERR_OK) {
        $errMap = [
            UPLOAD_ERR_INI_SIZE => 'Uploaded file exceeds server upload limit.',
            UPLOAD_ERR_FORM_SIZE => 'Uploaded file exceeds form size limit.',
            UPLOAD_ERR_PARTIAL => 'File was only partially uploaded.',
            UPLOAD_ERR_NO_FILE => 'No file was uploaded.',
            UPLOAD_ERR_NO_TMP_DIR => 'Missing temporary upload folder.',
            UPLOAD_ERR_CANT_WRITE => 'Failed to write file to disk.',
        ];
        jsonOut(['ok' => false, 'error' => $errMap[$errCode] ?? 'Upload failed (error ' . $errCode . ').'], 400);
    }

    $maxBytes = 5 * 1024 * 1024;
    if (($file['size'] ?? 0) <= 0 || $file['size'] > $maxBytes) {
        jsonOut(['ok' => false, 'error' => 'Image must be between 1 byte and 5 MB.'], 422);
    }

    $ext = strtolower(pathinfo((string)$file['name'], PATHINFO_EXTENSION));
    $allowed = ['jpg', 'jpeg', 'png', 'webp', 'gif'];
    if (!in_array($ext, $allowed, true)) {
        jsonOut(['ok' => false, 'error' => 'Only JPG, PNG, WEBP, or GIF images are allowed.'], 422);
    }

    $allowedMimes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
    $tmpPath = (string)$file['tmp_name'];
    $mime = '';
    if (function_exists('finfo_open')) {
        $finfo = finfo_open(FILEINFO_MIME_TYPE);
        if ($finfo !== false) {
            $mime = (string)finfo_file($finfo, $tmpPath);
            finfo_close($finfo);
        }
    }
    $imgInfo = @getimagesize($tmpPath);
    if (!is_array($imgInfo) || empty($imgInfo['mime']) || !in_array($imgInfo['mime'], $allowedMimes, true) || ($mime !== '' && !in_array($mime, $allowedMimes, true))) {
        jsonOut(['ok' => false, 'error' => 'Uploaded file is not a valid image.'], 422);
    }

    $filename = uid('img') . '.' . $ext;
    $uploadDir = dirname(__DIR__) . '/public/uploads';
    $canWriteDisk = DB::isFallback() && (is_dir($uploadDir) || @mkdir($uploadDir, 0775, true)) && @is_writable($uploadDir);
    if (!$canWriteDisk) {
        $bytes = @file_get_contents($tmpPath);
        if ($bytes === false) {
            jsonOut(['ok' => false, 'error' => 'Failed to read uploaded image.'], 500);
        }
        $db->media->insertOne([
            '_id' => $filename,
            'mime' => $imgInfo['mime'],
            'data' => base64_encode($bytes),
            'createdAt' => new MongoDB\BSON\UTCDateTime()
        ]);
        jsonOut(['ok' => true, 'url' => '/uploads/' . $filename]);
    }

    $dest = $uploadDir . '/' . $filename;
    if (!move_uploaded_file($tmpPath, $dest)) {
        jsonOut(['ok' => false, 'error' => 'Failed to save uploaded image.'], 500);
    }
    jsonOut(['ok' => true, 'url' => '/uploads/' . $filename]);
}

jsonOut(['ok' => false, 'error' => 'Unknown social action'], 400);

<?php
declare(strict_types=1);
require_once __DIR__ . '/bootstrap.php';

$db = DB::get();
$user = resolveCurrentUser($db);
$uid = $user['id'];
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$action = (string)($_GET['action'] ?? 'list');

if ($method === 'GET' && $action === 'list') {
    $mood = trim((string)($_GET['mood'] ?? 'All'));
    $q = trim((string)($_GET['q'] ?? ''));
    $filter = [];
    if ($mood !== '' && $mood !== 'All') {
        $filter['mood'] = $mood;
    }
    if ($q !== '') {
        $regex = new MongoDB\BSON\Regex(preg_quote($q, '/'), 'i');
        $tagQ = ltrim($q, '#');
        $or = [
            ['text' => $regex],
            ['circle' => $regex],
            ['tags' => $regex],
            ['authorName' => $regex],
            ['authorHandle' => $regex],
        ];
        if ($tagQ !== '' && $tagQ !== $q) {
            $or[] = ['tags' => new MongoDB\BSON\Regex(preg_quote($tagQ, '/'), 'i')];
        }
        $filter['$or'] = $or;
    }
    $privacyIndex = buildUserPrivacyIndex($db);
    $cursor = $db->posts->find($filter, ['sort' => ['createdAt' => -1], 'limit' => 100]);
    $posts = [];
    foreach ($cursor as $doc) {
        if (!canViewPostDoc($doc, $uid, $privacyIndex)) continue;
        $posts[] = formatPostForViewer($doc, $uid);
        if (count($posts) >= 60) break;
    }
    jsonOut(['ok' => true, 'posts' => $posts]);
}

if ($method === 'GET' && $action === 'saved') {
    $privacyIndex = buildUserPrivacyIndex($db);
    $cursor = $db->posts->find([], ['sort' => ['createdAt' => -1], 'limit' => 200]);
    $savedPosts = [];
    foreach ($cursor as $doc) {
        $arr = normalizeDoc($doc);
        $savedBy = array_values((array)($arr['savedBy'] ?? []));
        if (!in_array($uid, $savedBy, true)) continue;
        if (!canViewPostDoc($doc, $uid, $privacyIndex)) continue;
        $savedPosts[] = formatPostForViewer($doc, $uid);
    }
    jsonOut(['ok' => true, 'posts' => $savedPosts]);
}

$body = getJsonBody();

if ($action === 'create') {
    requirePost();
    requireCsrf();

    $text = trim((string)($body['text'] ?? ''));
    $track = normalizeTrack($body['track'] ?? null);
    $rawImages = is_array($body['images'] ?? null) ? $body['images'] : [];
    $images = array_values(array_filter(
        array_map(fn($img) => is_string($img) ? trim($img) : '', $rawImages),
        fn($img) => (bool)preg_match('#^/uploads/img_[a-f0-9]+\.(jpg|jpeg|png|webp|gif)$#i', $img)
    ));

    if ($text === '' && $track === null && empty($images)) {
        jsonOut(['ok' => false, 'error' => 'Write something or attach a track/photo.'], 422);
    }

    $anon = !empty($body['anonymous']);
    preg_match_all('/#([\p{L}\p{N}_]+)/u', $text, $matches);
    $tags = array_values(array_unique($matches[1] ?? []));

    $allowedMoods = ['Chill', 'Curious', 'Focus', 'Need Advice'];
    $rawMood = trim((string)($body['mood'] ?? ''));
    $mood = in_array($rawMood, $allowedMoods, true) ? $rawMood : 'Chill';
    $circle = mb_substr(trim((string)($body['circle'] ?? '')), 0, 80);
    $imageRatio = normalizePostImageRatio((string)($body['imageRatio'] ?? 'auto'));
    $imageFocus = normalizePostImageFocus((string)($body['imageFocus'] ?? 'center'));

    $doc = [
        '_id' => uid('p'),
        'authorId' => $uid,
        'authorName' => $anon ? 'Anonymous Member' : ($user['name'] ?? 'Baithak Member'),
        'authorHandle' => $anon ? '@anonymous' : ($user['handle'] ?? '@member'),
        'authorColor' => $anon ? '#556364' : ($user['color'] ?? '#0E8A8C'),
        'authorAvatar' => $anon ? '' : (string)($user['avatar'] ?? ''),
        'authorAvatarRatio' => $anon ? 'circle' : normalizeAvatarRatio((string)($user['avatarRatio'] ?? 'circle')),
        'verified' => $anon ? false : (bool)($user['verified'] ?? false),
        'role' => $user['role'] ?? 'member',
        'mood' => $mood,
        'circle' => $circle !== '' ? $circle : 'General Baithak',
        'text' => $text,
        'tags' => $tags,
        'images' => $images,
        'imageRatio' => $imageRatio,
        'imageFocus' => $imageFocus,
        'track' => $track,
        'likes' => [],
        'savedBy' => [],
        'comments' => [],
        'anonymous' => $anon,
        'createdAt' => new MongoDB\BSON\UTCDateTime()
    ];
    $db->posts->insertOne($doc);
    jsonOut(['ok' => true, 'post' => formatPostForViewer($doc, $uid)], 201);
}

if ($action === 'like') {
    requirePost();
    requireCsrf();
    $postId = trim((string)($body['postId'] ?? ''));
    if ($postId === '') {
        jsonOut(['ok' => false, 'error' => 'Post ID is required'], 422);
    }
    $post = $db->posts->findOne(['_id' => $postId]);
    if (!$post) {
        jsonOut(['ok' => false, 'error' => 'Post not found'], 404);
    }
    if (!canViewPostDoc($post, $uid, buildUserPrivacyIndex($db))) {
        jsonOut(['ok' => false, 'error' => 'This post belongs to a private account.'], 403);
    }
    $likes = array_values((array)($post['likes'] ?? []));
    if (in_array($uid, $likes, true)) {
        $db->posts->updateOne(['_id' => $postId], ['$pull' => ['likes' => $uid]]);
        $liked = false;
    } else {
        $db->posts->updateOne(['_id' => $postId], ['$addToSet' => ['likes' => $uid]]);
        $liked = true;
    }
    $updated = $db->posts->findOne(['_id' => $postId]);
    $updatedLikes = $updated ? array_values((array)($updated['likes'] ?? [])) : [];
    jsonOut(['ok' => true, 'liked' => $liked, 'likes' => $updatedLikes]);
}

if ($action === 'save') {
    requirePost();
    requireCsrf();
    $postId = trim((string)($body['postId'] ?? ''));
    if ($postId === '') {
        jsonOut(['ok' => false, 'error' => 'Post ID is required'], 422);
    }
    $post = $db->posts->findOne(['_id' => $postId]);
    if (!$post) {
        jsonOut(['ok' => false, 'error' => 'Post not found'], 404);
    }
    if (!canViewPostDoc($post, $uid, buildUserPrivacyIndex($db))) {
        jsonOut(['ok' => false, 'error' => 'This post belongs to a private account.'], 403);
    }
    $saved = array_values((array)($post['savedBy'] ?? []));
    if (in_array($uid, $saved, true)) {
        $db->posts->updateOne(['_id' => $postId], ['$pull' => ['savedBy' => $uid]]);
        $isSaved = false;
    } else {
        $db->posts->updateOne(['_id' => $postId], ['$addToSet' => ['savedBy' => $uid]]);
        $isSaved = true;
    }
    $updated = $db->posts->findOne(['_id' => $postId]);
    $updatedSaved = $updated ? array_values((array)($updated['savedBy'] ?? [])) : [];
    jsonOut(['ok' => true, 'saved' => $isSaved, 'savedBy' => $updatedSaved]);
}

if ($action === 'comment') {
    requirePost();
    requireCsrf();
    $postId = trim((string)($body['postId'] ?? ''));
    $text = trim((string)($body['text'] ?? ''));
    $parentCommentId = trim((string)($body['parentCommentId'] ?? ''));
    if ($postId === '' || $text === '') {
        jsonOut(['ok' => false, 'error' => 'Post ID and comment text are required'], 422);
    }
    $post = $db->posts->findOne(['_id' => $postId]);
    if (!$post) {
        jsonOut(['ok' => false, 'error' => 'Post not found'], 404);
    }
    if (!canViewPostDoc($post, $uid, buildUserPrivacyIndex($db))) {
        jsonOut(['ok' => false, 'error' => 'This post belongs to a private account.'], 403);
    }
    $resolvedParentId = '';
    $replyToName = '';
    if ($parentCommentId !== '') {
        $existingComments = array_values((array)($post['comments'] ?? []));
        foreach ($existingComments as $ec) {
            $ecArr = normalizeDoc($ec);
            if ((string)($ecArr['id'] ?? '') === $parentCommentId) {
                $resolvedParentId = !empty($ecArr['parentId']) ? (string)$ecArr['parentId'] : $parentCommentId;
                $replyToName = (string)($ecArr['userName'] ?? 'Member');
                break;
            }
        }
    }
    $comment = [
        'id' => uid('cm'),
        'userId' => $uid,
        'userName' => $user['name'] ?? 'Member',
        'text' => mb_substr($text, 0, 1000),
        'likes' => [],
        'time' => 'Just now',
        'createdAt' => gmdate('c')
    ];
    if ($resolvedParentId !== '') {
        $comment['parentId'] = $resolvedParentId;
        $comment['replyToName'] = $replyToName;
    }
    $db->posts->updateOne(['_id' => $postId], ['$push' => ['comments' => $comment]]);
    jsonOut(['ok' => true, 'comment' => $comment]);
}

if ($action === 'like_comment') {
    requirePost();
    requireCsrf();
    $postId = trim((string)($body['postId'] ?? ''));
    $commentId = trim((string)($body['commentId'] ?? ''));
    if ($postId === '' || $commentId === '') {
        jsonOut(['ok' => false, 'error' => 'Post ID and Comment ID are required'], 422);
    }
    $post = $db->posts->findOne(['_id' => $postId]);
    if (!$post) {
        jsonOut(['ok' => false, 'error' => 'Post not found'], 404);
    }
    if (!canViewPostDoc($post, $uid, buildUserPrivacyIndex($db))) {
        jsonOut(['ok' => false, 'error' => 'This post belongs to a private account.'], 403);
    }
    $comments = array_values((array)($post['comments'] ?? []));
    $found = false;
    $updatedLikes = [];
    $liked = false;
    foreach ($comments as $i => $c) {
        $ca = normalizeDoc($c);
        if ((string)($ca['id'] ?? '') === $commentId) {
            $likes = array_values((array)($ca['likes'] ?? []));
            if (in_array($uid, $likes, true)) {
                $likes = array_values(array_filter($likes, fn($x) => $x !== $uid));
                $liked = false;
            } else {
                $likes[] = $uid;
                $liked = true;
            }
            $ca['likes'] = $likes;
            $comments[$i] = $ca;
            $updatedLikes = $likes;
            $found = true;
            break;
        }
    }
    if (!$found) {
        jsonOut(['ok' => false, 'error' => 'Comment not found'], 404);
    }
    $db->posts->updateOne(['_id' => $postId], ['$set' => ['comments' => $comments]]);
    jsonOut(['ok' => true, 'commentId' => $commentId, 'liked' => $liked, 'likes' => $updatedLikes]);
}

if ($action === 'delete_comment') {
    requirePost();
    requireCsrf();
    $postId = trim((string)($body['postId'] ?? ''));
    $commentId = trim((string)($body['commentId'] ?? ''));
    if ($postId === '' || $commentId === '') {
        jsonOut(['ok' => false, 'error' => 'Post ID and Comment ID are required'], 422);
    }
    $post = $db->posts->findOne(['_id' => $postId]);
    if (!$post) {
        jsonOut(['ok' => false, 'error' => 'Post not found'], 404);
    }
    if (!canViewPostDoc($post, $uid, buildUserPrivacyIndex($db))) {
        jsonOut(['ok' => false, 'error' => 'This post belongs to a private account.'], 403);
    }

    $comments = array_values((array)($post['comments'] ?? []));
    $target = null;
    foreach ($comments as $c) {
        $ca = normalizeDoc($c);
        if ((string)($ca['id'] ?? '') === $commentId) {
            $target = $ca;
            break;
        }
    }
    if ($target === null) {
        jsonOut(['ok' => false, 'error' => 'Comment not found'], 404);
    }

    $isCommentOwner = ((string)($target['userId'] ?? '') === $uid);
    $isAdmin = (($user['role'] ?? '') === 'admin');
    if (!$isCommentOwner && !$isAdmin) {
        jsonOut(['ok' => false, 'error' => 'You can only delete your own comments.'], 403);
    }

    $remaining = [];
    $deletedIds = [];
    foreach ($comments as $c) {
        $ca = normalizeDoc($c);
        $cid = (string)($ca['id'] ?? '');
        $pid = (string)($ca['parentId'] ?? '');
        if ($cid === $commentId || $pid === $commentId) {
            $deletedIds[] = $cid;
        } else {
            $remaining[] = $ca;
        }
    }

    $db->posts->updateOne(['_id' => $postId], ['$set' => ['comments' => $remaining]]);
    jsonOut([
        'ok' => true,
        'commentId' => $commentId,
        'deletedIds' => $deletedIds,
        'commentsCount' => count($remaining)
    ]);
}

if ($action === 'delete') {
    requirePost();
    requireCsrf();
    $postId = trim((string)($body['postId'] ?? ''));
    if ($postId === '') {
        jsonOut(['ok' => false, 'error' => 'Post ID is required'], 422);
    }
    $post = $db->posts->findOne(['_id' => $postId]);
    if (!$post) {
        jsonOut(['ok' => false, 'error' => 'Post not found'], 404);
    }
    $isOwner = ((string)($post['authorId'] ?? '') === $uid);
    $isAdmin = (($user['role'] ?? '') === 'admin');
    if (!$isOwner && !$isAdmin) {
        jsonOut(['ok' => false, 'error' => 'You do not have permission to delete this post.'], 403);
    }
    $db->posts->deleteOne(['_id' => $postId]);
    jsonOut(['ok' => true]);
}

jsonOut(['ok' => false, 'error' => 'Invalid posts endpoint'], 400);

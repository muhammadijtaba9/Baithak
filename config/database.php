<?php
declare(strict_types=1);

require_once __DIR__ . '/env.php';
require_once __DIR__ . '/local_db.php';

$vendorAutoload = dirname(__DIR__) . '/vendor/autoload.php';
if (file_exists($vendorAutoload)) {
    require_once $vendorAutoload;
}

use MongoDB\Client;
use MongoDB\BSON\UTCDateTime;

class DB {
    private static ?object $instance = null;
    private static bool $usingFallback = false;

    public static function isFallback(): bool {
        return self::$usingFallback;
    }

        private static function canTryMongo(string $uri): bool {
        if (env('MONGO_ALLOW_FALLBACK', 'true') === 'false') {
            return true;
        }
        $flagFile = baithakStorageDir() . '/mongo_offline.json';
        $uriHash = md5($uri);
        if (file_exists($flagFile)) {
            $cached = json_decode((string)@file_get_contents($flagFile), true);
            if (is_array($cached) && ($cached['uri_hash'] ?? '') === $uriHash && (time() - (int)($cached['checked_at'] ?? 0)) < 60) {
                return false;
            }
        }

        // Fast 100ms TCP probe for standard mongodb://host:port URIs so offline local MongoDB never stalls requests
        if (preg_match('#^mongodb://(?:[^@/]+@)?([^/:,?]+)(?::(\d+))?#i', $uri, $m)) {
            $host = $m[1];
            $port = isset($m[2]) ? (int)$m[2] : 27017;
            $fp = @fsockopen($host, $port, $errno, $errstr, 0.1);
            if ($fp === false) {
                self::markMongoOffline($uriHash);
                return false;
            }
            fclose($fp);
        }
        return true;
    }

    private static function markMongoOffline(string $uriHash): void {
        $dir = baithakStorageDir();
        @file_put_contents($dir . '/mongo_offline.json', json_encode([
            'uri_hash' => $uriHash,
            'checked_at' => time()
        ]));
    }

    public static function get(): object {
        if (self::$instance !== null) {
            return self::$instance;
        }
        $uri = (string)env('MONGO_URI', 'mongodb://127.0.0.1:27017');
        if (class_exists(Client::class) && self::canTryMongo($uri)) {
            try {
                $dbName = (string)env('MONGO_DB', 'baithak_db');
                $client = new Client($uri, [
    'serverSelectionTimeoutMS' => 6000,
    'connectTimeoutMS' => 6000,
    'serverSelectionTryOnce' => false,
]);
                $db = $client->selectDatabase($dbName);
                self::ensureSeededAndIndexed($db);
                self::$instance = $db;
                self::$usingFallback = false;
                return self::$instance;
            } catch (Throwable $e) {
                self::markMongoOffline(md5($uri));
                if (env('MONGO_ALLOW_FALLBACK', 'true') === 'false') {
                    http_response_code(500);
                    if (!headers_sent()) {
                        header('Content-Type: application/json; charset=utf-8');
                    }
                    echo json_encode([
                        'ok' => false,
                        'error' => 'MongoDB connection failed: ' . $e->getMessage()
                    ]);
                    exit;
                }
            }
        }

        $localPath = baithakStorageDir() . '/baithak_local_db.json';
        $localDb = new LocalDatabase($localPath);
        self::seedIfEmpty($localDb);
        self::$instance = $localDb;
        self::$usingFallback = true;
        return self::$instance;
    }

    private static function ensureSeededAndIndexed(object $db): void {
        $dir = baithakStorageDir();
        $seedFlag = $dir . '/db_seeded_v2.flag';
        if (!file_exists($seedFlag)) {
            self::seedIfEmpty($db);
            @file_put_contents($seedFlag, (string)time());
        }
        $cleanFlag = $dir . '/db_cleaned_demo_v1.flag';
        if (!file_exists($cleanFlag)) {
            try {
                if (!$db->meta->findOne(['_id' => 'cleanup_demo_v1'])) {
                    self::cleanupDemoAccounts($db);
                    $db->meta->insertOne(['_id' => 'cleanup_demo_v1', 'doneAt' => time()]);
                }
                @file_put_contents($cleanFlag, (string)time());
            } catch (Throwable $e) {
                // Ignore cleanup errors on transient read-only/offline states
            }
        }
        $verifyFlag = $dir . '/db_verified_v1.flag';
        if (!file_exists($verifyFlag)) {
            try {
                if (!$db->meta->findOne(['_id' => 'verify_4_users_v1'])) {
                    $handles = ['@ijtaba', '@humaira', '@x1hzz', '@arhm'];
                    $db->users->updateMany(['handle' => ['$in' => $handles]], ['$set' => ['verified' => true]]);
                    $db->posts->updateMany(['authorHandle' => ['$in' => $handles], 'anonymous' => ['$ne' => true]], ['$set' => ['verified' => true]]);
                    $db->meta->insertOne(['_id' => 'verify_4_users_v1', 'doneAt' => time()]);
                }
                @file_put_contents($verifyFlag, (string)time());
            } catch (Throwable $e) {
                // Ignore migration errors on transient read-only/offline states
            }
        }
        $idxFlag = $dir . '/db_indexes_v1.flag';
        if (!file_exists($idxFlag)) {
            try {
                $db->posts->createIndex(['createdAt' => -1]);
                $db->stories->createIndex(['createdAt' => -1]);
                $db->stories->createIndex(['expiresAtMs' => 1]);
                $db->rooms->createIndex(['createdAt' => -1]);
                $db->rooms->createIndex(['expiresAtMs' => 1]);
                $db->notifications->createIndex(['userId' => 1, '_id' => -1]);
                $db->messages->createIndex(['fromId' => 1, 'toId' => 1, 'createdAt' => -1]);
                $db->sessions->createIndex(['expiresAt' => 1]);
                @file_put_contents($idxFlag, (string)time());
            } catch (Throwable $e) {
                // Ignore index creation errors (e.g. read-only or concurrent creation)
            }
        }
    }

    private static function seedIfEmpty(object $db): void {
        if ($db->circles->countDocuments() > 0) return;

        $db->circles->insertMany([
            [
                '_id' => 'c_poetry',
                'name' => 'Shaam-e-Ghazal & Verse',
                'slug' => 'poetry',
                'icon' => '✒️',
                'color' => 'coral',
                'privacy' => 'Public',
                'description' => 'Original Urdu couplets, English prose, and midnight literary critiques.',
                'members' => []
            ],
            [
                '_id' => 'c_music',
                'name' => 'Desi Indie & Hip-Hop',
                'slug' => 'music',
                'icon' => '🎧',
                'color' => 'blue',
                'privacy' => 'Public',
                'description' => 'Share Spotify tracks, underground beats, and listening sessions.',
                'members' => []
            ],
            [
                '_id' => 'c_builders',
                'name' => 'Midnight Builders Club',
                'slug' => 'builders',
                'icon' => '⚡',
                'color' => 'green',
                'privacy' => 'Public',
                'description' => 'Shipping side projects, UI craft, and late-night debugging.',
                'members' => []
            ]
        ]);
    }

    private static function cleanupDemoAccounts(object $db): void {
        $demoUsers = ['u_demo', 'u_zoya', 'u_hamza', 'u_sana'];
        foreach ($demoUsers as $du) {
            $db->users->deleteOne(['_id' => $du]);
            $db->users->updateMany([], ['$pull' => ['following' => $du]]);
            $db->users->updateMany([], ['$pull' => ['followers' => $du]]);
            $db->users->updateMany([], ['$pull' => ['followRequests' => $du]]);
            $db->circles->updateMany([], ['$pull' => ['members' => $du]]);
        }
        foreach (['p_1', 'p_2'] as $dp) { $db->posts->deleteOne(['_id' => $dp]); }
        foreach (['s_1', 's_2'] as $ds) { $db->stories->deleteOne(['_id' => $ds]); }
        foreach (['r_1', 'r_2'] as $dr) { $db->rooms->deleteOne(['_id' => $dr]); }
        foreach (['m_1', 'm_2'] as $dm) { $db->messages->deleteOne(['_id' => $dm]); }
        foreach (['n_1', 'n_2'] as $dn) { $db->notifications->deleteOne(['_id' => $dn]); }
    }
}

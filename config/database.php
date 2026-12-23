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
        $seedFlag = $dir . '/db_seeded_v1.flag';
        if (!file_exists($seedFlag)) {
            self::seedIfEmpty($db);
            @file_put_contents($seedFlag, (string)time());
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
        if ($db->users->countDocuments() > 0) return;

        $now = new UTCDateTime();

        $users = [
            [
                '_id' => 'u_demo',
                'name' => 'Aarish Rahman',
                'handle' => '@aarish',
                'email' => 'demo@baithak.app',
                'password' => password_hash('baithak123', PASSWORD_BCRYPT),
                'bio' => 'Late-night chai, Urdu ghazals, Lo-Fi beats & building quiet corners on the internet.',
                'color' => '#0E8A8C',
                'avatar' => '',
                'verified' => true,
                'role' => 'admin',
                'followers' => ['u_zoya', 'u_hamza', 'u_sana'],
                'following' => ['u_zoya', 'u_hamza'],
                'createdAt' => $now
            ],
            [
                '_id' => 'u_zoya',
                'name' => 'Zoya Siddiqui',
                'handle' => '@zoya.writes',
                'email' => 'zoya@baithak.app',
                'password' => password_hash('baithak123', PASSWORD_BCRYPT),
                'bio' => 'Poet, film photographer & midnight radio host.',
                'color' => '#137A63',
                'avatar' => '',
                'verified' => true,
                'role' => 'moderator',
                'followers' => ['u_demo', 'u_hamza'],
                'following' => ['u_demo'],
                'createdAt' => $now
            ],
            [
                '_id' => 'u_hamza',
                'name' => 'Hamza Tariq',
                'handle' => '@hamzabeats',
                'email' => 'hamza@baithak.app',
                'password' => password_hash('baithak123', PASSWORD_BCRYPT),
                'bio' => 'Desi Hip-Hop producer & crate digger.',
                'color' => '#266D8A',
                'avatar' => '',
                'verified' => true,
                'role' => 'member',
                'followers' => ['u_demo'],
                'following' => ['u_demo', 'u_zoya'],
                'createdAt' => $now
            ],
            [
                '_id' => 'u_sana',
                'name' => 'Sana Mir',
                'handle' => '@sanamir',
                'email' => 'sana@baithak.app',
                'password' => password_hash('baithak123', PASSWORD_BCRYPT),
                'bio' => 'Designing thoughtful spaces & curating rainy-day playlists.',
                'color' => '#D98A1E',
                'avatar' => '',
                'verified' => false,
                'role' => 'member',
                'followers' => [],
                'following' => ['u_demo'],
                'createdAt' => $now
            ]
        ];
        $db->users->insertMany($users);

        $db->circles->insertMany([
            [
                '_id' => 'c_poetry',
                'name' => 'Shaam-e-Ghazal & Verse',
                'slug' => 'poetry',
                'icon' => '✒️',
                'color' => 'coral',
                'privacy' => 'Public',
                'description' => 'Original Urdu couplets, English prose, and midnight literary critiques.',
                'members' => ['u_demo', 'u_zoya', 'u_sana']
            ],
            [
                '_id' => 'c_music',
                'name' => 'Desi Indie & Hip-Hop',
                'slug' => 'music',
                'icon' => '🎧',
                'color' => 'blue',
                'privacy' => 'Public',
                'description' => 'Share Spotify tracks, underground beats, and listening sessions.',
                'members' => ['u_demo', 'u_hamza', 'u_zoya']
            ],
            [
                '_id' => 'c_builders',
                'name' => 'Midnight Builders Club',
                'slug' => 'builders',
                'icon' => '⚡',
                'color' => 'green',
                'privacy' => 'Public',
                'description' => 'Shipping side projects, UI craft, and late-night debugging.',
                'members' => ['u_demo', 'u_hamza']
            ]
        ]);

        $db->rooms->insertMany([
            [
                '_id' => 'r_1',
                'title' => 'Midnight Chai & Lo-Fi Listening',
                'topic' => 'Music & Chill',
                'color' => 'coral',
                'hostId' => 'u_hamza',
                'hostName' => 'Hamza Tariq',
                'live' => true,
                'musicPermission' => 'everyone',
                'moderators' => ['u_hamza', 'u_zoya'],
                'participants' => ['u_demo', 'u_hamza', 'u_zoya'],
                'nowPlaying' => [
                    'id' => '6V4N3h4HYD1Ask9cUTxjjg',
                    'uri' => 'spotify:track:6V4N3h4HYD1Ask9cUTxjjg',
                    'title' => 'Long Time No See',
                    'artist' => 'Taimour Baig, AUR',
                    'albumArt' => '',
                    'previewUrl' => '',
                    'spotifyUrl' => 'https://open.spotify.com/track/6V4N3h4HYD1Ask9cUTxjjg'
                ],
                'playback' => [
                    'isPlaying' => false,
                    'positionSec' => 0,
                    'updatedAtMs' => 0,
                    'updatedBy' => 'u_hamza',
                    'track' => [
                        'id' => '6V4N3h4HYD1Ask9cUTxjjg',
                        'uri' => 'spotify:track:6V4N3h4HYD1Ask9cUTxjjg',
                        'title' => 'Long Time No See',
                        'artist' => 'Taimour Baig, AUR',
                        'albumArt' => '',
                        'previewUrl' => '',
                        'spotifyUrl' => 'https://open.spotify.com/track/6V4N3h4HYD1Ask9cUTxjjg'
                    ]
                ],
                'messages' => [
                    ['id' => 'rm_1', 'userId' => 'u_hamza', 'userName' => 'Hamza Tariq', 'text' => 'Welcome to the room! Drop a Spotify track in chat to queue it up.', 'time' => '10:30 PM'],
                    ['id' => 'rm_2', 'userId' => 'u_zoya', 'userName' => 'Zoya Siddiqui', 'text' => 'Rain outside + this beat is unmatched.', 'time' => '10:32 PM']
                ],
                'createdAt' => $now
            ],
            [
                '_id' => 'r_2',
                'title' => 'Mushaira: Unfinished Couplets',
                'topic' => 'Urdu & Poetry',
                'color' => 'green',
                'hostId' => 'u_zoya',
                'hostName' => 'Zoya Siddiqui',
                'live' => true,
                'musicPermission' => 'host_only',
                'moderators' => ['u_zoya'],
                'participants' => ['u_zoya', 'u_sana'],
                'nowPlaying' => null,
                'playback' => null,
                'messages' => [
                    ['id' => 'rm_3', 'userId' => 'u_zoya', 'userName' => 'Zoya Siddiqui', 'text' => 'Share your favorite sher tonight.', 'time' => '10:15 PM']
                ],
                'createdAt' => $now
            ]
        ]);

        $db->stories->insertMany([
            [
                '_id' => 's_1',
                'userId' => 'u_zoya',
                'userName' => 'Zoya Siddiqui',
                'userColor' => '#137A63',
                'caption' => 'کہیں دور جب دن ڈھل جائے… ✨',
                'bg' => 'linear-gradient(135deg, #0E8A8C, #F2A93B)',
                'image' => '',
                'seenBy' => [],
                'createdAt' => $now
            ],
            [
                '_id' => 's_2',
                'userId' => 'u_hamza',
                'userName' => 'Hamza Tariq',
                'userColor' => '#266D8A',
                'caption' => 'New beat cooking in the studio 🎹🔥',
                'bg' => 'linear-gradient(135deg, #111A1B, #0E8A8C)',
                'image' => '',
                'seenBy' => [],
                'createdAt' => $now
            ]
        ]);

        $db->posts->insertMany([
            [
                '_id' => 'p_1',
                'authorId' => 'u_zoya',
                'authorName' => 'Zoya Siddiqui',
                'authorHandle' => '@zoya.writes',
                'authorColor' => '#137A63',
                'verified' => true,
                'role' => 'moderator',
                'mood' => 'Chill',
                'circle' => 'Shaam-e-Ghazal & Verse',
                'text' => "Some evenings don't need loud crowds—just a warm cup of cardamom tea, rain tapping on the glass, and a song that remembers who you were two winters ago.\n\nکچھ شامیں خاموشی میں ہی مکمل ہوتی ہیں۔",
                'tags' => ['baithak', 'shaam', 'urdupoetry'],
                'images' => [],
                'track' => [
                    'id' => '6V4N3h4HYD1Ask9cUTxjjg',
                    'uri' => 'spotify:track:6V4N3h4HYD1Ask9cUTxjjg',
                    'title' => 'Long Time No See',
                    'artist' => 'Taimour Baig, AUR',
                    'album' => 'Single',
                    'albumArt' => '',
                    'previewUrl' => '',
                    'spotifyUrl' => 'https://open.spotify.com/track/6V4N3h4HYD1Ask9cUTxjjg'
                ],
                'likes' => ['u_demo', 'u_hamza'],
                'savedBy' => ['u_demo'],
                'comments' => [
                    [
                        'id' => 'cm_1',
                        'userId' => 'u_hamza',
                        'userName' => 'Hamza Tariq',
                        'text' => 'That Urdu line hit straight home.',
                        'time' => '12m ago'
                    ]
                ],
                'anonymous' => false,
                'createdAt' => $now
            ],
            [
                '_id' => 'p_2',
                'authorId' => 'u_hamza',
                'authorName' => 'Hamza Tariq',
                'authorHandle' => '@hamzabeats',
                'authorColor' => '#266D8A',
                'verified' => true,
                'role' => 'member',
                'mood' => 'Curious',
                'circle' => 'Desi Indie & Hip-Hop',
                'text' => 'Search any real song on Spotify right from the composer above and attach it to your post! What track has been on repeat for you all week?',
                'tags' => ['spotify', 'music', 'recommendations'],
                'images' => [],
                'track' => null,
                'likes' => ['u_demo'],
                'savedBy' => [],
                'comments' => [],
                'anonymous' => false,
                'createdAt' => $now
            ]
        ]);

        $db->messages->insertMany([
            [
                '_id' => 'm_1',
                'threadKey' => 'u_demo__u_zoya',
                'fromId' => 'u_zoya',
                'toId' => 'u_demo',
                'text' => 'Hey Aarish! Welcome to the new Baithak build. Ready for tonight’s poetry room?',
                'time' => '9:42 PM',
                'createdAt' => $now
            ],
            [
                '_id' => 'm_2',
                'threadKey' => 'u_demo__u_hamza',
                'fromId' => 'u_hamza',
                'toId' => 'u_demo',
                'text' => 'Bro check out the Spotify search integration in the composer—it pulls live tracks & plays right inside the app!',
                'time' => '10:05 PM',
                'createdAt' => $now
            ]
        ]);

        $db->notifications->insertMany([
            [
                '_id' => 'n_1',
                'userId' => 'u_demo',
                'icon' => 'heart',
                'text' => 'Zoya Siddiqui and Hamza Tariq liked your vibe in Shaam-e-Ghazal.',
                'time' => 'Just now',
                'unread' => true,
                'route' => 'home'
            ],
            [
                '_id' => 'n_2',
                'userId' => 'u_demo',
                'icon' => 'radio',
                'text' => 'Hamza Tariq started a Live Baithak Room: Midnight Chai & Lo-Fi Listening.',
                'time' => '15m ago',
                'unread' => true,
                'route' => 'rooms'
            ]
        ]);
    }
}

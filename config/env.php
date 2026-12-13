<?php
declare(strict_types=1);

function loadEnv(string $path): void {
    if (!file_exists($path)) return;
    $lines = file($path, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES);
    if ($lines === false) return;
    foreach ($lines as $line) {
        $line = trim($line);
        if ($line === '' || str_starts_with($line, '#')) continue;
        if (str_contains($line, '=')) {
            [$name, $value] = explode('=', $line, 2);
            $name = trim($name);
            $value = trim($value);
            if (
                strlen($value) >= 2 &&
                (($value[0] === '"' && $value[-1] === '"') || ($value[0] === "'" && $value[-1] === "'"))
            ) {
                $value = substr($value, 1, -1);
            }
            $_ENV[$name] = $value;
            $_SERVER[$name] = $value;
            putenv("$name=$value");
        }
    }
}

loadEnv(dirname(__DIR__) . '/.env');

function env(string $key, mixed $default = null): mixed {
    if (array_key_exists($key, $_ENV) && $_ENV[$key] !== '') {
        return $_ENV[$key];
    }
    $val = getenv($key);
    return ($val !== false && $val !== '') ? $val : $default;
}

/**
 * Returns a writable storage directory (local storage/ or /tmp fallback on serverless hosts like Vercel).
 */
function baithakStorageDir(): string {
    $localDir = dirname(__DIR__) . '/storage';
    if (!is_dir($localDir)) {
        @mkdir($localDir, 0775, true);
    }
    if (is_dir($localDir) && is_writable($localDir)) {
        return $localDir;
    }
    $tmpDir = rtrim(sys_get_temp_dir(), '/\\') . '/baithak_storage';
    if (!is_dir($tmpDir)) {
        @mkdir($tmpDir, 0775, true);
    }
    return $tmpDir;
}

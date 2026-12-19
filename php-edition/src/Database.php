<?php
declare(strict_types=1);

final class ShoofDatabase
{
    public static function detectDrivers(): array
    {
        return [
            ['driver' => 'sqlite', 'available' => extension_loaded('pdo_sqlite'), 'label' => 'SQLite (PDO)'],
            ['driver' => 'mysql', 'available' => extension_loaded('pdo_mysql'), 'label' => 'MySQL / MariaDB (PDO)'],
            ['driver' => 'postgres', 'available' => extension_loaded('pdo_pgsql'), 'label' => 'PostgreSQL / Supabase (PDO)'],
        ];
    }

    public static function resolveConfig(): array
    {
        $urlKeys = ['DATABASE_URL', 'SUPABASE_DB_URL', 'POSTGRES_URL', 'POSTGRESQL_URL', 'MYSQL_URL', 'MARIADB_URL', 'JAWSDB_URL'];
        foreach ($urlKeys as $key) {
            $raw = getenv($key);
            if (!$raw) continue;
            $parts = parse_url($raw);
            if (!$parts || empty($parts['scheme']) || empty($parts['host'])) continue;
            $scheme = strtolower($parts['scheme']);
            $driver = str_starts_with($scheme, 'postgres') ? 'postgres' : 'mysql';
            $isSupabase = str_contains(strtolower($parts['host']), 'supabase');
            return [
                'driver' => $driver,
                'source' => 'env_url',
                'source_key' => $key,
                'host' => $parts['host'],
                'port' => $parts['port'] ?? ($driver === 'postgres' ? 5432 : 3306),
                'database' => ltrim($parts['path'] ?? '', '/'),
                'username' => isset($parts['user']) ? urldecode($parts['user']) : '',
                'password' => isset($parts['pass']) ? urldecode($parts['pass']) : '',
                'ssl' => $isSupabase || str_contains($raw, 'sslmode=require'),
                'provider_hint' => $isSupabase ? 'supabase' : $driver,
            ];
        }

        $host = getenv('DB_HOST') ?: getenv('PGHOST') ?: getenv('MYSQL_HOST') ?: getenv('MARIADB_HOST') ?: '';
        $name = getenv('DB_NAME') ?: getenv('DB_DATABASE') ?: getenv('PGDATABASE') ?: getenv('MYSQL_DATABASE') ?: '';
        $user = getenv('DB_USER') ?: getenv('DB_USERNAME') ?: getenv('PGUSER') ?: getenv('MYSQL_USER') ?: '';
        $pass = getenv('DB_PASSWORD') ?: getenv('DB_PASS') ?: getenv('PGPASSWORD') ?: getenv('MYSQL_PASSWORD') ?: '';
        if ($host !== '' && $name !== '') {
            $rawDriver = strtolower(getenv('DB_DRIVER') ?: '');
            $driver = in_array($rawDriver, ['mysql', 'mariadb'], true) || getenv('MYSQL_HOST') ? 'mysql' : 'postgres';
            $port = getenv('DB_PORT') ?: getenv('PGPORT') ?: getenv('MYSQL_PORT') ?: ($driver === 'postgres' ? '5432' : '3306');
            return [
                'driver' => $driver,
                'source' => 'env_vars',
                'source_key' => 'DB_HOST/DB_NAME',
                'host' => $host,
                'port' => (int) $port,
                'database' => $name,
                'username' => $user,
                'password' => $pass,
                'ssl' => str_contains(strtolower($host), 'supabase'),
                'provider_hint' => str_contains(strtolower($host), 'supabase') ? 'supabase' : $driver,
            ];
        }

        return [
            'driver' => 'sqlite',
            'source' => 'default_sqlite',
            'source_key' => 'SQLITE_PATH',
            'path' => getenv('SQLITE_PATH') ?: (__DIR__ . '/../data/shoof-live.sqlite'),
            'ssl' => false,
            'provider_hint' => 'sqlite',
        ];
    }

    public static function connectFromEnv(): PDO
    {
        $cfg = self::resolveConfig();
        $options = [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
        ];

        if ($cfg['driver'] === 'sqlite') {
            $path = $cfg['path'];
            $dir = dirname($path);
            if (!is_dir($dir)) {
                mkdir($dir, 0750, true);
            }
            $pdo = new PDO('sqlite:' . $path, null, null, $options);
            $pdo->exec('PRAGMA foreign_keys = ON;');
            return $pdo;
        }

        if ($cfg['driver'] === 'postgres') {
            $sslPart = !empty($cfg['ssl']) ? ';sslmode=require' : '';
            $dsn = "pgsql:host={$cfg['host']};port={$cfg['port']};dbname={$cfg['database']}{$sslPart}";
            return new PDO($dsn, $cfg['username'], $cfg['password'], $options);
        }

        $dsn = "mysql:host={$cfg['host']};port={$cfg['port']};dbname={$cfg['database']};charset=utf8mb4";
        return new PDO($dsn, $cfg['username'], $cfg['password'], $options);
    }
}

<?php
declare(strict_types=1);

/**
 * Lightweight persistent JSON-backed fallback matching the subset of
 * MongoDB\Database / MongoDB\Collection used by Baithak when a local
 * MongoDB server is not running.
 */
class LocalCollection {
    public function __construct(
        private LocalDatabase $db,
        private string $name
    ) {}

    public function countDocuments(array $filter = []): int {
        return count($this->find($filter));
    }

    public function insertOne(array $doc): void {
        $rows = $this->db->readCollection($this->name);
        $rows[] = $this->serializeValue($doc);
        $this->db->writeCollection($this->name, $rows);
    }

    public function insertMany(array $docs): void {
        $rows = $this->db->readCollection($this->name);
        foreach ($docs as $doc) {
            $rows[] = $this->serializeValue($doc);
        }
        $this->db->writeCollection($this->name, $rows);
    }

    public function findOne(array $filter = []): ?array {
        foreach ($this->db->readCollection($this->name) as $doc) {
            if ($this->matches($doc, $filter)) {
                return $doc;
            }
        }
        return null;
    }

    public function find(array $filter = [], array $options = []): ArrayIterator {
        $rows = array_values(array_filter(
            $this->db->readCollection($this->name),
            fn(array $doc) => $this->matches($doc, $filter)
        ));

        if (!empty($options['sort']) && is_array($options['sort'])) {
            $sortSpec = $options['sort'];
            usort($rows, function (array $a, array $b) use ($sortSpec): int {
                foreach ($sortSpec as $field => $dir) {
                    $va = $a[$field] ?? null;
                    $vb = $b[$field] ?? null;
                    if ($va == $vb) continue;
                    $cmp = ($va <=> $vb);
                    return ((int)$dir < 0) ? -$cmp : $cmp;
                }
                return 0;
            });
        }

        if (!empty($options['limit']) && (int)$options['limit'] > 0) {
            $rows = array_slice($rows, 0, (int)$options['limit']);
        }

        return new ArrayIterator($rows);
    }

    public function updateOne(array $filter, array $update): void {
        $rows = $this->db->readCollection($this->name);
        foreach ($rows as $i => $doc) {
            if ($this->matches($doc, $filter)) {
                $rows[$i] = $this->applyUpdate($doc, $update);
                $this->db->writeCollection($this->name, $rows);
                return;
            }
        }
    }

    public function updateMany(array $filter, array $update): void {
        $rows = $this->db->readCollection($this->name);
        $changed = false;
        foreach ($rows as $i => $doc) {
            if ($this->matches($doc, $filter)) {
                $rows[$i] = $this->applyUpdate($doc, $update);
                $changed = true;
            }
        }
        if ($changed) {
            $this->db->writeCollection($this->name, $rows);
        }
    }

    public function deleteOne(array $filter): void {
        $rows = $this->db->readCollection($this->name);
        foreach ($rows as $i => $doc) {
            if ($this->matches($doc, $filter)) {
                array_splice($rows, $i, 1);
                $this->db->writeCollection($this->name, $rows);
                return;
            }
        }
    }

    public function deleteMany(array $filter): void {
        $rows = $this->db->readCollection($this->name);
        $kept = array_values(array_filter($rows, fn(array $doc) => !$this->matches($doc, $filter)));
        if (count($kept) !== count($rows)) {
            $this->db->writeCollection($this->name, $kept);
        }
    }

    private function applyUpdate(array $doc, array $update): array {
        if (!empty($update['$set']) && is_array($update['$set'])) {
            foreach ($update['$set'] as $k => $v) {
                $doc[$k] = $this->serializeValue($v);
            }
        }
        if (!empty($update['$push']) && is_array($update['$push'])) {
            foreach ($update['$push'] as $k => $v) {
                $arr = is_array($doc[$k] ?? null) ? $doc[$k] : [];
                $arr[] = $this->serializeValue($v);
                $doc[$k] = $arr;
            }
        }
        if (!empty($update['$addToSet']) && is_array($update['$addToSet'])) {
            foreach ($update['$addToSet'] as $k => $v) {
                $arr = is_array($doc[$k] ?? null) ? $doc[$k] : [];
                $sv = $this->serializeValue($v);
                if (!in_array($sv, $arr, true)) {
                    $arr[] = $sv;
                }
                $doc[$k] = $arr;
            }
        }
        if (!empty($update['$pull']) && is_array($update['$pull'])) {
            foreach ($update['$pull'] as $k => $v) {
                $arr = is_array($doc[$k] ?? null) ? $doc[$k] : [];
                $sv = $this->serializeValue($v);
                $doc[$k] = array_values(array_filter($arr, fn($item) => $item !== $sv));
            }
        }
        return $doc;
    }

    private function matches(array $doc, array $filter): bool {
        foreach ($filter as $key => $cond) {
            if ($key === '$or' && is_array($cond)) {
                $any = false;
                foreach ($cond as $sub) {
                    if (is_array($sub) && $this->matches($doc, $sub)) {
                        $any = true;
                        break;
                    }
                }
                if (!$any) return false;
                continue;
            }

            $val = $doc[$key] ?? null;
            if ($cond instanceof MongoDB\BSON\Regex) {
                $pattern = '/' . str_replace('/', '\/', $cond->getPattern()) . '/' . $cond->getFlags();
                if (is_array($val)) {
                    $hit = false;
                    foreach ($val as $item) {
                        if (is_string($item) && @preg_match($pattern, $item) === 1) {
                            $hit = true;
                            break;
                        }
                    }
                    if (!$hit) return false;
                } elseif (!is_string($val) || @preg_match($pattern, $val) !== 1) {
                    return false;
                }
                continue;
            }

            if (is_array($cond) && array_key_exists('$ne', $cond)) {
                if ($val === $cond['$ne']) return false;
                continue;
            }

            if (is_array($val) && !is_array($cond)) {
                if (!in_array($cond, $val, true)) return false;
                continue;
            }

            if ($val !== $cond) return false;
        }
        return true;
    }

    private function serializeValue(mixed $val): mixed {
        if ($val instanceof MongoDB\BSON\UTCDateTime) {
            return $val->toDateTime()->format(DateTimeInterface::ATOM);
        }
        if ($val instanceof MongoDB\BSON\ObjectId) {
            return (string)$val;
        }
        if (is_array($val)) {
            $out = [];
            foreach ($val as $k => $v) {
                $out[$k] = $this->serializeValue($v);
            }
            return $out;
        }
        return $val;
    }
}

class LocalDatabase {
    private string $filePath;

    public function __construct(string $filePath) {
        $this->filePath = $filePath;
        $dir = dirname($filePath);
        if (!is_dir($dir)) {
            @mkdir($dir, 0775, true);
        }
    }

    public function __get(string $name): LocalCollection {
        return new LocalCollection($this, $name);
    }

    public function readCollection(string $name): array {
        $all = $this->loadAll();
        return is_array($all[$name] ?? null) ? $all[$name] : [];
    }

    public function writeCollection(string $name, array $rows): void {
        $all = $this->loadAll();
        $all[$name] = array_values($rows);
        file_put_contents($this->filePath, json_encode($all, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), LOCK_EX);
    }

    private function loadAll(): array {
        if (!file_exists($this->filePath)) {
            return [];
        }
        $raw = file_get_contents($this->filePath);
        if ($raw === false || $raw === '') {
            return [];
        }
        $data = json_decode($raw, true);
        return is_array($data) ? $data : [];
    }
}

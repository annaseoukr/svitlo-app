<?php
/**
 * Трамваї й тролейбуси з Telegram-каналу «Транспорт Дніпра» (@DepTrDMR, департамент транспорту ДМР).
 * Розбір одного допису: які маршрути, що сталося (зупинка / зміни / відновлення).
 * Автобуси, ремонти доріг без електротранспорту, привітання — пропускаємо (null).
 */
if (!defined('ABSPATH')) exit;

class DMOA_Transport {
    const KIND_STOPPED = 'stopped', KIND_CHANGED = 'changed', KIND_RESUMED = 'resumed';

    /** Номери після слова «трамвай(-ї)» або «тролейбус(-и)» до наступного типу транспорту. */
    private static function routes_after($low, $word_re) {
        $out = [];
        if (!preg_match_all('/' . $word_re . '[^.;:\n]*?(?=автобус|маршрутк|трамва|тролейбус|метро|$|[.;\n])/u', $low, $mm)) return $out;
        foreach ($mm[0] as $chunk) {
            $chunk = preg_replace('/^\S+/u', '', $chunk);                 // саме слово «тролейбуси»
            if (preg_match_all('/(?<![\d\p{L}])(№\s*)?(\d{1,2}|[аб])(?![\d\p{L}])/u', $chunk, $n, PREG_SET_ORDER)) {
                foreach ($n as $x) $out[] = mb_strtoupper($x[2]);
            }
        }
        return array_values(array_unique($out));
    }

    public static function classify($text) {
        $low = mb_strtolower(preg_replace('/\s+/u', ' ', strip_tags((string) $text)));
        $low = str_replace(['№ ', '№'], ['№', '№'], $low);
        $has_tram = (bool) preg_match('/трамва/u', $low);
        $has_trol = (bool) preg_match('/тролейбус/u', $low);
        $all = (bool) preg_match('/(усіх|всіх|весь|увесь)\s+(маршрутів\s+)?(трамва|тролейбус|електротранспорт|міськ\S*\s+електротранспорт)|електротранспорт\S*\s+(повністю|у\s+повному)/u', $low)
            || (bool) preg_match('/рух\s+електротранспорту\s+(призупинен|відновлен|зупинен)/u', $low);
        if (!$has_tram && !$has_trol && !$all) return null;

        // Що сталося. «Відновлено» сильніше, якщо в дописі немає нової зупинки.
        $stopped = (bool) preg_match('/призупин|не\s+курсу|зупинен|припинен|замість\s+(тролейбус|трамва)|знеструмлен/u', $low);
        $resumed = (bool) preg_match('/відновлен|відновлює|поновлен|курсують\s+за\s+звичн|повертаються\s+на\s+звичн|за\s+звичною\s+схемою|у\s+штатному/u', $low);
        $changed = (bool) preg_match('/скорочен|змін\S*\s+(в\s+)?(рух|маршрут|схем)|об.?їзд|курсу\S*\s+до\s|тимчасово\s+курсу|додатков\S*\s+автобус|за\s+оперативн/u', $low);
        if (preg_match('/розпочал\S*\s+відновлен|частково\s+відновлен|поступово\s+відновлю/u', $low)) { $resumed = false; $changed = true; }

        $tram = $has_tram ? self::routes_after($low, 'трамва\S*') : [];
        $trol = $has_trol ? self::routes_after($low, 'тролейбус\S*') : [];

        if ($resumed && !$stopped) $kind = self::KIND_RESUMED;
        elseif ($stopped && !$changed) $kind = self::KIND_STOPPED;
        elseif ($stopped && $changed && $all) $kind = self::KIND_STOPPED;
        elseif ($changed || $stopped) $kind = self::KIND_CHANGED;
        elseif ($resumed) $kind = self::KIND_RESUMED;
        else return null;

        if (!$all && !$tram && !$trol) return null;   // «тролейбуси» без номерів і без «усі» — не знаємо, кого стосується
        // «Усі» стосується лише названого виду транспорту: «рух усіх трамваїв» — не про тролейбуси.
        $scope = $all ? (($has_tram || $has_trol) ? array_values(array_filter([$has_tram ? 'tram' : '', $has_trol ? 'trol' : ''])) : ['tram', 'trol']) : [];
        return ['kind' => $kind, 'all' => $all, 'scope' => $scope, 'tram' => $tram, 'trol' => $trol];
    }

    /** Короткий текст для картки: перше речення без емодзі. */
    public static function summary($text) {
        $t = trim(preg_replace('/\s+/u', ' ', preg_replace('/[\x{1F000}-\x{1FFFF}\x{2600}-\x{27BF}\x{FE0F}]/u', '', strip_tags((string) $text))));
        // Службове звертання на початку допису: «!! До уваги пасажирів !!», «Увага!».
        for ($i = 0; $i < 2; $i++) $t = trim(preg_replace('/^[!\x{203C}\x{2049}\s.:–—-]*(до\s+уваги\s+пасажирів|увага|шановні\s+пасажири)[!\x{203C}\x{2049}\s.:–—-]*/iu', '', $t));
        $t = mb_strtoupper(mb_substr($t, 0, 1)) . mb_substr($t, 1);
        if (mb_strlen($t) <= 180) return $t;
        $cut = mb_substr($t, 0, 180);
        $p = max(mb_strrpos($cut, '. '), mb_strrpos($cut, '! '));
        return $p > 60 ? mb_substr($cut, 0, $p + 1) : rtrim($cut) . '…';
    }

    /* ---------- Стрічка каналу (публічна вебверсія t.me/s/<канал>) ---------- */

    /** Дописи з HTML вебверсії каналу: [['id'=>int,'text'=>string,'at'=>ISO]], від старіших до новіших. */
    public static function parse_channel($html, $channel) {
        $out = [];
        $parts = preg_split('/(?=<div class="tgme_widget_message[ "][^>]*data-post=")/u', (string) $html);
        foreach ($parts as $chunk) {
            if (!preg_match('/data-post="' . preg_quote($channel, '/') . '\/(\d+)"/i', $chunk, $m)) continue;
            $text = '';
            if (preg_match('/<div class="tgme_widget_message_text js-message_text"[^>]*>(.*?)<\/div>/su', $chunk, $t)) {
                $text = preg_replace('/<br\s*\/?>/i', "\n", $t[1]);
                $text = html_entity_decode(strip_tags($text), ENT_QUOTES | ENT_HTML5, 'UTF-8');
                $text = trim(preg_replace("/[ \t]+/u", ' ', $text));
            }
            $at = '';
            if (preg_match('/class="tgme_widget_message_date"[^>]*>\s*<time[^>]*datetime="([^"]+)"/u', $chunk, $d)) $at = $d[1];
            if ($text === '' || $at === '') continue;
            $out[(int) $m[1]] = ['id' => (int) $m[1], 'text' => $text, 'at' => $at];
        }
        ksort($out);
        return array_values($out);
    }

    /* ---------- Метро: плашка на головній сторінці metro.dp.ua ---------- */

    /** 'stopped' | 'reduced' | 'normal' | 'info' — та сама логіка, що й у застосунку (src/metro.js). */
    public static function metro_classify($text, $rgb = null) {
        $t = mb_strtolower((string) $text);
        if (preg_match('/призупин|не\s+працю|зупинен|припинен|не\s+курсу/u', $t)) return 'stopped';
        if (preg_match('/збільшен\S*\s+інтервал|графік\S*\s+вихідного|скорочен\S*\s+графік|зменшен\S*\s+кільк/u', $t)) return 'reduced';
        if (preg_match('/штатн|звичайн|у\s+звичному|відновил|відновлено/u', $t)) return 'normal';
        if ($rgb) {
            [$r, $g, $b] = $rgb;
            if ($r > 180 && $g < 120 && $b < 120) return 'stopped';
            if ($r > 200 && $g > 180 && $b < 140) return 'reduced';
            if ($g > 150 && $r < 150) return 'normal';
        }
        return $t !== '' ? 'info' : 'normal';
    }

    /** Перший блок із кольоровим тлом, у тексті якого є «метро». Немає плашки — метро працює звично. */
    public static function parse_metro($html) {
        if (preg_match_all('/<(div|p)\b([^>]*style="[^"]*background(?:-color)?\s*:[^"]*"[^>]*)>(.*?)<\/\1>/isu', (string) $html, $mm, PREG_SET_ORDER)) {
            foreach ($mm as $m) {
                $text = trim(preg_replace('/\s+/u', ' ', html_entity_decode(strip_tags($m[3]), ENT_QUOTES | ENT_HTML5, 'UTF-8')));
                $text = trim(str_replace("\u{00A0}", ' ', $text));
                if (!preg_match('/метро/iu', $text)) continue;
                $rgb = null;
                if (preg_match('/background(?:-color)?\s*:\s*#([0-9a-f]{3}|[0-9a-f]{6})\b/i', $m[2], $c)) {
                    $h = strlen($c[1]) === 3 ? preg_replace('/(.)/', '$1$1', $c[1]) : $c[1];
                    $rgb = [hexdec(substr($h, 0, 2)), hexdec(substr($h, 2, 2)), hexdec(substr($h, 4, 2))];
                }
                return ['status' => self::metro_classify($text, $rgb), 'text' => $text];
            }
        }
        return ['status' => 'normal', 'text' => ''];
    }

    /** Маршрути пристрою «t:12,r:А» → ['tram'=>['12'],'trol'=>['А']]. */
    public static function device_routes($key) {
        $r = ['tram' => [], 'trol' => []];
        foreach (explode(',', (string) $key) as $x) {
            if (preg_match('/^([tr]):(\d{1,2}|А|Б)$/u', trim($x), $m)) $r[$m[1] === 't' ? 'tram' : 'trol'][] = $m[2];
        }
        return $r;
    }

    /** Нормалізує ключ маршрутів із застосунку (лише дозволені номери, без повторів). */
    public static function clean_routes_key($key) {
        $r = self::device_routes(preg_replace_callback('/:(\S+?)(?=,|$)/u', fn($m) => ':' . mb_strtoupper($m[1]), (string) $key));
        $parts = array_merge(array_map(fn($x) => "t:$x", array_unique($r['tram'])), array_map(fn($x) => "r:$x", array_unique($r['trol'])));
        return mb_substr(implode(',', $parts), 0, 255);
    }

    /** Маршрути людини, яких стосується допис. Порожньо — не стосується. */
    public static function matched($update, $routes) {
        if (!empty($update['all'])) {
            $hit = [];
            foreach ((array) ($update['scope'] ?? ['tram', 'trol']) as $type) if (!empty($routes[$type])) $hit[$type] = ['*'];
            return $hit;
        }
        $hit = [];
        foreach (['tram', 'trol'] as $type) {
            $x = array_values(array_intersect((array) ($update[$type] ?? []), (array) $routes[$type]));
            if ($x) $hit[$type] = $x;
        }
        return $hit;
    }

    /** Заголовок сповіщення: «Тролейбуси №17, 20: рух призупинено». */
    public static function push_title($update, $hit) {
        $what = ['stopped' => 'рух призупинено', 'changed' => 'змінено схему руху', 'resumed' => 'рух відновлено'][$update['kind']] ?? 'змінено схему руху';
        if ($update['kind'] === 'changed' && preg_match('/відновл/iu', (string) ($update['text'] ?? ''))) $what = 'рух поступово відновлюють';
        $names = [];
        foreach (['tram' => ['Трамвай', 'Трамваї', 'усі трамваї'], 'trol' => ['Тролейбус', 'Тролейбуси', 'усі тролейбуси']] as $type => [$one, $many, $all]) {
            if (empty($hit[$type])) continue;
            if ($hit[$type] === ['*']) { $names[] = $all; continue; }
            $n = array_map(fn($x) => ctype_digit($x) ? "№$x" : $x, $hit[$type]);
            $names[] = (count($n) === 1 ? $one : $many) . ' ' . implode(', ', $n);
        }
        $t = implode(' і ', $names);
        $t = mb_strtoupper(mb_substr($t, 0, 1)) . mb_substr($t, 1);
        return $t . ': ' . $what;
    }

    /**
     * Стан метро з допису каналу «Транспорт Дніпра»: 'stopped' | 'reduced' | 'normal' або null, якщо допис не про метро.
     * Беремо лише частини речень, де є «метро»: «трамваї не курсують, метро працює» — про метро тут «працює».
     */
    public static function metro_from_post($text) {
        $t = mb_strtolower((string) $text);
        if (!preg_match('/метро/u', $t)) return null;
        $one = function ($x) {
            if (preg_match('/призупин|не\s+працю|зупинен|припинен|не\s+курсу|укритт/u', $x)) return 'stopped';
            if (preg_match('/збільшен\S*\s+інтервал|інтервал\S*\s+(руху\s+)?збільш|графік\S*\s+вихідного|скорочен\S*\s+графік/u', $x)) return 'reduced';
            if (preg_match('/штатн|звичайн|у\s+звичному|відновил|відновлен|працює|курсу[юєї]/u', $x)) return 'normal';
            return null;
        };
        foreach (preg_split('/(?<=[.!?\n])/u', $t) as $sentence) {
            if (!preg_match('/метро/u', $sentence)) continue;
            // Спершу — частина речення з «метро» (між комами), далі — усе речення.
            foreach (preg_split('/[,;:—–]/u', $sentence) as $clause) {
                if (preg_match('/метро/u', $clause) && ($r = $one($clause))) return $r;
            }
            if ($r = $one($sentence)) return $r;
        }
        return null;
    }
}


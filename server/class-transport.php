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
        return ['kind' => $kind, 'all' => $all, 'tram' => $tram, 'trol' => $trol];
    }

    /** Короткий текст для картки: перше речення без емодзі. */
    public static function summary($text) {
        $t = trim(preg_replace('/\s+/u', ' ', preg_replace('/[\x{1F000}-\x{1FFFF}\x{2600}-\x{27BF}\x{FE0F}]/u', '', strip_tags((string) $text))));
        if (mb_strlen($t) <= 180) return $t;
        $cut = mb_substr($t, 0, 180);
        $p = max(mb_strrpos($cut, '. '), mb_strrpos($cut, '! '));
        return $p > 60 ? mb_substr($cut, 0, $p + 1) : rtrim($cut) . '…';
    }
}

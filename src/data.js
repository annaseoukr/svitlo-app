// Дані графіків.
// Зараз — демо-дані. На наступному етапі плагін dm-outage-monitor віддаватиме той самий формат
// за адресою API_URL, і застосунок почне показувати справжні графіки без змін в екранах.
//
// Формат (для плагіна):
// {
//   "generated_at": "2026-11-07T12:00:00+02:00",
//   "operators": {
//     "cek": { "days": { "2026-11-07": {
//        "status": "schedule" | "cancelled",
//        "updated_at": "2026-11-06T21:05:00+02:00",
//        "source_url": "https://t.me/cek_info/4335",
//        "news_url": "https://www.dnipro.media/...",
//        "queues": { "1.1": [["06:00","10:00"],["18:00","22:00"]], ... }   // кінець доби — "00:00"
//     } } },
//     "dtek": { ... }
//   },
//   "alerts": [ { "id": "...", "operator": "cek", "title": "...", "text": "...", "at": "ISO" } ]
// }
import { Platform } from 'react-native';
import { load, save } from './storage';
import { addDays, fmtMin, kyivNow, toMin } from './time';

// Справжні графіки — з плагіна «Застосунок «Світло»» на сайті.
export const SITE_API = 'https://www.dnipro.media/wp-json/dmom-app/v1';
export const API_URL = `${SITE_API}/schedule?v=2`; // v=2: застосунок знає 18 груп ДТЕК
// Тестова сторінка в чаті Claude не може звертатися до сайту, тому там — демо-дані.
export const USE_DEMO = Platform.OS === 'web';
const CACHE_KEY = 'svitlo.schedule.v1';
export const NEWS_URL = 'https://www.dnipro.media/wp-json/wp/v2/novyny_dnipro?per_page=15&_embed=wp:featuredmedia';
export const SITE_NEWS = 'https://www.dnipro.media/novyny-dnipro/';
// Офіційні сторінки операторів, де за адресою можна дізнатися свою чергу.
export const CHECK_URLS = {
  cek: 'https://cek.dp.ua/index.php/cpojivaham/pobutovi-spozhyvachi/viznachennya-chergy.html',
  dtek: 'https://www.dtek-dnem.com.ua/ua/shutdowns',
};
export const SITE = 'https://www.dnipro.media/';

export const OPERATORS = {
  cek: { id: 'cek', short: 'ЦЕК', long: 'ЦЕК', source: 'https://t.me/cek_info' },
  dtek: { id: 'dtek', short: 'ДТЕК', long: 'ДТЕК Дніпровські електромережі', source: 'https://t.me/dtek_ua' },
};

// Режим оператора приходить із сайту. ДТЕК з 29.11.2026 — 18 груп (1.1–18.1): групу дізнаються за адресою,
// графік спільний для групи. individual — запасний режим, коли сайт графіків ДТЕК не публікує.
export function opMode(data, op) {
  const o = data?.operators?.[op];
  const list = Array.isArray(o?.queue_list) && o.queue_list.length ? o.queue_list : QUEUES;
  const groups = list.length > QUEUES.length;
  return {
    individual: o?.mode === 'individual',
    url: o?.check_url || CHECK_URLS[op], notice: o?.notice || '',
    queues: list, groups,
    word: groups ? 'Група' : 'Черга', acc: groups ? 'групу' : 'чергу', gen: groups ? 'групи' : 'черги',
  };
}

// Людина ще не обрала нову групу ДТЕК: стара черга (1.1–6.2) до нових груп не має стосунку.
export function needsGroup(data, s) {
  if (!s) return false;
  const m = opMode(data, s.operator);
  return m.groups && !m.individual && (!s.dtekGroups || !m.queues.includes(s.queue));
}

export const QUEUES = ['1.1', '1.2', '2.1', '2.2', '3.1', '3.2', '4.1', '4.2', '5.1', '5.2', '6.1', '6.2'];

// Інтервали черги → [{s, e, from, to}] у хвилинах; кінець "00:00" = кінець доби.
export function norm(list) {
  return (list || [])
    .map(([from, to]) => {
      const s = toMin(from);
      let e = toMin(to);
      if (e <= s) e = 1440;
      return { s, e, from, to };
    })
    .sort((a, b) => a.s - b.s);
}

// ---------- Пошук групи ДТЕК за таблицею з сайту ДТЕК ----------
// Сайт ДТЕК показує для адреси погодинну таблицю, але не номер групи. Людина переносить таблицю в застосунок,
// а ми звіряємо її з чинним графіком усіх груп (той самий графік, що бачать усі користувачі застосунку).
// Стан години: 0 — світло є, 1 — світла немає, 2 — немає перші 30 хв, 3 — немає другі 30 хв.
export function hoursToSlots(hours) {
  const slots = new Array(48).fill(0);
  hours.forEach((st, h) => {
    if (st === 1 || st === 2) slots[h * 2] = 1;
    if (st === 1 || st === 3) slots[h * 2 + 1] = 1;
  });
  return slots;
}

export function queueSlots(list) {
  const slots = new Array(48).fill(0);
  norm(list).forEach((iv) => {
    for (let k = 0; k < 48; k++) if (iv.s < k * 30 + 30 && iv.e > k * 30) slots[k] = 1;
  });
  return slots;
}

// marks: { 'YYYY-MM-DD': [24 стани] } — лише дні, які людина заповнила.
// Повертає групи за кількістю розбіжностей (у пів-годинах), найкращі — першими.
export function findGroups(data, op, marks) {
  const days = data?.operators?.[op]?.days || {};
  const list = opMode(data, op).queues;
  const dates = Object.keys(marks).filter((d) => days[d] && days[d].status !== 'cancelled' && marks[d].some((x) => x));
  if (!dates.length) return { dates, results: [] };
  const results = list.map((q) => {
    let diff = 0;
    dates.forEach((d) => {
      const a = hoursToSlots(marks[d]);
      const b = queueSlots(days[d].queues?.[q]);
      for (let k = 0; k < 48; k++) if (a[k] !== b[k]) diff++;
    });
    return { q, diff };
  }).sort((x, y) => x.diff - y.diff || list.indexOf(x.q) - list.indexOf(y.q));
  return { dates, results };
}

export function statusNow(today, tomorrow, queue, nowMin) {
  if (!today) return { kind: 'nodata' };
  if (today.status === 'cancelled') return { kind: 'cancelled' };
  const iv = norm(today.queues?.[queue]);
  const tom = tomorrow && tomorrow.status !== 'cancelled' ? norm(tomorrow.queues?.[queue]) : null;
  const cur = iv.find((i) => nowMin >= i.s && nowMin < i.e);
  if (cur) {
    let end = cur.e;
    let tomorrowEnd = false;
    if (end === 1440 && tom && tom[0] && tom[0].s === 0) { end = 1440 + tom[0].e; tomorrowEnd = true; }
    return { kind: 'off', until: fmtMin(end % 1440 === 0 && !tomorrowEnd ? 0 : end), left: end - nowMin, tomorrowEnd };
  }
  const next = iv.find((i) => i.s > nowMin);
  if (next) return { kind: 'on', next: next.from, nextEnd: fmtMin(next.e), left: next.s - nowMin };
  if (tom && tom[0]) return { kind: 'on', nextTomorrow: tom[0].from, nextEnd: fmtMin(tom[0].e), left: 1440 - nowMin + tom[0].s };
  return { kind: 'on', none: true, tomorrowKnown: !!tomorrow };
}

// ---------- Демо-дані ----------
const GROUPS18 = Array.from({ length: 18 }, (_, i) => `${i + 1}.1`);
function genDay(op, dayIndex) {
  const queues = {};
  const list = op === 'dtek' ? GROUPS18 : QUEUES;
  const shift = op === 'cek' ? 0 : 1;
  const half = op === 'dtek' ? 30 : 0;
  list.forEach((q, i) => {
    const g = Math.floor(i / 2);
    const sub = i % 2;
    const start = ((g * 2 + dayIndex * 3 + shift) % 12) * 60 + sub * 60 + half;
    const parts = [];
    [start, start + 720].forEach((base) => {
      const s = base % 1440;
      const e = s + 240;
      if (e <= 1440) parts.push([s, e]);
      else { parts.push([s, 1440]); parts.push([0, e - 1440]); }
    });
    parts.sort((a, b) => a[0] - b[0]);
    const merged = [];
    parts.forEach((p) => {
      const last = merged[merged.length - 1];
      if (last && p[0] <= last[1]) last[1] = Math.max(last[1], p[1]);
      else merged.push([...p]);
    });
    queues[q] = merged.map(([s, e]) => [fmtMin(s), fmtMin(e)]);
  });
  return queues;
}

export function demoData() {
  const { date: today, minutes } = kyivNow();
  // Як у житті: графік на завтра в демо-даних зʼявляється лише ввечері, з 20:00.
  const tomorrowPublished = minutes >= 20 * 60;
  const tomorrow = addDays(today, 1);
  const yesterday = addDays(today, -1);
  const day = (op, idx, updated, src) => ({
    status: 'schedule',
    updated_at: updated,
    source_url: src,
    news_url: SITE_NEWS,
    queues: genDay(op, idx),
  });
  return {
    demo: true,
    generated_at: new Date().toISOString(),
    operators: {
      cek: { days: {
        [today]: day('cek', 0, `${yesterday}T21:05:00+02:00`, OPERATORS.cek.source),
        ...(tomorrowPublished ? { [tomorrow]: day('cek', 1, `${today}T20:05:00+02:00`, OPERATORS.cek.source) } : {}),
      } },
      // ДТЕК з 29.11.2026 — 18 груп, як на сайті
      dtek: { queue_list: GROUPS18, check_url: CHECK_URLS.dtek,
        notice: 'ДТЕК закріпив кожну адресу за однією з 18 груп. Сайт ДТЕК показує графік адреси без номера групи — застосунок визначить групу за цим графіком.',
        days: {
        [today]: day('dtek', 0, `${yesterday}T22:10:00+02:00`, OPERATORS.dtek.source),
        ...(tomorrowPublished ? { [tomorrow]: day('dtek', 1, `${today}T20:40:00+02:00`, OPERATORS.dtek.source) } : {}),
      } },
    },
    alerts: [],
  };
}

// Повертає { data, offline, fetchedAt }. Без інтернету — останні збережені дані.
export async function loadSchedule() {
  if (USE_DEMO) return { data: demoData(), offline: false, fetchedAt: Date.now() };
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const t = setTimeout(() => ctrl?.abort(), 10000);
  try {
    const r = await fetch(API_URL, { headers: { Accept: 'application/json' }, signal: ctrl?.signal });
    if (!r.ok) throw new Error(String(r.status));
    const data = await r.json();
    if (!data || !data.operators) throw new Error('format');
    const fetchedAt = Date.now();
    save(CACHE_KEY, { data, fetchedAt });
    return { data, offline: false, fetchedAt };
  } catch (e) {
    const cached = await load(CACHE_KEY);
    if (cached?.data) return { data: cached.data, offline: true, fetchedAt: cached.fetchedAt };
    return { data: null, offline: true, fetchedAt: null };
  } finally {
    clearTimeout(t);
  }
}

const ENT = { '&#8211;': '–', '&#8212;': '—', '&#171;': '«', '&#187;': '»', '&#8217;': 'ʼ', '&#039;': 'ʼ', '&quot;': '"', '&amp;': '&', '&nbsp;': ' ', '&#8230;': '…' };
const decode = (s) => s.replace(/&#?\w+;/g, (m) => ENT[m] ?? m);

export async function loadNews() {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const t = setTimeout(() => ctrl?.abort(), 8000);
  try {
    const r = await fetch(NEWS_URL, { signal: ctrl?.signal });
    if (!r.ok) throw new Error(String(r.status));
    const list = await r.json();
    return list.map((p) => ({
      id: p.id,
      title: decode(p.title?.rendered || ''),
      link: p.link,
      date: p.date,
      image: p._embedded?.['wp:featuredmedia']?.[0]?.media_details?.sizes?.medium?.source_url
        || p._embedded?.['wp:featuredmedia']?.[0]?.source_url || null,
    }));
  } finally {
    clearTimeout(t);
  }
}

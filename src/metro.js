// Стан Дніпровського метрополітену.
// Джерело — жовта/червона плашка вгорі головної сторінки metro.dp.ua: це перший блок сторінки «Головна»
// (WordPress, сторінка 18), його редагує сам метрополітен. Основний шлях — поле transport.metro у відповіді
// сайту Dnipro media (плагін стежить за плашкою й надсилає сповіщення). Якщо плагін ще старий — застосунок
// читає плашку сам, просто з телефона.
export const METRO_URL = 'https://metro.dp.ua/';
const PAGE_API = 'https://metro.dp.ua/wp-json/wp/v2/pages/18?_fields=content,modified';

const ENT = { '&#8211;': '–', '&#8212;': '—', '&#171;': '«', '&#187;': '»', '&#8217;': 'ʼ', '&#039;': 'ʼ', '&quot;': '"', '&amp;': '&', '&nbsp;': ' ' };
const clean = (h) => String(h || '').replace(/<[^>]+>/g, ' ').replace(/&#?\w+;/g, (m) => ENT[m] ?? ' ').replace(/\s+/g, ' ').trim();

function rgb(style) {
  const m = /background(?:-color)?\s*:\s*#([0-9a-f]{3}|[0-9a-f]{6})\b/i.exec(style || '');
  if (!m) return null;
  let h = m[1]; if (h.length === 3) h = h.split('').map((x) => x + x).join('');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
}

// 'stopped' | 'reduced' | 'normal' | 'info' (незнайомий текст — показуємо як є, без сповіщень)
export function classifyMetro(text, color) {
  const t = String(text || '').toLowerCase();
  if (/призупин|не\s+працю|зупинен|припинен|не\s+курсу/.test(t)) return 'stopped';
  if (/збільшен\S*\s+інтервал|графік\S*\s+вихідного|скорочен\S*\s+графік|зменшен\S*\s+кільк/.test(t)) return 'reduced';
  if (/штатн|звичайн|у\s+звичному|відновил|відновлено/.test(t)) return 'normal';
  if (color) {
    const [r, g, b] = color;
    if (r > 180 && g < 120 && b < 120) return 'stopped';
    if (r > 200 && g > 180 && b < 140) return 'reduced';
    if (g > 150 && r < 150) return 'normal';
  }
  return t ? 'info' : 'normal';
}

// Плашка = перший блок сторінки з кольоровим тлом, у тексті якого є «метро».
export function parseMetroPage(html) {
  const re = /<(div|p)\b([^>]*style="[^"]*background(?:-color)?\s*:[^"]*"[^>]*)>([\s\S]*?)<\/\1>/gi;
  let m;
  while ((m = re.exec(html || ''))) {
    const text = clean(m[3]);
    if (!/метро/i.test(text)) continue;
    const style = (/style="([^"]*)"/i.exec(m[2]) || [])[1];
    return { status: classifyMetro(text, rgb(style)), text, url: METRO_URL };
  }
  return { status: 'normal', text: '', url: METRO_URL };
}

export async function fetchMetroDirect() {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const t = setTimeout(() => ctrl?.abort(), 8000);
  try {
    const r = await fetch(PAGE_API, { headers: { Accept: 'application/json' }, signal: ctrl?.signal });
    if (!r.ok) throw new Error(String(r.status));
    const j = await r.json();
    const s = parseMetroPage(j?.content?.rendered);
    return { ...s, since: j?.modified ? `${j.modified}` : null, direct: true };
  } catch (e) {
    return null;
  } finally {
    clearTimeout(t);
  }
}

// ---------- Трамваї й тролейбуси ----------
// Джерело — Telegram-канал «Транспорт Дніпра» (@DepTrDMR) департаменту транспорту міськради.
// Плагін на сайті розбирає дописи й віддає transport.updates:
//   [{ id, kind: 'stopped'|'changed'|'resumed', all: bool, tram: ['12'], trol: ['А','2'], text, at, url }]
// Номери маршрутів — із сайту (transport.routes), а якщо їх немає — типовий перелік нижче.
export const DEFAULT_ROUTES = {
  tram: ['1', '3', '5', '6', '9', '11', '12', '14', '15', '16', '17', '18', '19'],
  trol: ['1', '2', '3', '4', '5', '6', '7', '9', '10', '11', '12', '14', '15', '16', '17', '19', '20', '21', 'А', 'Б'],
};
export const DEPTR_URL = 'https://t.me/DepTrDMR';

export function routeLists(data) {
  const r = data?.transport?.routes || {};
  return { tram: r.tram?.length ? r.tram : DEFAULT_ROUTES.tram, trol: r.trol?.length ? r.trol : DEFAULT_ROUTES.trol };
}

// Що людина відстежує. Старе налаштування notifyMetro теж враховуємо.
export function transportPrefs(s) {
  const t = s?.transport || {};
  return {
    metro: t.metro ?? (s?.notifyMetro !== false),
    tram: Array.isArray(t.tram) ? t.tram : [],
    trol: Array.isArray(t.trol) ? t.trol : [],
  };
}

export const hasRoutes = (p) => p.tram.length + p.trol.length > 0;

export function prefsSummary(p) {
  const parts = [];
  if (p.metro) parts.push('метро');
  if (p.tram.length) parts.push(`трамва${p.tram.length > 1 ? 'ї' : 'й'} ${p.tram.join(', ')}`);
  if (p.trol.length) parts.push(`тролейбус${p.trol.length > 1 ? 'и' : ''} ${p.trol.join(', ')}`);
  const s = parts.join(' · ');
  return s ? s[0].toUpperCase() + s.slice(1) : 'Нічого не обрано';
}

// Для реєстрації сповіщень: «t:12,r:А» (t — трамвай, r — тролейбус).
export const routesKey = (p) => [...p.tram.map((x) => `t:${x}`), ...p.trol.map((x) => `r:${x}`)].join(',');

// «Рух усіх трамваїв» не стосується тих, хто обрав лише тролейбуси (scope — з плагіна 0.5.6).
const touches = (u, p) => u.all ? (Array.isArray(u.scope) && u.scope.length ? u.scope.some((t) => p[t]?.length) : hasRoutes(p)) : (u.tram || []).some((x) => p.tram.includes(String(x))) || (u.trol || []).some((x) => p.trol.includes(String(x)));

// Повідомлення, які стосуються людини: свіжі, і не перекриті пізнішим «відновлено».
export function relevantUpdates(updates, p, nowMs = Date.now()) {
  const list = (updates || []).filter((u) => u && touches(u, p) && nowMs - Date.parse(u.at) < 12 * 3600000)
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const out = [], seenResumed = [];
  const covers = (x, u) => x.all || ((u.tram || []).every((r) => (x.tram || []).includes(r)) && (u.trol || []).every((r) => (x.trol || []).includes(r)));
  for (const u of list) {
    if (u.kind !== 'resumed' && seenResumed.some((x) => covers(x, u))) continue;   // пізніше відновили
    if (u.kind === 'resumed') { seenResumed.push(u); if (nowMs - Date.parse(u.at) > 2 * 3600000) continue; }
    out.push(u);
  }
  return out.slice(0, 3);
}

// Прибирає службові звертання на початку допису: «‼️ До уваги пасажирів ‼️», «Увага!».
export function cleanText(t) {
  let s = String(t || '').replace(/[\u{1F000}-\u{1FFFF}\u{2600}-\u{27BF}\u{FE0F}\u203C\u2049]/gu, '').replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 2; i++) s = s.replace(/^[!\s.:–—-]*(до\s+уваги\s+пасажирів|увага|шановні\s+пасажири)[!\s.:–—-]*/i, '').trim();
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

// Що зараз з кожним обраним маршрутом: для кожного беремо НАЙСВІЖІШИЙ допис, який його стосується.
// Старіші дописи про той самий маршрут не показуємо — вони вже неактуальні.
// Маршрути з однаковим останнім дописом об'єднуємо в один рядок. «Відновлено» показуємо 2 год, далі маршрут вважаємо звичним.
export function currentStatus(updates, p, nowMs = Date.now()) {
  const list = (updates || []).filter((u) => u && u.at && nowMs - Date.parse(u.at) < 12 * 3600000)
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const hits = (u, type, r) => u.all ? (!Array.isArray(u.scope) || !u.scope.length || u.scope.includes(type)) : (u[type] || []).map(String).includes(r);
  const rows = new Map();
  for (const type of ['tram', 'trol']) {
    for (const r of p[type] || []) {
      const u = list.find((x) => hits(x, type, String(r)));
      if (!u) continue;
      if (u.kind === 'resumed' && nowMs - Date.parse(u.at) > 2 * 3600000) continue;
      if (!rows.has(u.id)) rows.set(u.id, { u, tram: [], trol: [] });
      rows.get(u.id)[type].push(String(r));
    }
  }
  return [...rows.values()].sort((a, b) => Date.parse(b.u.at) - Date.parse(a.u.at));
}

// Підпис маршрутів рядка: «Тролейбус 16», «Трамваї 1, 3 і тролейбус А». Якщо людина обрала всі маршрути виду — «Усі трамваї».
export function rowLabel(row, p) {
  const part = (list, all, one, many, allName) => !list.length ? '' : (list.length === (all || []).length && list.length > 2 ? allName : `${list.length > 1 ? many : one} ${list.join(', ')}`);
  const a = part(row.tram, p.tram, 'Трамвай', 'Трамваї', 'Усі ваші трамваї');
  const b = part(row.trol, p.trol, 'Тролейбус', 'Тролейбуси', 'Усі ваші тролейбуси');
  return a && b ? `${a} і ${b[0].toLowerCase()}${b.slice(1)}` : a || b;
}

// Стан простими словами.
export function statusTitle(u, n = 1) {
  if (u.kind === 'stopped') return n > 1 ? 'Не курсують' : 'Не курсує';
  if (u.kind === 'resumed') return 'Рух відновлено';
  if (/відновл/i.test(u.text || '')) return 'Рух поступово відновлюють';
  return 'Змінено схему руху';
}

// Підпис маршрутів у картці — лише ті, що обрала людина (або «усі»).
export function routesLabel(u, p) {
  if (u.all) return 'Усі трамваї й тролейбуси';
  const tr = (u.tram || []).filter((x) => p.tram.includes(String(x)));
  const tb = (u.trol || []).filter((x) => p.trol.includes(String(x)));
  const parts = [];
  if (tr.length) parts.push(`Трамва${tr.length > 1 ? 'ї' : 'й'} ${tr.join(', ')}`);
  if (tb.length) parts.push(`${parts.length ? 'тролейбус' : 'Тролейбус'}${tb.length > 1 ? 'и' : ''} ${tb.join(', ')}`);
  return parts.join(', ');
}

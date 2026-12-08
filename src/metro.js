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

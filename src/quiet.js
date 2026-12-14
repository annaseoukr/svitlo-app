// Тихі години: у заданий час сповіщення приходять без звуку й вібрації (у шторці їх видно, як і раніше).
// Час — київський. Інтервал може переходити через північ: 23:00–07:00.
export const QUIET_DEFAULT = { on: false, from: '23:00', to: '07:00', loudEmergency: false };
export const QUIET_PRESETS = [
  { from: '22:00', to: '07:00' },
  { from: '23:00', to: '07:00' },
  { from: '00:00', to: '08:00' },
];

export const quietPrefs = (s) => ({ ...QUIET_DEFAULT, ...(s?.quiet || {}) });
const toMin = (hhmm) => { const [h, m] = String(hhmm).split(':').map(Number); return (h * 60 + (m || 0)) % 1440; };

// Чи потрапляє хвилина доби (0–1439, київський час) у тихі години.
export function inQuiet(q, minute) {
  if (!q?.on) return false;
  const a = toMin(q.from);
  const b = toMin(q.to);
  const m = ((minute % 1440) + 1440) % 1440;
  if (a === b) return false;
  return a < b ? m >= a && m < b : m >= a || m < b;
}

// Для сайту: «23:00-07:00|0» (остання цифра — чи лишати звук для екстрених). Порожньо — тихі години вимкнені.
export const quietKey = (q) => (q?.on ? `${q.from}-${q.to}|${q.loudEmergency ? 1 : 0}` : '');

// Підпис стану: «Зараз тихо — до 07:00» або «Почнуться о 23:00».
export function quietStatus(q, minute) {
  if (!q?.on) return '';
  return inQuiet(q, minute) ? `Зараз тихо — до ${q.to}` : `Почнуться о ${q.from}`;
}

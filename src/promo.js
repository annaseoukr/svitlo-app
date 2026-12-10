// Картка-запрошення внизу головного екрана (зараз — «Куля бажань» 2027).
// Дані приходять із плагіна (поле promo, з 0.5.8): тоді перехід іде через сайт, і там рахуються переходи.
// Якщо плагін ще старий — показуємо вбудовану картку з прямим посиланням і UTM-мітками.
const BUILT_IN = {
  id: 'kulya2027',
  title: 'Куля передбачень для дніпрян',
  text: 'Торкніться кулі — і отримайте передбачення на 2027 рік. Для гарного настрою!',
  cta: 'Отримати передбачення',
  image: 'https://2027.dnipro.media/assets/og-image.jpg',
  // Тло картки — фото набережної на заході сонця, куля — окреме фото кулі (обидва з 2027.dnipro.media).
  background: 'https://2027.dnipro.media/assets/kulya-sunset-wide.jpg',
  ball: 'https://2027.dnipro.media/assets/real-ball.webp',
  perks: ['Безкоштовно', 'Без реєстрації'],
  look: 'night',
  until: '2027-01-15',
  url: 'https://2027.dnipro.media/?utm_source=svitlo_app&utm_medium=app&utm_campaign=kulya_bazhan_2027',
  direct: true,
};

// Закрили картку — вона повертається через 3 дні (до кінця кампанії).
export const PROMO_PAUSE_MS = 3 * 24 * 3600 * 1000;

export function promoHiddenNow(settings, id, nowMs = Date.now()) {
  const at = settings.promoHiddenAt?.[id];
  if (at) return nowMs - at < PROMO_PAUSE_MS;
  return (settings.promoHidden || []).includes(id);   // закрили в попередній версії — застосунок поставить час закриття сам
}

export function activePromo(data, settings, today) {
  // Плагін 0.5.8+ завжди надсилає promo, коли картка ввімкнена; немає поля — або плагін старий, або редакція картку вимкнула.
  // Старий плагін не знає про «Кулю», тому до його оновлення беремо вбудовану; після — слухаємося плагіна (promoApi).
  const p = data?.promo || (data?.promoApi ? null : BUILT_IN);
  if (!p || !p.id || !p.url) return null;
  if (p.until && today > p.until) return null;
  if (promoHiddenNow(settings, p.id)) return null;
  // Для «Кулі» беремо фото тла й кулі з вбудованих, якщо плагін їх не надсилає.
  return p.id === BUILT_IN.id ? { ...BUILT_IN, ...p, background: p.background || BUILT_IN.background, ball: p.ball || BUILT_IN.ball, perks: p.perks || BUILT_IN.perks, look: p.look || BUILT_IN.look, direct: !!p.direct } : p;
}

// Посилання для переходу: місце в застосунку й позначка «вперше» — для підрахунку людей на сайті.
export function promoHref(p, settings, place = 'home') {
  const first = !(settings.promoClicked || []).includes(p.id);
  const sep = p.url.includes('?') ? '&' : '?';
  return p.direct ? `${p.url}${sep}utm_content=${place}` : `${p.url}${sep}p=${place}${first ? '&f=1' : ''}`;
}

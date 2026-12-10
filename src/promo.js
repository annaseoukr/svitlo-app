// Картка-запрошення внизу головного екрана (зараз — «Куля бажань» 2027).
// Дані приходять із плагіна (поле promo, з 0.5.8): тоді перехід іде через сайт, і там рахуються переходи.
// Якщо плагін ще старий — показуємо вбудовану картку з прямим посиланням і UTM-мітками.
const BUILT_IN = {
  id: 'kulya2027',
  title: 'Куля бажань',
  text: 'Що чекає на вас у 2027-му? Торкніться кулі з набережної — і отримайте передбачення.',
  cta: 'Отримати передбачення',
  image: 'https://2027.dnipro.media/assets/og-image.jpg',
  // Тло картки — фото набережної на заході сонця, куля — окреме фото кулі (обидва з 2027.dnipro.media).
  background: 'https://2027.dnipro.media/assets/kulya-sunset-wide.jpg',
  ball: 'https://2027.dnipro.media/assets/real-ball.webp',
  teaser: 'Ваше передбачення на 2027 рік уже чекає',
  until: '2027-01-15',
  url: 'https://2027.dnipro.media/?utm_source=svitlo_app&utm_medium=app&utm_campaign=kulya_bazhan_2027',
  direct: true,
};

export function activePromo(data, settings, today) {
  // Плагін 0.5.8+ завжди надсилає promo, коли картка ввімкнена; немає поля — або плагін старий, або редакція картку вимкнула.
  // Старий плагін не знає про «Кулю», тому до його оновлення беремо вбудовану; після — слухаємося плагіна (promoApi).
  const p = data?.promo || (data?.promoApi ? null : BUILT_IN);
  if (!p || !p.id || !p.url) return null;
  if (p.until && today > p.until) return null;
  if ((settings.promoHidden || []).includes(p.id)) return null;
  // Для «Кулі» беремо фото тла й кулі з вбудованих, якщо плагін їх не надсилає.
  return p.id === BUILT_IN.id ? { ...BUILT_IN, ...p, background: p.background || BUILT_IN.background, ball: p.ball || BUILT_IN.ball, teaser: p.teaser || BUILT_IN.teaser, direct: !!p.direct } : p;
}

// Посилання для переходу: місце в застосунку й позначка «вперше» — для підрахунку людей на сайті.
export function promoHref(p, settings, place = 'home') {
  const first = !(settings.promoClicked || []).includes(p.id);
  const sep = p.url.includes('?') ? '&' : '?';
  return p.direct ? `${p.url}${sep}utm_content=${place}` : `${p.url}${sep}p=${place}${first ? '&f=1' : ''}`;
}

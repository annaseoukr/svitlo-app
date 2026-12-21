// Сповіщення на телефоні.
//  - Нагадування перед відключенням і увімкненням телефон планує сам (працюють і без інтернету).
//  - Про новий графік і екстрені відключення сповіщає сайт (push через сервіс Expo), навіть коли застосунок закритий.
//  - Звичайні сповіщення: один нейтральний звук і вібрація. Екстрені — окремий гучніший звук, змінити не можна.
import Constants from 'expo-constants';
import { AppState, Linking, Platform } from 'react-native';
import { OPERATORS, SITE_API, needsGroup, norm, opMode } from './data';
import { routesKey, transportPrefs } from './metro';
import { inQuiet, quietKey, quietPrefs } from './quiet';
import { load, save } from './storage';
import { addDays, fmtMin, kyivNow } from './time';

const native = Platform.OS !== 'web';
let N = null;
if (native) {
  N = require('expo-notifications');
  N.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
  });
}

export const notificationsAvailable = native;

const REMIND = 'svitlo-remind';
const NOTIFY = 'notify.wav';
const ALARM = 'alarm.wav';
const LEGACY = ['reminders', 'remind-default', 'remind-signal', 'remind-bell', 'remind-sound', 'remind-vibrate', 'remind-screen'];
const PUSH_KEY = 'svitlo.push.v1';
const CHANNELS_KEY = 'svitlo.channels.v2';
const PLAN_KEY = 'svitlo.plan.v1';

// Дата за Києвом + хвилини від початку доби → момент часу.
function kyivToDate(iso, minutes) {
  const [y, m, d] = iso.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d) + minutes * 60000;
  const p = kyivNow(new Date(guess));
  const [py, pm, pd] = p.date.split('-').map(Number);
  const shown = Date.UTC(py, pm - 1, pd) + p.minutes * 60000;
  return new Date(guess - (shown - guess));
}

let channelsReady = false;
async function ensureChannels() {
  if (!N || channelsReady || Platform.OS !== 'android') return;
  if (!(await load(CHANNELS_KEY))) {   // старі канали прибираємо один раз, а не при кожному запуску
    for (const id of LEGACY) { try { await N.deleteNotificationChannelAsync(id); } catch (e) { /* немає — і добре */ } }
    await save(CHANNELS_KEY, 1);
  }
  await N.setNotificationChannelAsync(REMIND, {
    name: 'Графіки й нагадування', importance: N.AndroidImportance.HIGH,
    sound: NOTIFY, enableVibrate: true, vibrationPattern: [0, 250, 150, 250],
  });
  await N.setNotificationChannelAsync('emergency', {
    name: 'Екстрені відключення', importance: N.AndroidImportance.MAX,
    sound: ALARM, enableVibrate: true, vibrationPattern: [0, 500, 250, 500, 250, 500],
  });
  await N.setNotificationChannelAsync('transport', {
    name: 'Метро й електротранспорт', importance: N.AndroidImportance.HIGH,
    sound: NOTIFY, enableVibrate: true, vibrationPattern: [0, 250, 150, 250],
  });
  // Тихі години: сповіщення видно в шторці, але без звуку й вібрації.
  await N.setNotificationChannelAsync('quiet', {
    name: 'Тихі години (без звуку)', importance: N.AndroidImportance.DEFAULT,
    sound: null, enableVibrate: false, vibrationPattern: [0],
  });
  channelsReady = true;
}

// ask: просити дозвіл на сповіщення. Лише коли людина бачить застосунок —
// у фоні (оновлення кожні 30 хв) запит дозволу неможливий і лише гальмує телефон.
async function ensureReady(ask = false) {
  if (!N) return false;
  try {
    await ensureChannels();
    let { status } = await N.getPermissionsAsync();
    if (status !== 'granted' && ask && AppState.currentState === 'active') ({ status } = await N.requestPermissionsAsync());
    return status === 'granted';
  } catch (e) {
    return false;
  }
}

const content = (title, body, quiet = false) => ({ title, body, sound: quiet ? false : NOTIFY });
const nowMinute = () => kyivNow().minutes;

export async function scheduleReminders(settings, data) {
  if (!N || !settings?.onboarded || !data) return;
  try {
    // Спершу складаємо план, і лише якщо він змінився — переплановуємо.
    // Раніше всі нагадування скасовувались і ставились заново кожні 5 хв — це зайве навантаження на телефон.
    const plan = [];
    if ((settings.remind || settings.remindOn) && !needsGroup(data, settings)) buildPlan(plan, settings, data);
    ratePlan(plan, settings);
    const key = JSON.stringify(plan.map((x) => [x.when.getTime(), x.title, x.body, x.quiet, x.data?.type || '']));
    if (key === (await load(PLAN_KEY))) return;
    const ready = plan.length ? await ensureReady() : true;
    await N.cancelAllScheduledNotificationsAsync();
    if (plan.length && ready) {
      for (const x of plan) {
        await N.scheduleNotificationAsync({
          content: { ...content(x.title, x.body, x.quiet), ...(x.data ? { data: x.data } : {}) },
          trigger: { type: N.SchedulableTriggerInputTypes.DATE, date: x.when, channelId: x.quiet ? 'quiet' : REMIND },
        });
      }
    }
    if (ready) await save(PLAN_KEY, key);   // без дозволу план не запам'ятовуємо — щоб поставити нагадування, щойно дозвіл з'явиться
  } catch (e) { /* не вдалося запланувати — застосунок працює далі */ }
}

// Прохання про відгук сповіщенням: не раніше ніж через 3 дні користування, у спокійний вечірній час (19:00),
// не більше двох разів (через 3 і через 14 днів), доки людина не залишила відгук.
const RATE_NOTIFY_DAYS = [3, 14];
function ratePlan(plan, settings) {
  if (Platform.OS !== 'android' || settings.rated || !settings.firstSeen) return;
  const now = Date.now();
  for (const d of RATE_NOTIFY_DAYS) {
    const day = new Date(settings.firstSeen + d * 86400000);
    const date = kyivNow(day).date;
    const when = kyivToDate(date, 19 * 60);
    if (when.getTime() <= now + 60000) continue;
    plan.push({ when, title: 'Як вам «Світло»?', body: 'Залиште, будь ласка, відгук у Google Play — це займе хвилину й допоможе іншим дніпрянам 💛',
      quiet: inQuiet(quietPrefs(settings), 19 * 60), data: { type: 'rate' } });
    break; // ставимо лише найближче — наступне з'явиться після нього
  }
}

// Натискання на сповіщення: відгук — відкрити Google Play; транспорт — відкрити допис.
export function onNotificationTap(handler) {
  if (!N?.addNotificationResponseReceivedListener) return () => {};
  const sub = N.addNotificationResponseReceivedListener((r) => handler(r?.notification?.request?.content?.data || {}));
  return () => sub.remove();
}

function buildPlan(plan, settings, data) {
  // Нагадування — для основного місця й, якщо його додано, для другого (робота, батьки).
  const places = [{ operator: settings.operator, queue: settings.queue, prefix: '' }];
  if (settings.place2?.queue && settings.place2?.operator) places.push({ ...settings.place2, prefix: 'Друге місце · ' });
  const today = kyivNow().date;
  const now = Date.now();
  const at = (date, minutes, title, body) => {
    const when = kyivToDate(date, minutes);
    if (when.getTime() <= now + 30000) return;
    plan.push({ when, title, body, quiet: inQuiet(quietPrefs(settings), minutes) });
  };
  for (const pl of places) {
    const op = OPERATORS[pl.operator];
    if (!op) continue;
    const word = opMode(data, pl.operator).word;
    const days = data.operators?.[pl.operator]?.days || {};
    for (const date of [today, addDays(today, 1)]) {
      const day = days[date];
      if (!day || day.status === 'cancelled') continue;
      const next = days[addDays(date, 1)];
      const nextStartsAtMidnight = norm(next?.queues?.[pl.queue])[0]?.s === 0;
      const prevIv = norm(days[addDays(date, -1)]?.queues?.[pl.queue]);
      const prevEndsAtMidnight = prevIv.length > 0 && prevIv[prevIv.length - 1].e === 1440;
      for (const iv of norm(day.queues?.[pl.queue])) {
        // перед вимкненням (якщо світла не було вже з учорашнього вечора — не нагадуємо)
        if (settings.remind && !(iv.s === 0 && prevEndsAtMidnight)) {
          at(date, iv.s - settings.remind, `${pl.prefix}Через ${settings.remind} хв відключення`,
            `${word} ${pl.queue} · ${op.short} · ${iv.from}–${iv.to}`);
        }
        // перед увімкненням (якщо відключення не триває далі через північ)
        if (settings.remindOn && !(iv.e === 1440 && nextStartsAtMidnight)) {
          at(date, iv.e - settings.remindOn, `${pl.prefix}Через ${settings.remindOn} хв увімкнуть світло`,
            `${word} ${pl.queue} · ${op.short} · за графіком о ${fmtMin(iv.e)}`);
        }
      }
    }
  }
}

// Перевірка сповіщень — через 3 секунди.
export async function sendTest(title, body) {
  if (!N) return false;
  if (!(await ensureReady(true))) return false;
  try {
    await N.scheduleNotificationAsync({
      content: content(title, body),
      trigger: { type: N.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: 3, channelId: REMIND },
    });
    return true;
  } catch (e) {
    return false;
  }
}

// Екстрене відключення, яке застосунок побачив сам (запасний шлях до push). Один раз на кожне повідомлення.
export async function notifyEmergency(alert, settings) {
  if (!N || !alert) return;
  const seen = (await load('svitlo.alerts.seen')) || [];
  if (seen.includes(alert.id)) return;
  await save('svitlo.alerts.seen', [...seen.slice(-30), alert.id]);
  // Якщо телефон зареєстровано на сайті, екстрене надсилає сайт. Власне сповіщення застосунку — лише запасне, інакше приходили два однакові.
  if (await load(PUSH_KEY)) return;
  // Без реєстрації: не більше одного сповіщення на оператора за 2 години (одне екстрене буває і в оголошенні, і в новині).
  const last = (await load('svitlo.alerts.at')) || {};
  const opKey = alert.operator || '*';
  if (Date.now() - (last[opKey] || 0) < 2 * 3600000) return;
  await save('svitlo.alerts.at', { ...last, [opKey]: Date.now() });
  if (!(await ensureReady())) return;
  try {
    const q = quietPrefs(settings);
    const quiet = inQuiet(q, nowMinute()) && !q.loudEmergency;
    await N.scheduleNotificationAsync({
      content: { title: alert.title, body: alert.text, sound: quiet ? false : ALARM, priority: quiet ? N.AndroidNotificationPriority?.DEFAULT : N.AndroidNotificationPriority?.MAX },
      trigger: { type: N.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: 1, channelId: quiet ? 'quiet' : 'emergency' },
    });
  } catch (e) { /* ігноруємо */ }
}

// Повідомити сайт, куди й про що надсилати push: код сповіщень, оператор, черга. Жодних особистих даних.
export async function registerPush(settings) {
  if (!N || !settings?.onboarded) return;
  try {
    if (!(await ensureReady(true))) return;
    const projectId = Constants?.expoConfig?.extra?.eas?.projectId;
    const { data: token } = await N.getExpoPushTokenAsync({ projectId });
    const payload = {
      token, operator: settings.operator, queue: settings.queue, groups: 1, // groups: застосунок знає 18 груп ДТЕК (з 29.11.2026)
      changes: settings.notifyChanges ? 1 : 0, emergency: settings.notifyEmergency ? 1 : 0, metro: transportPrefs(settings).metro ? 1 : 0, routes: routesKey(transportPrefs(settings)), quiet: quietKey(quietPrefs(settings)), place2: settings.place2?.queue ? `${settings.place2.operator}:${settings.place2.queue}` : '', platform: Platform.OS,
    };
    const last = await load(PUSH_KEY);
    const day = new Date().toISOString().slice(0, 10);
    if (last && last.day === day && JSON.stringify(last.payload) === JSON.stringify(payload)) return;
    const r = await fetch(`${SITE_API}/device`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    if (r.ok) await save(PUSH_KEY, { day, payload });
  } catch (e) { /* немає Firebase чи мережі — спробуємо наступного разу */ }
}

// Системні налаштування сповіщень застосунку — там людина регулює гучність.
export function openNotificationSettings() {
  try { Linking.openSettings(); } catch (e) { /* ігноруємо */ }
}

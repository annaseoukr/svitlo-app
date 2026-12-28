import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Animated, Linking, Platform, Pressable, View } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { BrandCross, T } from './src/components';
import { OPERATORS, loadSchedule, norm, needsGroup, opMode } from './src/data';
import { groupFor } from './src/address';
import { fetchMetroDirect } from './src/metro';
import { AllScreen, MyScreen, NewsScreen, Onboarding, QueuePicker, RateSheet, SettingsScreen, TransportPicker } from './src/screens';
import { LAUNCH_GAP_MS, inAppReviewAvailable, openPlayReview, shouldAskRate, tryInAppReview } from './src/rate';
import { registerBackground } from './src/background';
import { applyUpdateIfAny } from './src/updates';
import { notificationsAvailable, notifyEmergency, onNotificationTap, registerPush, scheduleReminders, sendTest } from './src/reminders';
import { load, remove, save } from './src/storage';
import { useColors } from './src/theme';
import { updateWidgets } from './src/widget';
import { addDays, fmtDate, kyivNow } from './src/time';

const DEFAULTS = { operator: 'cek', queue: '1.1', notifyChanges: true, notifyEmergency: true, transport: { metro: true, tram: [], trol: [] }, remind: 15, remindOn: 0, onboarded: false };
const KEY = 'svitlo.settings.v1';

const TABS = [
  { id: 'my', label: 'Мій графік' },
  { id: 'all', label: 'Усі черги' },
  { id: 'news', label: 'Новини Дніпра' },
  { id: 'settings', label: 'Налаштування' },
];

const ZERO = { top: 0, bottom: 0, left: 0, right: 0 };
// У вебверсії відступи від країв екрана додає сама сторінка.
const useInsets = Platform.OS === 'web' ? () => ZERO : useSafeAreaInsets;

function Toast({ c, toast, onHide }) {
  const insets = useInsets();
  const y = useRef(new Animated.Value(-160)).current;
  useEffect(() => {
    if (!toast) return undefined;
    Animated.timing(y, { toValue: 0, duration: 220, useNativeDriver: Platform.OS !== 'web' }).start();
    const t = setTimeout(() => {
      Animated.timing(y, { toValue: -160, duration: 220, useNativeDriver: Platform.OS !== 'web' }).start(onHide);
    }, 4500);
    return () => clearTimeout(t);
  }, [toast]);
  if (!toast) return null;
  return (
    <Animated.View style={{ position: 'absolute', left: 10, right: 10, top: insets.top + 8, transform: [{ translateY: y }], zIndex: 20 }} accessibilityLiveRegion="polite">
      <Pressable onPress={onHide} style={{ backgroundColor: c.toastBg, borderRadius: 18, padding: 14, flexDirection: 'row', gap: 12, borderWidth: 1, borderColor: c.line, shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 16, shadowOffset: { width: 0, height: 6 }, elevation: 6 }}>
        <View style={{ width: 40, height: 40, borderRadius: 10, backgroundColor: '#000000', borderWidth: 1, borderColor: c.line, alignItems: 'center', justifyContent: 'center' }}>
          <T c={c} display style={{ color: c.yellow, fontSize: 14, lineHeight: 18, fontWeight: '900' }}>DM</T>
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <T c={c} style={{ fontSize: 12, lineHeight: 16, color: c.muted }}>Світло · Dnipro media · зараз</T>
          <T c={c} style={{ fontWeight: '700', fontSize: 15, lineHeight: 20 }}>{toast.title}</T>
          <T c={c} style={{ fontSize: 14, lineHeight: 19 }}>{toast.body}</T>
        </View>
      </Pressable>
    </Animated.View>
  );
}

function Main() {
  const c = useColors();
  const insets = useInsets();
  const [settings, setSettings] = useState(null);
  const [data, setData] = useState(null);
  const [tab, setTab] = useState('my');
  const [toast, setToast] = useState(null);
  const [transportOpen, setTransportOpen] = useState(false);
  // Метро: із сайту Dnipro media (плагін стежить за metro.dp.ua), а якщо там поля ще немає — читаємо плашку самі.
  const [metroDirect, setMetroDirect] = useState(null);
  const metro = data?.transport?.metro || metroDirect;
  useEffect(() => {
    if (!data || data.transport?.metro) return;
    let live = true;
    fetchMetroDirect().then((m) => { if (live && m) setMetroDirect(m); });
    return () => { live = false; };
  }, [data?.generated_at]);
  const [picker, setPicker] = useState(false);
  const [now, setNow] = useState(kyivNow());
  const [net, setNet] = useState({ offline: false, fetchedAt: null, loaded: false });

  const refresh = useCallback(() => {
    loadSchedule().then((res) => {
      if (res.data) setData(res.data);
      setNet({ offline: res.offline, fetchedAt: res.fetchedAt, loaded: true });
    });
  }, []);

  useEffect(() => {
    load(KEY).then((s) => {
      const merged = { ...DEFAULTS, ...(s || {}) };
      if (merged.remind > 30) merged.remind = 30; // раніше був варіант «за 1 год»
      if (!merged.firstSeen) merged.firstSeen = Date.now(); // від цієї дати рахуємо, коли попросити відгук сповіщенням
      if (merged.onboarded) merged.launches = (merged.launches || 0) + 1; // для прохання оцінити застосунок
      save(KEY, merged);
      setSettings(merged);
    });
    refresh();
    applyUpdateIfAny(); // нова версія застосунку завантажується сама, без перевстановлення
    const t = setInterval(() => setNow(kyivNow()), 30000);
    const r = setInterval(refresh, 5 * 60000); // оновлюємо графік кожні 5 хв
    // і щоразу, коли людина повертається в застосунок
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') { setNow(kyivNow()); refresh(); applyUpdateIfAny(); } });
    return () => { clearInterval(t); clearInterval(r); sub.remove(); };
  }, []);

  // Нагадування перед відключенням перепланувати, коли змінилися черга, налаштування чи графік.
  // Людина з ДТЕК ще не обрала нову групу (з 29.11.2026 — 18 груп): без нагадувань і сповіщень про зміни для старої черги
  const eff = settings && needsGroup(data, settings) ? { ...settings, queue: '' } : settings;
  useEffect(() => { scheduleReminders(eff, data); }, [settings, data]);
  // Віджети на головному екрані: перемальовуємо при зміні даних і щочверті години, поки застосунок відкритий.
  const quarter = Math.floor((now?.minutes ?? 0) / 15);
  useEffect(() => { if (settings && data) updateWidgets(eff, data); }, [settings, data, quarter]);

  // Сайт має знати, куди й про що надсилати сповіщення; фонове оновлення графіка — для нагадувань.
  useEffect(() => { if (settings?.onboarded) { registerPush(eff); registerBackground(); } }, [settings, eff?.queue]);

  // Екстрені відключення приходять у даних (alerts): банер і статус на головному екрані.
  // Сповіщення надсилає сайт; якщо push ще не дійшов, застосунок покаже його сам — один раз.
  const alerts = (data?.alerts || []).filter((a) => a.operator === settings?.operator);
  const alertKey = alerts.map((a) => a.id).join(',');
  useEffect(() => {
    if (settings?.notifyEmergency && settings?.onboarded) alerts.forEach((a) => notifyEmergency(a, settings));
  }, [alertKey, settings?.notifyEmergency]);

  const update = useCallback((s) => { setSettings(s); save(KEY, s); }, []);

  // Повернення в застосунок після 30 хв перерви — теж «запуск».
  const bgAt = useRef(0);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'background') bgAt.current = Date.now();
      if (st === 'active' && bgAt.current && Date.now() - bgAt.current >= LAUNCH_GAP_MS) {
        bgAt.current = 0;
        setSettings((prev) => {
          if (!prev?.onboarded) return prev;
          const n = { ...prev, launches: (prev.launches || 0) + 1 };
          save(KEY, n);
          return n;
        });
      }
    });
    return () => sub.remove();
  }, []);

  // Прохання оцінити — через кілька секунд після запуску, щоб людина спершу побачила свій графік.
  const [rateReady, setRateReady] = useState(false);
  useEffect(() => {
    setRateReady(false);
    const t = setTimeout(() => setRateReady(true), 4000);
    return () => clearTimeout(t);
  }, [settings?.launches]);
  const rateLater = () => update({ ...settings, rateAskedAt: settings.launches });

  // Кожен 3-й запуск: у новій збірці — вбудоване вікно Google (зірки й відгук без виходу із застосунку),
  // у старій — наше вікно з кнопкою на Google Play.
  const [nativeReview, setNativeReview] = useState(false);
  useEffect(() => { inAppReviewAvailable().then(setNativeReview); }, []);
  useEffect(() => {
    if (!nativeReview || !rateReady || picker || transportOpen || !shouldAskRate(settings)) return;
    update({ ...settings, rateAskedAt: settings.launches });
    tryInAppReview();
  }, [nativeReview, rateReady, settings?.launches]);

  // Натиснули на сповіщення: «залиште відгук» — відкриваємо Google Play; транспорт — допис каналу чи сайт метро.
  useEffect(() => onNotificationTap((d) => {
    if (d.type === 'rate') {
      setSettings((prev) => { if (!prev) return prev; const n = { ...prev, rated: true }; save(KEY, n); return n; });
      openPlayReview();
    } else if ((d.type === 'transport' || d.type === 'metro') && typeof d.url === 'string' && /^https:\/\//.test(d.url)) {
      Linking.openURL(d.url).catch(() => {});
    }
  }), []);
  const rateNow = () => { update({ ...settings, rated: true }); openPlayReview(); };

  // Картку закрили в попередній версії (без часу) — запам'ятовуємо «закрили зараз», і через 3 дні вона повернеться.
  useEffect(() => {
    const old = (settings?.promoHidden || []).filter((id) => !settings?.promoHiddenAt?.[id]);
    if (!old.length) return;
    const at = { ...(settings.promoHiddenAt || {}) };
    old.forEach((id) => { at[id] = Date.now(); });
    update({ ...settings, promoHidden: [], promoHiddenAt: at });
  }, [settings?.promoHidden?.length]);

  // Перевірка: так виглядатимуть нагадування.
  const preview = () => {
    const op = OPERATORS[settings.operator].short;
    const m = settings.remind || 15;
    const t = { title: `Через ${m} хв відключення`, body: `Так виглядатимуть нагадування · ${opMode(data, settings.operator).gen === 'групи' ? 'група' : 'черга'} ${settings.queue} · ${op}` };
    if (!notificationsAvailable) { setToast(t); return; }
    sendTest(t.title, t.body).then((ok) => { if (!ok) setToast(t); });
  };

  const pick = (operator, queue, addr = null) => {
    const groups = opMode(data, operator).groups;
    if (picker === 'second') {   // друге місце: робота, батьки
      update({ ...settings, place2: { operator, queue, addr: groups ? addr : null } });
      setPicker(false);
      return;
    }
    update({ ...settings, operator, queue, addr: groups ? addr : null, addrCheckedAt: addr ? Date.now() : 0, dtekGroups: groups ? true : settings.dtekGroups });
    setPicker(false);
  };

  // ДТЕК може перенести будинок в іншу групу. Якщо адресу вказано — раз на 6 год звіряємо групу з довідником YASNO
  // і, якщо вона змінилася, оновлюємо її самі та кажемо про це людині.
  useEffect(() => {
    const s = settings;
    if (!s?.onboarded || s.operator !== 'dtek' || !s.addr || !data) return;
    if (Date.now() - (s.addrCheckedAt || 0) < 6 * 3600000) return;
    const list = opMode(data, 'dtek').queues;
    groupFor(s.addr).then((g) => {
      if (!g || !list.includes(g)) { update({ ...s, addrCheckedAt: Date.now() }); return; }
      update({ ...s, queue: g, dtekGroups: true, addrCheckedAt: Date.now() });
      if (g !== s.queue) setToast({ title: `Ваша група тепер ${g}`, body: `ДТЕК переніс адресу ${s.addr.street}, ${s.addr.house} з групи ${s.queue} у групу ${g}.` });
    }).catch(() => {});
  }, [settings?.addr?.houseId, data?.generated_at]);

  const root = { flex: 1, backgroundColor: c.bg };
  const frame = { flex: 1, width: '100%', maxWidth: 560, alignSelf: 'center' };

  if (!settings) return <View style={root} />;

  if (!settings.onboarded) {
    return (
      <View style={[root, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        <View style={frame}><Onboarding c={c} initial={settings} data={data} onDone={update} /></View>
      </View>
    );
  }

  return (
    <View style={root}>
      <View style={[frame, { paddingTop: insets.top }]}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 10, paddingBottom: 6 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View style={{ alignSelf: 'center' }}><BrandCross size={20} color={c.yellow} /></View>
            <T c={c} display style={{ fontSize: 22, lineHeight: 28, fontWeight: '900' }}>Світло</T>
            <T c={c} style={{ fontSize: 13, color: c.muted }}>Dnipro media</T>
          </View>
          {net.offline && !data?.demo ? (
            <View style={{ backgroundColor: c.chip, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 }}>
              <T c={c} style={{ fontSize: 12, lineHeight: 16, fontWeight: '600' }}>
                {net.fetchedAt ? `Без інтернету · дані на ${new Date(net.fetchedAt).toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' })}` : 'Немає інтернету'}
              </T>
            </View>
          ) : null}
          {data?.demo ? (
            <View style={{ backgroundColor: c.yellow, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 }}>
              <T c={c} style={{ fontSize: 12, lineHeight: 16, color: '#000000', fontWeight: '600' }}>Демо-графіки</T>
            </View>
          ) : null}
        </View>

        <View style={{ flex: 1 }}>
          {tab === 'my' ? <MyScreen c={c} data={data} settings={settings} now={now} alerts={alerts} metro={metro} onPickTransport={() => setTransportOpen(true)} onDismissHint={() => update({ ...settings, transportHint: false })}
            onPromoOpen={(id) => { if (!(settings.promoClicked || []).includes(id)) update({ ...settings, promoClicked: [...(settings.promoClicked || []), id] }); }}
            onRate={rateNow} onRated={() => update({ ...settings, rated: true })}
            onPlace2={() => setPicker('second')} onRemovePlace2={() => update({ ...settings, place2: null })}
            onPromoHide={(id) => update({ ...settings, promoHiddenAt: { ...(settings.promoHiddenAt || {}), [id]: Date.now() } })} onChangeQueue={() => setPicker(true)} onFindAddress={() => setPicker('address')} /> : null}
          {tab === 'all' ? <AllScreen c={c} data={data} settings={settings} now={now} onRate={rateNow} onRated={() => update({ ...settings, rated: true })} /> : null}
          {tab === 'news' ? <NewsScreen c={c} /> : null}
          {tab === 'settings' ? (
            <SettingsScreen c={c} settings={settings} data={data} now={now} onChange={update} onPreview={preview} onRate={rateNow} onChangeQueue={() => setPicker(true)} onPickTransport={() => setTransportOpen(true)}
              onReset={() => { remove(KEY); setSettings({ ...DEFAULTS }); setTab('my'); }} />
          ) : null}
        </View>

        <View style={{ flexDirection: 'row', borderTopWidth: 1, borderTopColor: c.line, backgroundColor: c.bg, paddingBottom: insets.bottom }} accessibilityRole="tablist">
          {TABS.map((t) => {
            const active = t.id === tab;
            return (
              <Pressable key={t.id} onPress={() => setTab(t.id)} accessibilityRole="tab" accessibilityState={{ selected: active }}
                style={{ flex: 1, minHeight: 58, alignItems: 'center', justifyContent: 'center', gap: 5, paddingHorizontal: 2 }}>
                <View style={{ width: 28, height: 4, borderRadius: 2, backgroundColor: active ? (t.id === 'news' ? c.warn : c.accent) : 'transparent' }} />
                <T c={c} style={{ fontSize: 12, lineHeight: 16, textAlign: 'center', fontWeight: active || t.id === 'news' ? '700' : '500', color: t.id === 'news' ? c.warn : active ? c.accent : c.muted }}>{t.label}</T>
              </Pressable>
            );
          })}
        </View>
      </View>
      <TransportPicker c={c} visible={transportOpen} settings={settings} data={data} onClose={() => setTransportOpen(false)}
        onSave={(p) => { update({ ...settings, transport: p, notifyMetro: undefined }); setTransportOpen(false); }} />
      <QueuePicker c={c} visible={!!picker} address={picker === 'address'} data={data} onPick={pick} onClose={() => setPicker(false)}
        settings={picker === 'second' && settings?.place2 ? { ...settings, operator: settings.place2.operator } : settings} />
      <RateSheet c={c} visible={!nativeReview && rateReady && !picker && !transportOpen && shouldAskRate(settings)} onRate={rateNow} onLater={rateLater}
        onDone={() => update({ ...settings, rated: true })} />
      <Toast c={c} toast={toast} onHide={() => setToast(null)} />
      <StatusBar style="auto" />
    </View>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <Main />
    </SafeAreaProvider>
  );
}

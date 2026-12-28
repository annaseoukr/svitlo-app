import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Animated, Easing, Image, Keyboard, Linking, Modal, Platform, Pressable, ScrollView, TextInput, View } from 'react-native';
import { DNIPRO, addrLabel, groupFor, searchCities, searchHouses, searchStreets } from './address';
import { activePromo, promoHref } from './promo';
import { QUIET_PRESETS, quietPrefs, quietStatus } from './quiet';
import { openPlayReview } from './rate';
import { DEPTR_URL, cleanText, currentStatus, hasRoutes, prefsSummary, routeLists, rowLabel, statusTitle, transportPrefs } from './metro';
import { BrandCross, Btn, Card, ExtLink, Label, Legend, QueueGrid, Segmented, Strip, T, TapStrip, ToggleRow } from './components';
import { CHECK_URLS, OPERATORS, QUEUES, SITE_NEWS, loadNews, needsGroup, norm, opMode, statusNow } from './data';
import { notificationsAvailable, openNotificationSettings } from './reminders';
import { addDays, fmtDate, fmtDuration, fmtUpdated, weekday } from './time';

const OP_OPTIONS = [
  { value: 'cek', label: 'ЦЕК' },
  { value: 'dtek', label: 'ДТЕК' },
];

const REMIND_OPTIONS = [
  { value: 0, label: 'Ні' },
  { value: 5, label: '5 хв' },
  { value: 10, label: '10 хв' },
  { value: 15, label: '15 хв' },
  { value: 30, label: '30 хв' },
];

const OP_FULL = {
  cek: 'Центральна енергетична компанія',
  dtek: 'ДТЕК Дніпровські електромережі',
};

function Screen({ c, children }) {
  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 16 }}>
      {children}
    </ScrollView>
  );
}

// Велика кнопка «Я не знаю…»
function UnsureButton({ c, label, onPress }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => ({ minHeight: 56, borderRadius: 16, borderWidth: 2, borderStyle: 'dashed', borderColor: c.accent, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, opacity: pressed ? 0.7 : 1 })}
    >
      <T c={c} style={{ color: c.accent, fontWeight: '700', textAlign: 'center' }}>{label}</T>
    </Pressable>
  );
}

// ---------------- Як дізнатися постачальника й чергу ----------------
function CheckLink({ c, op, primary }) {
  return (
    <ExtLink href={CHECK_URLS[op]} style={{ backgroundColor: primary ? c.accent : c.chip, borderRadius: 14, minHeight: 56, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 }}>
      <T c={c} style={{ color: primary ? c.accentInk : c.ink, fontWeight: '700', textAlign: 'center' }}>Перевірити на сайті {OPERATORS[op].short}</T>
    </ExtLink>
  );
}

export function HelpScreen({ c, topic, operator = 'cek', onBack }) {
  const isOperator = topic === 'operator';
  const first = isOperator ? 'cek' : operator;
  const second = first === 'cek' ? 'dtek' : 'cek';
  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 20, paddingBottom: 32, gap: 16, flexGrow: 1 }}>
      <Pressable onPress={onBack} accessibilityRole="button" style={{ alignSelf: 'flex-start', paddingVertical: 6 }}>
        <T c={c} style={{ color: c.accent, fontWeight: '600' }}>‹ Назад</T>
      </Pressable>
      <T c={c} display style={{ fontSize: 24, lineHeight: 30 }}>
        {isOperator ? 'Як дізнатися свого постачальника' : 'Як дізнатися свою чергу'}
      </T>
      <T c={c} style={{ color: c.muted }}>
        {isOperator
          ? 'Подивіться рахунок за світло або договір: там вказано ЦЕК чи ДТЕК. Або введіть свою адресу на сайті оператора — якщо будинок у його мережі, сайт покаже чергу.'
          : `Введіть свою адресу на офіційному сайті ${OPERATORS[operator].short} — він покаже номер черги, наприклад 3.2. Потім поверніться й оберіть її.`}
      </T>
      <CheckLink c={c} op={first} primary />
      <CheckLink c={c} op={second} />
      <View style={{ flex: 1 }} />
      <Btn c={c} kind="secondary" label="Повернутися" onPress={onBack} />
    </ScrollView>
  );
}

// ---------------- Група ДТЕК за адресою ----------------
function Field({ c, label, value, onChange, placeholder, autoFocus, onFocus }) {
  return (
    <View style={{ gap: 6 }}>
      <T c={c} style={{ fontWeight: '600' }}>{label}</T>
      <TextInput value={value} onChangeText={onChange} placeholder={placeholder} autoFocus={autoFocus} autoCorrect={false} onFocus={onFocus}
        placeholderTextColor={c.muted}
        style={{ minHeight: 52, borderRadius: 14, borderWidth: 1, borderColor: c.line, backgroundColor: c.surface, color: c.ink, paddingHorizontal: 14, fontSize: 17 }} />
    </View>
  );
}

function Suggest({ c, items, onPick }) {
  if (!items.length) return null;
  return (
    <Card c={c} style={{ paddingVertical: 4, paddingHorizontal: 0 }}>
      {items.slice(0, 8).map((it, i) => (
        <Pressable key={it.id} onPress={() => onPick(it)} accessibilityRole="button"
          style={({ pressed }) => ({ paddingVertical: 13, paddingHorizontal: 16, borderTopWidth: i ? 1 : 0, borderTopColor: c.line, opacity: pressed ? 0.6 : 1 })}>
          <T c={c} style={{ fontSize: 17 }}>{it.value}</T>
        </Pressable>
      ))}
    </Card>
  );
}

// Пошук із затримкою: запит іде, коли людина на мить перестала друкувати
function useSearch(fn, query, deps, min = 1) {
  const [items, setItems] = useState([]);
  const [err, setErr] = useState(false);
  useEffect(() => {
    let live = true;
    if (query.trim().length < min) { setItems([]); return undefined; }
    const t = setTimeout(() => {
      fn(query.trim()).then((r) => { if (live) { setItems(r); setErr(false); } }).catch(() => { if (live) setErr(true); });
    }, 300);
    return () => { live = false; clearTimeout(t); };
  }, [query, ...deps]);
  return [items, err];
}

// Висота клавіатури: щоб поле вводу й підказки можна було прокрутити над нею
function useKeyboardHeight() {
  const [h, setH] = useState(0);
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', (e) => setH(e?.endCoordinates?.height || 0));
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setH(0));
    return () => { show.remove(); hide.remove(); };
  }, []);
  return h;
}

export function AddressFinder({ c, onPick, onManual, onBack }) {
  const kb = useKeyboardHeight();
  const scroll = useRef(null);
  const toTop = () => setTimeout(() => scroll.current?.scrollTo({ y: 0, animated: true }), 50);
  const [city, setCity] = useState(DNIPRO);
  const [cityQ, setCityQ] = useState('');
  const [editCity, setEditCity] = useState(false);
  const [street, setStreet] = useState(null);
  const [streetQ, setStreetQ] = useState('');
  const [houseQ, setHouseQ] = useState('');
  const [found, setFound] = useState(null); // { group, addr } | { none: true } | { error: true } | { loading: true }

  const [cities] = useSearch((q) => searchCities(q), cityQ, [editCity], 2);
  const [streets, streetErr] = useSearch((q) => searchStreets(city.id, q), street ? '' : streetQ, [city.id], 2);
  const [houses, houseErr] = useSearch((q) => searchHouses(city.id, street?.id, q), street && !found ? houseQ : '', [street?.id], 1);

  const pickHouse = (h) => {
    const addr = { cityId: city.id, city: city.value, streetId: street.id, street: street.value, houseId: h.id, house: h.value };
    setHouseQ(h.value);
    setFound({ loading: true });
    groupFor(addr).then((g) => setFound(g ? { group: g, addr } : { none: true })).catch(() => setFound({ error: true }));
  };
  const offline = streetErr || houseErr || found?.error;

  return (
    <ScrollView ref={scroll} style={{ flex: 1 }} contentContainerStyle={{ padding: 20, paddingBottom: 28 + kb, gap: 14 }} keyboardShouldPersistTaps="handled">
      <T c={c} display style={{ fontSize: 22, lineHeight: 28 }}>Ваша адреса</T>
      {kb ? null : <T c={c} style={{ color: c.muted }}>Визначимо групу ДТЕК за адресою. Адреса лишається тільки на телефоні.</T>}

      {editCity ? (
        <>
          <Field c={c} label="Населений пункт" value={cityQ} onChange={setCityQ} placeholder="Почніть вводити назву" autoFocus />
          <Suggest c={c} items={cities} onPick={(it) => { setCity(it); setEditCity(false); setCityQ(''); setStreet(null); setStreetQ(''); setHouseQ(''); setFound(null); }} />
        </>
      ) : (
        <Pressable onPress={() => setEditCity(true)} accessibilityRole="button" style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <T c={c} style={{ fontWeight: '600' }}>{city.value}</T>
          <T c={c} style={{ color: c.accent, fontWeight: '600' }}>Інше місто</T>
        </Pressable>
      )}

      {!editCity ? (
        <>
          <Field c={c} label="Вулиця" value={street ? street.value : streetQ} placeholder="Наприклад, Яворницького" onFocus={toTop}
            onChange={(v) => { setStreet(null); setStreetQ(v); setHouseQ(''); setFound(null); }} />
          {!street ? <Suggest c={c} items={streets} onPick={(it) => { setStreet(it); setHouseQ(''); setFound(null); }} /> : null}
          {street ? (
            <>
              <Field c={c} label="Будинок" value={houseQ} placeholder="Номер будинку" autoFocus
                onChange={(v) => { setHouseQ(v); setFound(null); }} />
              {!found ? <Suggest c={c} items={houses} onPick={pickHouse} /> : null}
            </>
          ) : null}
        </>
      ) : null}

      {found?.loading ? <ActivityIndicator /> : null}
      {found?.group ? (
        <Card c={c} style={{ gap: 10, borderColor: c.accent, borderWidth: 2 }}>
          <T c={c} style={{ color: c.muted }}>{found.addr.street}, {found.addr.house}</T>
          <T c={c} display style={{ fontSize: 28, lineHeight: 34 }}>Група {found.group}</T>
          <Btn c={c} label="Зберегти" onPress={() => onPick(found.group, found.addr)} />
        </Card>
      ) : null}
      {found?.none ? (
        <Card c={c} style={{ gap: 6 }}>
          <T c={c} style={{ fontWeight: '700' }}>Для цієї адреси групу не знайшли</T>
          <T c={c} style={{ color: c.muted }}>Перевірте адресу на сайті ДТЕК або оберіть групу вручну.</T>
        </Card>
      ) : null}
      {offline ? <T c={c} style={{ color: c.warn }}>Не вдалося зʼєднатися з довідником адрес. Перевірте інтернет і спробуйте ще раз.</T> : null}

      <Btn c={c} kind="secondary" label="Я знаю номер групи" onPress={onManual} />
      {onBack ? <Btn c={c} kind="secondary" label="Повернутися" onPress={onBack} /> : null}
    </ScrollView>
  );
}

// ---------------- Швидка зміна черги ----------------
export function QueuePicker({ c, visible, settings, data, onPick, onClose, address = false }) {
  const [op, setOp] = useState(settings?.operator || 'cek');
  const [help, setHelp] = useState(false);
  const [finder, setFinder] = useState(false);
  useEffect(() => { if (visible) { setOp(address ? 'dtek' : settings?.operator || 'cek'); setHelp(false); setFinder(!!address); } }, [visible]);
  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.45)' }}>
        <Pressable style={{ flex: 1 }} onPress={onClose} accessibilityLabel="Закрити" />
        <View style={[{ backgroundColor: c.bg, borderTopLeftRadius: 24, borderTopRightRadius: 24 }, finder ? { height: '94%' } : { maxHeight: '92%' }]}>
          {finder ? (
            <AddressFinder c={c} onPick={(q, addr) => onPick(op, q, addr)} onManual={() => setFinder(false)} onBack={() => setFinder(false)} />
          ) : help ? (
            <HelpScreen c={c} topic="queue" operator={op} onBack={() => setHelp(false)} />
          ) : (
            <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 28, gap: 14 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <T c={c} display style={{ fontSize: 22, lineHeight: 28 }}>Моя {opMode(data, op).groups ? 'група' : 'черга'}</T>
                <Pressable onPress={onClose} accessibilityRole="button" style={{ padding: 6 }}>
                  <T c={c} style={{ color: c.accent, fontWeight: '600' }}>Закрити</T>
                </Pressable>
              </View>
              <Segmented c={c} options={[{ value: 'cek', label: 'ЦЕК' }, { value: 'dtek', label: 'ДТЕК' }]} value={op} onChange={setOp} />
              {opMode(data, op).individual ? (
                <View style={{ gap: 12 }}>
                  <T c={c} style={{ color: c.muted }}>{OPERATORS[op].short} більше не ділить споживачів на черги — графік перевіряють за адресою.</T>
                  <Btn c={c} label={`Мій постачальник — ${OPERATORS[op].short}`} onPress={() => onPick(op, settings?.queue || QUEUES[0])} />
                </View>
              ) : (
                <>
                  {opMode(data, op).groups ? <Btn c={c} label="Знайти групу за адресою" onPress={() => setFinder(true)} /> : null}
                  {opMode(data, op).groups ? <T c={c} style={{ color: c.muted }}>Або оберіть номер групи:</T> : null}
                  <QueueGrid c={c} queues={opMode(data, op).queues} value={op === settings?.operator && !needsGroup(data, settings) ? settings?.queue : null} onChange={(q) => onPick(op, q)} />
                  {opMode(data, op).groups ? null : <UnsureButton c={c} label={`Я не знаю свою ${opMode(data, op).acc}`} onPress={() => setHelp(true)} />}
                </>
              )}
            </ScrollView>
          )}
        </View>
      </View>
    </Modal>
  );
}

// ---------------- Перший запуск ----------------
function Intro({ c, onStart }) {
  const item = (title, text) => (
    <View style={{ gap: 1 }}>
      <T c={c} style={{ fontWeight: '700', fontSize: 15, lineHeight: 20 }}>{title}</T>
      <T c={c} style={{ color: c.muted, fontSize: 14, lineHeight: 19 }}>{text}</T>
    </View>
  );
  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 16, paddingBottom: 20, gap: 14, flexGrow: 1 }}>
      <View style={{ gap: 4 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <BrandCross size={25} color={c.yellow} />
          <T c={c} display style={{ fontSize: 28, lineHeight: 34, fontWeight: '900' }}>Світло</T>
        </View>
        <T c={c} style={{ fontSize: 16, lineHeight: 21 }}>Графіки відключень для Дніпра від Dnipro media</T>
      </View>
      <View style={{ backgroundColor: c.on, borderRadius: 20, padding: 16, gap: 10 }}>
        <T c={c} style={{ fontWeight: '700', fontSize: 15, color: c.onText }}>Як це працює</T>
        {[
          ['Оберіть свою чергу', 'Побачите, коли сьогодні й завтра буде світло, а коли — відключення.'],
          ['Дізнавайтеся першими', 'Надішлемо сповіщення, щойно ЦЕК чи ДТЕК опублікує або змінить графік.'],
          ['Не пропустіть відключення', 'Нагадаємо заздалегідь — за 5, 10, 15 чи 30 хвилин.'],
        ].map(([t, d]) => (
          <View key={t} style={{ gap: 1 }}>
            <T c={c} style={{ fontWeight: '700', fontSize: 15, lineHeight: 20, color: c.onText }}>{t}</T>
            <T c={c} style={{ fontSize: 14, lineHeight: 19, color: c.onSub }}>{d}</T>
          </View>
        ))}
      </View>
      {item('Дані з офіційних джерел', 'Графіки беремо з каналів ЦЕК і ДТЕК, редакція Dnipro media перевіряє їх.')}
      {item('Без реєстрації', 'Не просимо імені чи телефону. Адресу для пошуку групи ДТЕК можна не вказувати — вона лишається на телефоні. Для сповіщень застосунок знає лише вашого оператора й чергу — анонімно.')}
      <View style={{ flex: 1 }} />
      <Btn c={c} label="Почати" onPress={onStart} />
    </ScrollView>
  );
}

export function Onboarding({ c, initial, data, onDone }) {
  const [step, setStep] = useState(-1); // -1 — вступ
  const [help, setHelp] = useState(null); // 'operator' | 'queue' | 'finder'
  const [s, setS] = useState(initial);
  const total = 3;
  const om = opMode(data, s.operator);
  const individual = om.individual;

  if (step === -1) return <Intro c={c} onStart={() => setStep(0)} />;
  if (help === 'finder') return <AddressFinder c={c} onPick={(q, addr) => { setS({ ...s, queue: q, addr, dtekGroups: true }); setHelp(null); setStep(2); }} onManual={() => setHelp('manual')} onBack={() => setHelp(null)} />;
  if (help && help !== 'manual') return <HelpScreen c={c} topic={help} operator={s.operator} onBack={() => setHelp(null)} />;

  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 20, paddingBottom: 32, gap: 20, flexGrow: 1 }}>
      <View style={{ flexDirection: 'row', gap: 6 }} accessibilityLabel={`Крок ${step + 1} з ${total}`}>
        {[0, 1, 2].map((i) => (
          <View key={i} style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: i <= step ? c.accent : c.line }} />
        ))}
      </View>

      {step === 0 ? (
        <View style={{ gap: 14 }}>
          <T c={c} display style={{ fontSize: 22, lineHeight: 28 }}>Хто постачає вам світло?</T>
          <T c={c} style={{ color: c.muted }}>Оператора видно в рахунку за електроенергію або в договорі.</T>
          {['cek', 'dtek'].map((op) => {
            const active = s.operator === op;
            return (
              <Pressable
                key={op}
                onPress={() => setS({ ...s, operator: op })}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                style={{ padding: 18, borderRadius: 16, borderWidth: 2, borderColor: active ? c.accent : c.line, backgroundColor: active ? c.accentSoft : c.surface, gap: 2 }}
              >
                <T c={c} display style={{ fontSize: 20, lineHeight: 26 }}>{OPERATORS[op].short}</T>
                <T c={c} style={{ color: c.muted, fontSize: 15 }}>{OP_FULL[op]}</T>
              </Pressable>
            );
          })}
          <UnsureButton c={c} label="Я не знаю свого постачальника" onPress={() => setHelp('operator')} />
        </View>
      ) : null}

      {step === 1 ? (
        <View style={{ gap: 14 }}>
          {individual ? (
            <>
              <T c={c} display style={{ fontSize: 22, lineHeight: 28 }}>Черга не потрібна</T>
              <T c={c} style={{ color: c.muted }}>{opMode(data, s.operator).notice || `${OPERATORS[s.operator].short} складає графік окремо для кожного будинку.`}</T>
              <T c={c} style={{ color: c.muted }}>Застосунок покаже посилання, де перевірити графік за адресою, і повідомить про екстрені відключення.</T>
            </>
          ) : (
            <>
              <T c={c} display style={{ fontSize: 22, lineHeight: 28 }}>Ваша {om.groups ? 'група' : 'черга'}</T>
              {om.groups && help !== 'manual' ? <Btn c={c} label="Знайти групу за адресою" onPress={() => setHelp('finder')} /> : null}
              <T c={c} style={{ color: c.muted }}>{om.groups ? (s.addr ? `${addrLabel(s.addr)} — група ${s.queue}. Її можна змінити будь-коли в налаштуваннях.` : 'ДТЕК закріпив кожну адресу за однією з 18 груп. Знайдіть свою за адресою або оберіть номер нижче.') : `Оберіть чергу ${OPERATORS[s.operator].short}. Її можна змінити будь-коли в налаштуваннях.`}</T>
              <QueueGrid c={c} queues={om.queues} value={om.queues.includes(s.queue) ? s.queue : null} onChange={(q) => setS({ ...s, queue: q, addr: null, dtekGroups: om.groups ? true : s.dtekGroups })} />
              {om.groups ? null : <UnsureButton c={c} label={`Я не знаю свою ${om.acc}`} onPress={() => setHelp('queue')} />}
            </>
          )}
        </View>
      ) : null}

      {step === 2 ? (
        <View style={{ gap: 14 }}>
          <T c={c} display style={{ fontSize: 22, lineHeight: 28 }}>Сповіщення</T>
          <T c={c} style={{ color: c.muted }}>{individual ? `Надсилатимемо екстрені відключення й важливі зміни ${OPERATORS[s.operator].short}.` : `Надсилатимемо лише те, що стосується ${om.gen} ${s.queue}, зі стандартним звуком сповіщення.`}</T>
          <Card c={c} style={{ paddingVertical: 6 }}>
            <ToggleRow c={c} label="Новий графік і зміни" hint="Щойно оператор опублікує або змінить графік" value={s.notifyChanges} onChange={(v) => setS({ ...s, notifyChanges: v })} />
            <ToggleRow c={c} label="Екстрені відключення" hint="Коли графіки перестають діяти" value={s.notifyEmergency} onChange={(v) => setS({ ...s, notifyEmergency: v })} />
            <ToggleRow c={c} label="Метро" hint="Зупинка, відновлення, графік вихідного дня" value={transportPrefs(s).metro} onChange={(v) => setS({ ...s, transport: { ...transportPrefs(s), metro: v } })} />
          </Card>
          <T c={c} style={{ fontWeight: '600' }}>Нагадувати перед відключенням</T>
          <Segmented c={c} options={REMIND_OPTIONS} value={s.remind} onChange={(v) => setS({ ...s, remind: v })} />
          <T c={c} style={{ fontWeight: '600' }}>Нагадувати перед увімкненням світла</T>
          <Segmented c={c} options={REMIND_OPTIONS} value={s.remindOn || 0} onChange={(v) => setS({ ...s, remindOn: v })} />
        </View>
      ) : null}

      <View style={{ flex: 1 }} />
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Btn c={c} kind="secondary" label="Назад" onPress={() => setStep(step - 1)} style={{ flex: 1 }} />
        <Btn
          c={c}
          label={step < total - 1 ? 'Далі' : 'Готово'}
          onPress={() => (step < total - 1 ? setStep(step + 1) : onDone({ ...s, onboarded: true }))}
          style={{ flex: 2 }}
        />
      </View>
    </ScrollView>
  );
}

// ---------------- Мій графік ----------------
// ДТЕК без черг: графік окремий для кожного будинку, тож не вгадуємо «є світло чи ні».
function IndividualCard({ c, op, mode }) {
  return (
    <View style={{ gap: 12 }}>
      <View style={{ backgroundColor: c.surface, borderRadius: 22, padding: 20, gap: 8, borderWidth: 1, borderColor: c.line }} accessibilityRole="summary">
        <T c={c} display style={{ fontSize: 28, lineHeight: 34, fontWeight: '900' }}>Графік за адресою</T>
        <T c={c} style={{ fontSize: 17, lineHeight: 24 }}>
          {mode.notice || `${op} більше не ділить споживачів на черги: графік складають окремо для кожного будинку.`}
        </T>
      </View>
      <ExtLink href={mode.url} style={{ backgroundColor: c.accent, borderRadius: 14, minHeight: 56, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 }}>
        <T c={c} style={{ color: c.accentInk, fontWeight: '700', textAlign: 'center' }}>Перевірити свій графік на сайті {op}</T>
      </ExtLink>
      <T c={c} style={{ color: c.muted, fontSize: 14 }}>Екстрені відключення й важливі зміни {op} покажемо тут і надішлемо сповіщенням.</T>
    </View>
  );
}

function StatusCard({ c, st, op, emergency }) {
  let title; let line; let extra; let dark = false;
  if (emergency) {
    // Під час екстрених відключень графіки не діють — не обіцяємо світло за графіком.
    return (
      <View style={{ backgroundColor: c.warn, borderRadius: 22, padding: 20, gap: 6 }} accessibilityRole="summary">
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: '#FFFFFF' }} />
          <T c={c} style={{ color: '#FFFFFF', fontSize: 14 }}>Зараз</T>
        </View>
        <T c={c} display style={{ color: '#FFFFFF', fontSize: 30, lineHeight: 36, fontWeight: '900' }}>Екстрені відключення</T>
        <T c={c} style={{ color: '#FFFFFF', fontSize: 18, lineHeight: 24, fontWeight: '600' }}>Графіки {op} зараз не діють</T>
      </View>
    );
  }
  if (st.kind === 'off') {
    dark = true;
    title = 'Світла немає';
    line = `За графіком увімкнуть о ${st.until}${st.tomorrowEnd ? ' завтра' : ''}`;
    extra = `Ще ${fmtDuration(st.left)}`;
  } else if (st.kind === 'on' && st.next) {
    title = 'Світло має бути';
    line = `Наступне заплановане відключення: з ${st.next} до ${st.nextEnd}`;
    extra = `Через ${fmtDuration(st.left)}`;
  } else if (st.kind === 'on' && st.nextTomorrow) {
    title = 'Світло має бути';
    line = 'Сьогодні відключень більше не планується';
    extra = `Наступне заплановане відключення: завтра з ${st.nextTomorrow} до ${st.nextEnd}`;
  } else if (st.kind === 'on') {
    title = 'Світло має бути';
    line = st.tomorrowKnown ? 'Сьогодні й завтра відключень не планується' : 'Сьогодні відключень більше не планується';
  } else if (st.kind === 'cancelled') {
    title = 'Графіки скасовано';
    line = `${op} скасував відключення на сьогодні`;
  } else {
    title = 'Графіка ще немає';
    line = `Графік зʼявиться тут, щойно ${op} його опублікує`;
  }
  const mint = st.kind === 'on' || st.kind === 'cancelled';
  const bg = dark ? c.offCard : mint ? c.on : c.surface;
  const fg = dark ? c.offInk : mint ? c.onText : c.ink;
  const sub = dark ? c.offText : mint ? c.onSub : c.muted;
  return (
    <View style={{ backgroundColor: bg, borderRadius: 22, padding: 20, gap: 6, borderWidth: dark ? 2 : 1, borderColor: dark ? c.now : mint ? c.on : c.line }} accessibilityRole="summary">
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: dark ? c.now : mint ? c.onText : c.muted }} />
        <T c={c} style={{ color: sub, fontSize: 14 }}>Зараз</T>
      </View>
      <T c={c} display style={{ color: fg, fontSize: 32, lineHeight: 38, fontWeight: '900' }}>{title}</T>
      <T c={c} style={{ color: fg, fontSize: 18, lineHeight: 24, fontWeight: '600' }}>{line}</T>
      {extra ? <T c={c} style={{ color: sub, fontSize: 16 }}>{extra}</T> : null}
      {st.kind === 'on' || st.kind === 'off' ? (
        <T c={c} style={{ color: sub, fontSize: 13, lineHeight: 18, marginTop: 4 }}>
          За графіком {op}. Через аварії світла може не бути й поза графіком.
        </T>
      ) : null}
    </View>
  );
}

// ---------------- Друге місце (робота, батьки) ----------------
// Компактна картка під основним графіком: стан зараз і відключення на сьогодні.
export function Place2Card({ c, data, settings, now, alerts = [], onEdit, onRemove }) {
  const p = settings.place2;
  if (!p?.queue) return null;
  const op = OPERATORS[p.operator];
  if (!op) return null;
  const mode = opMode(data, p.operator);
  const days = data?.operators?.[p.operator]?.days || {};
  const today = now.date;
  const st = statusNow(days[today], days[addDays(today, 1)], p.queue, now.minutes);
  const emergency = alerts.find((a) => (a.kind || 'emergency') === 'emergency' && (!a.operator || a.operator === p.operator));
  const iv = norm(days[today]?.queues?.[p.queue]);
  let dot = c.muted; let line;
  if (emergency) { dot = c.warn; line = 'Екстрені відключення — графіки не діють'; }
  else if (st.kind === 'off') { dot = c.now; line = `Світла немає. За графіком увімкнуть о ${st.until}`; }
  else if (st.kind === 'on' && st.next) { dot = c.onText; line = `Світло має бути. Наступне заплановане відключення: з ${st.next} до ${st.nextEnd}`; }
  else if (st.kind === 'on' && st.nextTomorrow) { dot = c.onText; line = `Світло має бути. Сьогодні відключень більше не планується, наступне — завтра з ${st.nextTomorrow} до ${st.nextEnd}`; }
  else if (st.kind === 'on') { dot = c.onText; line = 'Світло має бути. Сьогодні відключень більше не планується'; }
  else if (st.kind === 'cancelled') { dot = c.onText; line = 'Відключення на сьогодні скасовано'; }
  else line = 'Графіка ще немає';
  return (
    <Card c={c} style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Label c={c}>Друге місце · {op.short}</Label>
          <T c={c} style={{ fontWeight: '800', fontSize: 20 }}>{mode.word} {p.queue}</T>
        </View>
        <Pressable onPress={onEdit} accessibilityRole="button" accessibilityLabel="Змінити друге місце" hitSlop={8}>
          <T c={c} style={{ color: c.accent, fontWeight: '600' }}>Змінити</T>
        </Pressable>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: dot }} />
        <T c={c} style={{ flex: 1, fontWeight: '600' }}>{line}</T>
      </View>
      {!emergency && iv.length ? (
        <T c={c} style={{ color: c.muted, fontSize: 14 }}>Сьогодні без світла: {iv.map((x) => `${x.from}–${x.to}`).join(', ')}</T>
      ) : null}
      <Pressable onPress={onRemove} accessibilityRole="button" hitSlop={8} style={{ alignSelf: 'flex-start' }}>
        <T c={c} style={{ color: c.muted, fontSize: 14, textDecorationLine: 'underline' }}>Прибрати друге місце</T>
      </Pressable>
    </Card>
  );
}

// Посилання «Додати друге місце», доки його немає.
function AddPlace2({ c, onAdd }) {
  return (
    <Pressable onPress={onAdd} accessibilityRole="button" accessibilityLabel="Додати друге місце — роботу чи батьків">
      <Card c={c} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, borderStyle: 'dashed' }}>
        <T c={c} style={{ color: c.accent, fontSize: 24, lineHeight: 26, fontWeight: '700' }}>+</T>
        <View style={{ flex: 1, minWidth: 0 }}>
          <T c={c} style={{ fontWeight: '700' }}>Додати друге місце</T>
          <T c={c} style={{ color: c.muted, fontSize: 14 }}>Робота, батьки чи дача — графік і нагадування для обох адрес</T>
        </View>
      </Card>
    </Pressable>
  );
}

function DayBlock({ c, day, queue, nowMin, op, today }) {
  if (!day) {
    return (
      <Card c={c}>
        <T c={c} style={{ fontWeight: '700' }}>Графік ще не опублікували</T>
        <T c={c} style={{ color: c.muted }}>Стежте за оновленнями: графік зʼявиться тут, щойно {op} його опублікує.</T>
      </Card>
    );
  }
  if (day.status === 'cancelled') {
    return (
      <Card c={c} style={{ gap: 8 }}>
        <T c={c} style={{ fontWeight: '700' }}>Відключення скасовано</T>
        <T c={c} style={{ color: c.muted }}>Оновлено {fmtUpdated(day.updated_at, today)}</T>
      </Card>
    );
  }
  const iv = norm(day.queues?.[queue]);
  const total = iv.reduce((a, i) => a + (i.e - i.s), 0);
  // Сьогодні показуємо лише те, що ще попереду; минулих відключень у списку немає.
  const shown = nowMin == null ? iv : iv.filter((i) => i.e > nowMin);
  return (
    <Card c={c} style={{ gap: 14 }}>
      <TapStrip c={c} intervals={iv} nowMin={nowMin} />
      <Legend c={c} />
      {!iv.length ? (
        <>
          <View style={{ height: 1, backgroundColor: c.line }} />
          <T c={c} style={{ fontWeight: '600' }}>Відключень не заплановано</T>
        </>
      ) : shown.length ? (
        <>
          <View style={{ height: 1, backgroundColor: c.line }} />
          <View style={{ gap: 2 }}>
            {nowMin != null ? <Label c={c}>Далі за графіком</Label> : null}
            {shown.map((i, k) => {
              const active = nowMin != null && nowMin >= i.s && nowMin < i.e;
              return (
                <View key={k} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 8 }}>
                  <T c={c} display style={{ fontSize: 20, lineHeight: 26, fontVariant: ['tabular-nums'] }}>{i.from}–{i.to}</T>
                  <T c={c} style={{ color: active ? c.now : c.muted, fontWeight: active ? '700' : '400', fontSize: 15 }}>
                    {active ? 'триває' : fmtDuration(i.e - i.s)}
                  </T>
                </View>
              );
            })}
          </View>
        </>
      ) : null}
      {iv.length ? (
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: c.chip, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10 }}>
          <T c={c} style={{ fontWeight: '600', fontSize: 15 }}>Разом без світла{nowMin != null ? ' за добу' : ''}</T>
          <T c={c} display style={{ fontSize: 18, fontVariant: ['tabular-nums'] }}>{fmtDuration(total)}</T>
        </View>
      ) : null}
      <T c={c} style={{ color: c.muted, fontSize: 14 }}>Оновлено {fmtUpdated(day.updated_at, today)} · {op}</T>
    </Card>
  );
}

// ---------------- Метро ----------------
// Показуємо лише коли щось не так: збільшені інтервали (жовта), зупинка (помаранчева) або щойно відновили (мʼятна).
export function MetroCard({ c, metro, now }) {
  if (!metro) return null;
  const resumedAt = metro.resumed_at ? Date.parse(metro.resumed_at) : 0;
  const resumed = metro.status === 'normal' && resumedAt && Date.now() - resumedAt < 3 * 3600000;
  if (metro.status === 'normal' && !resumed) return null;
  const v = metro.status === 'stopped'
    ? { bg: c.warnSoft, border: c.warn, ink: c.ink, badgeBg: c.warn, badgeInk: '#FFFFFF', title: 'Метро не працює' }
    : metro.status === 'reduced'
      ? { bg: c.yellow, border: c.yellow, ink: '#000000', badgeBg: '#000000', badgeInk: c.yellow, title: 'Метро: збільшені інтервали' }
      : resumed
        ? { bg: c.on, border: c.on, ink: '#000000', badgeBg: '#000000', badgeInk: c.on, title: 'Метро відновило роботу' }
        : { bg: c.surface, border: c.line, ink: c.ink, badgeBg: c.ink, badgeInk: c.bg, title: 'Метро' };
  const sub = metro.status === 'reduced' && /вихідного/i.test(metro.text || '') ? 'Графік вихідного дня'
    : metro.status === 'stopped' ? (/укритт/i.test(metro.text || '') ? 'Станції працюють як укриття' : (metro.text || ''))
    : resumed ? 'Поїзди курсують' : (metro.text || '');
  const since = metro.since && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(metro.since)
    ? (metro.since.slice(0, 10) === now?.date ? `з ${metro.since.slice(11, 16)}` : `з ${fmtDate(metro.since.slice(0, 10))}`) : '';
  return (
    <ExtLink href={metro.url || 'https://metro.dp.ua/'} accessibilityLabel={`${v.title}. ${sub}. ${(metro.url || "").includes("t.me") ? "Відкрити допис каналу «Транспорт Дніпра»" : "Відкрити сайт метрополітену"}`}>
      <View style={{ backgroundColor: v.bg, borderColor: v.border, borderWidth: 1, borderRadius: 18, paddingVertical: 12, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: v.badgeBg, alignItems: 'center', justifyContent: 'center' }}>
          <T c={c} style={{ color: v.badgeInk, fontWeight: '900', fontSize: 18 }}>М</T>
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <T c={c} style={{ color: v.ink, fontWeight: '800', fontSize: 16 }}>{v.title}</T>
          {sub || since ? <T c={c} style={{ color: v.ink, opacity: 0.75, fontSize: 14 }}>{[sub, since].filter(Boolean).join(' · ')}</T> : null}
        </View>
        <T c={c} style={{ color: v.ink, fontSize: 22, opacity: 0.6 }}>›</T>
      </View>
    </ExtLink>
  );
}

// ---------------- Трамваї й тролейбуси ----------------
// Один рядок: що зараз із маршрутами (лише найсвіжіший допис для кожного маршруту).
function TransportRow({ c, row, prefs, now, first }) {
  const u = row.u;
  const n = row.tram.length + row.trol.length;
  const v = u.kind === 'stopped' ? { bg: c.warn, ink: '#FFFFFF' }
    : u.kind === 'resumed' ? { bg: c.on, ink: '#000000' } : { bg: c.yellow, ink: '#000000' };
  const badge = row.tram.length && row.trol.length ? 'Е' : row.tram.length ? 'Т' : 'Тб';
  const at = u.at ? (u.at.slice(0, 10) === now?.date ? u.at.slice(11, 16) : `${fmtDate(u.at.slice(0, 10))}, ${u.at.slice(11, 16)}`) : '';
  const title = statusTitle(u, n);
  const label = rowLabel(row, prefs);
  const text = cleanText(u.text);
  return (
    <ExtLink href={u.url || DEPTR_URL} accessibilityLabel={`${label}: ${title}, ${at}. ${text}`}>
      <View style={{ flexDirection: 'row', gap: 12, paddingVertical: 12, borderTopWidth: first ? 0 : 1, borderTopColor: c.line }}>
        <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: v.bg, alignItems: 'center', justifyContent: 'center' }}>
          <T c={c} style={{ color: v.ink, fontWeight: '900', fontSize: badge.length > 1 ? 14 : 18 }}>{badge}</T>
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <T c={c} style={{ fontWeight: '800', fontSize: 16 }}>{label}</T>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
            <T c={c} style={{ fontWeight: '700', fontSize: 15, color: u.kind === 'stopped' ? c.warn : c.ink, flexShrink: 1 }}>{title}</T>
            <T c={c} style={{ color: c.muted, fontSize: 14 }}>{at ? `з ${at}` : ''}</T>
          </View>
          {text ? <T c={c} numberOfLines={2} style={{ color: c.muted, fontSize: 14 }}>{text}</T> : null}
        </View>
      </View>
    </ExtLink>
  );
}

export function TransportBlock({ c, data, settings, now, onPickTransport, onDismissHint }) {
  const prefs = transportPrefs(settings);
  const rows = currentStatus(data?.transport?.updates, prefs);
  if (!hasRoutes(prefs)) {
    if (settings.transportHint === false || !onPickTransport) return null;
    return (
      <Card c={c} style={{ gap: 10 }}>
        <T c={c} style={{ fontWeight: '700', fontSize: 16 }}>Їздите трамваєм чи тролейбусом?</T>
        <T c={c} style={{ color: c.muted }}>Оберіть свої маршрути — повідомимо, коли їх зупинять, змінять схему руху або відновлять.</T>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}><Btn c={c} label="Обрати маршрути" onPress={onPickTransport} /></View>
          <View style={{ flex: 1 }}><Btn c={c} kind="secondary" label="Не зараз" onPress={onDismissHint} /></View>
        </View>
      </Card>
    );
  }
  if (!rows.length) return null;
  const worst = rows.some((r) => r.u.kind === 'stopped') ? c.warn : rows.some((r) => r.u.kind === 'changed') ? c.yellow : c.on;
  return (
    <Card c={c} style={{ paddingVertical: 10, borderColor: worst, borderWidth: 2 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <T c={c} style={{ fontWeight: '700', fontSize: 13, letterSpacing: 0.5, color: c.muted }}>ВАШ ТРАНСПОРТ ЗАРАЗ</T>
        <ExtLink href={DEPTR_URL} accessibilityLabel="Усі новини каналу «Транспорт Дніпра»">
          <T c={c} style={{ color: c.accent, fontWeight: '600', fontSize: 14 }}>Усі новини ›</T>
        </ExtLink>
      </View>
      {rows.map((row, i) => <TransportRow key={row.u.id} c={c} row={row} prefs={prefs} now={now} first={i === 0} />)}
    </Card>
  );
}

function RouteChips({ c, all, value, onChange, label }) {
  const allOn = value.length === all.length;
  const toggle = (r) => onChange(value.includes(r) ? value.filter((x) => x !== r) : [...value, r].sort((a, b) => all.indexOf(a) - all.indexOf(b)));
  const chip = (key, text, on, onPress, a11y) => (
    <Pressable key={key} onPress={onPress} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={a11y}
      style={{ minWidth: 52, minHeight: 48, paddingHorizontal: 12, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? c.accent : c.surface, borderWidth: 1, borderColor: on ? c.accent : c.line }}>
      <T c={c} display style={{ fontSize: 18, color: on ? c.accentInk : c.ink }}>{text}</T>
    </Pressable>
  );
  return (
    <View style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <T c={c} style={{ fontWeight: '700', fontSize: 17 }}>{label}</T>
        <Pressable onPress={() => onChange(allOn ? [] : [...all])} accessibilityRole="button" hitSlop={10}>
          <T c={c} style={{ color: c.accent, fontWeight: '600' }}>{allOn ? 'Зняти всі' : 'Обрати всі'}</T>
        </Pressable>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {all.map((r) => chip(r, r, value.includes(r), () => toggle(r), `${label}: маршрут ${r}`))}
      </View>
    </View>
  );
}

export function TransportPicker({ c, visible, settings, data, onSave, onClose }) {
  const lists = routeLists(data);
  const [p, setP] = useState(transportPrefs(settings));
  useEffect(() => { if (visible) setP(transportPrefs(settings)); }, [visible]);
  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.45)' }}>
        <Pressable style={{ flex: 1 }} onPress={onClose} accessibilityLabel="Закрити" />
        <View style={{ backgroundColor: c.bg, borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: '92%' }}>
          <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 28, gap: 18 }}>
            <View style={{ gap: 6 }}>
              <T c={c} display style={{ fontSize: 22, lineHeight: 28 }}>Мій транспорт</T>
              <T c={c} style={{ color: c.muted }}>Повідомимо, коли обраний транспорт зупинять, змінять схему руху або відновлять.</T>
            </View>
            <Card c={c} style={{ paddingVertical: 4 }}>
              <ToggleRow c={c} label="Метро" hint="Зупинка, відновлення, графік вихідного дня" value={p.metro} onChange={(v) => setP({ ...p, metro: v })} />
            </Card>
            <RouteChips c={c} label="Трамваї" all={lists.tram} value={p.tram} onChange={(v) => setP({ ...p, tram: v })} />
            <RouteChips c={c} label="Тролейбуси" all={lists.trol} value={p.trol} onChange={(v) => setP({ ...p, trol: v })} />
            <T c={c} style={{ color: c.muted, fontSize: 14 }}>Дані — з офіційного каналу департаменту транспорту міськради «Транспорт Дніпра». Для метро — ще й із сайту metro.dp.ua.</T>
            <Btn c={c} label="Зберегти" onPress={() => onSave(p)} />
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

export function AlertBanner({ c, alert }) {
  if (!alert) return null;
  return (
    <View style={{ backgroundColor: c.warnSoft, borderRadius: 18, padding: 16, gap: 6, borderWidth: 1, borderColor: c.warn }} accessibilityRole="alert">
      <T c={c} style={{ color: c.warn, fontWeight: '700', fontSize: 14, letterSpacing: 0.4, textTransform: 'uppercase' }}>
        {alert.title}
      </T>
      <T c={c} style={{ fontWeight: '600' }}>{alert.text}</T>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
        <T c={c} style={{ color: c.muted, fontSize: 14 }}>{alert.at ? `${fmtDate(alert.at.slice(0, 10))}, ${alert.at.slice(11, 16)}` : ''}</T>
        {alert.url ? (
          <ExtLink href={alert.url}>
            <T c={c} style={{ color: c.warn, fontWeight: '700' }}>Читати новину ›</T>
          </ExtLink>
        ) : null}
      </View>
    </View>
  );
}

export function MyScreen({ c, data, settings, now, alerts = [], metro = null, onChangeQueue, onFindAddress, onPickTransport, onDismissHint, onPromoOpen, onPromoHide, onRate, onRated, onPlace2, onRemovePlace2 }) {
  const promo = (
    <>
      <RateCard c={c} settings={settings} onRate={onRate} onDone={onRated} />
      <PromoCard c={c} data={data} settings={settings} now={now} onOpen={onPromoOpen} onHide={onPromoHide} />
    </>
  );
  const [which, setWhich] = useState('today');
  const op = OPERATORS[settings.operator];
  const days = data?.operators?.[settings.operator]?.days || {};
  const today = now.date;
  const tomorrow = addDays(today, 1);
  const st = statusNow(days[today], days[tomorrow], settings.queue, now.minutes);
  const showDate = which === 'today' ? today : tomorrow;
  // Екстрені відключення (з новини плагіна або повідомлення редакції) змінюють головний статус.
  const emergency = alerts.find((a) => (a.kind || 'emergency') === 'emergency') || null;
  const mode = opMode(data, settings.operator);

  if (!mode.individual && needsGroup(data, settings)) {
    return (
      <Screen c={c}>
        {alerts.map((a) => <AlertBanner key={a.id} c={c} alert={a} />)}
        <MetroCard c={c} metro={transportPrefs(settings).metro ? metro : null} now={now} />
        <TransportBlock c={c} data={data} settings={settings} now={now} onPickTransport={onPickTransport} onDismissHint={onDismissHint} />
        <View>
          <Label c={c}>{op.long}</Label>
          <T c={c} display style={{ fontSize: 24, lineHeight: 30 }}>Оберіть свою групу</T>
        </View>
        {emergency ? <StatusCard c={c} st={st} op={op.short} emergency={emergency} /> : null}
        <Card c={c} style={{ gap: 8 }}>
          <T c={c} style={{ fontWeight: '700', fontSize: 17 }}>{op.short} перейшов на 18 груп замість черг</T>
          <T c={c} style={{ color: c.muted }}>Стара черга більше не діє. Вкажіть адресу — і застосунок сам визначить вашу групу.</T>
        </Card>
        <Btn c={c} label="Вказати адресу" onPress={onFindAddress} />
        <Btn c={c} kind="secondary" label="Я знаю номер групи" onPress={onChangeQueue} />
        {promo}
      </Screen>
    );
  }

  if (mode.individual) {
    return (
      <Screen c={c}>
        {alerts.map((a) => <AlertBanner key={a.id} c={c} alert={a} />)}
        <MetroCard c={c} metro={transportPrefs(settings).metro ? metro : null} now={now} />
        <TransportBlock c={c} data={data} settings={settings} now={now} onPickTransport={onPickTransport} onDismissHint={onDismissHint} />
        <Pressable onPress={onChangeQueue} accessibilityRole="button" accessibilityLabel="Змінити постачальника"
          style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Label c={c}>{op.long}</Label>
            <T c={c} display style={{ fontSize: 24, lineHeight: 30 }}>Без черг</T>
          </View>
          <T c={c} style={{ color: c.accent, fontWeight: '600' }}>Змінити</T>
        </Pressable>
        {emergency ? <StatusCard c={c} st={st} op={op.short} emergency={emergency} /> : null}
        <IndividualCard c={c} op={op.short} mode={mode} />
        {promo}
      </Screen>
    );
  }

  return (
    <Screen c={c}>
      {alerts.map((a) => <AlertBanner key={a.id} c={c} alert={a} />)}
        <MetroCard c={c} metro={transportPrefs(settings).metro ? metro : null} now={now} />
        <TransportBlock c={c} data={data} settings={settings} now={now} onPickTransport={onPickTransport} onDismissHint={onDismissHint} />
      <Pressable onPress={onChangeQueue} accessibilityRole="button" accessibilityLabel="Змінити чергу"
        style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <View>
          <Label c={c}>{op.long}</Label>
          <T c={c} display style={{ fontSize: 24, lineHeight: 30 }}>{mode.word} {settings.queue}</T>
          {mode.groups && settings.addr ? <T c={c} style={{ color: c.muted, fontSize: 14 }}>{addrLabel(settings.addr)}</T> : null}
        </View>
        <T c={c} style={{ color: c.accent, fontWeight: '600' }}>Змінити</T>
      </Pressable>

      <StatusCard c={c} st={st} op={op.short} emergency={emergency} />

      <Segmented c={c} value={which} onChange={setWhich} options={[
        { value: 'today', label: 'Сьогодні', sub: fmtDate(today) },
        { value: 'tomorrow', label: 'Завтра', sub: fmtDate(tomorrow) },
      ]} />
      <T c={c} style={{ color: c.muted, marginTop: -6 }}>{weekday(showDate)}, {fmtDate(showDate)}</T>
      <DayBlock c={c} day={days[showDate]} queue={settings.queue} nowMin={which === 'today' ? now.minutes : null} op={op.short} today={today} />

      {settings.place2?.queue
        ? <Place2Card c={c} data={data} settings={settings} now={now} alerts={alerts} onEdit={onPlace2} onRemove={onRemovePlace2} />
        : <AddPlace2 c={c} onAdd={onPlace2} />}

      <ExtLink href={mode.url}>
        <Card c={c} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <T c={c} style={{ fontWeight: '700' }}>Перевірити свою {mode.acc}</T>
            <T c={c} style={{ color: c.muted, fontSize: 14 }}>За адресою на офіційному сайті {op.short}</T>
          </View>
          <T c={c} style={{ color: c.accent, fontSize: 22 }}>›</T>
        </Card>
      </ExtLink>
      {promo}
    </Screen>
  );
}

// ---------------- Картка-запрошення («Куля бажань») ----------------
// Сніг: легкі пластівці падають за текстом. Якщо в телефоні ввімкнено «Зменшити рух» — сніг стоїть на місці.
const FLAKES = Array.from({ length: 32 }, (_, i) => {
  const r = (n) => { const x = Math.sin(i * 97.13 + n * 13.7) * 10000; return x - Math.floor(x); };
  return { x: r(1), size: 2 + Math.round(r(2) * 4), dur: 5200 + r(3) * 5200, delay: r(4), drift: (r(5) - 0.5) * 26, op: 0.45 + r(6) * 0.5, star: i % 7 === 3 };
});

function Snow({ width, height, still }) {
  const t = useRef(FLAKES.map(() => new Animated.Value(0))).current;
  useEffect(() => {
    if (!height || still) return undefined;
    const loops = FLAKES.map((f, i) => {
      t[i].setValue(f.delay);
      const first = Animated.timing(t[i], { toValue: 1, duration: f.dur * (1 - f.delay), easing: Easing.linear, useNativeDriver: true });
      const loop = Animated.loop(Animated.sequence([
        Animated.timing(t[i], { toValue: 0, duration: 0, useNativeDriver: true }),
        Animated.timing(t[i], { toValue: 1, duration: f.dur, easing: Easing.linear, useNativeDriver: true }),
      ]));
      const a = Animated.sequence([first, loop]);
      a.start();
      return a;
    });
    return () => loops.forEach((a) => a.stop());
  }, [height, still]);
  if (!width || !height) return null;
  return (
    <View pointerEvents="none" style={{ position: 'absolute', left: 0, top: 0, width, height }}>
      {FLAKES.map((f, i) => {
        const style = {
          position: 'absolute', left: f.x * (width - 8), top: -10, opacity: f.op,
          transform: still ? [{ translateY: f.delay * height }] : [
            { translateY: t[i].interpolate({ inputRange: [0, 1], outputRange: [0, height + 20] }) },
            { translateX: t[i].interpolate({ inputRange: [0, 0.25, 0.5, 0.75, 1], outputRange: [0, f.drift, 0, -f.drift, 0] }) },
          ],
        };
        return f.star
          ? <Animated.Text key={i} style={[style, { color: '#E8DE6D', fontSize: 9 + f.size }]}>✦</Animated.Text>
          : <Animated.View key={i} style={[style, { width: f.size, height: f.size, borderRadius: f.size / 2, backgroundColor: '#FFFFFF' }]} />;
      })}
    </View>
  );
}

// Куля м'яко «дихає» м'ятним сяйвом і ледь погойдується.
function Ball({ uri, still, size = 108 }) {
  const a = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (still) return undefined;
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(a, { toValue: 1, duration: 2000, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      Animated.timing(a, { toValue: 0, duration: 2000, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [still]);
  const glow = { transform: [{ scale: a.interpolate({ inputRange: [0, 1], outputRange: [0.9, 1.12] }) }], opacity: a.interpolate({ inputRange: [0, 1], outputRange: [0.25, 0.55] }) };
  const float = { transform: [{ translateY: a.interpolate({ inputRange: [0, 1], outputRange: [3, -4] }) }, { rotate: a.interpolate({ inputRange: [0, 1], outputRange: ['-2deg', '2deg'] }) }] };
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Animated.View style={[{ position: 'absolute', width: size, height: size, borderRadius: size / 2, backgroundColor: '#B7CCBA' }, glow]} />
      <Animated.View style={[{ width: size * 0.86, height: size * 0.86, borderRadius: size * 0.43, overflow: 'hidden', borderWidth: 2, borderColor: 'rgba(255,255,255,0.7)' }, float]}>
        {uri ? <Image source={{ uri }} style={{ width: '100%', height: '100%' }} resizeMode="cover" accessibilityIgnoresInvertColors /> : null}
      </Animated.View>
    </View>
  );
}

// Гірлянда вгорі картки: лампочки фірмових кольорів по черзі мерехтять.
const BULBS = ['#E8DE6D', '#B7CCBA', '#D75632', '#496E99'];
function Garland({ width, still }) {
  const a = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (still) return undefined;
    const loop = Animated.loop(Animated.timing(a, { toValue: 1, duration: 2400, easing: Easing.linear, useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [still]);
  if (!width) return null;
  const n = Math.max(8, Math.round(width / 30));
  return (
    <View pointerEvents="none" style={{ position: 'absolute', left: 0, top: 0, width, height: 30 }}>
      {Array.from({ length: n }, (_, i) => {
        const x = (i + 0.5) / n;
        const y = 4 + Math.sin(x * Math.PI * 3) * 3 + Math.sin(x * Math.PI) * 6;
        const ph = (i % 4) / 4;
        const op = still ? 1 : a.interpolate({ inputRange: [0, ph, Math.min(ph + 0.25, 0.999), 1], outputRange: [0.5, 0.5, 1, 0.5] });
        return (
          <View key={i} style={{ position: 'absolute', left: x * width - 5, top: y, alignItems: 'center' }}>
            <View style={{ width: 4, height: 4, backgroundColor: '#333333', borderRadius: 1 }} />
            <Animated.View style={{ alignItems: 'center', justifyContent: 'center', opacity: op }}>
              <View style={{ position: 'absolute', width: 22, height: 22, borderRadius: 11, backgroundColor: BULBS[i % 4], opacity: 0.25 }} />
              <View style={{ width: 10, height: 13, borderRadius: 6, backgroundColor: BULBS[i % 4] }} />
            </Animated.View>
          </View>
        );
      })}
    </View>
  );
}

// Відблиск, що пробігає по кнопці раз на кілька секунд.
function Shine({ width, still }) {
  const a = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (still || !width) return undefined;
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(a, { toValue: 1, duration: 900, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      Animated.delay(2600),
      Animated.timing(a, { toValue: 0, duration: 0, useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [still, width]);
  if (still || !width) return null;
  return (
    <Animated.View pointerEvents="none" style={{ position: 'absolute', top: -10, bottom: -10, width: 46, backgroundColor: 'rgba(255,255,255,0.55)',
      transform: [{ translateX: a.interpolate({ inputRange: [0, 1], outputRange: [-70, width + 30] }) }, { rotate: '18deg' }] }} />
  );
}

// Спокійна картка внизу головного екрана: не перекриває графік, закривається хрестиком назавжди.
export function PromoCard({ c, data, settings, now, onOpen, onHide }) {
  const p = activePromo(data, settings, now.date);
  if (!p) return null;
  return <PromoInner c={c} p={p} settings={settings} onOpen={onOpen} onHide={onHide} />;
}

function PromoInner({ c, p, settings, onOpen, onHide }) {
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [btn, setBtn] = useState(0);
  const [still, setStill] = useState(false);
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled?.().then((v) => setStill(!!v)).catch(() => {});
  }, []);
  const href = promoHref(p, settings, 'home');
  const open = () => { onOpen?.(p.id); if (Platform.OS !== 'web') Linking.openURL(href); };
  // Два вигляди: «ніч» — фірмовий синій, «чорний» — фірмовий чорний. Обидва — з гірляндою і снігом.
  const bg = p.look === 'black' ? '#000000' : '#496E99';
  return (
    <View onLayout={(e) => setBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
      style={{ backgroundColor: bg, borderRadius: 22, overflow: 'hidden', borderWidth: c.bg === '#000000' && p.look === 'black' ? 1 : 0, borderColor: 'rgba(183,204,186,0.45)' }}>
      <Snow width={box.w} height={box.h} still={still} />
      <Garland width={box.w} still={still} />
      <Pressable onPress={open} href={Platform.OS === 'web' ? href : undefined} hrefAttrs={{ target: '_blank', rel: 'noopener' }}
        accessibilityRole="link" accessibilityLabel={`${p.title}. ${p.text} ${(p.perks || []).join(', ')}. ${p.cta}`}
        style={({ pressed }) => ({ paddingHorizontal: 20, paddingTop: 40, paddingBottom: 20, alignItems: 'center', gap: 10, opacity: pressed ? 0.9 : 1 })}>
        <Ball uri={p.ball || p.image} still={still} size={104} />
        <T c={c} style={{ color: '#E8DE6D', fontSize: 12, fontWeight: '800', letterSpacing: 1, marginTop: 2 }}>✦ НОВОРІЧНЕ ВІД DNIPRO MEDIA ✦</T>
        <T c={c} style={{ color: '#FFFFFF', fontWeight: '900', fontSize: 25, lineHeight: 29, textAlign: 'center' }}>{p.title.replace(' для ', '\nдля ')}</T>
        <T c={c} style={{ color: 'rgba(255,255,255,0.9)', fontSize: 15, lineHeight: 21, textAlign: 'center' }}>{p.text}</T>
        {p.perks?.length ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8, marginTop: 2 }}>
            {p.perks.map((x) => (
              <View key={x} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 999, paddingVertical: 5, paddingHorizontal: 12, backgroundColor: 'rgba(255,255,255,0.14)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.3)' }}>
                <T c={c} style={{ color: '#B7CCBA', fontSize: 13, fontWeight: '900', lineHeight: 16 }}>✓</T>
                <T c={c} style={{ color: '#FFFFFF', fontSize: 13, fontWeight: '700', lineHeight: 16 }}>{x}</T>
              </View>
            ))}
          </View>
        ) : null}
        <View onLayout={(e) => setBtn(e.nativeEvent.layout.width)}
          style={{ alignSelf: 'stretch', marginTop: 6, backgroundColor: '#E8DE6D', borderRadius: 999, paddingVertical: 13, alignItems: 'center', overflow: 'hidden' }}>
          <Shine width={btn} still={still} />
          <T c={c} style={{ color: '#000000', fontWeight: '800', fontSize: 16, lineHeight: 20 }}>{p.cta} ✦</T>
        </View>
      </Pressable>
      <Pressable onPress={() => onHide?.(p.id)} accessibilityRole="button" accessibilityLabel="Сховати запрошення"
        hitSlop={10} style={{ position: 'absolute', top: 34, right: 10, width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.25)' }}>
        <T c={c} style={{ color: 'rgba(255,255,255,0.85)', fontSize: 14, lineHeight: 16 }}>✕</T>
      </Pressable>
    </View>
  );
}

// ---------------- Тихі години ----------------
const HOURS = Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, '0')}:00`);

// Вибір години: сітка 6×4, обрана — жовта.
function TimeSheet({ c, visible, title, value, onPick, onClose }) {
  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.45)' }}>
        <Pressable style={{ flex: 1 }} onPress={onClose} accessibilityLabel="Закрити" />
        <View style={{ backgroundColor: c.bg, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, paddingBottom: 28, gap: 16 }}>
          <T c={c} display style={{ fontSize: 22, lineHeight: 28 }}>{title}</T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {HOURS.map((h) => {
              const on = h === value;
              return (
                <Pressable key={h} onPress={() => onPick(h)} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={h}
                  style={({ pressed }) => ({ width: '22.8%', minHeight: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center',
                    backgroundColor: on ? c.yellow : c.chip, opacity: pressed ? 0.8 : 1 })}>
                  <T c={c} style={{ fontSize: 15, fontWeight: on ? '800' : '500', color: on ? '#000000' : c.ink }}>{h}</T>
                </Pressable>
              );
            })}
          </View>
          <T c={c} style={{ color: c.muted, fontSize: 14 }}>Години за київським часом.</T>
        </View>
      </View>
    </Modal>
  );
}

// Картка «Тихі години» в налаштуваннях: перемикач, два великі поля часу, готові варіанти, виняток для екстрених.
export function QuietCard({ c, settings, now, onChange }) {
  const q = quietPrefs(settings);
  const [pick, setPick] = useState(null); // 'from' | 'to'
  const set = (patch) => onChange({ ...settings, quiet: { ...q, ...patch } });
  const status = quietStatus(q, now.minutes);
  const TimeBox = ({ which, label }) => (
    <Pressable onPress={() => setPick(which)} accessibilityRole="button" accessibilityLabel={`${label}: ${q[which]}. Змінити`}
      style={({ pressed }) => ({ flex: 1, borderRadius: 14, borderWidth: 1, borderColor: c.line, backgroundColor: c.chip, paddingVertical: 10, alignItems: 'center', opacity: pressed ? 0.8 : 1 })}>
      <T c={c} style={{ color: c.muted, fontSize: 13 }}>{label}</T>
      <T c={c} display style={{ fontSize: 26, lineHeight: 32 }}>{q[which]}</T>
    </Pressable>
  );
  return (
    <Card c={c} style={{ paddingVertical: 6, gap: 4 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: '#496E99', alignItems: 'center', justifyContent: 'center' }}>
          <T c={c} style={{ color: '#E8DE6D', fontSize: 18, lineHeight: 22 }}>☾</T>
        </View>
        <View style={{ flex: 1 }}>
          <ToggleRow c={c} label="Тихі години" hint={q.on ? status : 'Уночі — без звуку й вібрації'} value={q.on} onChange={(v) => set({ on: v })} />
        </View>
      </View>
      {q.on ? (
        <View style={{ gap: 12, paddingBottom: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <TimeBox which="from" label="З" />
            <T c={c} style={{ color: c.muted, fontSize: 20 }}>→</T>
            <TimeBox which="to" label="До" />
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {QUIET_PRESETS.map((p) => {
              const on = p.from === q.from && p.to === q.to;
              return (
                <Pressable key={p.from + p.to} onPress={() => set(p)} accessibilityRole="button" accessibilityState={{ selected: on }}
                  style={{ borderRadius: 999, paddingVertical: 7, paddingHorizontal: 12, backgroundColor: on ? c.accent : c.chip }}>
                  <T c={c} style={{ fontSize: 14, fontWeight: '600', color: on ? c.accentInk : c.ink }}>{p.from}–{p.to}</T>
                </Pressable>
              );
            })}
          </View>
          <View style={{ height: 1, backgroundColor: c.line }} />
          <ToggleRow c={c} label="Екстрені відключення — зі звуком" hint="Навіть у тихі години" value={q.loudEmergency} onChange={(v) => set({ loudEmergency: v })} />
        </View>
      ) : null}
      <TimeSheet c={c} visible={!!pick} title={pick === 'to' ? 'Кінець тихих годин' : 'Початок тихих годин'} value={pick ? q[pick] : ''}
        onPick={(h) => { set({ [pick]: h }); setPick(null); }} onClose={() => setPick(null)} />
    </Card>
  );
}

// ---------------- Відгук у Google Play: картка на головному й «Усі черги» ----------------
// Видно, доки людина не перейде до відгуку або не скаже, що вже залишила його.
export function RateCard({ c, settings, onRate, onDone }) {
  if (Platform.OS !== 'android' || settings?.rated) return null;
  return (
    <Card c={c} style={{ gap: 10, borderWidth: 2, borderColor: c.yellow }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={{ flexDirection: 'row', gap: 2 }} accessible={false}>
          {[0, 1, 2, 3, 4].map((i) => <T key={i} c={c} style={{ fontSize: 20, lineHeight: 24, color: '#E8DE6D' }}>★</T>)}
        </View>
      </View>
      <T c={c} style={{ fontWeight: '800', fontSize: 18, lineHeight: 23 }}>Залиште відгук про «Світло»</T>
      <T c={c} style={{ color: c.muted, fontSize: 15, lineHeight: 21 }}>
        Кілька слів у Google Play допоможуть іншим дніпрянам знайти застосунок, а нам — зробити його кращим.
      </T>
      <Btn c={c} label="Залишити відгук" onPress={onRate} />
      <Pressable onPress={onDone} accessibilityRole="button" hitSlop={8} style={{ alignSelf: 'center' }}>
        <T c={c} style={{ color: c.muted, fontSize: 14, textDecorationLine: 'underline' }}>Я вже залишив(-ла) відгук</T>
      </Pressable>
    </Card>
  );
}

// ---------------- Оцінка в Google Play ----------------
// Нижній аркуш кожен п'ятий запуск, доки людина не перейде до оцінки.
export function RateSheet({ c, visible, onRate, onLater, onDone }) {
  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onLater}>
      <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.45)' }}>
        <Pressable style={{ flex: 1 }} onPress={onLater} accessibilityLabel="Пізніше" />
        <View style={{ backgroundColor: c.bg, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 22, paddingBottom: 30, gap: 14, alignItems: 'center' }}>
          <View style={{ width: 40, height: 4, borderRadius: 2, backgroundColor: c.line, marginBottom: 4 }} />
          <View style={{ flexDirection: 'row', gap: 6 }} accessible={false}>
            {[0, 1, 2, 3, 4].map((i) => <T key={i} c={c} style={{ fontSize: 34, lineHeight: 40, color: '#E8DE6D' }}>★</T>)}
          </View>
          <T c={c} display style={{ fontSize: 22, lineHeight: 28, textAlign: 'center' }}>Будь ласка, залиште відгук</T>
          <T c={c} style={{ color: c.muted, textAlign: 'center', lineHeight: 21 }}>
            Оцінка й кілька слів про «Світло» в Google Play допоможуть іншим дніпрянам знайти застосунок, а нам — зробити його кращим. Це займе хвилину.
          </T>
          <Btn c={c} label="Залишити відгук" onPress={onRate} style={{ alignSelf: 'stretch', marginTop: 4 }} />
          <Btn c={c} kind="secondary" label="Пізніше" onPress={onLater} style={{ alignSelf: 'stretch' }} />
          <Pressable onPress={onDone} accessibilityRole="button" hitSlop={8}>
            <T c={c} style={{ color: c.muted, fontSize: 14, textDecorationLine: 'underline' }}>Я вже залишив(-ла) відгук</T>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

// ---------------- Усі черги ----------------
export function AllScreen({ c, data, settings, now, onRate, onRated }) {
  const [opId, setOp] = useState(settings.operator);
  const [which, setWhich] = useState('today');
  const today = now.date;
  const date = which === 'today' ? today : addDays(today, 1);
  const day = data?.operators?.[opId]?.days?.[date];
  const op = OPERATORS[opId];
  const mode = opMode(data, opId);

  return (
    <Screen c={c}>
      <T c={c} display style={{ fontSize: 24, lineHeight: 30 }}>{mode.groups ? 'Усі групи' : 'Усі черги'}</T>
      <Segmented c={c} options={OP_OPTIONS} value={opId} onChange={setOp} />
      {mode.individual ? null : <Segmented c={c} value={which} onChange={setWhich} options={[
        { value: 'today', label: 'Сьогодні', sub: fmtDate(today) },
        { value: 'tomorrow', label: 'Завтра', sub: fmtDate(addDays(today, 1)) },
      ]} />}
      {mode.individual ? (
        <Card c={c} style={{ gap: 10 }}>
          <T c={c} style={{ fontWeight: '700' }}>{op.short} більше не публікує графіки за чергами</T>
          <T c={c} style={{ color: c.muted }}>{mode.notice || 'Графік складають окремо для кожного будинку.'}</T>
          <ExtLink href={mode.url}><T c={c} style={{ color: c.accent, fontWeight: '700' }}>Перевірити графік за адресою ›</T></ExtLink>
        </Card>
      ) : !day ? (
        <Card c={c} style={{ gap: 4 }}><T c={c} style={{ fontWeight: '700' }}>Графік на {fmtDate(date)} ще не опублікували</T><T c={c} style={{ color: c.muted }}>Стежте за оновленнями.</T></Card>
      ) : day.status === 'cancelled' ? (
        <Card c={c}><T c={c} style={{ fontWeight: '700' }}>Відключення на {fmtDate(date)} скасовано</T></Card>
      ) : (
        <Card c={c} style={{ gap: 4, paddingHorizontal: 12 }}>
          <View style={{ flexDirection: 'row', gap: 10, paddingBottom: 4 }}>
            <View style={{ width: 44 }} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Strip c={c} intervals={[]} nowMin={null} height={0} />
            </View>
          </View>
          {mode.queues.map((q) => {
            const iv = norm(day.queues?.[q]);
            const mine = opId === settings.operator && q === settings.queue && !needsGroup(data, settings);
            return (
              <View key={q} style={{ flexDirection: 'row', gap: 10, alignItems: 'center', paddingVertical: 8, paddingHorizontal: 6, borderRadius: 12, backgroundColor: mine ? c.accentSoft : 'transparent' }}>
                <T c={c} display style={{ width: 44, fontSize: 16, color: mine ? c.accent : c.ink }}>{q}</T>
                <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
                  <Strip c={c} intervals={iv} nowMin={which === 'today' ? now.minutes : null} height={14} labels={false} radius={4} />
                  <T c={c} style={{ fontSize: 14, lineHeight: 18, color: c.muted, fontVariant: ['tabular-nums'] }}>
                    {iv.length ? iv.map((i) => `${i.from}–${i.to}`).join(', ') : 'без відключень'}
                  </T>
                </View>
              </View>
            );
          })}
          <View style={{ paddingTop: 8 }}><Legend c={c} /></View>
          <T c={c} style={{ color: c.muted, fontSize: 14, paddingTop: 6 }}>Оновлено {fmtUpdated(day.updated_at, today)} · {op.short}</T>
        </Card>
      )}
      <RateCard c={c} settings={settings} onRate={onRate} onDone={onRated} />
    </Screen>
  );
}

// ---------------- Новини ----------------
export function NewsScreen({ c }) {
  const [state, setState] = useState({ loading: true, items: [], error: false });
  const load = () => {
    setState({ loading: true, items: [], error: false });
    loadNews().then((items) => setState({ loading: false, items, error: false }))
      .catch(() => setState({ loading: false, items: [], error: true }));
  };
  useEffect(load, []);

  return (
    <Screen c={c}>
      <T c={c} display style={{ fontSize: 24, lineHeight: 30 }}>Новини Дніпра</T>
      {state.loading ? <ActivityIndicator color={c.accent} style={{ paddingVertical: 24 }} /> : null}
      {state.error ? (
        <Card c={c} style={{ gap: 10 }}>
          <T c={c} style={{ fontWeight: '700' }}>Не вдалося завантажити новини</T>
          <T c={c} style={{ color: c.muted }}>
            Перевірте підключення до інтернету й спробуйте ще раз.
          </T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <ExtLink href={SITE_NEWS} style={{ backgroundColor: c.accent, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12 }}>
              <T c={c} style={{ color: c.accentInk, fontWeight: '600' }}>Відкрити новини на сайті</T>
            </ExtLink>
            <Btn c={c} kind="secondary" label="Спробувати ще" onPress={load} style={{ minHeight: 46 }} />
          </View>
        </Card>
      ) : null}
      {state.items.map((n) => (
        <ExtLink key={n.id} href={n.link}>
          <Card c={c} style={{ flexDirection: 'row', gap: 12, padding: 12 }}>
            {n.image ? <Image source={{ uri: n.image }} style={{ width: 96, height: 72, borderRadius: 10, backgroundColor: c.chip }} /> : null}
            <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
              <T c={c} style={{ fontWeight: '600', fontSize: 15, lineHeight: 20 }} numberOfLines={3}>{n.title}</T>
              <T c={c} style={{ color: c.muted, fontSize: 13 }}>{n.date ? `${fmtDate(n.date.slice(0, 10))}, ${n.date.slice(11, 16)}` : ''}</T>
            </View>
          </Card>
        </ExtLink>
      ))}
      {!state.loading ? (
        <ExtLink href={SITE_NEWS} style={{ backgroundColor: c.chip, borderRadius: 14, minHeight: 52, alignItems: 'center', justifyContent: 'center' }}>
          <T c={c} style={{ fontWeight: '700' }}>Усі новини Дніпра на Dnipro media ›</T>
        </ExtLink>
      ) : null}
    </Screen>
  );
}

// ---------------- Налаштування ----------------
export function SettingsScreen({ c, settings, data, now, onChange, onReset, onPreview, onChangeQueue, onPickTransport, onRate }) {
  const set = (patch) => onChange({ ...settings, ...patch });
  const sm = opMode(data, settings.operator);
  const individual = sm.individual;
  const pickGroup = needsGroup(data, settings);
  return (
    <Screen c={c}>
      <T c={c} display style={{ fontSize: 24, lineHeight: 30 }}>Налаштування</T>

      <View style={{ gap: 10 }}>
        <Label c={c}>Мій графік</Label>
        <Pressable onPress={onChangeQueue} accessibilityRole="button" accessibilityLabel="Змінити чергу">
          <Card c={c} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <T c={c} style={{ color: c.muted, fontSize: 14 }}>{OPERATORS[settings.operator].long}</T>
              <T c={c} display style={{ fontSize: 22, lineHeight: 28 }}>{individual ? 'Графік за адресою' : pickGroup ? 'Оберіть групу' : `${sm.word} ${settings.queue}`}</T>
              {sm.groups && settings.addr && !pickGroup ? <T c={c} style={{ color: c.muted, fontSize: 14 }}>{addrLabel(settings.addr)}</T> : null}
            </View>
            <T c={c} style={{ color: c.accent, fontWeight: '700' }}>Змінити</T>
          </Card>
        </Pressable>
      </View>

      <View style={{ gap: 10 }}>
        <Label c={c}>Мій транспорт</Label>
        <Pressable onPress={onPickTransport} accessibilityRole="button" accessibilityLabel="Обрати транспорт для сповіщень">
          <Card c={c} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <T c={c} style={{ color: c.muted, fontSize: 14 }}>Сповіщення про зупинку й відновлення</T>
              <T c={c} style={{ fontWeight: '700', fontSize: 17 }}>{prefsSummary(transportPrefs(settings))}</T>
            </View>
            <T c={c} style={{ color: c.accent, fontWeight: '600' }}>Змінити</T>
          </Card>
        </Pressable>
      </View>

      <View style={{ gap: 10 }}>
        <Label c={c}>Сповіщення</Label>
        <Card c={c} style={{ paddingVertical: 6 }}>
          <ToggleRow c={c} label="Новий графік і зміни" hint={individual ? `${OPERATORS[settings.operator].short} зараз не публікує графіки за чергами` : pickGroup ? 'Після вибору групи' : `Для ${sm.gen} ${settings.queue}`} value={settings.notifyChanges} onChange={(v) => set({ notifyChanges: v })} />
          <View style={{ height: 1, backgroundColor: c.line }} />
          <ToggleRow c={c} label="Екстрені відключення" hint="Окремий гучніший сигнал і повідомлення на головному екрані" value={settings.notifyEmergency} onChange={(v) => set({ notifyEmergency: v })} />
        </Card>
        <T c={c} style={{ fontWeight: '600' }}>Нагадувати перед відключенням</T>
        <Segmented c={c} options={REMIND_OPTIONS} value={settings.remind} onChange={(v) => set({ remind: v })} />
        <T c={c} style={{ fontWeight: '600' }}>Нагадувати перед увімкненням світла</T>
        <Segmented c={c} options={REMIND_OPTIONS} value={settings.remindOn || 0} onChange={(v) => set({ remindOn: v })} />
        {(notificationsAvailable || Platform.OS === 'web') && Platform.OS !== 'ios' && now ? <QuietCard c={c} settings={settings} now={now} onChange={onChange} /> : null}
        <Btn c={c} label="Перевірити сповіщення" onPress={onPreview} />
        <T c={c} style={{ color: c.muted, fontSize: 14, lineHeight: 19 }}>
          Сповіщення приходять зі звуком і вібрацією{quietPrefs(settings).on ? ` — крім тихих годин ${quietPrefs(settings).from}–${quietPrefs(settings).to}` : ''}. Гучність регулюють кнопки гучності телефона.
        </T>
        {notificationsAvailable && Platform.OS === 'android' ? (
          <Btn c={c} kind="secondary" label="Налаштування сповіщень телефона" onPress={openNotificationSettings} />
        ) : null}
      </View>

      <View style={{ gap: 10 }}>
        {Platform.OS === 'android' ? (
          <Pressable onPress={onRate} accessibilityRole="button" accessibilityLabel="Оцінити застосунок у Google Play">
            <Card c={c} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <T c={c} style={{ fontSize: 22, color: '#E8DE6D' }}>★</T>
              <View style={{ flex: 1, minWidth: 0 }}>
                <T c={c} style={{ fontWeight: '700' }}>Оцінити застосунок</T>
                <T c={c} style={{ color: c.muted, fontSize: 14 }}>Оцінка й коментар у Google Play</T>
              </View>
              <T c={c} style={{ color: c.accent, fontSize: 22 }}>›</T>
            </Card>
          </Pressable>
        ) : null}
        <Btn c={c} kind="secondary" label="Почати налаштування спочатку" onPress={onReset} />
      </View>
    </Screen>
  );
}

// Віджети на головному екрані Android: «Світло — статус» (2×2) і «Світло — графік» (4×2).
// Малюються з тих самих даних, що й застосунок: налаштування людини + останній завантажений графік.
// Оновлюються: коли людина відкриває застосунок, у фоновій задачі (~раз на 30 хв) і самим Android (раз на 30 хв).
import React from 'react';
import { Platform } from 'react-native';
import { loadSchedule, needsGroup, norm, opMode, OPERATORS, statusNow } from './data';
import { load } from './storage';
import { addDays, kyivNow } from './time';

export const WIDGETS = ['SvitloSmall', 'SvitloWide'];
const SETTINGS_KEY = 'svitlo.settings.v1';
const CACHE_KEY = 'svitlo.schedule.v1';

const C = {
  on: '#B7CCBA', off: '#000000', yellow: '#E8DE6D', now: '#D75632', white: '#FFFFFF',
  ink: '#000000', muted: '#3D4A40', mutedOff: '#B9B9B9', gray: '#EEEEEE',
};

const pad = (n) => String(n).padStart(2, '0');
const hhmm = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;

// Що показати у віджеті — чистими даними, без розмітки (так легше перевірити).
export function widgetModel(settings, data, now = kyivNow()) {
  const stamp = `станом на ${hhmm(now.minutes)}`;
  if (!settings?.onboarded || !settings.operator || !settings.queue || needsGroup(data, settings)) {
    return { kind: 'setup', title: 'Світло', line: 'Оберіть свою групу в застосунку', stamp: '' };
  }
  const op = OPERATORS[settings.operator]?.short || '';
  const word = opMode(data, settings.operator).word;
  const head = `${word} ${settings.queue}`;
  const days = data?.operators?.[settings.operator]?.days || {};
  const today = days[now.date];
  const tomorrow = days[addDays(now.date, 1)];
  const st = statusNow(today, tomorrow, settings.queue, now.minutes);
  const intervals = today && today.status !== 'cancelled' ? norm(today.queues?.[settings.queue]) : [];
  const base = { head, op, stamp, intervals, nowMin: now.minutes };
  if (!data) return { ...base, kind: 'nodata', title: 'Немає даних', line: 'Відкрийте застосунок, щоб завантажити графік' };
  if (st.kind === 'nodata') return { ...base, kind: 'nodata', title: 'Графіка ще немає', line: `${op} ще не опублікував графік на сьогодні` };
  if (st.kind === 'cancelled') return { ...base, kind: 'on', title: 'Світло має бути', line: 'Відключення на сьогодні скасовано' };
  if (st.kind === 'off') {
    return { ...base, kind: 'off', title: 'Світла немає', line: `За графіком увімкнуть о ${st.until}${st.tomorrowEnd ? ' завтра' : ''}` };
  }
  let line = 'Сьогодні відключень не планується';
  if (st.next) line = `Наступне відключення: з ${st.next} до ${st.nextEnd}`;
  else if (st.nextTomorrow) line = `Наступне відключення: завтра з ${st.nextTomorrow} до ${st.nextEnd}`;
  else if (!st.tomorrowKnown) line = 'Сьогодні відключень більше не планується';
  return { ...base, kind: 'on', title: 'Світло має бути', line };
}

// Смуга доби: відрізки світла/відключень і позначка «зараз».
function stripParts(intervals, nowMin) {
  const parts = [];
  let t = 0;
  for (const iv of intervals) {
    if (iv.s > t) parts.push({ s: t, e: iv.s, off: false });
    parts.push({ s: Math.max(iv.s, t), e: iv.e, off: true });
    t = Math.max(t, iv.e);
  }
  if (t < 1440) parts.push({ s: t, e: 1440, off: false });
  const out = [];
  for (const p of parts.filter((x) => x.e > x.s)) {
    if (nowMin != null && nowMin >= p.s && nowMin < p.e) {
      if (nowMin > p.s) out.push({ ...p, e: nowMin });
      out.push({ s: nowMin, e: Math.min(nowMin + 12, 1440), now: true });
      if (nowMin + 12 < p.e) out.push({ ...p, s: nowMin + 12 });
    } else out.push(p);
  }
  return out;
}

function widgetTree(name, m) {
  const W = require('react-native-android-widget');
  const { FlexWidget, TextWidget } = W;
  const dark = m.kind === 'off';
  const bg = dark ? C.off : m.kind === 'on' ? C.on : C.gray;
  const fg = dark ? C.white : C.ink;
  const sub = dark ? C.mutedOff : C.muted;
  const wide = name === 'SvitloWide';
  const children = [];
  if (m.head) {
    children.push(
      <FlexWidget key="h" style={{ flexDirection: 'row', justifyContent: 'space-between', width: 'match_parent' }}>
        <TextWidget text={m.head} style={{ fontSize: 13, color: dark ? C.yellow : C.ink, fontWeight: '700' }} />
        <TextWidget text={m.op} style={{ fontSize: 13, color: sub }} />
      </FlexWidget>,
    );
  }
  children.push(<TextWidget key="t" text={m.title} maxLines={2} style={{ fontSize: wide ? 24 : 21, color: dark ? C.yellow : fg, fontWeight: '700', marginTop: 4 }} />);
  children.push(<TextWidget key="l" text={m.line} maxLines={3} style={{ fontSize: 13, color: fg, marginTop: 4 }} />);
  if (wide && m.intervals && (m.kind === 'on' || m.kind === 'off')) {
    const parts = stripParts(m.intervals, m.nowMin);
    children.push(
      <FlexWidget key="s" style={{ flexDirection: 'row', width: 'match_parent', height: 12, borderRadius: 4, marginTop: 10, overflow: 'hidden', backgroundColor: dark ? '#333333' : '#FFFFFF' }}>
        {parts.map((p, i) => (
          <FlexWidget key={i} style={{ flex: Math.max(1, p.e - p.s), height: 'match_parent', backgroundColor: p.now ? C.now : p.off ? (dark ? C.yellow : C.off) : (dark ? '#555555' : '#FFFFFF') }} />
        ))}
      </FlexWidget>,
    );
    children.push(
      <FlexWidget key="sl" style={{ flexDirection: 'row', justifyContent: 'space-between', width: 'match_parent', marginTop: 2 }}>
        {['00', '06', '12', '18', '24'].map((h) => <TextWidget key={h} text={h} style={{ fontSize: 10, color: sub }} />)}
      </FlexWidget>,
    );
  }
  if (m.stamp) children.push(<TextWidget key="st" text={m.stamp} style={{ fontSize: 11, color: sub, marginTop: 6 }} />);
  return (
    <FlexWidget
      clickAction="OPEN_APP"
      style={{ height: 'match_parent', width: 'match_parent', backgroundColor: bg, borderRadius: 22, padding: 14, flexDirection: 'column', justifyContent: 'space-between' }}
    >
      <FlexWidget style={{ flexDirection: 'column', width: 'match_parent' }}>{children}</FlexWidget>
    </FlexWidget>
  );
}

async function readState(fresh) {
  const settings = await load(SETTINGS_KEY);
  let data = null;
  if (fresh) {
    try { data = (await loadSchedule()).data; } catch (e) { /* без мережі — з кешу */ }
  }
  if (!data) data = (await load(CACHE_KEY))?.data || null;
  return { settings, data };
}

// Обробник подій віджета (додали, оновлення за розкладом Android, змінили розмір).
export async function widgetTaskHandler({ widgetInfo, widgetAction, renderWidget }) {
  if (widgetAction === 'WIDGET_DELETED' || widgetAction === 'WIDGET_CLICK') return;
  const { settings, data } = await readState(widgetAction === 'WIDGET_UPDATE');
  renderWidget(widgetTree(widgetInfo.widgetName, widgetModel(settings, data)));
}

// Перемалювати всі віджети на екрані (з застосунку або фонової задачі).
export async function updateWidgets(settings, data) {
  if (Platform.OS !== 'android') return;
  try {
    const { requestWidgetUpdate } = require('react-native-android-widget');
    const state = settings && data ? { settings, data } : await readState(false);
    const m = widgetModel(state.settings, state.data);
    await Promise.all(WIDGETS.map((widgetName) => requestWidgetUpdate({ widgetName, renderWidget: () => widgetTree(widgetName, m) })));
  } catch (e) { /* віджети недоступні (Expo Go або стара версія застосунку) */ }
}

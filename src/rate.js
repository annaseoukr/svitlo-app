// Прохання оцінити застосунок у Google Play: кожен третій запуск (3-й, 6-й, 9-й…),
// доки людина не перейде до оцінки або не скаже, що вже оцінила.
import { Linking, Platform } from 'react-native';

export const PLAY_ID = 'media.dnipro.svitlo';
const EVERY = 3;

// «Запуск» — відкриття застосунку або повернення в нього після 30 хв перерви.
export const LAUNCH_GAP_MS = 30 * 60 * 1000;

export function shouldAskRate(settings) {
  if (Platform.OS !== 'android' || !settings?.onboarded || settings.rated) return false;
  const n = settings.launches || 0;
  return n >= EVERY && n % EVERY === 0 && settings.rateAskedAt !== n;
}

// Нова збірка (1.1.0+): вбудоване вікно оцінки Google — зірки й відгук, не виходячи із застосунку.
// Google сам вирішує, чи показати його (є ліміт на частоту), тому, якщо вікно недоступне, відкриваємо сторінку в Google Play.
let StoreReview = null;
try { StoreReview = require('expo-store-review'); } catch (e) { StoreReview = null; }

// Вбудоване вікно Google (лише 1.1.0+). true — вікно запитано; Google сам вирішує, чи показати (ліміт на частоту).
export async function inAppReviewAvailable() {
  try { return !!(StoreReview && (await StoreReview.isAvailableAsync()) && (await StoreReview.hasAction())); } catch (e) { return false; }
}
export async function tryInAppReview() {
  try {
    if (!(await inAppReviewAvailable())) return false;
    await StoreReview.requestReview();
    return true;
  } catch (e) { return false; }
}

// Кнопки «Залишити відгук» — завжди сторінка в Google Play: так людина точно побачить, де писати.
export async function openPlayReview() {
  try {
    await Linking.openURL(`market://details?id=${PLAY_ID}&showAllReviews=true`);
  } catch (e) {
    try { await Linking.openURL(`https://play.google.com/store/apps/details?id=${PLAY_ID}&showAllReviews=true`); } catch (e2) { /* ігноруємо */ }
  }
}

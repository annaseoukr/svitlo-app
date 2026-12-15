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

export async function openPlayReview() {
  try {
    await Linking.openURL(`market://details?id=${PLAY_ID}&showAllReviews=true`);
  } catch (e) {
    try { await Linking.openURL(`https://play.google.com/store/apps/details?id=${PLAY_ID}&showAllReviews=true`); } catch (e2) { /* ігноруємо */ }
  }
}

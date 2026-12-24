/**
 * Tactile feedback for the whole app.
 *
 * Call `haptic('name')` from anywhere. It is a no-op when the device has no
 * vibration motor (desktop, iOS Safari) or when the player switched haptics
 * off in Options (`br_haptics` in localStorage).
 */

export type HapticName =
  | 'tap' // any button
  | 'select' // choosing a card / chip / colour
  | 'confirm' // primary action (play, chaal, capture)
  | 'success' // a good outcome (correct guess, capture, sweep)
  | 'warning' // clock getting low, risky action
  | 'error' // illegal move / failed request
  | 'turn' // it just became your turn
  | 'deal' // cards dealt
  | 'reveal' // cards / bluff revealed
  | 'chip' // coins moved
  | 'tick' // last-seconds countdown
  | 'win'
  | 'lose';

const PATTERNS: Record<HapticName, number | number[]> = {
  tap: 6,
  select: 9,
  confirm: [12, 28, 20],
  success: [14, 36, 14, 36, 30],
  warning: [28, 45, 28],
  error: [55, 35, 55, 35, 30],
  turn: [20, 60, 20, 60, 36],
  deal: [7, 22, 7, 22, 7, 22, 7],
  reveal: [8, 18, 14, 18, 40],
  chip: [5, 14, 5, 14, 11],
  tick: 4,
  win: [30, 60, 30, 60, 30, 60, 120],
  lose: [90, 70, 40],
};

const KEY = 'br_haptics';
let lastAt = 0;

export function hapticsSupported(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
}

export function hapticsEnabled(): boolean {
  try {
    return localStorage.getItem(KEY) !== 'off';
  } catch {
    return true;
  }
}

export function setHapticsEnabled(on: boolean) {
  try {
    localStorage.setItem(KEY, on ? 'on' : 'off');
  } catch {
    /* storage unavailable: the in-memory default stays on */
  }
  if (on) haptic('confirm');
}

export function haptic(name: HapticName = 'tap') {
  if (!hapticsSupported() || !hapticsEnabled()) return;
  if (document.visibilityState === 'hidden') return;
  const now = performance.now();
  // never stack buzzes: two within 25 ms feel like one rough vibration
  if (name !== 'win' && name !== 'lose' && now - lastAt < 25) return;
  lastAt = now;
  try {
    navigator.vibrate(PATTERNS[name]);
  } catch {
    /* some browsers throw when vibration is blocked by policy */
  }
}

export function stopHaptics() {
  if (hapticsSupported()) navigator.vibrate(0);
}

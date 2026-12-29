// Session hardening rules shared by the service worker and the key host.

// An unlocked session ends after this long even with continuous activity.
export const MAX_SESSION_MS = 12 * 60 * 60 * 1000;

// Unlock attempts: the first few failures are free, then each further
// failure doubles the wait, capped at five minutes.
export const FREE_ATTEMPTS = 3,
  BASE_DELAY_MS = 5000,
  MAX_DELAY_MS = 5 * 60 * 1000;

export function unlockDelay(failures) {
  if (!Number.isSafeInteger(failures) || failures < FREE_ATTEMPTS) return 0;
  const n = Math.min(failures - FREE_ATTEMPTS, 16);
  return Math.min(BASE_DELAY_MS * 2 ** n, MAX_DELAY_MS);
}

export function nextUnlockState(state, ok, now) {
  if (ok) return { failures: 0, blockedUntil: 0 };
  const failures =
    (Number.isSafeInteger(state?.failures) ? state.failures : 0) + 1;
  return { failures, blockedUntil: now + unlockDelay(failures) };
}

export function waitMessage(ms) {
  const s = Math.ceil(ms / 1000);
  return `Too many incorrect passwords. Try again in ${s} second${s === 1 ? "" : "s"}.`;
}

// The effective lock time is whichever comes first: idle or session limit.
export function lockDeadline(idleDeadline, sessionEnd) {
  const d = [idleDeadline, sessionEnd].filter(
    (x) => Number.isFinite(x) && x > 0,
  );
  return d.length ? Math.min(...d) : 0;
}

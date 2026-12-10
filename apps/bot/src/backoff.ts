const MIN_DELAY_MS = 2_000;
const MAX_DELAY_MS = 60_000;

/**
 * Backoff eksponensial 2-60 detik dengan jitter 0.5x-1.5x.
 * `random` dapat diinjeksi agar deterministik pada test.
 */
export function backoffDelay(attempt: number, random: () => number = Math.random): number {
  const safeAttempt = Math.max(0, Math.min(20, attempt));
  const base = Math.min(MAX_DELAY_MS, MIN_DELAY_MS * 2 ** safeAttempt);
  const jitter = 0.5 + random();
  return Math.max(MIN_DELAY_MS, Math.min(MAX_DELAY_MS, Math.round(base * jitter)));
}

export const SOCKET_SILENCE_TIMEOUT_MS = 5 * 60_000;

/**
 * Watchdog senyap socket: proses keluar hanya bila socket yang sedang dibuat
 * belum pernah `open` dan tak ada `connection.update` selama timeout. Socket
 * yang sudah open boleh senyap lama secara sah, jadi tidak pernah dipicu.
 */
export function shouldExitForSocketSilence(args: {
  lastUpdateAt: number;
  opened: boolean;
  now: number;
  timeoutMs?: number;
}): boolean {
  if (args.opened) return false;
  return args.now - args.lastUpdateAt >= (args.timeoutMs ?? SOCKET_SILENCE_TIMEOUT_MS);
}

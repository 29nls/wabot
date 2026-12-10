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

// Reset kredensial pairing basi (r-104): close 405/408 beruntun tanpa open
// saat creds belum registered menandakan ephemeral key tak-terdaftar sudah
// busuk untuk requestPairingCode berikutnya. Sesudah N kali, auth dir
// dihapus agar sesi pairing berikutnya memakai key bersih. Creds terdaftar
// tidak pernah direset lewat jalur ini.
export const STALE_CLOSE_LIMIT = 5;
export const STALE_DISCONNECT_CODES: ReadonlySet<number> = new Set([405, 408]);

export function nextStaleCloseCount(
  current: number,
  args: { statusCode: number | undefined; registered: boolean; pairingActive?: boolean }
): number {
  if (args.registered || args.pairingActive) return 0;
  if (args.statusCode !== undefined && STALE_DISCONNECT_CODES.has(args.statusCode)) {
    return current + 1;
  }
  return current;
}

export function shouldResetStaleCreds(count: number): boolean {
  return count >= STALE_CLOSE_LIMIT;
}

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

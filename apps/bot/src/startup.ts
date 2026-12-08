export type StartupTimer = ReturnType<typeof setInterval>;

/** Bersihkan interval yang dibuat sebelum connect() selesai agar tidak menahan event loop sebagai proses zombie. */
export function clearStartupTimers(
  timers: Iterable<StartupTimer | null | undefined>
): void {
  for (const timer of timers) {
    if (timer) clearInterval(timer);
  }
}

/**
 * Jalur gagal-start: catat pesan aman lalu exit(1) agar supervisor
 * (systemd Restart=always) benar-benar me-restart proses.
 * `exit` diinjeksi di test karena process.exit asli akan membunuh runner.
 */
export function failStartup(
  error: unknown,
  exit: (code: number) => void = (code) => process.exit(code)
): void {
  // Pesan validasi env aman dicetak; nilai rahasia tidak pernah ikut.
  console.error('[bot] gagal start:', error instanceof Error ? error.message : 'unknown');
  exit(1);
}

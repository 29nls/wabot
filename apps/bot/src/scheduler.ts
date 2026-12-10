import type { WASocket } from '@whiskeysockets/baileys';
import { withTimeout } from './pairing';

export const SCHEDULE_SEND_TIMEOUT_MS = 15_000;

export interface SchedulerDeps {
  api: ReturnType<typeof import('./api-client').createBotApiClient>;
  sock: () => WASocket | null;
  log: (msg: string) => void;
  intervalMs?: number;
}

export function startScheduler(deps: SchedulerDeps): () => void {
  const { api, sock, log } = deps;
  const intervalMs = deps.intervalMs ?? 60_000;
  let lastMaintenance = 0;
  let stopped = false;
  let running = false;

  async function tick(): Promise<void> {
    if (stopped || running) return;
    running = true;
    try {
      await runTick();
    } finally {
      running = false;
    }
  }

  async function runTick(): Promise<void> {
    try {
      const data = await api.getSchedules();
      const schedules = data.schedules ?? [];
      for (const s of schedules) {
        const sck = sock();
        if (!sck) continue;
        let sent = false;
        try {
          // Kontrak crash-window (worker): klaim = pinjam selama lease,
          // bukan majukan jadwal final. Mati sesudah klaim sebelum kirim:
          // kemunculan muncul lagi setelah lease. Mati sesudah kirim
          // sebelum report: pesan bisa terkirim ulang setelah lease
          // (at-least-once, bukan at-most-once seperti klaim lama).
          const claim = await api.claimSchedule(s.id);
          if (!claim.claimed) continue;
          // Timeout per kirim (r-182): guard single-flight tick berarti satu
          // sendMessage menggantung memblokir semua tick berikutnya.
          // Timeout dilempar sebagai gagal kirim -> reportExecuted(false).
          await withTimeout(
            sck.sendMessage(s.group_jid, { text: s.message }),
            SCHEDULE_SEND_TIMEOUT_MS,
            'kirim jadwal timeout'
          );
          sent = true;
          await api.reportExecuted(s.id, true);
        } catch (err) {
          if (sent) {
            // Kirim sudah sukses: report true yang gagal hanya dicatat.
            // Jangan report false — worker me-reset next_run_at=now pada
            // ok:false dan pesan yang sama akan terkirim ulang.
            log(
              `scheduler: kirim sukses tapi report gagal id=${s.id}: ${
                err instanceof Error ? err.message : String(err)
              }`
            );
          } else {
            try {
              await api.reportExecuted(s.id, false);
            } catch {
              log(`scheduler: report gagal kirim juga gagal id=${s.id}`);
            }
          }
        }
      }
    } catch {
      /* ignore transient */
    }

    // daily maintenance
    const now = Date.now();
    if (now - lastMaintenance > 24 * 60 * 60 * 1000) {
      lastMaintenance = now;
      try {
        await api.runMaintenance();
      } catch {
        /* ignore */
      }
    }
  }

  const timer = setInterval(() => void tick(), intervalMs);
  // Tick pertama lebih cepat supaya jadwal jatuh tempo langsung terkirim.
  const firstTick = setTimeout(() => void tick(), Math.min(intervalMs, 5_000));

  return () => {
    stopped = true;
    clearInterval(timer);
    clearTimeout(firstTick);
  };
}

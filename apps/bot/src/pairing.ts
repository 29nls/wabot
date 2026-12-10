import { BotApiError } from './api-client';

export interface PairingDeps {
  claim: () => Promise<{ request: { id: string; phone_number: string } | null }>;
  requestPairingCode: (phone: string) => Promise<string>;
  reportCode: (id: string, code: string) => Promise<unknown>;
  /** Status terkini permintaan; dipakai untuk mendeteksi pembatalan dari dashboard. */
  getStatus?: (
    id: string
  ) => Promise<{ request: { id: string; status: string } | null }>;
  /** Dipanggil saat permintaan dibatalkan/kedaluwarsa: tutup socket pairing. */
  cancel?: () => void;
  /** Dipanggil saat loop berakhir karena stop(); dipakai wiring socket agar loop baru bisa dibuat. */
  onStop?: () => void;
  isRegistered: () => boolean;
  log: (message: string) => void;
}

export type PollResult = 'idle' | 'code_sent' | 'skipped';

/** Balap promise dengan batas waktu; penolakan timeout membawa `message`. */
export async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), timeoutMs);
      })
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Satu putaran: klaim satu permintaan dan laporkan kode pairing bila ada. */
export async function pollOnce(deps: PairingDeps): Promise<PollResult> {
  if (deps.isRegistered()) return 'skipped';

  const { request } = await deps.claim();
  if (!request) return 'idle';

  const raw = await deps.requestPairingCode(request.phone_number);
  const code = raw.replace(/[^A-Za-z0-9]/g, '').toUpperCase();

  if (code.length !== 8) {
    deps.log('kode pairing tidak valid; tidak dikirim');
    throw new Error('Kode pairing bukan 8 karakter alfanumerik.');
  }

  await deps.reportCode(request.id, code);
  // Kode tidak pernah dicatat ke log.
  deps.log(`kode pairing terkirim untuk ${request.id}`);
  return 'code_sent';
}

export const MAX_PAIRING_FAILURES_PER_REQUEST = 5;
const MAX_PAIRING_DELAY_MS = 60_000;

/** Loop berkala; kesalahan dicatat tanpa detail sensitif dan tidak menghentikan loop. */
export function startPairingLoop(deps: PairingDeps, intervalMs = 3_000): { stop: () => void } {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let activeId: string | null = null;
  let failures = 0;
  let failedRequestId: string | null = null;

  const tracked: PairingDeps = {
    ...deps,
    claim: async () => {
      const result = await deps.claim();
      const id = result.request?.id ?? null;
      if (id && id !== failedRequestId) {
        failedRequestId = id;
        failures = 0;
      }
      return result;
    },
    reportCode: (id, code) => {
      activeId = id;
      return deps.reportCode(id, code);
    }
  };

  async function checkActive(): Promise<void> {
    if (!activeId) return;
    if (deps.isRegistered()) {
      activeId = null;
      return;
    }
    if (!deps.getStatus) return;

    let request: { id: string; status: string } | null;
    try {
      ({ request } = await deps.getStatus(activeId));
    } catch (error) {
      // 404 permanen: baris pair_requests hilang/bot berubah dan tidak akan
      // pulih sendiri. Pertahankan activeId hanya akan mengunci loop selamanya
      // (tick hanya pollOnce bila !activeId), jadi bersihkan dan tutup socket
      // seperti status akhir. Error transien (5xx/jaringan) tetap dipertahankan.
      if (error instanceof BotApiError && error.status === 404) {
        activeId = null;
        deps.log('permintaan pairing tidak ditemukan (404); socket pairing ditutup');
        deps.cancel?.();
        return;
      }
      deps.log('status pairing tidak dapat dibaca; socket dipertahankan');
      return;
    }
    if (!request) return;
    if (request.status === 'pending' || request.status === 'dispatched' || request.status === 'code_ready') {
      return;
    }

    activeId = null;
    deps.log('permintaan pairing berstatus akhir; socket pairing ditutup');
    deps.cancel?.();
  }

  async function tick(): Promise<void> {
    if (stopped) return;
    let delay = intervalMs;
    try {
      await checkActive();
      if (!activeId && !deps.isRegistered()) {
        if (failures >= MAX_PAIRING_FAILURES_PER_REQUEST) {
          deps.log('batas percobaan pairing tercapai; jeda sebelum mencoba lagi');
          failures = 0;
          delay = MAX_PAIRING_DELAY_MS;
        } else {
          const result = await pollOnce(tracked);
          if (result !== 'skipped') failures = 0;
        }
      }
    } catch {
      failures += 1;
      delay = Math.min(MAX_PAIRING_DELAY_MS, intervalMs * 2 ** (failures - 1));
      deps.log('polling pairing gagal; mencoba lagi');
    }
    if (!stopped) timer = setTimeout(() => void tick(), delay);
  }

  timer = setTimeout(() => void tick(), 0);

  return {
    stop() {
      if (stopped) return;
      stopped = true;
      if (timer) clearTimeout(timer);
      deps.onStop?.();
    }
  };
}

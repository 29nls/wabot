import { describe, expect, it, vi } from 'vitest';
import {
  MAX_PAIRING_FAILURES_PER_REQUEST,
  pollOnce,
  startPairingLoop,
  type PairingDeps
} from './pairing';

function deps(overrides: Partial<PairingDeps> = {}): PairingDeps & { logs: string[] } {
  const logs: string[] = [];
  return {
    claim: async () => ({ request: { id: 'pr_1', phone_number: '628123456789' } }),
    requestPairingCode: async () => 'abcd-efgh',
    reportCode: async () => undefined,
    isRegistered: () => false,
    log: (message) => logs.push(message),
    ...overrides,
    logs
  } as PairingDeps & { logs: string[] };
}

describe('pollOnce', () => {
  it('mengklaim permintaan dan melaporkan kode 8 karakter tanpa mencetaknya', async () => {
    const reported: Array<{ id: string; code: string }> = [];
    const d = deps({
      reportCode: async (id, code) => {
        reported.push({ id, code });
      }
    });

    const result = await pollOnce(d);

    expect(result).toBe('code_sent');
    expect(reported).toEqual([{ id: 'pr_1', code: 'ABCDEFGH' }]);
    expect(d.logs.join(' ')).not.toContain('ABCDEFGH');
    expect(d.logs.join(' ')).toContain('pr_1');
  });

  it('tidak melakukan apa pun saat tidak ada permintaan', async () => {
    const d = deps({ claim: async () => ({ request: null }) });
    expect(await pollOnce(d)).toBe('idle');
  });

  it('melewati klaim saat sesi sudah terdaftar', async () => {
    let claimed = false;
    const d = deps({
      isRegistered: () => true,
      claim: async () => {
        claimed = true;
        return { request: null };
      }
    });

    expect(await pollOnce(d)).toBe('skipped');
    expect(claimed).toBe(false);
  });

  it('menolak kode yang bukan 8 alfanumerik dan tidak melaporkannya', async () => {
    let reported = false;
    const d = deps({
      requestPairingCode: async () => 'pendek',
      reportCode: async () => {
        reported = true;
      }
    });

    await expect(pollOnce(d)).rejects.toThrow(/8 karakter/);
    expect(reported).toBe(false);
  });
});

describe('startPairingLoop', () => {
  async function tickWithStatus(
    getStatus: NonNullable<PairingDeps['getStatus']>
  ): Promise<{ cancelled: number; logs: string[] }> {
    let cancelled = 0;
    const d = deps({
      getStatus,
      cancel: () => {
        cancelled += 1;
      }
    });
    const loop = startPairingLoop(d, 1000);
    await vi.advanceTimersByTimeAsync(0); // tick pertama: klaim + kode terkirim
    await vi.advanceTimersByTimeAsync(1000); // tick kedua: checkActive
    loop.stop();
    return { cancelled, logs: d.logs };
  }

  it('tidak menutup socket saat getStatus gagal atau request tidak ditemukan', async () => {
    vi.useFakeTimers();
    try {
      const failed = await tickWithStatus(async () => {
        throw new Error('network down');
      });
      const missing = await tickWithStatus(async () => ({ request: null }));

      expect(failed.cancelled).toBe(0);
      expect(missing.cancelled).toBe(0);
      expect(failed.logs.join(' ')).toContain('tidak dapat dibaca');
    } finally {
      vi.useRealTimers();
    }
  });

  it('menutup socket hanya untuk status akhir', async () => {
    vi.useFakeTimers();
    try {
      const result = await tickWithStatus(async () => ({
        request: { id: 'pr_1', status: 'expired' }
      }));
      expect(result.cancelled).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('pollOnce gagal: tick berikutnya mengklaim ulang permintaan yang sama sesudah lease (r-159)', async () => {
    vi.useFakeTimers();
    try {
      // Meniru lease worker: klaim pertama dispatched; sampai lease lewat
      // claim berikutnya null; sesudah itu permintaan sama kembali.
      let claims = 0;
      let pairingCalls = 0;
      const reported: Array<{ id: string; code: string }> = [];
      const d = deps({
        claim: async () => {
          claims += 1;
          if (claims === 1) return { request: { id: 'pr_1', phone_number: '628123456789' } };
          if (claims === 2) return { request: null }; // masih dalam lease
          return { request: { id: 'pr_1', phone_number: '628123456789' } };
        },
        requestPairingCode: async () => {
          pairingCalls += 1;
          if (pairingCalls === 1) throw new Error('whatsapp menolak sesaat');
          return 'ABCD-EFGH';
        },
        reportCode: async (id, code) => {
          reported.push({ id, code });
        }
      });
      const loop = startPairingLoop(d, 1000);
      await vi.advanceTimersByTimeAsync(0); // tick 1: klaim, requestPairingCode gagal
      expect(pairingCalls).toBe(1);
      await vi.advanceTimersByTimeAsync(1000); // tick 2: lease aktif -> idle
      expect(pairingCalls).toBe(1);
      await vi.advanceTimersByTimeAsync(1000); // tick 3: klaim ulang request sama -> terkirim
      expect(pairingCalls).toBe(2);
      expect(reported).toEqual([{ id: 'pr_1', code: 'ABCDEFGH' }]);
      loop.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it('backoff eksponensial dan berhenti menembak request yang sama setelah batas kegagalan', async () => {
    vi.useFakeTimers();
    try {
      const callTimes: number[] = [];
      const d = deps({
        requestPairingCode: async () => {
          callTimes.push(Date.now());
          throw new Error('whatsapp menolak');
        }
      });
      const loop = startPairingLoop(d, 1000);
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(1000);
      await vi.advanceTimersByTimeAsync(2000);
      await vi.advanceTimersByTimeAsync(4000);
      await vi.advanceTimersByTimeAsync(8000);
      expect(callTimes).toHaveLength(MAX_PAIRING_FAILURES_PER_REQUEST);
      const gaps = callTimes.slice(1).map((t, i) => t - callTimes[i]!);
      expect(gaps).toEqual([1000, 2000, 4000, 8000]);

      // Delay setelah kegagalan ke-5 = 16s, lalu tick jeda 60s tanpa menembak request.
      await vi.advanceTimersByTimeAsync(16_000);
      await vi.advanceTimersByTimeAsync(59_000);
      expect(callTimes).toHaveLength(MAX_PAIRING_FAILURES_PER_REQUEST);
      await vi.advanceTimersByTimeAsync(1000);
      expect(callTimes).toHaveLength(MAX_PAIRING_FAILURES_PER_REQUEST + 1);
      loop.stop();
    } finally {
      vi.useRealTimers();
    }
  });
});

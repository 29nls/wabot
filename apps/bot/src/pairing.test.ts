import { describe, expect, it, vi } from 'vitest';
import { pollOnce, startPairingLoop, withTimeout, type PairingDeps } from './pairing';
import { createBotApiClient } from './api-client';
import { shouldExitForSocketSilence } from './backoff';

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

  it('menjadwalkan tick berikut walau requestPairingCode tak pernah settle', async () => {
    vi.useFakeTimers();
    try {
      let claims = 0;
      const d = deps({
        claim: async () => {
          claims += 1;
          return { request: { id: 'pr_1', phone_number: '628123456789' } };
        },
        requestPairingCode: () => new Promise<string>(() => undefined)
      });
      const loop = startPairingLoop(d, 1000, 5000);
      await vi.advanceTimersByTimeAsync(0);
      expect(claims).toBe(1);
      await vi.advanceTimersByTimeAsync(5000); // timeout tick pertama
      await vi.advanceTimersByTimeAsync(1000); // tick kedua dari finally
      expect(claims).toBeGreaterThanOrEqual(2);
      loop.stop();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('withTimeout', () => {
  it('meloloskan promise yang settle sebelum batas dan menolak yang lewat batas', async () => {
    await expect(withTimeout(Promise.resolve('ok'), 1000, 'timeout')).resolves.toBe('ok');
    await expect(withTimeout(new Promise<string>(() => undefined), 5, 'timeout')).rejects.toThrow(
      'timeout'
    );
  });
});

describe('api-client timeout', () => {
  it('fetch POST membawa AbortSignal.timeout', async () => {
    let seenSignal: AbortSignal | undefined;
    const fetchImpl = (async (_url: unknown, init?: RequestInit) => {
      seenSignal = init?.signal ?? undefined;
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, data: { request: null } })
      };
    }) as unknown as typeof fetch;
    const client = createBotApiClient({
      baseUrl: 'https://example.invalid',
      apiKey: 'k',
      fetchImpl,
      sleep: async () => undefined
    });
    await client.claimPairRequest();
    expect(seenSignal).toBeInstanceOf(AbortSignal);
  });
});

describe('shouldExitForSocketSilence', () => {
  it('keluar hanya bila belum pernah open dan senyap melewati batas', () => {
    const t0 = 1_000_000;
    expect(shouldExitForSocketSilence({ lastUpdateAt: t0, opened: false, now: t0 + 60_000 })).toBe(false);
    expect(shouldExitForSocketSilence({ lastUpdateAt: t0, opened: false, now: t0 + 5 * 60_000 })).toBe(true);
    expect(shouldExitForSocketSilence({ lastUpdateAt: t0, opened: true, now: t0 + 60 * 60_000 })).toBe(false);
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfigCache } from './config-cache';

describe('ConfigCache', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('fetcher gagal dengan cache segar-basi menyajikan data lama dan melog sekali', async () => {
    let now = 1_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    let failing = false;
    const fetcher = vi.fn(async () => {
      if (failing) throw new Error('worker down');
      return { groups: ['a'] };
    });
    const onFetchError = vi.fn();
    const cache = new ConfigCache(fetcher, 10_000, { staleMaxMs: 300_000, onFetchError });

    await expect(cache.get()).resolves.toEqual({ groups: ['a'] });

    now += 20_000; // melewati TTL 10s, masih di bawah batas basi 300s
    failing = true;
    await expect(cache.get()).resolves.toEqual({ groups: ['a'] });
    await expect(cache.get()).resolves.toEqual({ groups: ['a'] });
    expect(onFetchError).toHaveBeenCalledTimes(1);

    // Fetch sukses mereset episode kegagalan: kegagalan berikutnya melog lagi.
    failing = false;
    await expect(cache.get()).resolves.toEqual({ groups: ['a'] });
    now += 20_000;
    failing = true;
    await expect(cache.get()).resolves.toEqual({ groups: ['a'] });
    expect(onFetchError).toHaveBeenCalledTimes(2);
  });

  it('cache melewati batas basi tetap melempar saat fetcher gagal', async () => {
    let now = 1_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    let failing = false;
    const fetcher = vi.fn(async () => {
      if (failing) throw new Error('worker down');
      return { groups: ['a'] };
    });
    const cache = new ConfigCache(fetcher, 10_000, { staleMaxMs: 300_000 });

    await cache.get();
    now += 300_001;
    failing = true;
    await expect(cache.get()).rejects.toThrow('worker down');
  });

  it('tanpa cache sama sekali kegagalan fetcher tetap melempar', async () => {
    const cache = new ConfigCache(async () => {
      throw new Error('worker down');
    });
    await expect(cache.get()).rejects.toThrow('worker down');
  });
});

import { describe, expect, it } from 'vitest';
import {
  STALE_CLOSE_LIMIT,
  backoffDelay,
  nextStaleCloseCount,
  shouldResetStaleCreds
} from './backoff';

describe('backoffDelay', () => {
  it('selalu berada di antara 2 dan 60 detik', () => {
    for (let attempt = 0; attempt < 12; attempt += 1) {
      expect(backoffDelay(attempt, () => 0)).toBeGreaterThanOrEqual(2_000);
      expect(backoffDelay(attempt, () => 0.999)).toBeLessThanOrEqual(60_000);
    }
  });

  it('tumbuh eksponensial lalu dibatasi 60 detik', () => {
    expect(backoffDelay(6, () => 0)).toBe(30_000);
    expect(backoffDelay(10, () => 0)).toBe(30_000);
    expect(backoffDelay(10, () => 0.999)).toBe(60_000);
  });

  it('jitter memvariasikan hasil untuk attempt yang sama', () => {
    expect(backoffDelay(2, () => 0)).toBeLessThan(backoffDelay(2, () => 0.999));
  });
});

describe('reset kredensial pairing basi (r-104)', () => {
  it('close 405/408 pada creds tak-terdaftar menaikkan counter sampai batas reset', () => {
    let count = 0;
    for (let i = 0; i < STALE_CLOSE_LIMIT - 1; i += 1) {
      count = nextStaleCloseCount(count, { statusCode: 405, registered: false });
      expect(shouldResetStaleCreds(count)).toBe(false);
    }
    count = nextStaleCloseCount(count, { statusCode: 408, registered: false });
    expect(count).toBe(STALE_CLOSE_LIMIT);
    expect(shouldResetStaleCreds(count)).toBe(true);
  });

  it('creds terdaftar tidak pernah menumpuk dan selalu ter-reset ke nol', () => {
    let count = 0;
    for (let i = 0; i < STALE_CLOSE_LIMIT + 2; i += 1) {
      count = nextStaleCloseCount(count, { statusCode: 405, registered: true });
    }
    expect(count).toBe(0);
    expect(shouldResetStaleCreds(count)).toBe(false);
  });

  it('kode close lain tidak menaikkan counter', () => {
    expect(nextStaleCloseCount(3, { statusCode: 500, registered: false })).toBe(3);
    expect(nextStaleCloseCount(3, { statusCode: undefined, registered: false })).toBe(3);
  });

  it('pairing aktif tidak pernah menaikkan counter atau memicu reset auth', () => {
    let count = 0;
    for (let i = 0; i < STALE_CLOSE_LIMIT + 2; i += 1) {
      count = nextStaleCloseCount(count, {
        statusCode: 405,
        registered: false,
        pairingActive: true
      });
    }
    expect(count).toBe(0);
    expect(shouldResetStaleCreds(count)).toBe(false);
  });
});

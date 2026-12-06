import { describe, expect, it } from 'vitest';
import { kickSucceeded } from './moderation';

describe('kickSucceeded', () => {
  it('menerima status 200 sebagai kick berhasil', () => {
    expect(kickSucceeded([{ status: '200' }])).toBe(true);
  });

  it('menolak status error seperti bot bukan admin', () => {
    expect(kickSucceeded([{ status: '403' }])).toBe(false);
  });

  it('menolak hasil kosong atau panggilan yang melempar', () => {
    expect(kickSucceeded([])).toBe(false);
    expect(kickSucceeded(null)).toBe(false);
    expect(kickSucceeded(undefined)).toBe(false);
  });

  it('menolak bila salah satu peserta gagal', () => {
    expect(kickSucceeded([{ status: '200' }, { status: '401' }])).toBe(false);
  });
});

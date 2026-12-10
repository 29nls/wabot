import { describe, expect, it, vi } from 'vitest';
import { debouncedSyncGroups, syncGroupsOnce } from './group-sync';

describe('debouncedSyncGroups', () => {
  it('menjadwalkan ulang (bukan menumpuk) saat dipanggil beruntun', () => {
    vi.useFakeTimers();
    try {
      const run = vi.fn();
      const d = debouncedSyncGroups(run, 1_000);
      d.schedule();
      vi.advanceTimersByTime(500);
      d.schedule();
      vi.advanceTimersByTime(500);
      expect(run).not.toHaveBeenCalled();
      vi.advanceTimersByTime(500);
      expect(run).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('cancel membatalkan run yang dijadwalkan', () => {
    vi.useFakeTimers();
    try {
      const run = vi.fn();
      const d = debouncedSyncGroups(run, 1_000);
      d.schedule();
      d.cancel();
      vi.advanceTimersByTime(2_000);
      expect(run).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('syncGroupsOnce', () => {
  it('meneruskan daftar grup apa adanya ke syncFn', async () => {
    const syncFn = vi.fn(async () => undefined);
    await syncGroupsOnce(syncFn, [{ jid: 'g@g.us', name: 'Grup', member_count: 3 }]);
    expect(syncFn).toHaveBeenCalledWith([{ jid: 'g@g.us', name: 'Grup', member_count: 3 }], true);
  });
});

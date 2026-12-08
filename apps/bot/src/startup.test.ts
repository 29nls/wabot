import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearStartupTimers, failStartup } from './startup';

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('clearStartupTimers', () => {
  it('membersihkan semua timer non-null dan melewati null/undefined', () => {
    const spy = vi.spyOn(globalThis, 'clearInterval');
    const a = setInterval(() => undefined, 60_000);
    const b = setInterval(() => undefined, 60_000);
    clearStartupTimers([a, null, undefined, b]);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(spy).toHaveBeenCalledWith(a);
    expect(spy).toHaveBeenCalledWith(b);
  });

  it('timer yang dibersihkan tidak lagi menembak callback', () => {
    vi.useFakeTimers();
    const callback = vi.fn();
    const timer = setInterval(callback, 1_000);
    clearStartupTimers([timer]);
    vi.advanceTimersByTime(5_000);
    expect(callback).not.toHaveBeenCalled();
  });
});

describe('failStartup', () => {
  it('mencatat pesan error lalu exit(1) agar supervisor me-restart proses', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const exit = vi.fn();
    failStartup(new Error('auth rusak'), exit);
    expect(log).toHaveBeenCalledWith('[bot] gagal start:', 'auth rusak');
    expect(exit).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(1);
  });

  it('error non-Error tidak dibocorkan nilainya ke log', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const exit = vi.fn();
    failStartup('nilai rahasia', exit);
    expect(log).toHaveBeenCalledWith('[bot] gagal start:', 'unknown');
    expect(exit).toHaveBeenCalledWith(1);
  });
});

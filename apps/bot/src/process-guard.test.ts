import { describe, expect, it, vi } from 'vitest';
import { installProcessGuards, runGuarded, safeErrorName } from './process-guard';

describe('runGuarded', () => {
  it('handler yang melempar ditelan dan dicatat, tidak mereject', async () => {
    const log = vi.fn();
    await expect(
      runGuarded(
        'handleMessage',
        async () => {
          throw new Error('socket putus');
        },
        log
      )
    ).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledWith('handleMessage gagal: Error');
  });

  it('mengembalikan nilai handler sukses apa adanya', async () => {
    const log = vi.fn();
    await expect(runGuarded('handleMessage', async () => 42, log)).resolves.toBe(42);
    expect(log).not.toHaveBeenCalled();
  });

  it('rejection bukan Error tetap ditelan', async () => {
    const log = vi.fn();
    await expect(
      runGuarded('handleMessage', () => Promise.reject('gagal mentah'), log)
    ).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledWith('handleMessage gagal: string');
  });
});

describe('installProcessGuards', () => {
  it('mendaftarkan listener unhandledRejection dan uncaughtException yang mencatat nama error', () => {
    const listeners = new Map<string, Array<(reason: unknown) => void>>();
    const target = {
      on(event: string, listener: (reason: unknown) => void) {
        const list = listeners.get(event) ?? [];
        list.push(listener);
        listeners.set(event, list);
      }
    };
    const log = vi.fn();
    installProcessGuards(target, log);

    listeners.get('unhandledRejection')![0](new TypeError('timing'));
    listeners.get('uncaughtException')![0]('boom');

    expect(log).toHaveBeenCalledWith('unhandledRejection ditelan: TypeError');
    expect(log).toHaveBeenCalledWith('uncaughtException ditelan: string');
  });
});

describe('safeErrorName', () => {
  it('tidak membocorkan pesan error', () => {
    expect(safeErrorName(new Error('token=s3cr3t'))).toBe('Error');
    expect(safeErrorName(null)).toBe('object');
    expect(safeErrorName(undefined)).toBe('undefined');
  });
});

import { describe, expect, it } from 'vitest';
import { StatsCounter } from './stats-counter';

describe('StatsCounter', () => {
  it('mengembalikan null saat belum ada aktivitas', () => {
    expect(new StatsCounter().drain()).toBeNull();
  });

  it('mengumpulkan lalu mereset saat drain', () => {
    const counter = new StatsCounter();
    counter.message();
    counter.message();
    counter.command();

    expect(counter.drain()).toEqual({ messages_in: 2, commands_used: 1 });
    expect(counter.drain()).toBeNull();
  });

  it('restore mengembalikan delta yang gagal terkirim', () => {
    const counter = new StatsCounter();
    counter.message();
    const delta = counter.drain();
    counter.restore(delta!);
    counter.command();

    expect(counter.drain()).toEqual({ messages_in: 1, commands_used: 1 });
  });
});

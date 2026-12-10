import { describe, expect, it } from 'vitest';
import { PerGroupMessageQueue } from './message-queue';

// r-163: pesan satu grup diproses urut datang; grup lain tetap konkuren.
describe('PerGroupMessageQueue (r-163)', () => {
  it('.tebak lalu .jawab dari grup sama diproses urut, bukan balapan', async () => {
    const queue = new PerGroupMessageQueue();
    const order: string[] = [];
    let releaseTebak: (() => void) | null = null;
    const tebakGate = new Promise<void>((resolve) => {
      releaseTebak = resolve;
    });

    const tebak = queue.enqueue('grup1@g.us', async () => {
      await tebakGate; // .tebak masih berjalan (belum selesai startGame)
      order.push('tebak-selesai');
    });
    const jawab = queue.enqueue('grup1@g.us', async () => {
      order.push('jawab-mulai');
    });

    // Beri kesempatan microtask: jawab tidak boleh mulai sebelum tebak selesai.
    await Promise.resolve();
    await Promise.resolve();
    expect(order).toEqual([]);

    releaseTebak!();
    await Promise.all([tebak, jawab]);
    expect(order).toEqual(['tebak-selesai', 'jawab-mulai']);
    expect(queue.size).toBe(0);
  });

  it('grup lain tetap konkuren selagi satu grup tertahan', async () => {
    const queue = new PerGroupMessageQueue();
    const order: string[] = [];
    let release: (() => void) | null = null;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    const slow = queue.enqueue('grup-lambat@g.us', async () => {
      await gate;
      order.push('lambat-selesai');
    });
    const fast = queue.enqueue('grup-cepat@g.us', async () => {
      order.push('cepat-selesai');
    });

    await fast; // tidak menunggu grup lambat
    expect(order).toEqual(['cepat-selesai']);

    release!();
    await slow;
    expect(order).toEqual(['cepat-selesai', 'lambat-selesai']);
  });

  it('task tetap jalan walau pendahulunya gagal, dan antrean dibersihkan', async () => {
    const queue = new PerGroupMessageQueue();
    const order: string[] = [];

    await queue
      .enqueue('g@g.us', async () => {
        order.push('pertama-gagal');
        throw new Error('boom');
      })
      .catch(() => undefined);
    await queue.enqueue('g@g.us', async () => {
      order.push('kedua-jalan');
    });

    expect(order).toEqual(['pertama-gagal', 'kedua-jalan']);
    expect(queue.size).toBe(0);
  });
});

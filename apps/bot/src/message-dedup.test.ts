import { describe, expect, it } from 'vitest';
import { MESSAGE_DEDUP_TTL_MS, MessageDedup, messageDedupKey } from './message-dedup';

describe('messageDedupKey', () => {
  it('membangun kunci remoteJid|participant|id dan null bila tak lengkap', () => {
    expect(
      messageDedupKey({ remoteJid: 'g@g.us', participant: '628111@s.whatsapp.net', id: 'm1' })
    ).toBe('g@g.us|628111@s.whatsapp.net|m1');
    expect(messageDedupKey({ remoteJid: 'g@g.us', id: 'm1' })).toBe('g@g.us||m1');
    expect(messageDedupKey({ id: 'm1' })).toBeNull();
    expect(messageDedupKey({ remoteJid: 'g@g.us' })).toBeNull();
  });
});

describe('MessageDedup', () => {
  it('pesan sama dua kali: pertama baru, kedua duplikat', () => {
    const dedup = new MessageDedup(1_000, 100);
    const key = 'g@g.us|628111@s.whatsapp.net|m1';
    expect(dedup.checkAndAdd(key, 0)).toBe(true);
    expect(dedup.checkAndAdd(key, 100)).toBe(false);
    expect(dedup.checkAndAdd('g@g.us|628111@s.whatsapp.net|m2', 100)).toBe(true);
  });

  it('kunci kedaluwarsa setelah TTL dan bisa dipakai lagi', () => {
    const dedup = new MessageDedup(1_000, 100);
    const key = 'g@g.us|a@s.whatsapp.net|m1';
    expect(dedup.checkAndAdd(key, 0)).toBe(true);
    expect(dedup.checkAndAdd(key, MESSAGE_DEDUP_TTL_MS + 1_001)).toBe(true);
  });

  it('eviksi membatasi ukuran: entri kedaluwarsa dibuang lebih dulu', () => {
    const dedup = new MessageDedup(100, 2);
    dedup.checkAndAdd('k1', 0);
    dedup.checkAndAdd('k2', 0);
    dedup.checkAndAdd('k3', 150);
    expect(dedup.size()).toBeLessThanOrEqual(2);
  });
});

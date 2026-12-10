import { describe, expect, it } from 'vitest';
import { XpBuffer } from './xp-buffer';
import { splitXpUpdate, MAX_XP_DELTA_PER_ENTRY } from './xp-wire';

describe('splitXpUpdate', () => {
  it('precah delta 1005 (201 pesan x 5) menjadi entri <=1000 dengan total pesan utuh', () => {
    const parts = splitXpUpdate({
      groupJid: 'g@g.us',
      userJid: '628111@s.whatsapp.net',
      pushName: 'Uji',
      delta: 201 * 5,
      messages: 201
    });
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((part) => part.delta <= MAX_XP_DELTA_PER_ENTRY)).toBe(true);
    expect(parts.reduce((sum, part) => sum + part.delta, 0)).toBe(201 * 5);
    expect(parts.reduce((sum, part) => sum + part.messages, 0)).toBe(201);
  });

  it('entri kecil tidak dipecah dan messages default 1', () => {
    const parts = splitXpUpdate({
      groupJid: 'g@g.us',
      userJid: '628111@s.whatsapp.net',
      delta: 25
    });
    expect(parts).toHaveLength(1);
    expect(parts[0]).toMatchObject({ delta: 25, messages: 1 });
  });
});

describe('XpBuffer messages', () => {
  it('mengagregasikan jumlah pesan nyata per anggota', () => {
    const buffer = new XpBuffer(50, 60_000);
    for (let i = 0; i < 201; i += 1) {
      buffer.record({ groupJid: 'g@g.us', userJid: '628111@s.whatsapp.net', delta: 5 });
    }
    buffer.record({ groupJid: 'g@g.us', userJid: '628222@s.whatsapp.net', delta: 5 });
    const drained = buffer.drain();
    const active = drained.find((entry) => entry.userJid === '628111@s.whatsapp.net');
    const other = drained.find((entry) => entry.userJid === '628222@s.whatsapp.net');
    expect(active?.delta).toBe(1005);
    expect(active?.messages).toBe(201);
    expect(other?.messages).toBe(1);
  });
});

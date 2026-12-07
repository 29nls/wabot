import { describe, expect, it } from 'vitest';
import { resolveKickTarget, type GroupMetadata } from './admin';

const sender = '628111@s.whatsapp.net';
const bot = '628999@s.whatsapp.net';
const target = '628222@s.whatsapp.net';
const owner = '628333@s.whatsapp.net';
const lidMember = '123456789012345@lid';

const metadata: GroupMetadata = {
  owner,
  participants: [
    { id: sender, admin: 'admin' },
    { id: target },
    { id: owner },
    { id: bot, admin: 'admin' },
    { id: lidMember }
  ]
};

function resolve(partial: Partial<Parameters<typeof resolveKickTarget>[0]>) {
  return resolveKickTarget({ metadata, senderJid: sender, botJid: bot, ...partial });
}

describe('resolveKickTarget', () => {
  it('menerima target dari mentionedJid yang merupakan anggota', () => {
    expect(resolve({ mentionedJid: [target] })).toEqual({ target, rejection: null });
  });

  it('menerima target dari pesan yang dibalas (quoted participant)', () => {
    expect(resolve({ quotedParticipant: target })).toEqual({ target, rejection: null });
  });

  it('menormalisasi sufiks device pada JID target', () => {
    expect(resolve({ mentionedJid: ['628222:5@s.whatsapp.net'] })).toEqual({
      target,
      rejection: null
    });
  });

  it('menerima token nomor PN yang terverifikasi anggota', () => {
    expect(resolve({ argTokens: ['@628222'] })).toEqual({ target, rejection: null });
  });

  it('menolak mention yang bukan anggota grup', () => {
    expect(resolve({ mentionedJid: ['628777@s.whatsapp.net'] })).toEqual({
      target: null,
      rejection: 'not_member'
    });
  });

  it('menolak target = pengirim sendiri', () => {
    expect(resolve({ quotedParticipant: sender })).toEqual({
      target: null,
      rejection: 'self'
    });
  });

  it('menolak target = bot sendiri', () => {
    expect(resolve({ mentionedJid: [bot] })).toEqual({ target: null, rejection: 'bot' });
  });

  it('menolak target = pembuat grup (owner)', () => {
    expect(resolve({ mentionedJid: [owner] })).toEqual({
      target: null,
      rejection: 'owner'
    });
  });

  it('tidak membangun JID PN dari angka LID', () => {
    expect(resolve({ argTokens: ['123456789012345'] })).toEqual({
      target: null,
      rejection: 'invalid'
    });
  });

  it('menolak token LID eksplisit', () => {
    expect(resolve({ argTokens: [lidMember] })).toEqual({
      target: null,
      rejection: 'invalid'
    });
  });

  it('tanpa kandidat menghasilkan missing', () => {
    expect(resolve({})).toEqual({ target: null, rejection: 'missing' });
  });
});

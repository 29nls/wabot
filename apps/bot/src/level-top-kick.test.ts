import { describe, expect, it, vi } from 'vitest';
import { formatLevelText, formatTopText, kickCommand, resolveKickTarget } from './level-top-kick';

const JID = 'g@g.us';
const ADMIN = '628111@s.whatsapp.net';
const TARGET = '628999@s.whatsapp.net';
const BOT = '628000@s.whatsapp.net';

function fakeSock(options: {
  metadata?: unknown;
  participantResult?: unknown;
  botId?: string;
} = {}) {
  const sendMessage = vi.fn(async () => undefined);
  const groupParticipantsUpdate = vi.fn(async () => options.participantResult ?? [{ status: '200' }]);
  const groupMetadata = vi.fn(async () => options.metadata);
  const sock = {
    sendMessage,
    groupParticipantsUpdate,
    groupMetadata,
    user: { id: options.botId ?? BOT }
  };
  return { sock, sendMessage, groupParticipantsUpdate };
}

const ADMIN_META = {
  participants: [
    { id: ADMIN, admin: 'admin' },
    { id: BOT, admin: 'admin' },
    { id: TARGET, admin: null }
  ]
};

describe('formatLevelText / formatTopText', () => {
  it('member null dan kosong', () => {
    expect(formatLevelText(null)).toBe('Belum ada data level.');
    expect(formatTopText([])).toBe('Belum ada data.');
  });

  it('format level dan top', () => {
    expect(formatLevelText({ xp: 250, level: 2, message_count: 40 })).toBe('Level 2 • XP 250 • 40 pesan');
    const top = formatTopText([
      { push_name: 'Uji', user_jid: 'a@s.whatsapp.net', xp: 250, level: 2 },
      { push_name: null, user_jid: '628222@s.whatsapp.net', xp: 100, level: 1 }
    ]);
    expect(top).toContain('1. Uji — Lv2 (250 XP)');
    expect(top).toContain('2. 628222 — Lv1 (100 XP)');
  });
});

describe('resolveKickTarget', () => {
  it('quoted participant menang atas argumen', () => {
    expect(resolveKickTarget(['@6281'], TARGET)).toBe(TARGET);
  });

  it('token @nomor dan JID di argumen', () => {
    expect(resolveKickTarget(['halo', '@62812345'])).toBe('62812345@s.whatsapp.net');
    expect(resolveKickTarget(['62812345@s.whatsapp.net'])).toBe('62812345@s.whatsapp.net');
    expect(resolveKickTarget(['halo'])).toBeNull();
  });
});

describe('kickCommand', () => {
  it('admin manusia + bot admin: kicked dan audit kick', async () => {
    const { sock, sendMessage, groupParticipantsUpdate } = fakeSock({ metadata: ADMIN_META });
    const sendAudit = vi.fn(async () => undefined);
    const result = await kickCommand({ sock: sock as never, jid: JID, sender: ADMIN, target: TARGET, sendAudit });
    expect(result).toBe('kicked');
    expect(groupParticipantsUpdate).toHaveBeenCalledWith(JID, [TARGET], 'remove');
    expect(sendMessage).toHaveBeenCalledWith(JID, { text: 'Dikeluarkan: 628999' });
    expect(sendAudit).toHaveBeenCalledWith([
      expect.objectContaining({ action: 'kick', target_jid: TARGET })
    ]);
  });

  it('bukan admin: not_admin tanpa update', async () => {
    const { sock, groupParticipantsUpdate } = fakeSock({ metadata: ADMIN_META });
    const sendAudit = vi.fn(async () => undefined);
    const result = await kickCommand({ sock: sock as never, jid: JID, sender: TARGET, target: ADMIN, sendAudit });
    expect(result).toBe('not_admin');
    expect(groupParticipantsUpdate).not.toHaveBeenCalled();
  });

  it('bot bukan admin: bot_not_admin tanpa update', async () => {
    const meta = { participants: [{ id: ADMIN, admin: 'admin' }, { id: BOT, admin: null }] };
    const { sock, groupParticipantsUpdate } = fakeSock({ metadata: meta });
    const sendAudit = vi.fn(async () => undefined);
    const result = await kickCommand({ sock: sock as never, jid: JID, sender: ADMIN, target: TARGET, sendAudit });
    expect(result).toBe('bot_not_admin');
    expect(groupParticipantsUpdate).not.toHaveBeenCalled();
  });

  it('status update bukan 200: failed dan audit kick_failed', async () => {
    const { sock } = fakeSock({
      metadata: ADMIN_META,
      participantResult: [{ status: '403' }]
    });
    const sendAudit = vi.fn(async () => undefined);
    const result = await kickCommand({ sock: sock as never, jid: JID, sender: ADMIN, target: TARGET, sendAudit });
    expect(result).toBe('failed');
    expect(sendAudit).toHaveBeenCalledWith([
      expect.objectContaining({ action: 'kick_failed', target_jid: TARGET })
    ]);
  });
});

import { describe, expect, it, vi } from 'vitest';
import type { WASocket } from '@whiskeysockets/baileys';
import { handleParticipants, type ParticipantGroup } from './participants';

function fakeSock(): { sock: WASocket; sendMessage: ReturnType<typeof vi.fn> } {
  const sendMessage = vi.fn(async () => undefined);
  return { sock: { sendMessage } as unknown as WASocket, sendMessage };
}

function makeGroup(overrides: Partial<ParticipantGroup['settings']> = {}): ParticipantGroup {
  return {
    name: 'Grup A',
    member_count: 5,
    settings: {
      welcome_enabled: 1,
      welcome_template: 'Halo {mention}, selamat datang di *{group}*!',
      goodbye_enabled: 1,
      goodbye_template: '{name} keluar dari grup.',
      ...overrides
    }
  };
}

const member = { id: '628111@s.whatsapp.net' };

describe('handleParticipants', () => {
  it('mengirim welcome dengan mention saat anggota baru masuk', async () => {
    const { sock, sendMessage } = fakeSock();
    await handleParticipants(sock, { id: 'g1@g.us', participants: [member], action: 'add' }, makeGroup());
    expect(sendMessage).toHaveBeenCalledWith('g1@g.us', {
      text: 'Halo @628111, selamat datang di *Grup A*!',
      mentions: ['628111@s.whatsapp.net']
    });
  });

  it('tidak mengirim welcome saat welcome_enabled=0', async () => {
    const { sock, sendMessage } = fakeSock();
    await handleParticipants(
      sock,
      { id: 'g1@g.us', participants: [member], action: 'add' },
      makeGroup({ welcome_enabled: 0 })
    );
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('mengirim goodbye saat anggota keluar', async () => {
    const { sock, sendMessage } = fakeSock();
    await handleParticipants(
      sock,
      { id: 'g1@g.us', participants: [member], action: 'remove' },
      makeGroup()
    );
    expect(sendMessage).toHaveBeenCalledWith('g1@g.us', { text: '628111 keluar dari grup.' });
  });

  it('tidak mengirim goodbye saat goodbye_enabled=0', async () => {
    const { sock, sendMessage } = fakeSock();
    await handleParticipants(
      sock,
      { id: 'g1@g.us', participants: [member], action: 'remove' },
      makeGroup({ goodbye_enabled: 0 })
    );
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('tidak mengirim apa pun saat template kosong', async () => {
    const { sock, sendMessage } = fakeSock();
    await handleParticipants(
      sock,
      { id: 'g1@g.us', participants: [member], action: 'remove' },
      makeGroup({ goodbye_template: '   ' })
    );
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('mengabaikan aksi selain add/remove', async () => {
    const { sock, sendMessage } = fakeSock();
    await handleParticipants(
      sock,
      { id: 'g1@g.us', participants: [member], action: 'promote' },
      makeGroup()
    );
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('tidak mengirim apa pun saat grup tidak dikenal', async () => {
    const { sock, sendMessage } = fakeSock();
    await handleParticipants(sock, { id: 'g2@g.us', participants: [member], action: 'remove' }, undefined);
    expect(sendMessage).not.toHaveBeenCalled();
  });
});

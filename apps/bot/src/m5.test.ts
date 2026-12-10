import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WASocket } from '@whiskeysockets/baileys';
import { parsePollArgs, sendPoll } from './poll';
import { answerGame, cancelAllGameSessions, getActiveWord, hasActiveGame, startGame } from './games';
import { startScheduler } from './scheduler';
import { sendSticker } from './sticker';
import { antiLinkDecision } from './moderation';
import { enforceAntiLink, type AntiLinkSock } from './moderation-action';
import sharp from 'sharp';

function fakeSock(): { sock: WASocket; sendMessage: ReturnType<typeof vi.fn> } {
  const sendMessage = vi.fn(async () => undefined);
  return { sock: { sendMessage } as unknown as WASocket, sendMessage };
}

describe('parsePollArgs', () => {
  it('menerima pertanyaan dan dua opsi', () => {
    expect(parsePollArgs('"Pilih?" "A" "B"')).toEqual({ question: 'Pilih?', options: ['A', 'B'] });
  });

  it('menolak kurang dari dua opsi', () => {
    expect(parsePollArgs('"Pilih?" "A"')).toBeNull();
  });

  it('menolak opsi kosong', () => {
    expect(parsePollArgs('"Pilih?" "A" ""')).toBeNull();
  });

  it('menolak lebih dari 12 opsi', () => {
    const args = ['"Pilih?"', ...Array.from({ length: 13 }, (_, i) => `"O${i}"`)].join(' ');
    expect(parsePollArgs(args)).toBeNull();
  });
});

describe('sendPoll', () => {
  it('mengirim poll saat argumen valid', async () => {
    const { sock, sendMessage } = fakeSock();
    await expect(sendPoll(sock, 'g@g.us', '"Pilih?" "A" "B"')).resolves.toBe(true);
    expect(sendMessage).toHaveBeenCalledOnce();
  });

  it('tidak mengirim apa pun saat argumen invalid', async () => {
    const { sock, sendMessage } = fakeSock();
    await expect(sendPoll(sock, 'g@g.us', 'ngawur')).resolves.toBe(false);
    expect(sendMessage).not.toHaveBeenCalled();
  });
});

describe('games', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('ronde baru mengembalikan kata dan isNew', () => {
    const result = startGame('game1@g.us', 'u@s.whatsapp.net', () => undefined);
    expect(result.isNew).toBe(true);
    expect(result.word.length).toBeGreaterThan(0);
    expect(getActiveWord('game1@g.us')).toBe(result.word);
    answerGame('game1@g.us', result.word, 'u@s.whatsapp.net');
  });

  it('ronde ganda tidak membuat sesi baru', () => {
    const first = startGame('game2@g.us', 'u@s.whatsapp.net', () => undefined);
    const second = startGame('game2@g.us', 'u@s.whatsapp.net', () => undefined);
    expect(second.isNew).toBe(false);
    expect(second.word).toBe(first.word);
    answerGame('game2@g.us', first.word, 'u@s.whatsapp.net');
  });

  it('jawaban salah lalu benar', () => {
    const { word } = startGame('game3@g.us', 'u@s.whatsapp.net', () => undefined);
    expect(answerGame('game3@g.us', 'salah-pasti', 'u@s.whatsapp.net')).toBe('wrong');
    expect(answerGame('game3@g.us', word.toUpperCase(), 'u@s.whatsapp.net')).toBe('correct');
    expect(answerGame('game3@g.us', word, 'u@s.whatsapp.net')).toBe('none');
  });

  it('anggota lain tidak bisa menjawab untuk peraih XP', () => {
    const { word } = startGame('game5@g.us', 'a@s.whatsapp.net', () => undefined);
    expect(answerGame('game5@g.us', word, 'b@s.whatsapp.net')).toBe('wrong');
    expect(answerGame('game5@g.us', word, 'a@s.whatsapp.net')).toBe('correct');
  });

  it('cancelAllGameSessions (reconnect) membatalkan ronde tanpa onExpire', async () => {
    const onExpire = vi.fn();
    startGame('game-reconnect@g.us', 'u@s.whatsapp.net', onExpire, 1000);
    expect(hasActiveGame('game-reconnect@g.us')).toBe(true);
    cancelAllGameSessions();
    expect(hasActiveGame('game-reconnect@g.us')).toBe(false);
    await vi.advanceTimersByTimeAsync(2000);
    expect(onExpire).not.toHaveBeenCalled();
    expect(answerGame('game-reconnect@g.us', 'apa', 'u@s.whatsapp.net')).toBe('none');
  });

  it('participant kosong konsisten: pembuka unknown hanya bisa dijawab unknown', () => {
    const { word } = startGame('game-unknown@g.us', 'unknown', () => undefined);
    expect(answerGame('game-unknown@g.us', word, '')).toBe('wrong');
    expect(answerGame('game-unknown@g.us', word, 'unknown')).toBe('correct');
  });

  it('ronde kedaluwarsa memicu timer dan menjadi none', async () => {
    const onExpire = vi.fn();
    startGame('game4@g.us', 'u@s.whatsapp.net', onExpire, 1000);
    await vi.advanceTimersByTimeAsync(1001);
    expect(onExpire).toHaveBeenCalledOnce();
    expect(getActiveWord('game4@g.us')).toBeNull();
    expect(answerGame('game4@g.us', 'apa', 'u@s.whatsapp.net')).toBe('none');
  });
});

describe('scheduler', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('mengirim jadwal jatuh tempo lalu melapor', async () => {
    const { sock, sendMessage } = fakeSock();
    const api = {
      getSchedules: vi.fn(async () => ({
        schedules: [{ id: 'sm_1', group_jid: 'g@g.us', message: 'halo', repeat_sec: 0 }]
      })),
      claimSchedule: vi.fn(async () => ({ claimed: true })),
      reportExecuted: vi.fn(async () => ({})),
      runMaintenance: vi.fn(async () => ({}))
    };
    const stop = startScheduler({
      api: api as never,
      sock: () => sock,
      log: () => undefined,
      intervalMs: 1000
    });

    await vi.advanceTimersByTimeAsync(5000);

    expect(sendMessage).toHaveBeenCalledWith('g@g.us', { text: 'halo' });
    expect(api.reportExecuted).toHaveBeenCalledWith('sm_1', true);
    expect(api.runMaintenance).toHaveBeenCalledOnce();
    stop();
  });

  it('kirim menggantung timeout 15 dtk lalu report false, tick berikut jalan (r-182)', async () => {
    const api = {
      getSchedules: vi.fn(async () => ({
        schedules: [{ id: 'sm_hang', group_jid: 'g@g.us', message: 'halo', repeat_sec: 0 }]
      })),
      claimSchedule: vi.fn(async () => ({ claimed: true })),
      reportExecuted: vi.fn(async () => ({})),
      runMaintenance: vi.fn(async () => ({}))
    };
    const hangingSock = {
      sendMessage: vi.fn(() => new Promise<never>(() => undefined)),
      ev: { on: () => undefined },
      user: { id: '6281@s.whatsapp.net' }
    };
    const stop = startScheduler({
      api: api as never,
      sock: () => hangingSock as never,
      log: () => undefined,
      intervalMs: 1000
    });

    // Tick pertama menggantung di sendMessage sampai withTimeout 15 dtk.
    await vi.advanceTimersByTimeAsync(14_000);
    expect(api.reportExecuted).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(api.reportExecuted).toHaveBeenCalledWith('sm_hang', false);

    // Single-flight tidak lagi terblokir: tick berikutnya mencoba kirim lagi.
    await vi.advanceTimersByTimeAsync(20_000);
    expect(hangingSock.sendMessage.mock.calls.length).toBeGreaterThanOrEqual(2);
    stop();
  });

  it('melewati tick yang tumpang tindih (single-flight)', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const api = {
      getSchedules: vi.fn(async () => {
        await gate;
        return { schedules: [{ id: 'sm_3', group_jid: 'g@g.us', message: 'halo', repeat_sec: 0 }] };
      }),
      claimSchedule: vi.fn(async () => ({ claimed: true })),
      reportExecuted: vi.fn(async () => ({})),
      runMaintenance: vi.fn(async () => ({}))
    };
    const { sock, sendMessage } = fakeSock();
    const stop = startScheduler({
      api: api as never,
      sock: () => sock,
      log: () => undefined,
      intervalMs: 1000
    });

    // Tick pertama menggantung di getSchedules; tick kedua/ketiga harus dilewati.
    await vi.advanceTimersByTimeAsync(3000);
    expect(api.getSchedules).toHaveBeenCalledTimes(1);

    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(api.claimSchedule).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledTimes(1);
    stop();
  });

  it('melewati pengiriman saat socket belum ada', async () => {
    const api = {
      getSchedules: vi.fn(async () => ({
        schedules: [{ id: 'sm_2', group_jid: 'g@g.us', message: 'halo', repeat_sec: 0 }]
      })),
      claimSchedule: vi.fn(async () => ({ claimed: true })),
      reportExecuted: vi.fn(async () => ({})),
      runMaintenance: vi.fn(async () => ({}))
    };
    const stop = startScheduler({
      api: api as never,
      sock: () => null,
      log: () => undefined,
      intervalMs: 1000
    });

    await vi.advanceTimersByTimeAsync(5000);

    expect(api.reportExecuted).not.toHaveBeenCalled();
    const callsBeforeStop = api.getSchedules.mock.calls.length;
    stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(api.getSchedules.mock.calls.length).toBe(callsBeforeStop);
  });

  it('tidak mengirim report false saat report sukses gagal setelah kirim berhasil', async () => {
    const { sock, sendMessage } = fakeSock();
    const logs: string[] = [];
    const api = {
      getSchedules: vi.fn(async () => ({
        schedules: [{ id: 'sm_3', group_jid: 'g@g.us', message: 'halo', repeat_sec: 0 }]
      })),
      claimSchedule: vi.fn(async () => ({ claimed: true })),
      reportExecuted: vi.fn(async (_id: string, ok: boolean) => {
        if (ok) throw new Error('jaringan putus');
        return {};
      }),
      runMaintenance: vi.fn(async () => ({}))
    };
    const stop = startScheduler({
      api: api as never,
      sock: () => sock,
      log: (msg) => {
        logs.push(msg);
      },
      intervalMs: 1000
    });

    await vi.advanceTimersByTimeAsync(5000);

    expect(sendMessage).toHaveBeenCalledWith('g@g.us', { text: 'halo' });
    expect(api.reportExecuted).toHaveBeenCalledWith('sm_3', true);
    expect(api.reportExecuted).not.toHaveBeenCalledWith('sm_3', false);
    expect(logs.join('\n')).toContain('sm_3');
    stop();
  });

  it('tetap mengirim report false saat pengiriman gagal', async () => {
    const sendMessage = vi.fn(async () => {
      throw new Error('socket putus');
    });
    const sock = { sendMessage } as unknown as WASocket;
    const api = {
      getSchedules: vi.fn(async () => ({
        schedules: [{ id: 'sm_4', group_jid: 'g@g.us', message: 'halo', repeat_sec: 0 }]
      })),
      claimSchedule: vi.fn(async () => ({ claimed: true })),
      reportExecuted: vi.fn(async () => ({})),
      runMaintenance: vi.fn(async () => ({}))
    };
    const stop = startScheduler({
      api: api as never,
      sock: () => sock,
      log: () => undefined,
      intervalMs: 1000
    });

    await vi.advanceTimersByTimeAsync(5000);

    expect(api.reportExecuted).toHaveBeenCalledWith('sm_4', false);
    expect(api.reportExecuted).not.toHaveBeenCalledWith('sm_4', true);
    stop();
  });
});

describe('sendSticker', () => {
  const imageMessage = { imageMessage: { mimetype: 'image/jpeg' } };

  it('menolak saat tidak ada media dikutip', async () => {
    const { sock } = fakeSock();
    await expect(sendSticker(sock, 'g@g.us', undefined)).resolves.toBe('no_media');
  });

  it('menolak media lebih dari 5 MB', async () => {
    const { sock } = fakeSock();
    const quoted = { message: imageMessage } as never;
    await expect(sendSticker(sock, 'g@g.us', quoted, async () => Buffer.alloc(6 * 1024 * 1024))).resolves.toBe(
      'too_large'
    );
  });

  it('mengembalikan error saat unduhan gagal', async () => {
    const { sock } = fakeSock();
    const quoted = { message: imageMessage } as never;
    await expect(
      sendSticker(sock, 'g@g.us', quoted, async () => {
        throw new Error('gagal');
      })
    ).resolves.toBe('error');
  });

  it('caption gambar sebagai sumber stiker menghasilkan ok', async () => {
    const { sock, sendMessage } = fakeSock();
    const png = await sharp({
      create: { width: 8, height: 8, channels: 3, background: { r: 255, g: 0, b: 0 } }
    })
      .png()
      .toBuffer();
    // Pesan pemicu adalah gambar dengan caption ".sticker": sumbernya pesan itu
    // sendiri (bukan quoted), sesuai stickerSource di index.ts.
    const captionMsg = {
      key: { remoteJid: 'g@g.us', id: 'cap1', fromMe: false },
      message: { imageMessage: { mimetype: 'image/png', caption: '.sticker' } }
    } as never;
    await expect(sendSticker(sock, 'g@g.us', captionMsg, async () => png)).resolves.toBe('ok');
    expect(sendMessage).toHaveBeenCalledWith('g@g.us', { sticker: expect.any(Buffer) });
  });

  it('menolak media metadata >5 MB tanpa memanggil downloader', async () => {
    const { sock } = fakeSock();
    const download = vi.fn(async () => Buffer.alloc(1));
    const big = {
      message: { imageMessage: { mimetype: 'image/jpeg', fileLength: 6 * 1024 * 1024 } }
    } as never;
    await expect(sendSticker(sock, 'g@g.us', big, download)).resolves.toBe('too_large');
    expect(download).not.toHaveBeenCalled();
  });
});

describe('enforceAntiLink privileged sender', () => {
  const jid = 'g@g.us';
  const msgKey = { remoteJid: jid, id: 'm1' };

  function fakeModerationSock(metadata: unknown) {
    const sendMessage = vi.fn(async () => undefined);
    const groupParticipantsUpdate = vi.fn(async () => undefined);
    const groupMetadata = vi.fn(async () => metadata);
    const sock = {
      sendMessage,
      groupParticipantsUpdate,
      groupMetadata
    } as unknown as AntiLinkSock;
    return { sock, sendMessage, groupParticipantsUpdate, groupMetadata };
  }

  it('admin dengan tautan terlarang mode kick tidak dihapus/dikeluarkan, audit skipped', async () => {
    const decision = antiLinkDecision('kick', 'lihat https://judi.example/x', []);
    expect(decision).toBe('kick');
    const { sock, sendMessage, groupParticipantsUpdate } = fakeModerationSock({
      participants: [
        { id: 'admin@s.whatsapp.net', admin: 'admin' },
        { id: 'm@s.whatsapp.net', admin: null }
      ]
    });
    const sendAudit = vi.fn(async () => undefined);
    const result = await enforceAntiLink({
      sock,
      jid,
      msgKey,
      sender: 'admin@s.whatsapp.net',
      decision: decision as 'kick',
      sendAudit
    });
    expect(result).toBe('skipped_admin');
    expect(sendMessage).not.toHaveBeenCalled();
    expect(groupParticipantsUpdate).not.toHaveBeenCalled();
    expect(sendAudit).toHaveBeenCalledWith([
      expect.objectContaining({
        action: 'antilink_skipped_admin',
        target_jid: 'admin@s.whatsapp.net'
      })
    ]);
  });

  it('owner grup (tanpa flag admin) juga dilewati', async () => {
    const { sock, sendMessage, groupParticipantsUpdate } = fakeModerationSock({
      owner: 'owner@s.whatsapp.net',
      participants: [{ id: 'owner@s.whatsapp.net', admin: null }]
    });
    const sendAudit = vi.fn(async () => undefined);
    const result = await enforceAntiLink({
      sock,
      jid,
      msgKey,
      sender: 'owner@s.whatsapp.net',
      decision: 'kick',
      sendAudit
    });
    expect(result).toBe('skipped_admin');
    expect(sendMessage).not.toHaveBeenCalled();
    expect(groupParticipantsUpdate).not.toHaveBeenCalled();
  });

  it('anggota biasa mode kick tetap dihapus, dikeluarkan, dan diaudit antilink_kick', async () => {
    const { sock, sendMessage, groupParticipantsUpdate } = fakeModerationSock({
      participants: [{ id: 'm@s.whatsapp.net', admin: null }]
    });
    const sendAudit = vi.fn(async () => undefined);
    const result = await enforceAntiLink({
      sock,
      jid,
      msgKey,
      sender: 'm@s.whatsapp.net',
      decision: 'kick',
      sendAudit
    });
    expect(result).toBe('acted');
    expect(sendMessage).toHaveBeenCalledWith(jid, { delete: msgKey });
    expect(groupParticipantsUpdate).toHaveBeenCalledWith(jid, ['m@s.whatsapp.net'], 'remove');
    expect(sendAudit).toHaveBeenCalledWith([
      expect.objectContaining({ action: 'antilink_kick', target_jid: 'm@s.whatsapp.net' })
    ]);
  });

  it('gagal fetch metadata berarti tidak privileged (moderasi lama tetap jalan)', async () => {
    const { sock, groupParticipantsUpdate, groupMetadata } = fakeModerationSock(null);
    groupMetadata.mockRejectedValue(new Error('gagal'));
    const sendAudit = vi.fn(async () => undefined);
    const result = await enforceAntiLink({
      sock,
      jid,
      msgKey,
      sender: 'm@s.whatsapp.net',
      decision: 'delete',
      sendAudit
    });
    expect(result).toBe('acted');
    expect(groupParticipantsUpdate).not.toHaveBeenCalled();
    expect(sendAudit).toHaveBeenCalledWith([
      expect.objectContaining({ action: 'antilink_delete' })
    ]);
  });
});

// r-33: urutan moderasi. Pengguna isSpamming dengan tautan terlarang tetap
// di-delete/kick+audit antilink walau spam_action='warn' (jalur spam warn
// tidak menghapus pesan biasa). enforceAntiLink adalah jalur yang sama
// yang kini dipanggil dari blok spam sebelum return.
describe('spam x antilink ordering', () => {
  const jid = 'g@g.us';
  const msgKey = { remoteJid: jid, id: 'm-spam' };

  function memberSock() {
    const sendMessage = vi.fn(async () => undefined);
    const groupParticipantsUpdate = vi.fn(async () => [{ status: '200' }]);
    const groupMetadata = vi.fn(async () => ({
      participants: [{ id: 'm@s.whatsapp.net', admin: null }]
    }));
    const sock = { sendMessage, groupParticipantsUpdate, groupMetadata } as unknown as AntiLinkSock;
    return { sock, sendMessage, groupParticipantsUpdate };
  }

  it('mode warn + tautan terlarang (delete): pesan terhapus dan audit antilink_delete', async () => {
    const { sock, sendMessage, groupParticipantsUpdate } = memberSock();
    const sendAudit = vi.fn(async () => undefined);
    // spam_action='warn' tidak mencapai enforceAntiLink bila blok spam
    // return lebih dulu; urutan baru memanggilnya eksplisit dari blok spam.
    const decision = antiLinkDecision('delete', 'lihat https://judi.example/x', []);
    expect(decision).toBe('delete');
    const result = await enforceAntiLink({
      sock,
      jid,
      msgKey,
      sender: 'm@s.whatsapp.net',
      decision: decision as 'delete',
      sendAudit
    });
    expect(result).toBe('acted');
    expect(sendMessage).toHaveBeenCalledWith(jid, { delete: msgKey });
    expect(groupParticipantsUpdate).not.toHaveBeenCalled();
    expect(sendAudit).toHaveBeenCalledWith([
      expect.objectContaining({ action: 'antilink_delete' })
    ]);
  });

  it('mode kick + tautan terlarang: dikeluarkan dan audit antilink_kick', async () => {
    const { sock, groupParticipantsUpdate } = memberSock();
    const sendAudit = vi.fn(async () => undefined);
    const decision = antiLinkDecision('kick', 'lihat https://judi.example/x', []);
    expect(decision).toBe('kick');
    const result = await enforceAntiLink({
      sock,
      jid,
      msgKey,
      sender: 'm@s.whatsapp.net',
      decision: decision as 'kick',
      sendAudit
    });
    expect(result).toBe('acted');
    expect(groupParticipantsUpdate).toHaveBeenCalledWith(jid, ['m@s.whatsapp.net'], 'remove');
    expect(sendAudit).toHaveBeenCalledWith([
      expect.objectContaining({ action: 'antilink_kick' })
    ]);
  });
});

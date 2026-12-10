import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { antiLinkDecision, extractUrls, kickSucceeded, shouldProcessMessageUpsert } from './moderation';
import { extractMessageText } from './message-text';

describe('shouldProcessMessageUpsert', () => {
  it('memproses pesan live (notify)', () => {
    expect(shouldProcessMessageUpsert('notify')).toBe(true);
  });

  it('melewatkan backlog offline (append) agar tidak memicu moderasi/XP retroaktif', () => {
    expect(shouldProcessMessageUpsert('append')).toBe(false);
  });

  it('melewatkan tipe lain dan string kosong', () => {
    expect(shouldProcessMessageUpsert('replace')).toBe(false);
    expect(shouldProcessMessageUpsert('')).toBe(false);
  });
});

// Gerbang merge 'ours': simbol yang pernah diperbaiki bisa hilang tanpa
// memerahkan typecheck/test (file pemanggilnya ikut revert). Assert langsung
// ke sumber supaya merge berikutnya tidak membalikkan perbaikan secara senyap.
describe('gerbang simbol hasil merge ours', () => {
  const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

  it('shouldProcessMessageUpsert dipakai di wiring messages.upsert', () => {
    expect(read('./index.ts')).toContain('shouldProcessMessageUpsert(type)');
  });

  it('isi pesan edit tetap dimoderasi tanpa perintah/XP', () => {
    expect(read('./index.ts')).toContain('if (extracted.edited) return;');
  });

  it('ID pertanyaan grill-me unik walau ask dipanggil per pertanyaan', () => {
    expect(read('../../../scripts/grill-me.mjs')).toContain('sameRun + index + 1');
  });
});

// Edit pesan tiba sebagai editedMessage / protocolMessage.editedMessage.
// Isinya harus tetap dimoderasi, tetapi tidak boleh memicu perintah/XP.
function wrap(message: unknown): never {
  return { key: { remoteJid: 'g@g.us', id: 'x', fromMe: false }, message } as never;
}

describe('extractMessageText pesan edit', () => {
  it('membuka protocolMessage.editedMessage dan menandai edited', () => {
    const result = extractMessageText(
      wrap({ protocolMessage: { editedMessage: { conversation: 'promo wa.me/628xx' } } })
    );
    expect(result.text).toBe('promo wa.me/628xx');
    expect(result.edited).toBe(true);
    expect(antiLinkDecision('delete', result.text, [])).toBe('delete');
  });

  it('membuka editedMessage top-level', () => {
    const result = extractMessageText(
      wrap({ editedMessage: { message: { extendedTextMessage: { text: 'editan https://judol.example' } } } })
    );
    expect(result.text).toBe('editan https://judol.example');
    expect(result.edited).toBe(true);
  });

  it('pesan biasa tidak ditandai edited', () => {
    expect(extractMessageText(wrap({ conversation: 'halo' }))).toEqual({
      text: 'halo',
      edited: false
    });
  });
});

describe('kickSucceeded', () => {
  it('menerima status 200 sebagai kick berhasil', () => {
    expect(kickSucceeded([{ status: '200' }])).toBe(true);
  });

  it('menolak status error seperti bot bukan admin', () => {
    expect(kickSucceeded([{ status: '403' }])).toBe(false);
  });

  it('menolak hasil kosong atau panggilan yang melempar', () => {
    expect(kickSucceeded([])).toBe(false);
    expect(kickSucceeded(null)).toBe(false);
    expect(kickSucceeded(undefined)).toBe(false);
  });

  it('menolak bila salah satu peserta gagal', () => {
    expect(kickSucceeded([{ status: '200' }, { status: '401' }])).toBe(false);
  });
});

// r-17: bypass anti-link tanpa skema. Kandidat tanpa https:// harus
// dinormalisasi lalu diputuskan delete/kick, bukan lolos sebagai none.
describe('extractUrls tanpa skema', () => {
  it('menormalisasi kandidat wa.me/t.me/chat.whatsapp.com/www ke https://', () => {
    expect(extractUrls('wa.me/628xx')).toEqual(['https://wa.me/628xx']);
    expect(extractUrls('t.me/grup')).toEqual(['https://t.me/grup']);
    expect(extractUrls('www.situsjudi.com')).toEqual(['https://www.situsjudi.com']);
    expect(extractUrls('chat.whatsapp.com/AbC123')).toEqual(['https://chat.whatsapp.com/AbC123']);
    expect(extractUrls('situsjudi.com/promosi')).toEqual(['https://situsjudi.com/promosi']);
  });

  it('tidak ikut menghapus teks biasa tanpa TLD umum', () => {
    expect(extractUrls('halo apa kabar')).toEqual([]);
    expect(extractUrls('file.zip')).toEqual([]);
    expect(extractUrls('versi 1.2.3')).toEqual([]);
  });
});

describe('antiLinkDecision tanpa skema', () => {
  it('wa.me/t.me/www menghasilkan delete/kick sesuai mode, bukan none', () => {
    expect(antiLinkDecision('delete', 'wa.me/628xx', [])).toBe('delete');
    expect(antiLinkDecision('kick', 't.me/grup', [])).toBe('kick');
    expect(antiLinkDecision('kick', 'www.situsjudi.com', [])).toBe('kick');
    expect(antiLinkDecision('kick', 'chat.whatsapp.com/AbC123', [])).toBe('kick');
  });

  it('mode off atau allowlist tetap none', () => {
    expect(antiLinkDecision('off', 'wa.me/628xx', [])).toBe('none');
    expect(antiLinkDecision('delete', 'www.situsjudi.com', ['situsjudi.com'])).toBe('none');
  });
});

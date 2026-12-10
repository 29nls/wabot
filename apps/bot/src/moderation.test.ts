import { describe, expect, it } from 'vitest';
import type { WAMessage } from '@whiskeysockets/baileys';
import {
  antiLinkDecision,
  extractMessageText,
  extractUrls,
  kickSucceeded,
  shouldProcessMessageUpsert
} from './moderation';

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

type Content = WAMessage['message'];
const asContent = (value: unknown): Content => value as Content;

describe('extractMessageText', () => {
  it('membaca conversation biasa tanpa tanda edit', () => {
    expect(extractMessageText({ conversation: 'halo grup' })).toEqual({
      text: 'halo grup',
      edited: false
    });
  });

  it('membaca extendedTextMessage biasa tanpa tanda edit', () => {
    expect(
      extractMessageText({ extendedTextMessage: { text: 'tautan https://aman.example.com' } })
    ).toEqual({ text: 'tautan https://aman.example.com', edited: false });
  });

  it('meng-unwrap protocolMessage.editedMessage berisi tautan terlarang', () => {
    const content = asContent({
      protocolMessage: {
        type: 'MESSAGE_EDIT',
        editedMessage: { conversation: 'promo https://judi.example.com bonus' }
      }
    });
    const extracted = extractMessageText(content);
    expect(extracted.edited).toBe(true);
    expect(extracted.text).toContain('https://judi.example.com');
    expect(antiLinkDecision('delete', extracted.text, [])).toBe('delete');
    expect(antiLinkDecision('kick', extracted.text, [])).toBe('kick');
  });

  it('meng-unwrap edit bersih sehingga keputusan moderasi none', () => {
    const content = asContent({
      protocolMessage: {
        type: 'MESSAGE_EDIT',
        editedMessage: { extendedTextMessage: { text: 'koreksi: besok kumpul jam sembilan' } }
      }
    });
    const extracted = extractMessageText(content);
    expect(extracted).toEqual({ text: 'koreksi: besok kumpul jam sembilan', edited: true });
    expect(antiLinkDecision('delete', extracted.text, [])).toBe('none');
  });

  it('meng-unwrap editedMessage top-level ala future-proof Baileys', () => {
    const content = asContent({ editedMessage: { conversation: 'isi hasil edit' } });
    expect(extractMessageText(content)).toEqual({ text: 'isi hasil edit', edited: true });
  });

  it('meng-unwrap protocol edit yang terbungkus ephemeralMessage', () => {
    const content = asContent({
      ephemeralMessage: {
        message: {
          protocolMessage: {
            type: 'MESSAGE_EDIT',
            editedMessage: { conversation: 'edit di dalam ephemeral' }
          }
        }
      }
    });
    expect(extractMessageText(content)).toEqual({
      text: 'edit di dalam ephemeral',
      edited: true
    });
  });

  it('menandai edit berisi perintah sebagai edited agar pemanggil tidak mengeksekusinya', () => {
    const content = asContent({
      protocolMessage: {
        type: 'MESSAGE_EDIT',
        editedMessage: { conversation: '.kick 628123@s.whatsapp.net' }
      }
    });
    expect(extractMessageText(content).edited).toBe(true);
  });

  it('protocolMessage reaksi bukan edit dan tidak menghasilkan teks', () => {
    const content = asContent({
      protocolMessage: {
        type: 'REACTION',
        reactionMessage: { key: { remoteJid: 'g@g.us', id: 'x' }, text: '👍' }
      }
    });
    expect(extractMessageText(content)).toEqual({ text: '', edited: false });
  });

  it('konten kosong/media tanpa caption menghasilkan teks kosong bukan edit', () => {
    expect(extractMessageText(undefined)).toEqual({ text: '', edited: false });
    expect(extractMessageText(null)).toEqual({ text: '', edited: false });
    expect(extractMessageText({ imageMessage: {} })).toEqual({ text: '', edited: false });
  });
});

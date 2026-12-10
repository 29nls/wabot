import { describe, expect, it } from 'vitest';
import { antiLinkDecision, extractUrls, kickSucceeded } from './moderation';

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

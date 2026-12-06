import { describe, expect, it } from 'vitest';
import { antiLinkDecision, extractUrls, isAllowedUrl } from './moderation';

describe('extractUrls tanpa skema', () => {
  it('mendeteksi format tautan umum tanpa skema', () => {
    expect(extractUrls('wa.me/6281234567890')).toEqual(['https://wa.me/6281234567890']);
    expect(extractUrls('t.me/grup')).toEqual(['https://t.me/grup']);
    expect(extractUrls('chat.whatsapp.com/ABCDEF')).toEqual(['https://chat.whatsapp.com/ABCDEF']);
    expect(extractUrls('www.situsjudi.com/path')).toEqual(['https://www.situsjudi.com/path']);
  });

  it('tetap mendeteksi tautan dengan skema dan membersihkan tanda baca', () => {
    expect(extractUrls('buka https://contoh.com/halaman, ya')).toEqual(['https://contoh.com/halaman']);
  });

  it('tidak menganggap teks biasa sebagai tautan', () => {
    expect(extractUrls('versi 1.2.3 dan file.txt')).toEqual([]);
    expect(extractUrls('halo dunia')).toEqual([]);
  });
});

describe('antiLinkDecision tanpa skema', () => {
  it('menghapus tautan tanpa skema yang tidak ada di allowlist', () => {
    for (const text of [
      'wa.me/6281234567890',
      't.me/grup',
      'chat.whatsapp.com/ABCDEF',
      'www.situsjudi.com/path'
    ]) {
      expect(antiLinkDecision('delete', text, [])).toBe('delete');
      expect(antiLinkDecision('kick', text, [])).toBe('kick');
    }
  });

  it('menghapus shortener umum tanpa skema', () => {
    for (const text of ['bit.ly/abc', 'linktr.ee/budi']) {
      expect(extractUrls(text)).toHaveLength(1);
      expect(antiLinkDecision('delete', text, [])).toBe('delete');
    }
  });

  it('mengizinkan domain tanpa skema yang masuk allowlist', () => {
    expect(antiLinkDecision('delete', 'chat.whatsapp.com/ABCDEF', ['chat.whatsapp.com'])).toBe('none');
    expect(isAllowedUrl(extractUrls('wa.me/628')[0], ['wa.me'])).toBe(true);
  });

  it('mode off tetap tidak memproses apa pun', () => {
    expect(antiLinkDecision('off', 'wa.me/628', [])).toBe('none');
  });
});

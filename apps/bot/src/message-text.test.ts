import { describe, expect, it } from 'vitest';
import { messageText } from './message-text';

describe('messageText', () => {
  it('membaca teks conversation dan extendedText seperti sebelumnya', () => {
    expect(messageText({ conversation: 'halo' })).toBe('halo');
    expect(messageText({ extendedTextMessage: { text: '.ping' } })).toBe('.ping');
  });

  it('membaca caption gambar, video, dan dokumen', () => {
    expect(messageText({ imageMessage: { caption: 'lihat https://example.com/x' } })).toBe(
      'lihat https://example.com/x'
    );
    expect(messageText({ videoMessage: { caption: '.ping' } })).toBe('.ping');
    expect(messageText({ documentMessage: { caption: 'dokumen grup' } })).toBe('dokumen grup');
  });

  it('membaca caption di dalam wrapper ephemeralMessage', () => {
    expect(
      messageText({ ephemeralMessage: { message: { imageMessage: { caption: '.menu' } } } })
    ).toBe('.menu');
  });

  it('mengembalikan string kosong untuk pesan tanpa teks', () => {
    expect(messageText({ imageMessage: {} })).toBe('');
    expect(messageText(undefined)).toBe('');
    expect(messageText(null)).toBe('');
  });
});

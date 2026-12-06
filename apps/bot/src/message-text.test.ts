import { describe, expect, it } from 'vitest';
import type { WAMessage } from '@whiskeysockets/baileys';
import { messageText } from './message-text';
import { antiLinkDecision } from './moderation';

function msg(message: WAMessage['message']): WAMessage {
  return { key: { remoteJid: 'g@g.us', id: 'x', fromMe: false }, message } as WAMessage;
}

describe('messageText', () => {
  it('membaca teks conversation dan extendedTextMessage', () => {
    expect(messageText(msg({ conversation: 'halo' }))).toBe('halo');
    expect(messageText(msg({ extendedTextMessage: { text: 'halo juga' } }))).toBe('halo juga');
  });

  it('membaca caption gambar, video, dan dokumen', () => {
    expect(messageText(msg({ imageMessage: { caption: 'cek https://situs.example' } }))).toBe(
      'cek https://situs.example'
    );
    expect(messageText(msg({ videoMessage: { caption: 'video' } }))).toBe('video');
    expect(messageText(msg({ documentMessage: { caption: 'dokumen' } }))).toBe('dokumen');
  });

  it('membuka wrapper view-once dan dokumen dengan caption', () => {
    expect(
      messageText(msg({ viewOnceMessageV2: { message: { imageMessage: { caption: 'sekali lihat' } } } }))
    ).toBe('sekali lihat');
    expect(
      messageText(
        msg({ documentWithCaptionMessage: { message: { documentMessage: { caption: 'dokumen caption' } } } })
      )
    ).toBe('dokumen caption');
  });

  it('mengembalikan string kosong untuk media tanpa caption', () => {
    expect(messageText(msg({ imageMessage: {} }))).toBe('');
    expect(messageText(msg(undefined))).toBe('');
  });

  it('tautan di caption gambar masuk keputusan anti-link', () => {
    const caption = messageText(msg({ imageMessage: { caption: 'promo https://judol.example/x' } }));
    expect(antiLinkDecision('delete', caption, [])).toBe('delete');
    expect(
      antiLinkDecision('delete', messageText(msg({ imageMessage: { caption: 'tanpa tautan' } })), [])
    ).toBe('none');
  });
});

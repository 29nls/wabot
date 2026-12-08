import { describe, expect, it } from 'vitest';
import type { WAMessage } from '@whiskeysockets/baileys';
import { antiLinkDecision, extractMessageText } from './moderation';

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

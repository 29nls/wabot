import { normalizeMessageContent, type WAMessage } from '@whiskeysockets/baileys';

/**
 * Teks yang bisa dimoderasi dari sebuah pesan: teks biasa, teks diperpanjang,
 * atau caption media. Tanpa ini caption gambar/video/dokumen lolos anti-link
 * dan parseCommand karena hanya conversation/extendedTextMessage yang dibaca.
 */
export function messageText(msg: WAMessage): string {
  const content = normalizeMessageContent(msg.message);
  if (!content) return '';
  return (
    content.conversation ??
    content.extendedTextMessage?.text ??
    content.imageMessage?.caption ??
    content.videoMessage?.caption ??
    content.documentMessage?.caption ??
    ''
  );
}

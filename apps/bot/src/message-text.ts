import { normalizeMessageContent, type WAMessageContent } from '@whiskeysockets/baileys';

/**
 * Teks pengguna dari satu pesan: teks biasa, extended text, atau caption
 * media (gambar/video/dokumen), termasuk di dalam wrapper ephemeral/view-once.
 * Dipakai handleMessage sebelum anti-link, anti-spam, dan parseCommand agar
 * caption tidak menjadi jalur lolos moderasi.
 */
export function messageText(message: WAMessageContent | undefined | null): string {
  const content = normalizeMessageContent(message);
  return (
    content?.conversation ??
    content?.extendedTextMessage?.text ??
    content?.imageMessage?.caption ??
    content?.videoMessage?.caption ??
    content?.documentMessage?.caption ??
    ''
  );
}

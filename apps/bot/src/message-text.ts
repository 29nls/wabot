import { normalizeMessageContent, type WAMessage } from '@whiskeysockets/baileys';

export interface ExtractedMessageText {
  text: string;
  /** Pesan ini adalah hasil edit; hanya dimoderasi, bukan perintah/XP. */
  edited: boolean;
}

/**
 * Teks yang bisa dimoderasi dari sebuah pesan: teks biasa, teks diperpanjang,
 * caption media, dan isi edit. Tanpa ini caption gambar/video/dokumen lolos
 * anti-link dan parseCommand karena hanya conversation/extendedTextMessage
 * yang dibaca.
 */
export function extractMessageText(msg: WAMessage): ExtractedMessageText {
  // Edit datang sebagai editedMessage (future-proof) atau
  // protocolMessage.editedMessage; normalizeMessageContent hanya membuka
  // wrapper future-proof, bukan protocolMessage.
  const protocolEdit = normalizeMessageContent(msg.message)?.protocolMessage?.editedMessage;
  const editedContent = protocolEdit ?? msg.message?.editedMessage?.message ?? null;
  const content = normalizeMessageContent(editedContent ?? msg.message);
  if (!content) return { text: '', edited: editedContent !== null };
  return {
    text:
      content.conversation ??
      content.extendedTextMessage?.text ??
      content.imageMessage?.caption ??
      content.videoMessage?.caption ??
      content.documentMessage?.caption ??
      '',
    edited: editedContent !== null
  };
}

export function messageText(msg: WAMessage): string {
  return extractMessageText(msg).text;
}

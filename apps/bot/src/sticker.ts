import sharp from 'sharp';
import type { WASocket, WAMessage } from '@whiskeysockets/baileys';
import { downloadMediaMessage } from '@whiskeysockets/baileys/lib/Utils/messages';

const MAX_INPUT_BYTES = 5 * 1024 * 1024;

export type Downloader = (msg: WAMessage) => Promise<Buffer>;

export async function defaultDownload(msg: WAMessage): Promise<Buffer> {
  const buf = await downloadMediaMessage(msg, 'buffer', {});
  return Buffer.from(buf);
}

function isImageOrVideo(msg: WAMessage): boolean {
  const m = msg.message;
  if (!m) return false;
  return Boolean(m.imageMessage || m.videoMessage);
}

function mediaByteLength(msg: WAMessage): number | null {
  const m = msg.message;
  const len = m?.imageMessage?.fileLength ?? m?.videoMessage?.fileLength;
  if (len === undefined || len === null) return null;
  if (typeof len === 'number') return len;
  // fileLength bisa tiba sebagai { low, high } (protobuf Long) di beberapa jalur.
  const anyLen = len as unknown as { low?: number; high?: number; toNumber?: () => number };
  if (typeof anyLen.toNumber === 'function') return anyLen.toNumber();
  if (typeof anyLen.low === 'number') return anyLen.low + (anyLen.high ?? 0) * 2 ** 32;
  const n = Number(len);
  return Number.isFinite(n) ? n : null;
}

export async function sendSticker(
  sock: WASocket,
  jid: string,
  quoted: WAMessage | undefined,
  download: Downloader = defaultDownload
): Promise<'ok' | 'no_media' | 'too_large' | 'unsupported' | 'error'> {
  if (!quoted || !isImageOrVideo(quoted)) return 'no_media';
  // Tolak berdasarkan metadata sebelum mengunduh Buffer penuh.
  const declared = mediaByteLength(quoted);
  if (declared !== null && declared > MAX_INPUT_BYTES) return 'too_large';
  let buf: Buffer;
  try {
    buf = await download(quoted);
  } catch {
    return 'error';
  }
  if (buf.byteLength > MAX_INPUT_BYTES) return 'too_large';
  try {
    const webp = await sharp(buf, { limitInputPixels: MAX_INPUT_BYTES }).resize(512, 512, { fit: 'contain' }).webp({ quality: 80 }).toBuffer();
    await sock.sendMessage(jid, { sticker: webp });
    return 'ok';
  } catch {
    return 'unsupported';
  }
}

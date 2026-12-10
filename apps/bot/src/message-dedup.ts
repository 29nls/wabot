// Deduplikasi messages.upsert: Baileys dapat mengulang pesan yang sama
// (reconnect/history sync) sehingga XP/spam/command tercatat dua kali.
// Kunci = remoteJid|participant|key.id; TTL + eviksi FIFO membatasi memori.

export const MESSAGE_DEDUP_TTL_MS = 10 * 60_000;
export const MESSAGE_DEDUP_MAX_ENTRIES = 10_000;

export interface MessageKeyParts {
  remoteJid?: string | null;
  participant?: string | null;
  id?: string | null;
}

export function messageDedupKey(parts: MessageKeyParts): string | null {
  if (!parts.remoteJid || !parts.id) return null;
  return `${parts.remoteJid}|${parts.participant ?? ''}|${parts.id}`;
}

export class MessageDedup {
  private readonly seen = new Map<string, number>();

  constructor(
    readonly ttlMs = MESSAGE_DEDUP_TTL_MS,
    readonly maxEntries = MESSAGE_DEDUP_MAX_ENTRIES
  ) {}

  /** true bila kunci ini baru (belum pernah dilihat dalam TTL); false bila duplikat. */
  checkAndAdd(key: string, now = Date.now()): boolean {
    const expiresAt = this.seen.get(key);
    if (expiresAt !== undefined && expiresAt > now) return false;
    this.seen.set(key, now + this.ttlMs);
    this.evict(now);
    return true;
  }

  private evict(now: number): void {
    if (this.seen.size <= this.maxEntries) return;
    for (const [key, expiresAt] of this.seen) {
      if (expiresAt <= now) this.seen.delete(key);
      if (this.seen.size <= this.maxEntries) return;
    }
    // Masih penuh setelah purge kedaluwarsa: eviksi entri tertua (FIFO).
    while (this.seen.size > this.maxEntries) {
      const oldest = this.seen.keys().next().value;
      if (oldest === undefined) break;
      this.seen.delete(oldest);
    }
  }

  size(): number {
    return this.seen.size;
  }
}

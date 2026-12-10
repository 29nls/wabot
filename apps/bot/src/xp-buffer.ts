export interface XpUpdate {
  groupJid: string;
  userJid: string;
  pushName?: string | null;
  delta: number;
  /** Jumlah pesan nyata; default 1 per record() karena satu pesan = satu record. */
  messages: number;
}

export class XpBuffer {
  private readonly entries = new Map<string, XpUpdate>();

  constructor(
    readonly flushSize = 50,
    readonly flushIntervalMs = 60_000
  ) {}

  record(update: Omit<XpUpdate, 'messages'> & { messages?: number }): void {
    const key = `${update.groupJid}|${update.userJid}`;
    const count = update.messages && update.messages > 0 ? update.messages : 1;
    const existing = this.entries.get(key);
    if (existing) {
      existing.delta += update.delta;
      existing.messages += count;
      if (update.pushName) existing.pushName = update.pushName;
    } else {
      this.entries.set(key, { ...update, messages: count });
    }
  }

  size(): number {
    return this.entries.size;
  }

  shouldFlush(): boolean {
    return this.entries.size >= this.flushSize;
  }

  drain(): XpUpdate[] {
    const values = [...this.entries.values()];
    this.entries.clear();
    return values;
  }
}
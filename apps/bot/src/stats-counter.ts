// Counter harian bot -> worker (daily_stats). Delta dikirim menempel pada
// heartbeat; kalau heartbeat gagal, delta dikembalikan agar tidak hilang.

export interface StatsDelta {
  messages_in: number;
  commands_used: number;
}

export class StatsCounter {
  private messages = 0;
  private commands = 0;

  message(): void {
    this.messages += 1;
  }

  command(): void {
    this.commands += 1;
  }

  /** Delta yang perlu dikirim; null bila belum ada aktivitas. */
  drain(): StatsDelta | null {
    if (this.messages === 0 && this.commands === 0) return null;
    const delta = { messages_in: this.messages, commands_used: this.commands };
    this.messages = 0;
    this.commands = 0;
    return delta;
  }

  restore(delta: StatsDelta): void {
    this.messages += delta.messages_in;
    this.commands += delta.commands_used;
  }
}

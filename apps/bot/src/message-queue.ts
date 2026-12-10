// Serialisasi handleMessage per grup (r-163): pesan dari grup yang sama
// diproses urut datang lewat rantai promise per-JID, sementara grup lain
// tetap konkuren. Tanpa ini, .tebak lalu .jawab berurutan bisa balapan
// (jawab membaca state sebelum tebak selesai), dan dua pesan spam dari
// pengirim sama bisa tercatat bersamaan.
export class PerGroupMessageQueue {
  private chains = new Map<string, Promise<void>>();

  enqueue(jid: string, task: () => Promise<void>): Promise<void> {
    const prev = this.chains.get(jid) ?? Promise.resolve();
    // Task tetap berjalan walau pendahulu gagal.
    const next = prev.then(task, task);
    this.chains.set(jid, next);
    const cleanup = () => {
      if (this.chains.get(jid) === next) this.chains.delete(jid);
    };
    void next.then(cleanup, cleanup);
    return next;
  }

  /** Jumlah JID yang sedang punya antrean aktif (untuk test/diagnostik). */
  get size(): number {
    return this.chains.size;
  }
}

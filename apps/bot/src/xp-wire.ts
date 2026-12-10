// Kontrak XP bot -> worker (POST /api/bot/members/xp).
// Worker menolak delta > 1000 per entri dengan 400, jadi entri buffer yang
// menumpuk dari banyak pesan harus dipecah di sini sebelum dikirim.

export const MAX_XP_DELTA_PER_ENTRY = 1000;

export interface XpWireUpdate {
  group_jid: string;
  user_jid: string;
  push_name?: string | null;
  delta: number;
  /** Jumlah pesan nyata yang membentuk delta ini. */
  messages: number;
}

/**
 * Pecah satu entri agregat menjadi entri wire <= 1000 delta.
 * `messages` dibagi proporsional; potongan terakhir menampung sisa supaya
 * total pesan tidak hilang/bertambah karena pembulatan.
 */
export function splitXpUpdate(update: {
  groupJid: string;
  userJid: string;
  pushName?: string | null;
  delta: number;
  messages?: number;
}): XpWireUpdate[] {
  const messages = update.messages && update.messages > 0 ? update.messages : 1;
  const parts: XpWireUpdate[] = [];
  let remainingDelta = update.delta;
  let remainingMessages = messages;
  let first = true;
  while (remainingDelta > MAX_XP_DELTA_PER_ENTRY) {
    const chunkMessages = Math.max(1, Math.floor((remainingMessages * MAX_XP_DELTA_PER_ENTRY) / remainingDelta));
    parts.push({
      group_jid: update.groupJid,
      user_jid: update.userJid,
      push_name: update.pushName,
      delta: MAX_XP_DELTA_PER_ENTRY,
      messages: chunkMessages
    });
    remainingDelta -= MAX_XP_DELTA_PER_ENTRY;
    remainingMessages -= chunkMessages;
    first = false;
  }
  parts.push({
    group_jid: update.groupJid,
    user_jid: update.userJid,
    push_name: update.pushName,
    delta: remainingDelta,
    messages: Math.max(1, remainingMessages)
  });
  void first;
  return parts;
}

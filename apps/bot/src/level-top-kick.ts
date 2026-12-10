// Cabang .level/.top/.kick. Diekstrak dari handleMessage agar bisa diuji
// dengan fake api/sock tanpa menjalankan seluruh daemon.

import { isParticipantAdmin, isBotAdmin, participantUpdateSucceeded, type ParticipantUpdateResult } from './admin';

export interface LevelMember {
  xp: number;
  level: number;
  message_count: number;
  push_name?: string | null;
  user_jid?: string;
}

type KickSock = {
  sendMessage: (jid: string, content: { text: string }) => Promise<unknown>;
  groupMetadata: (jid: string) => Promise<unknown>;
  groupParticipantsUpdate: (jid: string, participants: string[], action: 'remove') => Promise<unknown>;
  user?: { id?: string } | null;
};

export function formatLevelText(member: NonNullable<LevelMember> | null): string {
  if (!member) return 'Belum ada data level.';
  return `Level ${member.level} • XP ${member.xp} • ${member.message_count} pesan`;
}

export function formatTopText(
  members: Array<{ push_name: string | null; user_jid: string; xp: number; level: number }>
): string {
  if (!members.length) return 'Belum ada data.';
  const lines = members.map(
    (m, i) => `${i + 1}. ${m.push_name ?? m.user_jid.split('@')[0]} — Lv${m.level} (${m.xp} XP)`
  );
  return `Top 5:\n${lines.join('\n')}`;
}

/** Target kick: quoted participant lebih dulu, lalu token @nomor / JID di argumen. */
export function resolveKickTarget(args: string[], quotedParticipant?: string | null): string | null {
  if (quotedParticipant) return quotedParticipant;
  const token = args.find((a) => /^@?\d{5,}$/.test(a) || a.includes('@'));
  if (!token) return null;
  const digits = token.replace(/^@/, '').split('@')[0];
  return /^\d{5,}$/.test(digits) ? `${digits}@s.whatsapp.net` : null;
}

export async function kickCommand(args: {
  sock: KickSock;
  jid: string;
  sender: string;
  target: string;
  sendAudit: (entries: Array<Record<string, unknown>>) => Promise<unknown>;
}): Promise<'kicked' | 'no_target' | 'not_admin' | 'bot_not_admin' | 'failed'> {
  const { sock, jid, sender, target } = args;
  let metadata: unknown = null;
  try {
    metadata = await sock.groupMetadata(jid);
  } catch {
    metadata = null;
  }
  if (!sender || !metadata || !isParticipantAdmin(metadata as never, sender)) {
    await sock.sendMessage(jid, { text: 'Hanya admin yang bisa kick.' }).catch(() => undefined);
    return 'not_admin';
  }
  const botJid = sock.user?.id ?? '';
  if (!botJid || !isBotAdmin(metadata as never, botJid)) {
    await sock.sendMessage(jid, { text: 'Bot harus jadi admin untuk kick.' }).catch(() => undefined);
    return 'bot_not_admin';
  }
  try {
    const result = await sock.groupParticipantsUpdate(jid, [target], 'remove');
    if (!participantUpdateSucceeded(result as ParticipantUpdateResult[], target)) {
      await sock.sendMessage(jid, { text: 'Gagal mengeluarkan anggota.' }).catch(() => undefined);
      void args
        .sendAudit([
          { group_jid: jid, actor_jid: sender, action: 'kick_failed', target_jid: target, detail: null }
        ])
        .catch(() => undefined);
      return 'failed';
    }
    await sock.sendMessage(jid, { text: `Dikeluarkan: ${target.split('@')[0]}` }).catch(() => undefined);
    void args
      .sendAudit([{ group_jid: jid, actor_jid: sender, action: 'kick', target_jid: target, detail: null }])
      .catch(() => undefined);
    return 'kicked';
  } catch {
    await sock.sendMessage(jid, { text: 'Gagal mengeluarkan anggota.' }).catch(() => undefined);
    return 'failed';
  }
}

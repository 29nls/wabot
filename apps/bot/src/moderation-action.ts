import { isPrivilegedParticipant, type GroupMetadata } from './admin';
import type { AntiLinkAction } from './moderation';

export interface AntiLinkSock {
  sendMessage(jid: string, content: { delete: unknown } | { text: string }): Promise<unknown>;
  groupParticipantsUpdate(
    jid: string,
    participants: string[],
    action: 'remove'
  ): Promise<unknown>;
  groupMetadata(jid: string): Promise<unknown>;
}

export interface ModerationAuditEntry {
  group_jid: string;
  actor_jid: string;
  action: string;
  target_jid?: string | null;
  detail?: string | null;
}

/**
 * Hanya dipanggil pada jalur yang akan menghapus/mengeluarkan/men-warn
 * pengirim. Kegagalan fetch metadata berarti tidak terbukti privileged,
 * jadi moderasi lama tetap berjalan (fail-open untuk moderasi).
 */
export async function isPrivilegedSender(
  fetchMetadata: () => Promise<GroupMetadata>,
  sender: string
): Promise<boolean> {
  if (!sender) return false;
  try {
    return isPrivilegedParticipant(await fetchMetadata(), sender);
  } catch {
    return false;
  }
}

export async function enforceAntiLink(args: {
  sock: AntiLinkSock;
  jid: string;
  msgKey: unknown;
  sender: string;
  decision: Exclude<AntiLinkAction, 'none'>;
  sendAudit: (entries: ModerationAuditEntry[]) => Promise<unknown>;
}): Promise<'acted' | 'skipped_admin'> {
  const { sock, jid, msgKey, sender, decision, sendAudit } = args;

  if (await isPrivilegedSender(() => sock.groupMetadata(jid) as Promise<GroupMetadata>, sender)) {
    try {
      void sendAudit([
        {
          group_jid: jid,
          actor_jid: sender || 'unknown',
          action: 'antilink_skipped_admin',
          target_jid: sender || null,
          detail: JSON.stringify({ mode: decision })
        }
      ]).catch(() => undefined);
    } catch {
      /* audit gagal tidak boleh mengubah keputusan moderasi */
    }
    return 'skipped_admin';
  }

  await sock.sendMessage(jid, { delete: msgKey }).catch(() => undefined);
  if (decision === 'kick' && sender) {
    await sock.groupParticipantsUpdate(jid, [sender], 'remove').catch(() => undefined);
  }
  await sock
    .sendMessage(jid, {
      text:
        decision === 'kick'
          ? 'Tautan terlarang. Anggota dikeluarkan dari grup.'
          : 'Tautan terlarang di grup ini.'
    })
    .catch(() => undefined);
  try {
    void sendAudit([
      {
        group_jid: jid,
        actor_jid: sender || 'unknown',
        action: decision === 'kick' ? 'antilink_kick' : 'antilink_delete',
        target_jid: sender || null,
        detail: null
      }
    ]).catch(() => undefined);
  } catch {
    /* audit gagal sengaja ditelan */
  }
  return 'acted';
}

export interface GroupMetadataParticipant {
  id: string;
  admin?: 'admin' | 'superadmin' | null;
}

export interface GroupMetadata {
  participants?: GroupMetadataParticipant[];
  owner?: string;
  ownerPn?: string;
}

export function isParticipantAdmin(metadata: GroupMetadata, userJid: string): boolean {
  const participant = metadata.participants?.find((item) => item.id === userJid);
  return participant?.admin === 'admin' || participant?.admin === 'superadmin';
}

export function isBotAdmin(metadata: GroupMetadata, botJid: string): boolean {
  return isParticipantAdmin(metadata, botJid);
}

export type KickTargetRejection =
  | 'missing'
  | 'not_member'
  | 'invalid'
  | 'self'
  | 'bot'
  | 'owner';

export type KickTargetResolution =
  | { target: string; rejection: null }
  | { target: null; rejection: KickTargetRejection };

function bareJid(jid: string): string {
  return jid.trim().replace(/:\d+@/, '@');
}

/**
 * Resolusi target .kick yang aman: kandidat hanya dari balasan (quoted),
 * mention, atau token nomor yang terverifikasi sebagai anggota grup.
 * Token angka tidak pernah dibangun menjadi JID PN bila angka itu adalah
 * LID anggota (tidak ada peserta @s.whatsapp.net dengan nomor itu).
 * Target diri sendiri, bot, dan pembuat grup selalu ditolak.
 */
export function resolveKickTarget(input: {
  quotedParticipant?: string | null;
  mentionedJid?: string[] | null;
  argTokens?: string[];
  metadata: GroupMetadata;
  senderJid: string;
  botJid: string;
}): KickTargetResolution {
  const participants = input.metadata.participants ?? [];
  const isMember = (digits: string, domain: string) =>
    participants.some((item) => bareJid(item.id) === `${digits}@${domain}`);

  let candidate: string | null = null;
  let tokenIsLid = false;
  if (input.quotedParticipant) {
    candidate = bareJid(input.quotedParticipant);
  } else if (input.mentionedJid?.length) {
    candidate = bareJid(input.mentionedJid[0]);
  } else {
    for (const raw of input.argTokens ?? []) {
      const token = raw.trim();
      if (/^@?\d{5,}$/.test(token)) {
        const digits = token.replace(/^@/, '');
        if (isMember(digits, 'lid') && !isMember(digits, 's.whatsapp.net')) {
          tokenIsLid = true;
          candidate = `${digits}@lid`;
        } else {
          candidate = `${digits}@s.whatsapp.net`;
        }
        break;
      }
      const at = token.match(/^@?(\d{5,}):?\d*@([a-z.]+)$/i);
      if (at) {
        if (at[2].toLowerCase() === 'lid') {
          tokenIsLid = true;
          candidate = `${at[1]}@lid`;
        } else if (at[2].toLowerCase() === 's.whatsapp.net') {
          candidate = `${at[1]}@s.whatsapp.net`;
        }
        if (candidate) break;
      }
    }
  }

  if (!candidate) return { target: null, rejection: 'missing' };
  if (bareJid(input.senderJid) === candidate) return { target: null, rejection: 'self' };
  if (input.botJid && bareJid(input.botJid) === candidate) {
    return { target: null, rejection: 'bot' };
  }
  const owners = [input.metadata.owner, input.metadata.ownerPn]
    .filter((value): value is string => Boolean(value))
    .map(bareJid);
  if (owners.includes(candidate)) return { target: null, rejection: 'owner' };
  if (tokenIsLid) return { target: null, rejection: 'invalid' };

  const member = participants.find((item) => bareJid(item.id) === candidate);
  if (!member) return { target: null, rejection: 'not_member' };
  return { target: bareJid(member.id), rejection: null };
}

export class AdminCache {
  private readonly cache = new Map<string, { metadata: GroupMetadata; expiresAt: number }>();

  constructor(private readonly ttlMs = 60_000) {}

  get(groupJid: string): GroupMetadata | null {
    const entry = this.cache.get(groupJid);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      this.cache.delete(groupJid);
      return null;
    }
    return entry.metadata;
  }

  set(groupJid: string, metadata: GroupMetadata): void {
    this.cache.set(groupJid, { metadata, expiresAt: Date.now() + this.ttlMs });
  }
}
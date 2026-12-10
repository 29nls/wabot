export interface GroupMetadataParticipant {
  id: string;
  admin?: 'admin' | 'superadmin' | null;
}

export interface GroupMetadata {
  owner?: string | null;
  participants?: GroupMetadataParticipant[];
}

export function isParticipantAdmin(metadata: GroupMetadata, userJid: string): boolean {
  const participant = metadata.participants?.find((item) => item.id === userJid);
  return participant?.admin === 'admin' || participant?.admin === 'superadmin';
}

/** Admin/superadmin atau owner grup; privileged untuk aksi moderasi destruktif. */
export function isPrivilegedParticipant(metadata: GroupMetadata, userJid: string): boolean {
  if (!userJid) return false;
  if (metadata.owner && metadata.owner === userJid) return true;
  return isParticipantAdmin(metadata, userJid);
}

export function isBotAdmin(metadata: GroupMetadata, botJid: string): boolean {
  return isParticipantAdmin(metadata, botJid);
}

export interface ParticipantUpdateResult {
  status: string;
  jid?: string;
}

/**
 * Baileys melaporkan kegagalan per-peserta lewat status respons
 * (groups.js: status = p.attrs.error || '200'), bukan throw.
 * Hanya status '200' untuk target yang dihitung sukses; hasil
 * null/kosong dianggap gagal agar pengumuman & audit tidak berbohong.
 */
export function participantUpdateSucceeded(
  results: ParticipantUpdateResult[] | null | undefined,
  targetJid: string
): boolean {
  if (!results || results.length === 0) return false;
  const matched = results.filter((r) => !r.jid || r.jid === targetJid);
  if (matched.length === 0) return false;
  return matched.every((r) => r.status === '200');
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
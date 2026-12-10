import type { WASocket } from '@whiskeysockets/baileys';
import { renderTemplate } from './templates';

export interface ParticipantEvent {
  id: string;
  participants: Array<{
    id: string;
    /** Name the contact set themselves (Baileys notify); preferred display name. */
    notify?: string;
    /** Name saved by the bot owner (Baileys name); fallback bila notify kosong. */
    name?: string;
  }>;
  action: string;
}

export interface ParticipantGroup {
  name: string;
  member_count: number;
  settings: {
    welcome_enabled: number;
    welcome_template: string;
    goodbye_enabled: number;
    goodbye_template: string;
  };
}

export async function handleParticipants(
  sock: WASocket,
  event: ParticipantEvent,
  group: ParticipantGroup | undefined,
  log: (message: string) => void = () => undefined
): Promise<void> {
  if (!group) return;

  const isAdd = event.action === 'add';
  const isRemove = event.action === 'remove';
  if (!isAdd && !isRemove) return;

  const enabled = isAdd ? group.settings.welcome_enabled : group.settings.goodbye_enabled;
  const template = isAdd ? group.settings.welcome_template : group.settings.goodbye_template;
  if (!enabled || !template.trim()) return;

  for (const participant of event.participants) {
    const id = participant.id;
    // Jangan pernah mencetak nomor telepon ke grup. Nama tampilan: notify
    // (nama yang diset kontak), lalu name tersimpan, lalu generik. Mention
    // welcome tetap memakai @nomor karena WhatsApp me-render mention dari
    // mentions[], bukan dari teks; teks mention hanya fallback tampilan.
    const displayName = participant.notify?.trim() || participant.name?.trim() || 'anggota';
    const text = renderTemplate(template, {
      mention: `@${displayName}`,
      name: displayName,
      group: group.name,
      memberCount: group.member_count
    });
    const content = isAdd ? { text, mentions: [id] } : { text };
    await sock
      .sendMessage(event.id, content)
      .catch(() => log(isAdd ? 'gagal mengirim pesan selamat datang' : 'gagal mengirim pesan goodbye'));
  }
}

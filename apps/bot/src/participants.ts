import type { WASocket } from '@whiskeysockets/baileys';
import { renderTemplate } from './templates';

export interface ParticipantEvent {
  id: string;
  participants: Array<{ id: string }>;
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

  for (const participant of event.participants.map((item) => item.id)) {
    const name = participant.split('@')[0];
    const text = renderTemplate(template, {
      mention: `@${name}`,
      name,
      group: group.name,
      memberCount: group.member_count
    });
    const content = isAdd ? { text, mentions: [participant] } : { text };
    await sock
      .sendMessage(event.id, content)
      .catch(() => log(isAdd ? 'gagal mengirim pesan selamat datang' : 'gagal mengirim pesan goodbye'));
  }
}

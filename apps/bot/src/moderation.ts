import type { WAMessage } from '@whiskeysockets/baileys';

export function extractUrls(text: string): string[] {
  const matches = text.match(/https?:\/\/[^\s]+/gi) ?? [];
  return matches.map((url) => url.replace(/[.,!?;:)]+$/, ''));
}

export function domainOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

export function isAllowedUrl(url: string, allowlist: string[]): boolean {
  const domain = domainOf(url);
  if (!domain) return false;
  return allowlist.some((allowed) => {
    const normalized = allowed.toLowerCase().trim();
    return domain === normalized || domain.endsWith(`.${normalized}`);
  });
}

export type AntiLinkAction = 'none' | 'delete' | 'kick';

export function antiLinkDecision(
  mode: 'off' | 'delete' | 'kick',
  text: string,
  allowlist: string[]
): AntiLinkAction {
  if (mode === 'off') return 'none';
  const urls = extractUrls(text);
  if (urls.length === 0) return 'none';
  const violating = urls.some((url) => !isAllowedUrl(url, allowlist));
  if (!violating) return 'none';
  return mode;
}

export class SpamTracker {
  private readonly windows = new Map<string, number[]>();

  constructor(
    readonly maxMessages: number,
    readonly windowMs: number
  ) {}

  record(userJid: string, now = Date.now()): number {
    const list = this.windows.get(userJid) ?? [];
    const cutoff = now - this.windowMs;
    const recent = list.filter((timestamp) => timestamp > cutoff);
    recent.push(now);
    this.windows.set(userJid, recent);
    return recent.length;
  }

  isSpamming(userJid: string, now = Date.now()): boolean {
    return this.record(userJid, now) > this.maxMessages;
  }

  reset(userJid?: string): void {
    if (userJid) this.windows.delete(userJid);
    else this.windows.clear();
  }
}

export interface ExtractedMessageText {
  text: string;
  edited: boolean;
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : undefined;
}

function contentText(content: Record<string, unknown> | undefined): string {
  if (!content) return '';
  if (typeof content.conversation === 'string') return content.conversation;
  const extended = recordOf(content.extendedTextMessage);
  return typeof extended?.text === 'string' ? extended.text : '';
}

// Wrapper future-proof yang dibuka Baileys pada normalizeMessageContent.
// Pesan hasil edit tiba sebagai editedMessage top-level maupun
// protocolMessage.editedMessage; keduanya wajib di-unwrap agar isi edit
// diperiksa moderasi, bukan lolos membawa tautan terlarang.
const WRAPPER_KEYS = [
  'ephemeralMessage',
  'viewOnceMessage',
  'viewOnceMessageV2',
  'viewOnceMessageV2Extension',
  'documentWithCaptionMessage'
] as const;

export function extractMessageText(content: WAMessage['message']): ExtractedMessageText {
  let current = recordOf(content);
  let edited = false;
  for (let i = 0; i < 5; i++) {
    if (!current) break;
    const node = current;
    const protocol = recordOf(node.protocolMessage);
    const editedContent = recordOf(node.editedMessage) ?? recordOf(protocol?.editedMessage);
    if (editedContent) {
      edited = true;
      current = editedContent;
      continue;
    }
    const wrapperKey = WRAPPER_KEYS.find((key) => recordOf(node[key]));
    if (!wrapperKey) break;
    current = recordOf(recordOf(node[wrapperKey])?.message);
  }
  return { text: contentText(current), edited };
}
export interface ParsedCommand {
  name: string;
  args: string[];
  rawArgs: string;
}

export function parseCommand(text: string, prefix: string): ParsedCommand | null {
  const trimmed = text.trim();
  if (!prefix || !trimmed.startsWith(prefix)) return null;
  const withoutPrefix = trimmed.slice(prefix.length).trim();
  if (!withoutPrefix) return null;
  const parts = withoutPrefix.split(/\s+/);
  const name = parts[0].toLowerCase();
  const args = parts.slice(1);
  return { name, args, rawArgs: withoutPrefix.slice(name.length).trim() };
}

// Hanya builtin yang benar-benar ditangani handleCommand di index.ts.
// Nama tanpa handler tidak boleh masuk daftar ini: .menu mencetak daftar
// ini apa adanya, dan nama tanpa cabang handler berakhir diam total.
export const COMMAND_NAMES = [
  'menu',
  'ping',
  'id',
  'kick',
  'level',
  'top',
  'poll',
  'sticker',
  'tebak',
  'jawab'
] as const;
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { COMMAND_NAMES } from './commands';

// .menu mencetak COMMAND_NAMES apa adanya (index.ts), jadi setiap nama di
// daftar ini wajib punya cabang handler di handleCommand. Nama tanpa
// handler (welcome/setwelcome/goodbye/antilink/antispam/addcmd/delcmd/help
// sebelumnya) membuat pengguna mendapat diam total.
describe('COMMAND_NAMES (.menu)', () => {
  it('hanya memuat builtin yang ditangani handleCommand', () => {
    expect([...COMMAND_NAMES]).toEqual([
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
    ]);
  });

  it('setiap nama punya cabang command.name di index.ts', () => {
    const indexSource = readFileSync(new URL('./index.ts', import.meta.url), 'utf8');
    for (const name of COMMAND_NAMES) {
      expect(indexSource).toContain(`command.name === '${name}'`);
    }
  });
});

import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { useAtomicAuthState } from './auth-state';

const dirs: string[] = [];

async function tempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wabot-auth-'));
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

describe('useAtomicAuthState', () => {
  it('memakai fallback hanya bila berkas belum ada', async () => {
    const dir = await tempDir();

    const { state } = await useAtomicAuthState(dir);

    expect(state.creds).toBeDefined();
    expect(state.creds.registered).toBeFalsy();
  });

  it('memuat creds.json valid apa adanya', async () => {
    const dir = await tempDir();
    await fs.writeFile(path.join(dir, 'creds.json'), '{"registered":true}');

    const { state } = await useAtomicAuthState(dir);

    expect(state.creds.registered).toBe(true);
  });

  it('creds.json korup menghasilkan error dan isi berkas tidak berubah', async () => {
    const dir = await tempDir();
    const file = path.join(dir, 'creds.json');
    await fs.writeFile(file, '{bukan json');

    await expect(useAtomicAuthState(dir)).rejects.toThrow(/korup/);

    expect(await fs.readFile(file, 'utf8')).toBe('{bukan json');
  });

  it('keys.json korup menghasilkan error dan isi berkas tidak berubah', async () => {
    const dir = await tempDir();
    const file = path.join(dir, 'keys.json');
    await fs.writeFile(file, '{rusak');

    await expect(useAtomicAuthState(dir)).rejects.toThrow(/korup/);

    expect(await fs.readFile(file, 'utf8')).toBe('{rusak');
  });
});

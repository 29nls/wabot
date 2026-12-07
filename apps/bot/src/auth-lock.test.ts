import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { acquireAuthLock } from './auth-lock';

const dirs: string[] = [];

async function tempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wabot-bot-lock-'));
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

describe('acquireAuthLock', () => {
  it('menolak instans kedua pada authDir yang sudah terkunci proses hidup', async () => {
    const dir = await tempDir();
    const first = await acquireAuthLock(dir);
    try {
      expect(await fs.readFile(first.path, 'utf8')).toBe(`${process.pid}\n`);
      await expect(acquireAuthLock(dir)).rejects.toThrow(/sudah berjalan/);
    } finally {
      await first.release();
    }
  });

  it('melepas lock saat stop sehingga authDir bisa diklaim lagi', async () => {
    const dir = await tempDir();
    const first = await acquireAuthLock(dir);
    await first.release();
    await expect(fs.stat(first.path)).rejects.toThrow();

    const second = await acquireAuthLock(dir);
    await second.release();
  });

  it('mengambil alih lock basi dari PID yang sudah mati', async () => {
    const dir = await tempDir();
    await fs.writeFile(path.join(dir, '.daemon.lock'), '2147483647\n', 'utf8');

    const lock = await acquireAuthLock(dir);
    try {
      expect(await fs.readFile(lock.path, 'utf8')).toBe(`${process.pid}\n`);
    } finally {
      await lock.release();
    }
  });

  it('release tidak menghapus lock milik instans lain', async () => {
    const dir = await tempDir();
    const lock = await acquireAuthLock(dir);
    await fs.writeFile(lock.path, '12345\n', 'utf8');

    await lock.release();

    expect(await fs.readFile(lock.path, 'utf8')).toBe('12345\n');
  });
});

import { promises as fs, readFileSync, unlinkSync } from 'node:fs';
import path from 'node:path';

/**
 * Kunci single-instance antar-proses untuk authDir daemon.
 *
 * Serialisasi persist di auth-state hanya berlaku dalam satu proses, jadi dua
 * instans dengan authDir sama (mis. systemd + `npm run dev:bot`) bisa membuka
 * socket Baileys dari creds yang sama dan saling menimpa creds.json/keys.json.
 * Lockfile `.daemon.lock` diklaim dengan O_EXCL (`wx`) dan berisi PID pemilik;
 * lock lama dari proses yang sudah mati diambil alih, lock dari proses yang
 * masih hidup menolak start instans kedua.
 */
export interface AuthLock {
  path: string;
  release: () => Promise<void>;
  releaseSync: () => void;
}

const LOCK_NAME = '.daemon.lock';

function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: proses ada tetapi milik pengguna lain. ESRCH: sudah mati.
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export async function acquireAuthLock(dir: string): Promise<AuthLock> {
  const lockPath = path.join(dir, LOCK_NAME);
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const handle = await fs.open(lockPath, 'wx', 0o600);
      try {
        await handle.writeFile(`${process.pid}\n`, 'utf8');
      } finally {
        await handle.close();
      }
      let released = false;
      const releaseSync = (): void => {
        if (released) return;
        released = true;
        try {
          // Hanya hapus lock milik kita; jangan menghapus lock instans lain
          // yang mungkin sudah mengambil alih setelah lock ini basi.
          if (readFileSync(lockPath, 'utf8').trim() === String(process.pid)) {
            unlinkSync(lockPath);
          }
        } catch {
          // Lock sudah hilang; tidak ada yang perlu dibersihkan.
        }
      };
      const release = async (): Promise<void> => {
        releaseSync();
      };
      return { path: lockPath, release, releaseSync };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      let ownerPid = Number.NaN;
      try {
        ownerPid = Number.parseInt(await fs.readFile(lockPath, 'utf8'), 10);
      } catch {
        ownerPid = Number.NaN;
      }
      if (pidAlive(ownerPid)) {
        throw new Error(
          `daemon Wabot lain sudah berjalan pada authDir ini (PID ${ownerPid}); hentikan instans tersebut terlebih dahulu`
        );
      }
      // Pemilik sudah mati (atau isi lock tidak terbaca): ambil alih sekali.
      await fs.unlink(lockPath).catch(() => undefined);
    }
  }
  throw new Error('daemon Wabot lain sudah berjalan pada authDir ini; gagal mengklaim kunci instans');
}

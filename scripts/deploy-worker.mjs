#!/usr/bin/env node
import { spawnSync } from 'node:child_process';

const temporary = process.argv.includes('--temporary');
const skipChecks = process.argv.includes('--skip-checks');
const allowed = new Set(['--temporary', '--skip-checks']);

for (const arg of process.argv.slice(2)) {
  if (!allowed.has(arg)) {
    console.error(`Argumen tidak dikenal: ${arg}`);
    console.error('Pakai: node scripts/deploy-worker.mjs [--temporary] [--skip-checks]');
    process.exit(2);
  }
}

function run(command, args) {
  const result = spawnSync(command, args, {
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

function mustRun(command, args, label) {
  const status = run(command, args);
  if (status !== 0) {
    console.error(`${label} gagal dengan status ${status}. Deploy berhenti.`);
    process.exit(status);
  }
}

if (!skipChecks) {
  mustRun('npm', ['run', 'typecheck'], 'Typecheck');
  mustRun('npm', ['test'], 'Test');
}

mustRun('npm', ['run', 'build:ui', '-w', '@wabot/web'], 'Build UI');

// `wrangler whoami` mengembalikan 0 walau belum login, jadi deteksi harus
// membaca teksnya, bukan status prosesnya.
const whoami = spawnSync('npx', ['wrangler', 'whoami', '--config', 'wrangler.jsonc'], {
  encoding: 'utf8',
  shell: process.platform === 'win32',
});
const whoamiText = `${whoami.stdout ?? ''}\n${whoami.stderr ?? ''}`;
const hasToken = Boolean(process.env.CLOUDFLARE_API_TOKEN);
const authenticated =
  hasToken || (whoami.status === 0 && !whoamiText.includes('You are not authenticated'));

if (!authenticated && !temporary) {
  console.error('');
  console.error('Wrangler belum login dan CLOUDFLARE_API_TOKEN tidak terverifikasi.');
  console.error('Jalankan salah satu dari box ini:');
  console.error('  npx wrangler login');
  console.error('  # atau set CLOUDFLARE_API_TOKEN di environment shell Anda');
  console.error('Lalu jalankan ulang: node scripts/deploy-worker.mjs');
  console.error('');
  console.error('--temporary hanya men-deploy ke akun preview sementara Wrangler; bukan production wabot-control-plane.maceng.workers.dev dan tidak memakai binding D1/R2 production.');
  process.exit(1);
}

if (temporary) {
  mustRun(
    'npx',
    ['wrangler', 'deploy', '--temporary', '--config', 'wrangler.jsonc'],
    'Deploy sementara Wrangler'
  );
} else {
  mustRun('npx', ['wrangler', 'deploy', '--config', 'wrangler.jsonc'], 'Deploy worker production');
  console.error('');
  console.error('Deploy selesai. Verifikasi dari luar box:');
  console.error('  curl -fsS https://wabot-control-plane.maceng.workers.dev/api/health');
}

process.exit(0);

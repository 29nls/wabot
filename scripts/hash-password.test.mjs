import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { pbkdf2Sync } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./hash-password.mjs', import.meta.url));

function run(args, input) {
  return spawnSync(process.execPath, [script, ...args], { input, encoding: 'utf8' });
}

test('password dari stdin menghasilkan hash pbkdf2 yang terverifikasi', () => {
  const r = run([], 'kata sandi lokal\n');
  assert.equal(r.status, 0, r.stderr);
  const out = r.stdout.trim();
  const m = out.match(/^pbkdf2\$(\d+)\$([A-Za-z0-9_-]+)\$([A-Za-z0-9_-]+)$/);
  assert.ok(m, out);
  const iterations = Number(m[1]);
  assert.equal(iterations, 100000);
  const salt = Buffer.from(m[2], 'base64url');
  const expected = Buffer.from(m[3], 'base64url');
  const actual = pbkdf2Sync('kata sandi lokal', salt, iterations, 32, 'sha256');
  assert.deepEqual(actual, expected);
});

test('password sebagai argumen ditolak tanpa hash', () => {
  const r = run(['kata-sandi-rahasia'], '');
  assert.notEqual(r.status, 0);
  assert.doesNotMatch(r.stdout, /^pbkdf2\$/m);
});

test('iterations di luar batas runtime ditolak', () => {
  for (const bad of ['99999', '100001', '200000', '0']) {
    const r = run([bad], 'kata sandi lokal\n');
    assert.notEqual(r.status, 0, bad);
    assert.doesNotMatch(r.stdout, /^pbkdf2\$/m);
  }
});

test('iterations tepat 100000 diterima', () => {
  const r = run(['100000'], 'kata sandi lokal\n');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout.trim(), /^pbkdf2\$100000\$/);
});

test('password kosong dari stdin ditolak', () => {
  const r = run([], '\n');
  assert.notEqual(r.status, 0);
  assert.doesNotMatch(r.stdout, /^pbkdf2\$/m);
});

#!/usr/bin/env node
// Menyiapkan D1 lokal dari migrations/ dan menjaga dua pelacak tetap sinkron:
// schema_migrations (dibaca Worker untuk /api/health) dan d1_migrations
// (dibaca `wrangler d1 migrations apply`). Database yang pernah disiapkan lewat
// salah satu jalur saja akan membuat jalur lain mengulang DDL yang tidak
// idempoten (0003: ALTER TABLE), jadi berkas yang sudah tercatat di salah satu
// pelacak dianggap selesai.
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const DB = 'wabot-control-plane';
const DIR = 'migrations';
const WRANGLER = join('node_modules', '.bin', 'wrangler');

const CREATE_TRACKERS = [
  'CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)',
  'CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at INTEGER NOT NULL)'
].join('; ');

function execute(sql, json = false) {
  const args = ['d1', 'execute', DB, '--local', '--command', sql];
  if (json) args.push('--json');
  const result = spawnSync(WRANGLER, args, { encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    console.error(result.stderr || result.stdout);
    process.exit(result.status ?? 1);
  }
  if (!json) return [];
  const start = result.stdout.indexOf('[');
  return start === -1 ? [] : JSON.parse(result.stdout.slice(start));
}

execute(CREATE_TRACKERS);

const tracked = new Set();
for (const results of execute(
  'SELECT name FROM d1_migrations; SELECT name FROM schema_migrations',
  true
)) {
  for (const row of results.results ?? []) tracked.add(String(row.name).replace(/\.sql$/, ''));
}

const files = readdirSync(DIR)
  .filter((name) => name.endsWith('.sql'))
  .sort();
const pending = files.filter((file) => !tracked.has(file.replace(/\.sql$/, '')));

if (pending.length === 0) {
  console.log('Skema lokal sudah mutakhir.');
  process.exit(0);
}

// Satu panggilan untuk semua migrasi tertunda: DDL lokal sudah IF NOT EXISTS,
// jadi pengulangan karena dua pelacak tidak konsisten tidak berbahaya.
const now = Date.now();
const script = [];
for (const file of pending) {
  const name = file.replace(/\.sql$/, '');
  const version = Number(file.slice(0, 4));
  script.push(readFileSync(join(DIR, file), 'utf8').trim());
  script.push(
    `INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (${version}, '${name}', ${now})`,
    `INSERT OR IGNORE INTO d1_migrations (name) VALUES ('${file}')`
  );
  console.log(`diterapkan: ${file}`);
}

execute(script.join(';\n'));
console.log(`${pending.length} migrasi diterapkan.`);

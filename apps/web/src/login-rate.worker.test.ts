import { afterEach, describe, expect, it, vi } from 'vitest';
import type { D1Database, Fetcher } from '@cloudflare/workers-types';
import { hashPassword } from './auth';
import { app, type Env } from './worker';

// r-74: rem global login + bucket IP-absen terpisah.
// Fake D1 meniru semantik consumeRateLimit: counter per key dalam window.
// Waktu dibekukan agar 31 login berurutan (PBKDF2 100k) tidak melewati
// window 60 dtk dan membuat test flaky di suite penuh.
const FROZEN_NOW = 1_800_000_000_000;
let nowSpy: ReturnType<typeof vi.spyOn> | null = null;

function freezeNow() {
  nowSpy = vi.spyOn(Date, 'now').mockReturnValue(FROZEN_NOW);
}

afterEach(() => {
  nowSpy?.mockRestore();
  nowSpy = null;
});

const SECRET = 'secret-yang-cukup-panjang';
const ORIGIN = { Origin: 'http://localhost' };

interface RateRow {
  count: number;
  window_start: number;
  expires_at: number;
}

function makeDb() {
  const rows = new Map<string, RateRow>();
  const calls: Array<{ sql: string; params: unknown[] }> = [];

  const db = {
    prepare(sql: string) {
      const call = { sql, params: [] as unknown[] };
      calls.push(call);
      const statement = {
        bind(...params: unknown[]) {
          call.params = params;
          return statement;
        },
        async first() {
          if (sql.includes('INSERT INTO rate_limits')) {
            const [key, now, expires] = call.params as [string, number, number];
            const existing = rows.get(key);
            const windowStart = now - 60_000;
            let row: RateRow;
            if (existing && existing.window_start > windowStart) {
              row = {
                count: existing.count + 1,
                window_start: existing.window_start,
                expires_at: existing.expires_at
              };
            } else {
              row = { count: 1, window_start: now, expires_at: expires };
            }
            rows.set(key, row);
            return { ...row } as never;
          }
          if (sql.includes('SELECT session_version FROM bots')) {
            return { session_version: 0 } as never;
          }
          return null as never;
        },
        async run() {
          return { success: true } as never;
        },
        async all() {
          return { results: [] } as never;
        }
      };
      return statement;
    },
    async batch(statements: Array<{ run: () => Promise<unknown> }>) {
      return Promise.all(statements.map((statement) => statement.run()));
    }
  } as unknown as D1Database;

  return { db, rows, calls };
}

async function makeEnv(db: D1Database): Promise<Env> {
  return {
    DB: db,
    ASSETS: { fetch: async () => new Response('asset') } as unknown as Fetcher,
    DASHBOARD_PASSWORD_HASH: await hashPassword('kata-sandi-benar', 100000),
    SESSION_SECRET: SECRET
  } as Env;
}

async function login(
  env: Env,
  ip: string | null,
  password = 'salah'
): Promise<Response> {
  const headers: Record<string, string> = { ...ORIGIN, 'Content-Type': 'application/json' };
  if (ip) headers['CF-Connecting-IP'] = ip;
  return app.request(
    '/api/auth/login',
    { method: 'POST', headers, body: JSON.stringify({ password }) },
    env
  );
}

describe('rem login global (r-74)', () => {
  it('banyak IP berbeda tetap kena rem global setelah 30 percobaan/menit', { timeout: 120_000 }, async () => {
    const fake = makeDb();
    freezeNow();
    const env = await makeEnv(fake.db);
    let lastStatus = 0;
    for (let i = 0; i < 31; i += 1) {
      const response = await login(env, `203.0.113.${i + 1}`);
      lastStatus = response.status;
      if (i < 30) expect(response.status).toBe(401);
    }
    expect(lastStatus).toBe(429);
    expect(fake.rows.get('login:__global__')?.count).toBe(31);
  });

  it('satu IP kena limiter per-IP (5/menit) jauh sebelum global', async () => {
    const fake = makeDb();
    freezeNow();
    const env = await makeEnv(fake.db);
    for (let i = 0; i < 5; i += 1) {
      const response = await login(env, '198.51.100.7');
      expect(response.status).toBe(401);
    }
    const sixth = await login(env, '198.51.100.7');
    expect(sixth.status).toBe(429);
  });

  it('request tanpa header IP memakai bucket __no_ip__, bukan shared local', async () => {
    const fake = makeDb();
    freezeNow();
    const env = await makeEnv(fake.db);
    const response = await login(env, null);
    expect(response.status).toBe(401);
    expect(fake.rows.has('login:__no_ip__')).toBe(true);
    expect(fake.rows.has('login:local')).toBe(false);
  });

  it('login benar dari IP baru di bawah batas tetap berhasil', async () => {
    const fake = makeDb();
    freezeNow();
    const env = await makeEnv(fake.db);
    const response = await login(env, '192.0.2.10', 'kata-sandi-benar');
    expect(response.status).toBe(200);
  });
});

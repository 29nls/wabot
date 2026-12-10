import { describe, expect, it } from 'vitest';
import type { D1Database, Fetcher } from '@cloudflare/workers-types';
import { app, type Env } from './worker';

const BOT_KEY = 'bot-key-uji-yang-panjang';
const GROUP = '628111-123@g.us';

/** Fake D1 minimal untuk jalur bot: rate limit lolos, grup dikenal, batch jalan. */
function botDb(): D1Database {
  return {
    prepare(sql: string) {
      const statement = {
        bind() {
          return statement;
        },
        async first() {
          if (sql.includes('INSERT INTO rate_limits')) {
            const now = Date.now();
            return { count: 1, window_start: now, expires_at: now + 60_000 } as never;
          }
          return null as never;
        },
        async run() {
          return { success: true, meta: { changes: 1 } } as never;
        },
        async all() {
          if (sql.includes('FROM groups')) {
            return { results: [{ jid: GROUP }] } as never;
          }
          return { results: [] } as never;
        }
      };
      return statement;
    },
    async batch(statements: Array<{ run: () => Promise<unknown> }>) {
      return Promise.all(statements.map((statement) => statement.run()));
    }
  } as unknown as D1Database;
}

function makeEnv(db: D1Database): Env {
  return {
    DB: db,
    ASSETS: {
      fetch: async () => new Response('asset')
    } as unknown as Fetcher,
    DASHBOARD_PASSWORD_HASH: 'pbkdf2$100000$c2FsdA$aGFzaA',
    SESSION_SECRET: 'secret-yang-cukup-panjang',
    BOT_API_KEY: BOT_KEY,
    BOT_ID: 'bot_1'
  };
}

function xpBody(count: number, pushName: string | null = null): string {
  return JSON.stringify({
    updates: Array.from({ length: count }, (_, i) => ({
      group_jid: GROUP,
      user_jid: `628${1000000000 + i}@s.whatsapp.net`,
      push_name: pushName,
      delta: 5
    }))
  });
}

describe('batas body endpoint bot', () => {
  it('batch XP 50 entri (>4096 byte) diterima, bukan 413', async () => {
    const body = xpBody(50);
    expect(new TextEncoder().encode(body).byteLength).toBeGreaterThan(4096);

    const response = await app.request(
      '/api/bot/members/xp',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${BOT_KEY}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': 'uji-body-xp-50'
        },
        body
      },
      makeEnv(botDb())
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      ok: true,
      data: { applied: true, count: 50 }
    });
  });

  it('sync 40 grup (>4096 byte) diterima, bukan 413', async () => {
    const body = JSON.stringify({
      groups: Array.from({ length: 40 }, (_, i) => ({
        jid: `628${1000000000 + i}-1234567890@g.us`,
        name: `Grup ${'nama-panjang-'.repeat(4)}${i}`,
        member_count: 25,
        owner_jid: null
      })),
      complete: false
    });
    expect(new TextEncoder().encode(body).byteLength).toBeGreaterThan(4096);

    const response = await app.request(
      '/api/bot/groups/sync',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${BOT_KEY}`,
          'Content-Type': 'application/json'
        },
        body
      },
      makeEnv(botDb())
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      ok: true,
      data: { synced: 40 }
    });
  });

  it('body bot di atas 128 KB tetap ditolak 413', async () => {
    const body = xpBody(50, 'x'.repeat(3000));
    expect(new TextEncoder().encode(body).byteLength).toBeGreaterThan(128 * 1024);

    const response = await app.request(
      '/api/bot/members/xp',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${BOT_KEY}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': 'uji-body-xp-besar'
        },
        body
      },
      makeEnv(botDb())
    );

    expect(response.status).toBe(413);
  });
});

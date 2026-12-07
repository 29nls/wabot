import { describe, expect, it } from 'vitest';
import type { D1Database, Fetcher } from '@cloudflare/workers-types';
import { signSession } from './auth';
import { app, type Env } from './worker';

const SECRET = 'secret-yang-cukup-panjang';
const CSRF = 'csrf-token-uji';
const ORIGIN = { Origin: 'http://localhost' };
const JID = '120363012345678901@g.us';
const CMD_ID = 'cmd_existing';

function fakeDb(options: { duplicate?: boolean } = {}) {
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
          if (sql.includes('SELECT session_version FROM bots')) return { session_version: 0 } as never;
          if (sql.includes('FROM commands c')) return { id: CMD_ID, group_jid: JID } as never;
          if (sql.includes('SELECT jid FROM groups')) return { jid: JID } as never;
          return null as never;
        },
        async run() {
          if (
            options.duplicate &&
            (sql.startsWith('INSERT INTO commands') || sql.startsWith('UPDATE commands'))
          ) {
            throw new Error('UNIQUE constraint failed: commands.group_jid, commands.trigger');
          }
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

  return { db, calls };
}

function makeEnv(db: D1Database): Env {
  return {
    DB: db,
    ASSETS: { fetch: async () => new Response('asset') } as unknown as Fetcher,
    DASHBOARD_PASSWORD_HASH: 'pbkdf2$100000$c2FsdA$aGFzaA',
    SESSION_SECRET: SECRET
  };
}

async function sessionCookie(): Promise<string> {
  const now = Date.now();
  const token = await signSession(
    { sub: 'owner', iat: now, exp: now + 60_000, csrf: CSRF, session_version: 0 },
    SECRET
  );
  return `wabot_session=${token}`;
}

async function headers(): Promise<Record<string, string>> {
  return {
    ...ORIGIN,
    'Content-Type': 'application/json',
    'X-CSRF-Token': CSRF,
    Cookie: await sessionCookie()
  };
}

describe('validasi trigger custom command', () => {
  it('PATCH rename ke trigger existing -> 409 duplicate_trigger', async () => {
    const response = await app.request(
      `/api/commands/${CMD_ID}`,
      {
        method: 'PATCH',
        headers: await headers(),
        body: JSON.stringify({ trigger: 'halo' })
      },
      makeEnv(fakeDb({ duplicate: true }).db)
    );

    expect(response.status).toBe(409);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe('duplicate_trigger');
  });

  it('PATCH rename ke builtin ping -> 400 invalid_request tanpa UPDATE', async () => {
    const fake = fakeDb();
    const response = await app.request(
      `/api/commands/${CMD_ID}`,
      {
        method: 'PATCH',
        headers: await headers(),
        body: JSON.stringify({ trigger: 'Ping' })
      },
      makeEnv(fake.db)
    );

    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe('invalid_request');
    expect(fake.calls.some((call) => call.sql.startsWith('UPDATE commands'))).toBe(false);
  });

  it('POST trigger builtin kick -> 400 invalid_request tanpa INSERT', async () => {
    const fake = fakeDb();
    const response = await app.request(
      `/api/groups/${encodeURIComponent(JID)}/commands`,
      {
        method: 'POST',
        headers: await headers(),
        body: JSON.stringify({ trigger: 'kick', response: 'tendang' })
      },
      makeEnv(fake.db)
    );

    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe('invalid_request');
    expect(fake.calls.some((call) => call.sql.startsWith('INSERT INTO commands'))).toBe(false);
  });

  it('PATCH rename sah -> 200', async () => {
    const response = await app.request(
      `/api/commands/${CMD_ID}`,
      {
        method: 'PATCH',
        headers: await headers(),
        body: JSON.stringify({ trigger: 'halo2' })
      },
      makeEnv(fakeDb().db)
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: { trigger: string } };
    expect(body.data.trigger).toBe('halo2');
  });
});

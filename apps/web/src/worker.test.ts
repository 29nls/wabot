import { describe, expect, it } from 'vitest';
import type { D1Database, Fetcher } from '@cloudflare/workers-types';
import { signSession } from './auth';
import { app, type Env } from './worker';
import { signSession, type SessionPayload } from './auth';

function fakeDb(result: unknown = { ok: 1 }, throws = false): D1Database {
  return {
    prepare: () => ({
      first: async () => {
        if (throws) throw new Error('database down');
        return result;
      },
      bind: () => ({
        first: async () => {
          if (throws) throw new Error('database down');
          return result;
        }
      })
    })
  } as unknown as D1Database;
}

function makeEnv(overrides: Partial<Env> = {}): Env {
  return {
    DB: fakeDb(),
    ASSETS: {
      fetch: async () => new Response('asset')
    } as unknown as Fetcher,
    DASHBOARD_PASSWORD_HASH: 'pbkdf2$100000$c2FsdA$aGFzaA',
    SESSION_SECRET: 'secret-yang-cukup-panjang',
    APP_ORIGIN: 'http://localhost:8787',
    ...overrides
  };
}

describe('worker routes', () => {
  it('returns health with security and cache headers', async () => {
    const response = await app.request('/api/health', {}, makeEnv());
    const body = (await response.json()) as { ok: boolean; data: { database: string } };

    expect(response.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.data.database).toBe('ok');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('content-security-policy')).toContain("script-src 'self'");
  });

  it('returns 503 when D1 is unavailable', async () => {
    const response = await app.request('/api/health', {}, makeEnv({ DB: fakeDb(undefined, true) }));

    expect(response.status).toBe(503);
  });

  it('rejects login without a same-origin header', async () => {
    const response = await app.request(
      '/api/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'uji' })
      },
      makeEnv()
    );

    expect(response.status).toBe(403);
  });

  it('rejects login when APP_ORIGIN is not set but Origin is foreign', async () => {
    const response = await app.request(
      '/api/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
        body: JSON.stringify({ password: 'uji' })
      },
      makeEnv({ APP_ORIGIN: undefined })
    );

    expect(response.status).toBe(403);
  });

  it('rejects malformed login bodies', async () => {
    const response = await app.request(
      '/api/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:8787' },
        body: '{'
      },
      makeEnv()
    );

    expect(response.status).toBe(400);
  });

  it('requires a session for the session endpoint', async () => {
    const response = await app.request('/api/session', {}, makeEnv());

    expect(response.status).toBe(401);
  });

  // Mode kegagalan per-SELECT untuk /api/session: throw pada SELECT bots /
  // pair_requests harus menjadi 503 parsial ber-flag, BUKAN 200 bot=null
  // yang sama dengan baris absen.
  function sessionDb(mode: 'throw-bot' | 'throw-pair' | 'absent' | 'present'): D1Database {
    return {
      prepare: (sql: string) => {
        const stmt = {
          bind: () => stmt,
          first: async () => {
            if (sql.includes('SELECT session_version FROM bots')) return { session_version: 0 };
            if (sql.includes('SELECT status, last_seen_at, phone_jid FROM bots')) {
              if (mode === 'throw-bot') throw new Error('database down');
              if (mode === 'absent') return null;
              return { status: 'connected', last_seen_at: Date.now(), phone_jid: null };
            }
            if (sql.includes('FROM pair_requests')) {
              if (mode === 'throw-pair') throw new Error('database down');
              return null;
            }
            return null;
          }
        };
        return stmt;
      }
    } as unknown as D1Database;
  }

  async function sessionCookie(): Promise<string> {
    const now = Date.now();
    const token = await signSession(
      { sub: 'owner', iat: now, exp: now + 60_000, csrf: 'csrf-uji', session_version: 0 },
      'secret-yang-cukup-panjang'
    );
    return `wabot_session=${token}`;
  }

  it('returns 503 partial with known flags when the bots SELECT throws', async () => {
    const response = await app.request(
      '/api/session',
      { headers: { Cookie: await sessionCookie() } },
      makeEnv({ DB: sessionDb('throw-bot') })
    );
    const body = (await response.json()) as {
      ok: boolean;
      data: { authenticated: boolean; bot: unknown; bot_status_known: boolean; pair_request_known: boolean };
    };

    expect(response.status).toBe(503);
    expect(body.ok).toBe(true);
    expect(body.data.authenticated).toBe(true);
    expect(body.data.bot).toBeNull();
    expect(body.data.bot_status_known).toBe(false);
    expect(body.data.pair_request_known).toBe(true);
  });

  it('returns 503 partial with known flags when the pair_requests SELECT throws', async () => {
    const response = await app.request(
      '/api/session',
      { headers: { Cookie: await sessionCookie() } },
      makeEnv({ DB: sessionDb('throw-pair') })
    );
    const body = (await response.json()) as {
      ok: boolean;
      data: { bot: { status: string } | null; pair_request: unknown; bot_status_known: boolean; pair_request_known: boolean };
    };

    expect(response.status).toBe(503);
    expect(body.data.bot?.status).toBe('connected');
    expect(body.data.pair_request).toBeNull();
    expect(body.data.bot_status_known).toBe(true);
    expect(body.data.pair_request_known).toBe(false);
  });

  it('returns 200 with known flags when the bot row is absent (not a DB failure)', async () => {
    const response = await app.request(
      '/api/session',
      { headers: { Cookie: await sessionCookie() } },
      makeEnv({ DB: sessionDb('absent') })
    );
    const body = (await response.json()) as {
      ok: boolean;
      data: { bot: unknown; bot_status_known: boolean; pair_request_known: boolean };
    };

    expect(response.status).toBe(200);
    expect(body.data.bot).toBeNull();
    expect(body.data.bot_status_known).toBe(true);
    expect(body.data.pair_request_known).toBe(true);
  });

  it('reports pending schema without failing health', async () => {
    const db = {
      prepare: (sql: string) => ({
        first: async () => {
          if (sql.includes('schema_migrations')) throw new Error('no such table');
          return { ok: 1 };
        }
      })
    } as unknown as D1Database;

    const response = await app.request('/api/health', {}, makeEnv({ DB: db }));
    const body = (await response.json()) as {
      data: { status: string; schema: string; schema_version: number };
    };

    expect(response.status).toBe(200);
    expect(body.data.status).toBe('degraded');
    expect(body.data.schema).toBe('missing');
    expect(body.data.schema_version).toBe(5);
  });

  it('rejects schema bootstrap without a session', async () => {
    const response = await app.request(
      '/api/admin/schema',
      { method: 'POST', headers: { Origin: 'http://localhost:8787' } },
      makeEnv({ SCHEMA_BOOTSTRAP: 'true' })
    );

    expect(response.status).toBe(401);
  });

  it('rejects schema bootstrap when the feature flag is off', async () => {
    const response = await app.request(
      '/api/admin/schema',
      { method: 'POST', headers: { Origin: 'http://localhost:8787' } },
      makeEnv()
    );

    // Tanpa sesi, 401 lebih dulu; flag tidak boleh membuka akses tanpa login.
    expect(response.status).toBe(401);
  });

  it('returns 503 schema_pending when schema bootstrap is locked by another process', async () => {
    const payload: SessionPayload = {
      sub: 'owner',
      iat: Date.now(),
      exp: Date.now() + 60000,
      csrf: 'csrf-token',
      session_version: 0
    };
    const token = await signSession(payload, 'secret-yang-cukup-panjang');
    const db = {
      prepare: (sql: string) => ({
        bind: () => ({
          first: async () => {
            if (sql.includes('session_version FROM bots')) return { session_version: 0 };
            return null; // kunci schema_bootstrap gagal diklaim
          }
        }),
        first: async () => {
          if (sql.includes('session_version FROM bots')) return { session_version: 0 };
          if (sql.includes('MAX(version)')) return { version: 1 };
          return null;
        }
      }),
      batch: async () => []
    } as unknown as D1Database;

    const response = await app.request(
      '/api/admin/schema',
      {
        method: 'POST',
        headers: {
          Origin: 'http://localhost:8787',
          Cookie: `wabot_session=${token}`,
          'X-CSRF-Token': 'csrf-token'
        }
      },
      makeEnv({ DB: db, SCHEMA_BOOTSTRAP: 'true' })
    );

    const body = (await response.json()) as { ok: boolean; error: { code: string; locked: boolean } };
    expect(response.status).toBe(503);
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe('schema_pending');
    expect(body.error.locked).toBe(true);
  });

  it('returns JSON 404 for unknown API routes', async () => {
    const response = await app.request('/api/tidak-ada', {}, makeEnv());
    const body = (await response.json()) as { ok: boolean; error: { code: string } };

    expect(response.status).toBe(404);
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe('not_found');
  });
});

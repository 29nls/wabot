import { describe, expect, it } from 'vitest';
import type { D1Database, Fetcher } from '@cloudflare/workers-types';
import { app, type Env } from './worker';

const GROUP = '120363012345678901@g.us';
const USER = '628111222333@s.whatsapp.net';
const MEMBER = { user_jid: USER, push_name: 'Uji', xp: 250, level: 2, message_count: 40 };
const TOP = [
  MEMBER,
  { user_jid: '628222@s.whatsapp.net', push_name: 'Dua', xp: 100, level: 1, message_count: 10 }
];

function fakeDb(options: { member?: typeof MEMBER | null; top?: typeof TOP } = {}) {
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
            const now = Date.now();
            return { count: 1, window_start: now, expires_at: now + 60_000 } as never;
          }
          if (sql.includes('FROM members WHERE group_jid')) return (options.member ?? null) as never;
          return null as never;
        },
        async run() {
          return { success: true } as never;
        },
        async all() {
          return { results: options.top ?? [] } as never;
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

function makeEnv(db: D1Database, extra: Partial<Env> = {}): Env {
  return {
    DB: db,
    ASSETS: { fetch: async () => new Response('asset') } as unknown as Fetcher,
    DASHBOARD_PASSWORD_HASH: 'pbkdf2$100000$c2FsdA$aGFzaA',
    SESSION_SECRET: 'secret-yang-cukup-panjang',
    BOT_API_KEY: 'bot-key-uji-yang-panjang',
    ...extra
  };
}

const AUTH = { Authorization: 'Bearer bot-key-uji-yang-panjang' };

describe('GET /api/bot/members/level', () => {
  it('member ada: 200 dengan baris member', async () => {
    const fake = fakeDb({ member: MEMBER });
    const response = await app.request(
      `/api/bot/members/level?group_jid=${GROUP}&user_jid=${USER}`,
      { headers: AUTH },
      makeEnv(fake.db)
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ data: { member: MEMBER } });
  });

  it('member tidak ada: 200 dengan member null', async () => {
    const fake = fakeDb({ member: null });
    const response = await app.request(
      `/api/bot/members/level?group_jid=${GROUP}&user_jid=${USER}`,
      { headers: AUTH },
      makeEnv(fake.db)
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ data: { member: null } });
  });

  it('group_jid invalid: 400', async () => {
    const fake = fakeDb({ member: MEMBER });
    const response = await app.request(
      `/api/bot/members/level?group_jid=${USER}&user_jid=${USER}`,
      { headers: AUTH },
      makeEnv(fake.db)
    );
    expect(response.status).toBe(400);
  });

  it('user_jid tanpa @: 400', async () => {
    const fake = fakeDb({ member: MEMBER });
    const response = await app.request(
      `/api/bot/members/level?group_jid=${GROUP}&user_jid=tanpa-at`,
      { headers: AUTH },
      makeEnv(fake.db)
    );
    expect(response.status).toBe(400);
  });
});

describe('GET /api/bot/members/top', () => {
  it('mengembalikan urutan xp desc apa adanya dari query', async () => {
    const fake = fakeDb({ top: TOP });
    const response = await app.request(
      `/api/bot/members/top?group_jid=${GROUP}&limit=2`,
      { headers: AUTH },
      makeEnv(fake.db)
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: { members: Array<{ xp: number }> } };
    expect(body.data.members[0].xp).toBeGreaterThan(body.data.members[1].xp);
    expect(body.data.members).toHaveLength(2);
  });

  it('limit di-clamp 1-10 oleh handler', async () => {
    const cases: Array<{ query: string; expectedBind: number }> = [
      { query: 'limit=99', expectedBind: 10 },
      { query: 'limit=0', expectedBind: 1 },
      { query: 'limit=abc', expectedBind: 5 },
      { query: '', expectedBind: 5 }
    ];
    for (const { query, expectedBind } of cases) {
      const fake = fakeDb({ top: TOP });
      const suffix = query ? `&${query}` : '';
      const response = await app.request(
        `/api/bot/members/top?group_jid=${GROUP}${suffix}`,
        { headers: AUTH },
        makeEnv(fake.db)
      );
      expect(response.status).toBe(200);
      const bindCall = fake.calls.find((call) => call.sql.includes('ORDER BY xp DESC'));
      expect(bindCall?.params[1]).toBe(expectedBind);
    }
  });

  it('group_jid invalid: 400', async () => {
    const fake = fakeDb({ top: TOP });
    const response = await app.request(
      `/api/bot/members/top?group_jid=${USER}`,
      { headers: AUTH },
      makeEnv(fake.db)
    );
    expect(response.status).toBe(400);
  });
});

// r-58: expiry kunci previous + audit terpisah + log tanpa prefix kunci.
describe('bot key previous expiry (r-58)', () => {
  const PREVIOUS = 'bot-key-sebelumnya';
  const PATH = `/api/bot/members/top?group_jid=${GROUP}`;

  function envWithPrevious(until?: string): Env {
    return makeEnv(fakeDb({ top: TOP }).db, {
      BOT_API_KEY_PREVIOUS: PREVIOUS,
      ...(until ? { BOT_API_KEY_PREVIOUS_UNTIL: until } : {})
    });
  }

  it('previous sebelum tenggat diterima', async () => {
    const fake = fakeDb({ top: TOP });
    const env = makeEnv(fake.db, {
      BOT_API_KEY_PREVIOUS: PREVIOUS,
      BOT_API_KEY_PREVIOUS_UNTIL: String(Date.now() + 60_000)
    });
    const response = await app.request(
      PATH,
      { headers: { Authorization: `Bearer ${PREVIOUS}` } },
      env
    );
    expect(response.status).toBe(200);
  });

  it('previous kedaluwarsa ditolak 401', async () => {
    const fake = fakeDb({ top: TOP });
    const env = makeEnv(fake.db, {
      BOT_API_KEY_PREVIOUS: PREVIOUS,
      BOT_API_KEY_PREVIOUS_UNTIL: String(Date.now() - 1_000)
    });
    const response = await app.request(
      PATH,
      { headers: { Authorization: `Bearer ${PREVIOUS}` } },
      env
    );
    expect(response.status).toBe(401);
  });

  it('previous tanpa tenggat ditolak 401 (fail-closed)', async () => {
    const fake = fakeDb({ top: TOP });
    const env = makeEnv(fake.db, { BOT_API_KEY_PREVIOUS: PREVIOUS });
    const response = await app.request(
      PATH,
      { headers: { Authorization: `Bearer ${PREVIOUS}` } },
      env
    );
    expect(response.status).toBe(401);
  });

  it('log penolakan tidak memuat prefix kunci', async () => {
    const fake = fakeDb({ top: TOP });
    const response = await app.request(
      PATH,
      { headers: { Authorization: 'Bearer kunci-upaya-penyerang-1234' } },
      makeEnv(fake.db)
    );
    expect(response.status).toBe(401);
    const logCall = fake.calls.find((call) => call.sql.includes('INSERT INTO events'));
    expect(logCall).toBeDefined();
    const meta = String(logCall?.params[3] ?? '');
    expect(meta).not.toContain('kunci');
    expect(meta).not.toContain('upaya');
    expect(meta).not.toContain('peny');
    expect(meta).toContain('present');
  });

  it('penggunaan previous yang diterima menulis audit key_class previous', async () => {
    const fake = fakeDb({ top: TOP });
    const env = makeEnv(fake.db, {
      BOT_API_KEY_PREVIOUS: PREVIOUS,
      BOT_API_KEY_PREVIOUS_UNTIL: String(Date.now() + 60_000)
    });
    const response = await app.request(
      PATH,
      { headers: { Authorization: `Bearer ${PREVIOUS}` } },
      env
    );
    expect(response.status).toBe(200);
    const auditCall = fake.calls.find((call) =>
      call.sql.includes('INSERT INTO events') && String(call.params[3] ?? '').includes('previous')
    );
    expect(auditCall).toBeDefined();
  });

  void envWithPrevious;
});

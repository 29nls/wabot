import { describe, expect, it } from 'vitest';
import type { D1Database, Fetcher } from '@cloudflare/workers-types';
import { signSession } from './auth';
import worker, { app, type Env } from './worker';

const SECRET = 'secret-yang-cukup-panjang';
const CSRF = 'csrf-token-uji';
const BOT_KEY = 'bot-key-uji-yang-panjang';
const ORIGIN = { Origin: 'http://localhost' };
const GROUP = '628111-123@g.us';
const FOREIGN_GROUP = '628999-999@g.us';
const OWN_ID = 'sm_own_1';
const FOREIGN_ID = 'sm_foreign_1';
const NOW = Date.now();

interface FakeCall {
  sql: string;
  params: unknown[];
}

function scheduleDb(repeatSec = 3600): { db: D1Database; calls: FakeCall[] } {
  const calls: FakeCall[] = [];
  const claimedKeys = new Set<string>();

  function first(sql: string, params: unknown[]): unknown {
    if (sql.includes('SELECT session_version FROM bots')) return { session_version: 0 };
    if (sql.includes('INSERT INTO rate_limits')) {
      return { count: 1, window_start: Number(params[1] ?? Date.now()), expires_at: Date.now() + 60_000 };
    }
    if (sql.includes('FROM groups WHERE jid = ?1 AND bot_id = ?2')) {
      return params[0] === GROUP && params[1] === 'bot_1' ? { jid: GROUP } : null;
    }
    if (sql.includes('SELECT id FROM scheduled_messages WHERE id = ?1 AND bot_id = ?2')) {
      return params[0] === OWN_ID && params[1] === 'bot_1' ? { id: OWN_ID } : null;
    }
    if (sql.includes('AND enabled = 1 AND next_run_at <= ?3')) {
      return params[0] === OWN_ID && params[1] === 'bot_1'
        ? { id: OWN_ID, repeat_sec: repeatSec, next_run_at: NOW - 1000 }
        : null;
    }
    if (sql.includes('FROM scheduled_messages WHERE id = ?1 AND bot_id = ?2')) {
      return params[0] === OWN_ID && params[1] === 'bot_1'
        ? { id: OWN_ID, repeat_sec: repeatSec, next_run_at: NOW - 1000 }
        : null;
    }
    return null;
  }

  function all(sql: string, params: unknown[]): unknown[] {
    if (sql.includes('FROM scheduled_messages WHERE bot_id = ?1 AND group_jid = ?2')) {
      return params[0] === 'bot_1' && params[1] === GROUP
        ? [{ id: OWN_ID, group_jid: GROUP, message: 'halo', next_run_at: NOW, repeat_sec: 0, enabled: 1 }]
        : [];
    }
    if (sql.includes('FROM scheduled_messages s')) {
      return params[0] === 'bot_1'
        ? [{ id: OWN_ID, group_jid: GROUP, message: 'halo', repeat_sec: 0, next_run_at: NOW }]
        : [];
    }
    return [];
  }

  const db = {
    prepare(sql: string) {
      const call: FakeCall = { sql, params: [] };
      calls.push(call);
      const statement = {
        bind(...params: unknown[]) {
          call.params = params;
          return statement;
        },
        async first() {
          return (first(sql, call.params) ?? null) as never;
        },
        async run() {
          if (sql.includes('INSERT INTO bot_idempotency')) {
            const key = String(call.params[0] ?? '');
            if (claimedKeys.has(key)) {
              return { success: true, meta: { changes: 0 } } as never;
            }
            claimedKeys.add(key);
            return { success: true, meta: { changes: 1 } } as never;
          }
          return { success: true, meta: { changes: 1 } } as never;
        },
        async all() {
          return { results: all(sql, call.params) } as never;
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
    SESSION_SECRET: SECRET,
    BOT_API_KEY: BOT_KEY,
    BOT_ID: 'bot_1'
  };
}

async function cookie(): Promise<string> {
  const now = Date.now();
  const token = await signSession(
    { sub: 'owner', iat: now, exp: now + 60_000, csrf: CSRF, session_version: 0 },
    SECRET
  );
  return `wabot_session=${token}`;
}

function headers(cookieValue: string): Record<string, string> {
  return { ...ORIGIN, 'Content-Type': 'application/json', 'X-CSRF-Token': CSRF, Cookie: cookieValue };
}

function botHeaders(): Record<string, string> {
  return { Authorization: `Bearer ${BOT_KEY}`, 'Content-Type': 'application/json' };
}

function jsonRequest(path: string, init: RequestInit, db: D1Database): Promise<Response> | Response {
  return app.request(path, init, makeEnv(db));
}

describe('schedules CRUD', () => {
  it('GET mengembalikan jadwal milik grup sendiri', async () => {
    const response = await jsonRequest(
      `/api/groups/${encodeURIComponent(GROUP)}/schedules`,
      { headers: { Cookie: await cookie() } },
      scheduleDb().db
    );
    const body = (await response.json()) as { ok: boolean; data: unknown[] };
    expect(response.status).toBe(200);
    expect(body.data).toHaveLength(1);
  });

  it('GET grup bot lain 404', async () => {
    const response = await jsonRequest(
      `/api/groups/${encodeURIComponent(FOREIGN_GROUP)}/schedules`,
      { headers: { Cookie: await cookie() } },
      scheduleDb().db
    );
    expect(response.status).toBe(404);
  });

  it('POST membuat jadwal dengan scope bot', async () => {
    const fake = scheduleDb();
    const response = await jsonRequest(
      `/api/groups/${encodeURIComponent(GROUP)}/schedules`,
      {
        method: 'POST',
        headers: headers(await cookie()),
        body: JSON.stringify({ message: 'Halo', next_run_at: NOW + 60_000, repeat_sec: 3600 })
      },
      fake.db
    );
    expect(response.status).toBe(201);
    const insert = fake.calls.find((call) => call.sql.includes('INSERT INTO scheduled_messages'));
    expect(insert?.params[1]).toBe('bot_1');
    expect(insert?.params[2]).toBe(GROUP);
  });

  it('POST menolak repeat_sec di luar batas', async () => {
    const response = await jsonRequest(
      `/api/groups/${encodeURIComponent(GROUP)}/schedules`,
      {
        method: 'POST',
        headers: headers(await cookie()),
        body: JSON.stringify({ message: 'Halo', next_run_at: NOW, repeat_sec: 999_999_999 })
      },
      scheduleDb().db
    );
    expect(response.status).toBe(400);
  });

  it('POST menolak field tak dikenal', async () => {
    const response = await jsonRequest(
      `/api/groups/${encodeURIComponent(GROUP)}/schedules`,
      {
        method: 'POST',
        headers: headers(await cookie()),
        body: JSON.stringify({ message: 'Halo', next_run_at: NOW, bot_id: 'bot_other' })
      },
      scheduleDb().db
    );
    expect(response.status).toBe(400);
  });

  it('PATCH hanya menerima field whitelist', async () => {
    const response = await jsonRequest(
      `/api/schedules/${OWN_ID}`,
      {
        method: 'PATCH',
        headers: headers(await cookie()),
        body: JSON.stringify({ message: 'Baru', bot_id: 'bot_other' })
      },
      scheduleDb().db
    );
    expect(response.status).toBe(400);
  });

  it('PATCH memperbarui jadwal sendiri', async () => {
    const fake = scheduleDb();
    const response = await jsonRequest(
      `/api/schedules/${OWN_ID}`,
      {
        method: 'PATCH',
        headers: headers(await cookie()),
        body: JSON.stringify({ enabled: false, message: 'Baru' })
      },
      fake.db
    );
    expect(response.status).toBe(200);
    expect(fake.calls.some((call) => call.sql.includes('UPDATE scheduled_messages SET'))).toBe(true);
  });

  it('PATCH jadwal bot lain 404', async () => {
    const response = await jsonRequest(
      `/api/schedules/${FOREIGN_ID}`,
      {
        method: 'PATCH',
        headers: headers(await cookie()),
        body: JSON.stringify({ message: 'Baru' })
      },
      scheduleDb().db
    );
    expect(response.status).toBe(404);
  });

  it('DELETE jadwal sendiri berhasil', async () => {
    const fake = scheduleDb();
    const response = await jsonRequest(
      `/api/schedules/${OWN_ID}`,
      { method: 'DELETE', headers: headers(await cookie()) },
      fake.db
    );
    expect(response.status).toBe(200);
    expect(fake.calls.some((call) => call.sql.includes('DELETE FROM scheduled_messages'))).toBe(true);
  });

  it('DELETE jadwal bot lain 404', async () => {
    const response = await jsonRequest(
      `/api/schedules/${FOREIGN_ID}`,
      { method: 'DELETE', headers: headers(await cookie()) },
      scheduleDb().db
    );
    expect(response.status).toBe(404);
  });
});

describe('schedules bot', () => {
  it('GET schedules tanpa Bearer 401 dan tidak menyentuh D1', async () => {
    const fake = scheduleDb();
    const response = await jsonRequest('/api/bot/schedules', {}, fake.db);
    expect(response.status).toBe(401);
    expect(fake.calls.some((call) => call.sql.includes('scheduled_messages'))).toBe(false);
  });

  it('POST maintenance tanpa Bearer 401 tanpa satu pun DELETE', async () => {
    const fake = scheduleDb();
    const response = await jsonRequest(
      '/api/bot/maintenance',
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' },
      fake.db
    );
    expect(response.status).toBe(401);
    expect(fake.calls.some((call) => call.sql.startsWith('DELETE'))).toBe(false);
  });

  it('GET hanya mengembalikan jadwal jatuh tempo milik bot', async () => {
    const fake = scheduleDb();
    const response = await jsonRequest('/api/bot/schedules', { headers: botHeaders() }, fake.db);
    const body = (await response.json()) as { data: { schedules: unknown[] } };
    expect(response.status).toBe(200);
    expect(body.data.schedules).toHaveLength(1);
    expect(fake.calls.find((call) => call.sql.includes('FROM scheduled_messages s'))?.params[0]).toBe(
      'bot_1'
    );
  });

  it('POST executed memajukan jadwal berulang', async () => {
    const fake = scheduleDb();
    const response = await jsonRequest(
      `/api/bot/schedules/${OWN_ID}/executed`,
      { method: 'POST', headers: botHeaders(), body: JSON.stringify({ ok: true }) },
      fake.db
    );
    const body = (await response.json()) as { data: { next_run_at: number; enabled: boolean } };
    expect(response.status).toBe(200);
    expect(body.data.enabled).toBe(true);
    expect(body.data.next_run_at).toBeGreaterThan(NOW);
  });

  it('claim hanya mengambil jadwal jatuh tempo dan tidak menonaktifkan sekali jalan', async () => {
    const fake = scheduleDb(0);
    const response = await jsonRequest(
      `/api/bot/schedules/${OWN_ID}/claim`,
      { method: 'POST', headers: botHeaders(), body: '{}' },
      fake.db
    );
    const body = (await response.json()) as { data: { claimed: boolean; next_run_at: number } };
    expect(response.status).toBe(200);
    expect(body.data.claimed).toBe(true);

    const select = fake.calls.find((call) => call.sql.includes('AND enabled = 1 AND next_run_at <= ?3'));
    expect(select?.params[2]).toBeGreaterThanOrEqual(NOW);

    const update = fake.calls.find((call) => call.sql.includes('UPDATE scheduled_messages SET next_run_at'));
    expect(update?.sql).not.toContain('enabled =');
    expect(update?.params[2]).toBeGreaterThan(NOW);
    expect(body.data.next_run_at).toBeGreaterThan(NOW);
  });

  it('executed ok:false mengembalikan next_run_at jadwal sekali jalan', async () => {
    const fake = scheduleDb(0);
    const response = await jsonRequest(
      `/api/bot/schedules/${OWN_ID}/executed`,
      { method: 'POST', headers: botHeaders(), body: JSON.stringify({ ok: false }) },
      fake.db
    );
    const body = (await response.json()) as { data: { retry: boolean } };
    expect(response.status).toBe(200);
    expect(body.data.retry).toBe(true);
    const update = fake.calls.find((call) => call.sql.includes('SET last_run_at = ?2, next_run_at = ?3, enabled = 1'));
    expect(update?.params[2]).toBeGreaterThanOrEqual(NOW);
  });

  it('executed ok:true menonaktifkan jadwal sekali jalan', async () => {
    const fake = scheduleDb(0);
    const response = await jsonRequest(
      `/api/bot/schedules/${OWN_ID}/executed`,
      { method: 'POST', headers: botHeaders(), body: JSON.stringify({ ok: true }) },
      fake.db
    );
    const body = (await response.json()) as { data: { next_run_at: number; enabled: boolean } };
    expect(response.status).toBe(200);
    expect(body.data.enabled).toBe(false);
    expect(body.data.next_run_at).toBeGreaterThanOrEqual(NOW);
  });

  it('POST executed jadwal bot lain 404', async () => {
    const response = await jsonRequest(
      `/api/bot/schedules/${FOREIGN_ID}/executed`,
      { method: 'POST', headers: botHeaders(), body: JSON.stringify({ ok: true }) },
      scheduleDb().db
    );
    expect(response.status).toBe(404);
  });

  it('POST maintenance membersihkan semua tabel retensi', async () => {
    const fake = scheduleDb();
    const response = await jsonRequest(
      '/api/bot/maintenance',
      { method: 'POST', headers: botHeaders(), body: JSON.stringify({}) },
      fake.db
    );
    const body = (await response.json()) as { data: Record<string, number> };
    expect(response.status).toBe(200);
    expect(body.data.events).toBe(1);
    expect(fake.calls.some((call) => call.sql.includes('DELETE FROM audit_log'))).toBe(true);
    expect(fake.calls.some((call) => call.sql.includes('DELETE FROM daily_stats'))).toBe(true);
    expect(fake.calls.some((call) => call.sql.includes('DELETE FROM mutes'))).toBe(true);
  });

  it('scheduled cron menjalankan purge yang sama tanpa Bearer', async () => {
    const fake = scheduleDb();
    await worker.scheduled(
      { cron: '17 3 * * *', scheduledTime: NOW } as never,
      makeEnv(fake.db),
      { waitUntil: () => undefined } as never
    );
    const deletes = fake.calls.filter((call) => call.sql.startsWith('DELETE'));
    expect(deletes.map((call) => call.sql.split(' ')[2])).toEqual([
      'events',
      'audit_log',
      'daily_stats',
      'rate_limits',
      'bot_idempotency',
      'mutes'
    ]);
    const dailyStats = fake.calls.find((call) => call.sql.includes('DELETE FROM daily_stats'));
    expect(dailyStats?.params[1]).toBe('bot_1');
    const idempotency = fake.calls.find((call) => call.sql.includes('DELETE FROM bot_idempotency'));
    expect(idempotency?.params[0]).toBe('bot_1');
  });
});

describe('hardening', () => {
  it('menolak body non-JSON dengan 415', async () => {
    const response = await app.request(
      '/api/bot/maintenance',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${BOT_KEY}`, 'Content-Type': 'text/plain' },
        body: 'halo'
      },
      makeEnv(scheduleDb().db)
    );
    expect(response.status).toBe(415);
  });

  it('menambah HSTS pada permintaan https', async () => {
    const response = await app.request('https://wabot.example/api/health', {}, makeEnv(scheduleDb().db));
    expect(response.headers.get('Strict-Transport-Security')).toContain('max-age=31536000');
  });

  it('tidak menambah HSTS pada http lokal', async () => {
    const response = await app.request('http://localhost/api/health', {}, makeEnv(scheduleDb().db));
    expect(response.headers.get('Strict-Transport-Security')).toBeNull();
  });

  it('menolak bot_id body yang bukan milik kunci', async () => {
    const response = await jsonRequest(
      '/api/bot/events',
      {
        method: 'POST',
        headers: botHeaders(),
        body: JSON.stringify({ bot_id: 'bot_other', entries: [] })
      },
      scheduleDb().db
    );
    expect(response.status).toBe(403);
  });

  it('menolak audit dan events tanpa Idempotency-Key', async () => {
    const audit = await jsonRequest(
      '/api/bot/audit',
      {
        method: 'POST',
        headers: botHeaders(),
        body: JSON.stringify({
          entries: [
            { group_jid: GROUP, actor_jid: '628111@s.whatsapp.net', action: 'kick', target_jid: null, detail: null }
          ]
        })
      },
      scheduleDb().db
    );
    expect(audit.status).toBe(400);

    const events = await jsonRequest(
      '/api/bot/events',
      {
        method: 'POST',
        headers: botHeaders(),
        body: JSON.stringify({ entries: [{ level: 'info', scope: 'uji', message: 'halo', meta: null }] })
      },
      scheduleDb().db
    );
    expect(events.status).toBe(400);
  });

  it('audit dengan Idempotency-Key sama hanya ter-insert sekali', async () => {
    const fake = scheduleDb();
    const init: RequestInit = {
      method: 'POST',
      headers: { ...botHeaders(), 'Idempotency-Key': 'audit-uji-1' },
      body: JSON.stringify({
        entries: [
          {
            group_jid: GROUP,
            actor_jid: '628111@s.whatsapp.net',
            action: 'kick',
            target_jid: '628222@s.whatsapp.net',
            detail: null
          }
        ]
      })
    };

    const first = await jsonRequest('/api/bot/audit', init, fake.db);
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as { data: { inserted: number; duplicate: boolean } };
    expect(firstBody.data).toMatchObject({ inserted: 1, duplicate: false });

    const second = await jsonRequest('/api/bot/audit', init, fake.db);
    expect(second.status).toBe(200);
    const secondBody = (await second.json()) as { data: { inserted: number; duplicate: boolean } };
    expect(secondBody.data).toMatchObject({ inserted: 0, duplicate: true });

    expect(fake.calls.filter((call) => call.sql.includes('INSERT INTO audit_log'))).toHaveLength(1);
    expect(
      fake.calls.some(
        (call) => call.sql.includes('INSERT INTO bot_idempotency') && call.params[0] === 'audit:audit-uji-1'
      )
    ).toBe(true);
  });

  it('events dengan Idempotency-Key sama hanya ter-insert sekali', async () => {
    const fake = scheduleDb();
    const init: RequestInit = {
      method: 'POST',
      headers: { ...botHeaders(), 'Idempotency-Key': 'events-uji-1' },
      body: JSON.stringify({ entries: [{ level: 'info', scope: 'uji', message: 'halo', meta: null }] })
    };

    const first = await jsonRequest('/api/bot/events', init, fake.db);
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as { data: { inserted: number; duplicate: boolean } };
    expect(firstBody.data).toMatchObject({ inserted: 1, duplicate: false });

    const second = await jsonRequest('/api/bot/events', init, fake.db);
    expect(second.status).toBe(200);
    const secondBody = (await second.json()) as { data: { inserted: number; duplicate: boolean } };
    expect(secondBody.data).toMatchObject({ inserted: 0, duplicate: true });

    expect(fake.calls.filter((call) => call.sql.includes('INSERT INTO events'))).toHaveLength(1);
    expect(
      fake.calls.some(
        (call) => call.sql.includes('INSERT INTO bot_idempotency') && call.params[0] === 'events:events-uji-1'
      )
    ).toBe(true);
  });

  it('mencatat penolakan Bearer dengan key termask', async () => {
    const fake = scheduleDb();
    const response = await app.request(
      '/api/bot/heartbeat',
      {
        method: 'POST',
        headers: { Authorization: 'Bearer rahasia-panjang-sekali', 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      },
      makeEnv(fake.db)
    );
    expect(response.status).toBe(401);
    const log = fake.calls.find((call) => call.sql.includes('INSERT INTO events'));
    expect(log?.params[3]).not.toContain('rahasia-panjang-sekali');
    expect(String(log?.params[3])).toContain('present');
  });

  it('menolak mutasi dashboard tanpa CSRF', async () => {
    const response = await jsonRequest(
      `/api/schedules/${OWN_ID}`,
      {
        method: 'DELETE',
        headers: { ...ORIGIN, Cookie: await cookie() }
      },
      scheduleDb().db
    );
    expect(response.status).toBe(403);
  });

  it('401 seragam tanpa membedakan cookie hilang dan cookie rusak', async () => {
    const db = scheduleDb().db;
    const missing = await jsonRequest('/api/session', {}, db);
    const broken = await jsonRequest('/api/session', { headers: { Cookie: 'wabot_session=rusak.sama' } }, db);

    expect(missing.status).toBe(401);
    expect(broken.status).toBe(401);
    expect(await missing.json()).toEqual(await broken.json());
  });

  it('API privat memakai Cache-Control no-store', async () => {
    const response = await jsonRequest(
      `/api/groups/${encodeURIComponent(GROUP)}/schedules`,
      { headers: { Cookie: await cookie() } },
      scheduleDb().db
    );
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });
});

describe('bot mutes', () => {
  const USER = '628111@s.whatsapp.net';

  it('POST menyimpan mute untuk grup milik bot', async () => {
    const fake = scheduleDb();
    const untilAt = Date.now() + 600_000;
    const response = await jsonRequest(
      '/api/bot/mutes',
      {
        method: 'POST',
        headers: botHeaders(),
        body: JSON.stringify({ group_jid: GROUP, user_jid: USER, until_at: untilAt })
      },
      fake.db
    );
    expect(response.status).toBe(200);
    const insert = fake.calls.find((call) => call.sql.includes('INSERT INTO mutes'));
    expect(insert?.params[0]).toBe(GROUP);
    expect(insert?.params[1]).toBe(USER);
    expect(insert?.params[2]).toBe(untilAt);
  });

  it('POST menolak until_at di masa lalu', async () => {
    const response = await jsonRequest(
      '/api/bot/mutes',
      {
        method: 'POST',
        headers: botHeaders(),
        body: JSON.stringify({ group_jid: GROUP, user_jid: USER, until_at: Date.now() - 1000 })
      },
      scheduleDb().db
    );
    expect(response.status).toBe(400);
  });

  it('POST grup bot lain 404', async () => {
    const response = await jsonRequest(
      '/api/bot/mutes',
      {
        method: 'POST',
        headers: botHeaders(),
        body: JSON.stringify({
          group_jid: FOREIGN_GROUP,
          user_jid: USER,
          until_at: Date.now() + 600_000
        })
      },
      scheduleDb().db
    );
    expect(response.status).toBe(404);
  });
});

// r-24: klaim idempotensi XP yang menggantung bila DB.batch gagal.
// Fake khusus: klaim bot_idempotency bekerja seperti D1 asli (Set), batch
// XP bisa dipaksa gagal sekali, lalu retry dengan key sama harus diterapkan.
describe('bot xp claim release', () => {
  const XP_KEY = 'xp-r24-1';
  const XP_BODY = JSON.stringify({
    updates: [
      { group_jid: GROUP, user_jid: '628111@s.whatsapp.net', push_name: 'Uji', delta: 5, messages: 1 }
    ]
  });

  function xpDb(failFirstBatch: boolean): { db: D1Database; calls: FakeCall[] } {
    const calls: FakeCall[] = [];
    const claimed = new Set<string>();
    let batchAttempts = 0;
    const db = {
      prepare(sql: string) {
        const call: FakeCall = { sql, params: [] };
        calls.push(call);
        const statement = {
          bind(...params: unknown[]) {
            call.params = params;
            return statement;
          },
          async first() {
            if (sql.includes('INSERT INTO rate_limits')) {
              return {
                count: 1,
                window_start: Number(call.params[1] ?? Date.now()),
                expires_at: Date.now() + 60_000
              } as never;
            }
            return null as never;
          },
          async run() {
            if (sql.includes('INSERT INTO bot_idempotency')) {
              const key = String(call.params[0] ?? '');
              if (claimed.has(key)) return { success: true, meta: { changes: 0 } } as never;
              claimed.add(key);
              return { success: true, meta: { changes: 1 } } as never;
            }
            if (sql.includes('DELETE FROM bot_idempotency')) {
              claimed.delete(String(call.params[0] ?? ''));
            }
            return { success: true, meta: { changes: 1 } } as never;
          },
          async all() {
            if (sql.includes('SELECT jid FROM groups')) {
              return { results: [{ jid: GROUP }] } as never;
            }
            return { results: [] } as never;
          }
        };
        return statement;
      },
      async batch(statements: Array<{ run: () => Promise<unknown> }>) {
        batchAttempts += 1;
        if (failFirstBatch && batchAttempts === 1) throw new Error('batch gagal paksa');
        return Promise.all(statements.map((statement) => statement.run()));
      }
    } as unknown as D1Database;
    return { db, calls };
  }

  function xpRequest(): RequestInit {
    return {
      method: 'POST',
      headers: { ...botHeaders(), 'Idempotency-Key': XP_KEY },
      body: XP_BODY
    };
  }

  const XP_PATH = '/api/bot/members/xp';

  it('batch gagal melepas klaim; retry key sama diterapkan, bukan duplicate', async () => {
    const fake = xpDb(true);
    const first = await jsonRequest(XP_PATH, xpRequest(), fake.db);
    expect(first.status).toBe(500);

    expect(
      fake.calls.some(
        (call) =>
          call.sql.includes('DELETE FROM bot_idempotency') && call.params[0] === XP_KEY && call.params[1] === 'bot_1'
      )
    ).toBe(true);

    const retry = await jsonRequest(XP_PATH, xpRequest(), fake.db);
    expect(retry.status).toBe(200);
    const body = (await retry.json()) as { data: { applied: boolean; duplicate: boolean; count: number } };
    expect(body.data).toMatchObject({ applied: true, duplicate: false, count: 1 });
  });

  it('batch sukses tetap duplicate pada key sama', async () => {
    const fake = xpDb(false);
    const first = await jsonRequest(XP_PATH, xpRequest(), fake.db);
    expect(first.status).toBe(200);
    const second = await jsonRequest(XP_PATH, xpRequest(), fake.db);
    const body = (await second.json()) as { data: { applied: boolean; duplicate: boolean } };
    expect(body.data).toMatchObject({ applied: false, duplicate: true });
  });
});

// r-94: kontrak crash-window scheduler. Lease klaim berlaku untuk jadwal
// berulang maupun sekali jalan; mati antara klaim-kirim dan kirim-report
// membuat kemunculan muncul lagi setelah lease (at-least-once).
describe('scheduler crash-window lease (r-94)', () => {
  const LEASE_MS = 5 * 60 * 1000;

  interface SchedRow {
    id: string;
    repeat_sec: number;
    next_run_at: number;
    enabled: number;
  }

  function statefulDb(repeatSec: number) {
    const row: SchedRow = { id: OWN_ID, repeat_sec: repeatSec, next_run_at: NOW - 1000, enabled: 1 };
    const db = {
      prepare(sql: string) {
        const call = { sql, params: [] as unknown[] };
        const statement = {
          bind(...params: unknown[]) {
            call.params = params;
            return statement;
          },
          async first() {
            if (sql.includes('INSERT INTO rate_limits')) {
              return {
                count: 1,
                window_start: Number(call.params[1] ?? Date.now()),
                expires_at: Date.now() + 60_000
              } as never;
            }
            if (sql.includes('SELECT session_version FROM bots')) {
              return { session_version: 0 } as never;
            }
            if (sql.includes('AND enabled = 1 AND next_run_at <= ?3')) {
              const [id, botIdParam, nowParam] = call.params as [string, string, number];
              return id === row.id && botIdParam === 'bot_1' && row.enabled === 1 && row.next_run_at <= nowParam
                ? ({ ...row } as never)
                : null;
            }
            if (sql.includes('FROM scheduled_messages WHERE id = ?1 AND bot_id = ?2')) {
              const [id, botIdParam] = call.params as [string, string];
              return id === row.id && botIdParam === 'bot_1' ? ({ ...row } as never) : null;
            }
            return null as never;
          },
          async run() {
            if (sql.includes('UPDATE scheduled_messages SET next_run_at = ?3, last_run_at = ?2, updated_at = ?2') && sql.includes('WHERE id = ?1 AND next_run_at = ?4')) {
              const [id, _now, nextRunAt, expectedNext] = call.params as [string, number, number, number];
              if (id === row.id && row.next_run_at === expectedNext) {
                row.next_run_at = nextRunAt;
                return { success: true, meta: { changes: 1 } } as never;
              }
              return { success: true, meta: { changes: 0 } } as never;
            }
            if (sql.includes('UPDATE scheduled_messages SET last_run_at = ?2, next_run_at = ?3, enabled = ?4')) {
              const [id, _now, nextRunAt, enabled] = call.params as [string, number, number, number];
              if (id === row.id) {
                row.next_run_at = nextRunAt;
                row.enabled = enabled;
              }
              return { success: true, meta: { changes: 1 } } as never;
            }
            if (sql.includes('UPDATE scheduled_messages SET last_run_at = ?2, next_run_at = ?3, enabled = 1')) {
              const [id, _now, nextRunAt] = call.params as [string, number, number];
              if (id === row.id) row.next_run_at = nextRunAt;
              return { success: true, meta: { changes: 1 } } as never;
            }
            if (sql.includes('UPDATE scheduled_messages SET last_run_at = ?2, next_run_at = ?3, updated_at = ?2')) {
              const [id, _now, nextRunAt] = call.params as [string, number, number];
              if (id === row.id) row.next_run_at = nextRunAt;
              return { success: true, meta: { changes: 1 } } as never;
            }
            return { success: true, meta: { changes: 1 } } as never;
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
    return { db, row };
  }

  async function claim(db: D1Database): Promise<{ claimed: boolean }> {
    const response = await jsonRequest(
      `/api/bot/schedules/${OWN_ID}/claim`,
      { method: 'POST', headers: botHeaders(), body: '{}' },
      db
    );
    const body = (await response.json()) as { data: { claimed: boolean } };
    return body.data;
  }

  it.each([0, 3600])(
    'mati antara klaim dan kirim (repeat_sec=%s): kemunculan muncul lagi setelah lease',
    async (repeatSec) => {
      const fake = statefulDb(repeatSec);
      const t0 = Date.now();
      expect((await claim(fake.db)).claimed).toBe(true);
      // Lease belum lewat: tidak bisa diklaim lagi.
      expect((await claim(fake.db)).claimed).toBe(false);
      // Lewati lease: bisa diklaim lagi (kemunculan tidak hilang).
      fake.row.next_run_at = t0;
      expect((await claim(fake.db)).claimed).toBe(true);
    }
  );

  it.each([0, 3600])(
    'mati antara kirim dan report (repeat_sec=%s): setelah lease bisa dikirim ulang',
    async (repeatSec) => {
      const fake = statefulDb(repeatSec);
      expect((await claim(fake.db)).claimed).toBe(true);
      // Kirim terjadi di bot; report tidak pernah tiba (kecelakaan).
      fake.row.next_run_at = Date.now() - 1;
      expect((await claim(fake.db)).claimed).toBe(true);
      expect(fake.row.next_run_at).toBeGreaterThan(Date.now());
      expect(fake.row.next_run_at).toBeLessThanOrEqual(Date.now() + LEASE_MS + 5_000);
    }
  );

  it('report sukses berulang sesudah klaim lease memajukan repeat, bukan lease', async () => {
    const fake = statefulDb(3600);
    expect((await claim(fake.db)).claimed).toBe(true);
    const before = Date.now();
    const response = await jsonRequest(
      `/api/bot/schedules/${OWN_ID}/executed`,
      { method: 'POST', headers: botHeaders(), body: JSON.stringify({ ok: true }) },
      fake.db
    );
    const body = (await response.json()) as { data: { next_run_at: number; enabled: boolean } };
    expect(response.status).toBe(200);
    expect(body.data.enabled).toBe(true);
    expect(body.data.next_run_at).toBeGreaterThanOrEqual(before + 3600 * 1000 - 5_000);
    expect(fake.row.next_run_at).toBe(body.data.next_run_at);
  });

  it('klaim kedua sebelum lease berakhir ditolak walau jadwal berulang', async () => {
    const fake = statefulDb(3600);
    expect((await claim(fake.db)).claimed).toBe(true);
    expect((await claim(fake.db)).claimed).toBe(false);
  });
});

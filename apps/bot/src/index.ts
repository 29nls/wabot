import makeWASocket, { DisconnectReason, normalizeMessageContent, type WAMessage } from '@whiskeysockets/baileys';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import pino from 'pino';
import { createBotApiClient, BotApiError } from './api-client';
import { backoffDelay, shouldExitForSocketSilence } from './backoff';
import { useAtomicAuthState } from './auth-state';
import { acquireAuthLock } from './auth-lock';
import { deleteAuthDir } from './atomic-file';
import { readEnv } from './env';
import { startPairingLoop, withTimeout } from './pairing';
import { parseCommand, COMMAND_NAMES, type ParsedCommand } from './commands';
import { sendPoll } from './poll';
import { sendSticker } from './sticker';
import { startGame, answerGame } from './games';
import { startScheduler } from './scheduler';
import { antiLinkDecision, kickSucceeded, SpamTracker } from './moderation';
import { XpBuffer } from './xp-buffer';
import { ConfigCache } from './config-cache';
import { syncGroupsOnce, debouncedSyncGroups } from './group-sync';
import { renderTemplate } from './templates';
import { isParticipantAdmin, isBotAdmin, participantUpdateSucceeded, type GroupMetadata } from './admin';
import { handleParticipants as handleParticipantsEvent } from './participants';
import { messageText } from './message-text';
import { enforceAntiLink, isPrivilegedSender, type AntiLinkSock } from './moderation-action';
import { installProcessGuards, runGuarded } from './process-guard';
import { splitXpUpdate } from './xp-wire';
import { MessageDedup, messageDedupKey } from './message-dedup';

interface GroupSettings {
  prefix: string;
  welcome_enabled: number;
  welcome_template: string;
  goodbye_enabled: number;
  goodbye_template: string;
  anti_link_mode: 'off' | 'delete' | 'kick';
  link_allowlist: string;
  anti_spam_enabled: number;
  spam_max_msgs: number;
  spam_window_sec: number;
  spam_action: 'warn' | 'delete' | 'mute';
  xp_enabled: number;
  xp_per_message: number;
  level_up_announce: number;
}

interface GroupConfig {
  jid: string;
  name: string;
  member_count: number;
  is_active: number;
  settings: GroupSettings;
  commands: Array<{ trigger: string; response: string; enabled: number }>;
  mutes?: Array<{ user_jid: string; until_at: number }>;
}

const MUTE_DURATION_MS = 10 * 60_000;

interface BotConfig {
  now: number;
  groups: GroupConfig[];
}

function stickerSource(msg: WAMessage, jid: string): WAMessage | undefined {
  // Perintah sebagai caption pada gambar/video itu sendiri adalah sumbernya;
  // selain itu balasan ke pesan media. normalizeMessageContent membuka
  // ephemeral/viewOnce supaya contextInfo di dalamnya tetap terbaca.
  const normalized = normalizeMessageContent(msg.message);
  if (normalized?.imageMessage || normalized?.videoMessage) return msg;
  return quotedMessage(msg, jid);
}

function quotedMessage(msg: WAMessage, jid: string): WAMessage | undefined {
  const context = normalizeMessageContent(msg.message)?.extendedTextMessage?.contextInfo;
  if (!context?.quotedMessage || !context.stanzaId) return undefined;
  return {
    key: { remoteJid: jid, id: context.stanzaId, fromMe: false },
    message: context.quotedMessage
  };
}

function log(message: string): void {
  // Hanya pesan operasional; tidak ada kode pairing, nomor, atau kredensial.
  console.log(`[bot] ${message}`);
}

/** JID pemilik creds bila sesi sudah terdaftar; null kalau belum ada. */
async function registeredJid(authDir: string): Promise<string | null> {
  try {
    const text = await fs.readFile(path.join(authDir, 'creds.json'), 'utf8');
    const creds = JSON.parse(text) as { registered?: boolean; me?: { id?: string } };
    return creds.registered && creds.me?.id ? creds.me.id : null;
  } catch {
    return null;
  }
}

function parseAllowlist(raw: string): string[] {
  try {
    const value = JSON.parse(raw) as unknown;
    return Array.isArray(value)
      ? value.filter((item): item is string => typeof item === 'string')
      : [];
  } catch {
    return [];
  }
}

async function main(): Promise<void> {
  installProcessGuards(process, log);
  const env = readEnv(process.env);
  // Satu proses per authDir: dua instans (systemd + dev manual) dengan creds
  // yang sama akan saling menimpa creds.json/keys.json karena serialisasi
  // persist hanya berlaku dalam satu proses. Lock dilepas saat berhenti
  // normal (sinyal SIGTERM/SIGINT dari systemd) dan pada exit apa pun.
  const authLock = await acquireAuthLock(env.authDir);
  const stopOnSignal = (): void => {
    void authLock
      .release()
      .catch(() => undefined)
      .finally(() => process.exit(0));
  };
  process.once('SIGTERM', stopOnSignal);
  process.once('SIGINT', stopOnSignal);
  process.once('exit', () => authLock.releaseSync());
  const api = createBotApiClient({ baseUrl: env.apiUrl, apiKey: env.apiKey });
  const configCache = new ConfigCache<BotConfig>(
    () => api.getConfig() as Promise<BotConfig>,
    10_000,
    {
      onFetchError: () =>
        log('config fetch gagal; memakai cache basi (maks 5 menit)')
    }
  );
  const xpBuffer = new XpBuffer(50, 60_000);
  const spamTrackers = new Map<string, SpamTracker>();
  const messageDedup = new MessageDedup();
  const spamWarnCooldownUntil = new Map<string, number>();
  const localMutes = new Map<string, number>();
  let flushingXp = false;
  let reconnectAttempt = 0;
  let stopped = false;
  let activePairRequestId: string | null = null;
  let activeSock: ReturnType<typeof makeWASocket> | null = null;
  let stopScheduler: (() => void) | null = null;
  let activeHeartbeat: ReturnType<typeof setInterval> | null = null;
  let lastSocketUpdateAt = Date.now();
  let socketOpened = false;

  function spamTrackerFor(jid: string, settings: GroupSettings): SpamTracker {
    const key = `${jid}|${settings.spam_max_msgs}|${settings.spam_window_sec}`;
    const existing = spamTrackers.get(key);
    if (existing) return existing;
    const tracker = new SpamTracker(
      settings.spam_max_msgs || 8,
      (settings.spam_window_sec || 10) * 1000
    );
    spamTrackers.set(key, tracker);
    return tracker;
  }

  function isMuted(group: GroupConfig, sender: string): boolean {
    const now = Date.now();
    if ((localMutes.get(`${group.jid}|${sender}`) ?? 0) > now) return true;
    return (group.mutes ?? []).some(
      (mute) => mute.user_jid === sender && mute.until_at > now
    );
  }

  async function flushXp(): Promise<void> {
    if (flushingXp || xpBuffer.size() === 0) return;
    flushingXp = true;
    const updates = xpBuffer.drain();
    try {
      // Pecah entri agregat > 1000 delta (batas worker) dan sertakan jumlah
      // pesan nyata per entri; tanpa ini satu anggota aktif menumpuk delta
      // besar dan seluruh batch ditolak 400.
      await api.sendXp(
        updates.flatMap((update) => splitXpUpdate(update)),
        `xp-${env.botId}-${Date.now()}`
      );
    } catch (error) {
      if (error instanceof BotApiError && error.status === 400) {
        // Penolakan permanen: retry isi buffer yang sama tidak akan lolos.
        // Log lalu buang; jangan kembalikan ke buffer.
        log(`flush XP ditolak 400 (${error.code ?? 'invalid_request'}); batch dibuang`);
        return;
      }
      // Kembalikan ke buffer supaya tidak hilang saat API sesaat gagal.
      for (const update of updates) xpBuffer.record(update);
      log('flush XP gagal; data dikembalikan ke buffer');
    } finally {
      flushingXp = false;
    }
  }

  const xpTimer = setInterval(() => void flushXp(), 60_000);
  void xpTimer;

  async function syncGroups(sock: ReturnType<typeof makeWASocket>): Promise<void> {
    try {
      const all = await sock.groupFetchAllParticipating();
      const groups = Object.values(all).map((group) => ({
        jid: group.id,
        name: group.subject,
        member_count: group.participants?.length ?? 0,
        owner_jid: group.owner ?? null
      }));
      if (groups.length > 0) {
        await syncGroupsOnce((list, complete) => api.syncGroups(list, complete), groups, true);
        log(`sinkronisasi ${groups.length} grup selesai`);
      }
    } catch {
      log('sinkronisasi grup gagal');
    }
  }

  // Grup baru/berubah setelah sesi terbuka tidak terdeteksi syncGroups() saat
  // open saja. groups.upsert/update menjadwalkan ulang sync (debounce 1 dtk):
  // burst event tidak menumpuk panggilan groupFetchAllParticipating.
  let debouncedGroupSync: ReturnType<typeof debouncedSyncGroups> | null = null;

  async function handleParticipants(
    sock: ReturnType<typeof makeWASocket>,
    event: { id: string; participants: Array<{ id: string }>; action: string }
  ): Promise<void> {
    const config = await configCache.get();
    const group = config.groups.find((item) => item.jid === event.id);
    await handleParticipantsEvent(sock, event, group, log);
  }

  async function handleCommand(
    sock: ReturnType<typeof makeWASocket>,
    msg: WAMessage,
    jid: string,
    command: ParsedCommand,
    group: GroupConfig
  ): Promise<void> {
    const custom = group.commands.find(
      (item) => item.enabled && item.trigger.toLowerCase() === command.name
    );
    if (custom) {
      await sock.sendMessage(jid, { text: custom.response }).catch(() => log('sendMessage gagal'));
      return;
    }

    if (command.name === 'poll') {
      if (!(await sendPoll(sock, jid, command.rawArgs))) {
        await sock.sendMessage(jid, { text: 'Format: .poll "Pertanyaan" "Opsi A" "Opsi B"' }).catch(() => log('sendMessage gagal'));
      }
      return;
    }

    if (command.name === 'sticker') {
      const source = stickerSource(msg, jid);
      const result = await sendSticker(sock, jid, source);
      if (result !== 'ok') {
        await sock.sendMessage(jid, {
          text:
            result === 'no_media'
              ? 'Balas gambar atau video dengan .sticker'
              : result === 'too_large'
                ? 'Media maksimal 5 MB.'
                : 'Media tidak bisa dijadikan stiker.'
        }).catch(() => log('sendMessage gagal'));
      }
      return;
    }

    if (command.name === 'tebak') {
      const started = startGame(jid, msg.key.participant ?? 'unknown', () => {
        void sock.sendMessage(jid, { text: 'Waktu habis. Kata tidak terjawab.' });
      });
      if (!started.isNew) {
        await sock.sendMessage(jid, { text: 'Masih ada ronde berjalan. Jawab dulu.' }).catch(() => log('sendMessage gagal'));
        return;
      }
      await sock.sendMessage(jid, {
        text: `Tebak kata ${started.word.length} huruf. Waktu 60 detik. Jawab dengan .jawab <kata>`
      }).catch(() => log('sendMessage gagal'));
      return;
    }

    if (command.name === 'jawab') {
      const guess = command.rawArgs;
      if (!guess) return;
      const result = answerGame(jid, guess, msg.key.participant ?? '');
      if (result === 'none') {
        await sock.sendMessage(jid, { text: 'Tidak ada ronde aktif.' }).catch(() => log('sendMessage gagal'));
      } else if (result === 'wrong') {
        // Bedakan "salah kata" dari "bukan pembuka ronde" supaya anggota lain
        // tidak menebak kata yang benar berulang kali tanpa pernah menang.
        await sock.sendMessage(jid, {
          text: 'Salah, atau ronde ini dibuka anggota lain. Hanya pembuka ronde yang bisa menjawab.'
        }).catch(() => log('sendMessage gagal'));
      } else {
        const awardXp = group.settings.xp_enabled === 1;
        await sock.sendMessage(jid, { text: awardXp ? 'Benar! +25 XP' : 'Benar!' }).catch(() => log('sendMessage gagal'));
        const userJid = msg.key.participant;
        if (awardXp && userJid) {
          const key = `game-${jid}-${userJid}-${Date.now()}`;
          void api
            .sendXp([{ group_jid: jid, user_jid: userJid, delta: 25, messages: 1 }], key)
            .catch(() => log('gagal mengirim XP game'));
        }
      }
    }

    if (command.name === 'ping') {
      await sock.sendMessage(jid, { text: 'pong' }).catch(() => log('sendMessage gagal'));
      return;
    }

    if (command.name === 'menu') {
      await sock.sendMessage(jid, { text: `Perintah: ${COMMAND_NAMES.join(', ')}` }).catch(() => log('sendMessage gagal'));
      return;
    }

    if (command.name === 'id') {
      await sock.sendMessage(jid, {
        text: `Grup: ${jid}\nPengirim: ${msg.key.participant ?? 'unknown'}`
      }).catch(() => log('sendMessage gagal'));
      return;
    }

    if (command.name === 'level') {
      const userJid = msg.key.participant;
      if (!userJid) return;
      try {
        const data = (await api.getMemberLevel(jid, userJid)) as {
          member: { xp: number; level: number; message_count: number } | null;
        };
        if (!data.member) {
          await sock.sendMessage(jid, { text: 'Belum ada data level.' }).catch(() => log('sendMessage gagal'));
          return;
        }
        await sock.sendMessage(jid, {
          text: `Level ${data.member.level} • XP ${data.member.xp} • ${data.member.message_count} pesan`
        }).catch(() => log('sendMessage gagal'));
      } catch {
        await sock.sendMessage(jid, { text: 'Gagal mengambil level.' }).catch(() => log('sendMessage gagal'));
      }
      return;
    }

    if (command.name === 'top') {
      try {
        const data = (await api.getTopMembers(jid, 5)) as {
          members: Array<{ push_name: string | null; user_jid: string; xp: number; level: number }>;
        };
        if (!data.members.length) {
          await sock.sendMessage(jid, { text: 'Belum ada data.' }).catch(() => log('sendMessage gagal'));
          return;
        }
        const lines = data.members.map(
          (m, i) => `${i + 1}. ${m.push_name ?? m.user_jid.split('@')[0]} — Lv${m.level} (${m.xp} XP)`
        );
        await sock.sendMessage(jid, { text: `Top 5:\n${lines.join('\n')}` }).catch(() => log('sendMessage gagal'));
      } catch {
        await sock.sendMessage(jid, { text: 'Gagal mengambil leaderboard.' }).catch(() => log('sendMessage gagal'));
      }
      return;
    }

    if (command.name === 'kick') {
      let target: string | null = null;
      const ctx = msg.message?.extendedTextMessage?.contextInfo;
      if (ctx?.participant) target = ctx.participant;
      if (!target) {
        const token = command.args.find((a) => /^@?\d{5,}$/.test(a) || a.includes('@'));
        if (token) {
          const digits = token.replace(/^@/, '').split('@')[0];
          if (/^\d{5,}$/.test(digits)) target = `${digits}@s.whatsapp.net`;
        }
      }
      if (!target) {
        await sock.sendMessage(jid, { text: 'Balas pesan target atau sebut @nomor.' }).catch(() => log('sendMessage gagal'));
        return;
      }
      let metadata: { participants?: Array<{ id: string; admin?: 'admin' | 'superadmin' | null }> } | null = null;
      try {
        metadata = (await sock.groupMetadata(jid)) as unknown as typeof metadata;
      } catch {
        metadata = null;
      }
      const sender = msg.key.participant ?? '';
      if (!sender || !metadata || !isParticipantAdmin(metadata as never, sender)) {
        await sock.sendMessage(jid, { text: 'Hanya admin yang bisa kick.' }).catch(() => log('sendMessage gagal'));
        return;
      }
      const botJid = sock.user?.id ?? '';
      if (!botJid || !isBotAdmin(metadata as never, botJid)) {
        await sock.sendMessage(jid, { text: 'Bot harus jadi admin untuk kick.' }).catch(() => log('sendMessage gagal'));
        return;
      }
      try {
        const result = await sock.groupParticipantsUpdate(jid, [target], 'remove');
        if (!participantUpdateSucceeded(result, target)) {
          await sock.sendMessage(jid, { text: 'Gagal mengeluarkan anggota.' }).catch(() => log('sendMessage gagal'));
          void api
            .sendAudit([
              { group_jid: jid, actor_jid: sender, action: 'kick_failed', target_jid: target, detail: null }
            ])
            .catch(() => undefined);
          return;
        }
        await sock.sendMessage(jid, { text: `Dikeluarkan: ${target.split('@')[0]}` }).catch(() => log('sendMessage gagal'));
        void api
          .sendAudit([{ group_jid: jid, actor_jid: sender, action: 'kick', target_jid: target, detail: null }])
          .catch(() => undefined);
      } catch {
        await sock.sendMessage(jid, { text: 'Gagal mengeluarkan anggota.' }).catch(() => log('sendMessage gagal'));
      }
      return;
    }
  }

  async function handleMessage(
    sock: ReturnType<typeof makeWASocket>,
    msg: WAMessage
  ): Promise<void> {
    const jid = msg.key.remoteJid;
    if (!jid || !jid.endsWith('@g.us') || msg.key.fromMe) return;

    const text = messageText(msg);
    const sender = msg.key.participant ?? '';

    let config: BotConfig;
    try {
      config = await configCache.get();
    } catch {
      return;
    }

    const group = config.groups.find((item) => item.jid === jid);
    if (!group || !group.is_active) return;
    const settings = group.settings;

    if (settings.anti_spam_enabled && sender && isMuted(group, sender)) {
      await sock.sendMessage(jid, { delete: msg.key }).catch(() => undefined);
      return;
    }

  if (settings.anti_spam_enabled && sender) {
    const tracker = spamTrackerFor(jid, settings);
    if (tracker.isSpamming(sender)) {
      // Anti-link diperiksa sebelum return spam: pengguna isSpamming dengan
      // tautan terlarang tetap di-delete/kick+audit antilink walau
      // spam_action='warn' (yang tidak menghapus pesan spam biasa).
      if (text) {
        const linkDecision = antiLinkDecision(
          settings.anti_link_mode,
          text,
          parseAllowlist(settings.link_allowlist)
        );
        if (linkDecision !== 'none') {
          await enforceAntiLink({
            sock: sock as unknown as AntiLinkSock,
            jid,
            msgKey: msg.key,
            sender,
            decision: linkDecision,
            sendAudit: (entries) => api.sendAudit(entries)
          });
          return;
        }
      }
        // Admin/owner dilewati dari delete/warn/mute; metadata hanya di-fetch di jalur destruktif ini.
        if (
          await isPrivilegedSender(
            () => sock.groupMetadata(jid) as unknown as Promise<GroupMetadata>,
            sender
          )
        ) {
          void api
            .sendAudit([
              {
                group_jid: jid,
                actor_jid: sender,
                action: 'spam_skipped_admin',
                target_jid: sender,
                detail: JSON.stringify({ action: settings.spam_action })
              }
            ])
            .catch(() => undefined);
          return;
        }
        let warningText = 'Pelan-pelan. Terlalu banyak pesan dalam waktu singkat.';
        let muteUntilAt: number | null = null;
        if (settings.spam_action !== 'warn') {
          await sock.sendMessage(jid, { delete: msg.key }).catch(() => undefined);
        }
        if (settings.spam_action === 'mute') {
          muteUntilAt = Date.now() + MUTE_DURATION_MS;
          localMutes.set(`${jid}|${sender}`, muteUntilAt);
          void api.createMute(jid, sender, muteUntilAt).catch(() => {
            localMutes.delete(`${jid}|${sender}`);
            log('gagal menyimpan mute ke worker');
          });
          warningText = `Anda dimutekan ${MUTE_DURATION_MS / 60_000} menit karena terlalu banyak pesan dalam waktu singkat.`;
        }
        // Cooldown peringatan: dalam window spam, peringatan teks hanya
        // dikirim sekali perpengguna per 60 detik; delete/mute/audit tetap.
        const warnKey = `${jid}|${sender}`;
        const nowMs = Date.now();
        const suppressWarning = (spamWarnCooldownUntil.get(warnKey) ?? 0) > nowMs;
        if (!suppressWarning) spamWarnCooldownUntil.set(warnKey, nowMs + 60_000);
        if (!suppressWarning) {
          await sock.sendMessage(jid, { text: warningText }).catch(() => undefined);
        }
        void api
          .sendAudit([
            {
              group_jid: jid,
              actor_jid: sender,
              action: 'spam_detected',
              target_jid: sender,
              detail: JSON.stringify(
                muteUntilAt === null
                  ? { action: settings.spam_action }
                  : { action: settings.spam_action, until_at: muteUntilAt }
              )
            }
          ])
          .catch(() => undefined);
        return;
      }
    }

    if (text) {
      const decision = antiLinkDecision(
        settings.anti_link_mode,
        text,
        parseAllowlist(settings.link_allowlist)
      );
      if (decision !== 'none') {
        await enforceAntiLink({
          sock: sock as unknown as AntiLinkSock,
          jid,
          msgKey: msg.key,
          sender,
          decision,
          sendAudit: (entries) => api.sendAudit(entries)
        });
        return;
      }
    }

    const command = parseCommand(text, settings.prefix || '.');
    if (command) {
      await handleCommand(sock, msg, jid, command, group);
      return;
    }

    if (settings.xp_enabled && sender) {
      xpBuffer.record({
        groupJid: jid,
        userJid: sender,
        pushName: msg.pushName ?? null,
        delta: settings.xp_per_message || 5
      });
      if (xpBuffer.shouldFlush()) void flushXp();
    }
  }

  async function connect(): Promise<void> {
    if (stopped) return;

    const { state, saveCreds } = await useAtomicAuthState(env.authDir);
    const sock = makeWASocket({
      auth: state,
      printQRInTerminal: false,
      logger: pino({ level: 'silent' })
    });

    activeSock = sock;
    lastSocketUpdateAt = Date.now();
    socketOpened = false;

    sock.ev.on('creds.update', () => {
      void saveCreds();
    });

    sock.ev.on('messages.upsert', ({ messages, type }) => {
      if (type !== 'notify' && type !== 'append') return;
      for (const msg of messages) {
        // Dedup sebelum handleMessage: pesan sama yang dikirim ulang
        // Baileys tidak mencatat XP/spam/command dua kali.
        const dedupKey = messageDedupKey({
          remoteJid: msg.key?.remoteJid,
          participant: msg.key?.participant,
          id: msg.key?.id
        });
        if (dedupKey && !messageDedup.checkAndAdd(dedupKey)) continue;
        void runGuarded('handleMessage', () => handleMessage(sock, msg), log);
      }
    });

    sock.ev.on('groups.upsert', () => debouncedGroupSync?.schedule());
    sock.ev.on('groups.update', () => debouncedGroupSync?.schedule());
    sock.ev.on('group-participants.update', (event) => {
      void runGuarded('handleParticipants', () => handleParticipants(sock, event), log);
    });

    const pairing = startPairingLoop({
      claim: () => api.claimPairRequest(),
      requestPairingCode: (phone) =>
        withTimeout(sock.requestPairingCode(phone), 30_000, 'requestPairingCode timeout'),
      reportCode: (id, code) => {
        activePairRequestId = id;
        void api.heartbeat('pairing').catch(() => undefined);
        return api.reportCode(id, code);
      },
      getStatus: (id) => api.getPairRequest(id),
      cancel: () => {
        activePairRequestId = null;
        log('pairing dibatalkan; menutup socket');
        sock.end(undefined);
      },
      isRegistered: () => Boolean(state.creds.registered),
      log
    });

    const heartbeat = setInterval(() => {
      // Heartbeat sesi hanya menjaga last_seen_at. Status dikirim lewat jalur
      // socket (connection open/close) supaya reconnect 405 tidak dilaporkan
      // 'connected' hanya karena creds.registered masih tersimpan.
      void api.heartbeat().catch(() => log('heartbeat gagal'));
    }, env.heartbeatMs);
    activeHeartbeat = heartbeat;

    sock.ev.on('connection.update', (update) => {
      lastSocketUpdateAt = Date.now();
      if (update.connection === 'open') socketOpened = true;
      const { connection, lastDisconnect } = update;

      if (connection === 'open') {
        reconnectAttempt = 0;
        pairing.stop();
        const me = state.creds.me?.id;
        log('socket WhatsApp terhubung');

        if (!stopScheduler) {
          stopScheduler = startScheduler({
            api,
            sock: () => activeSock,
            log
          });
        }

        // Sinkronkan daftar grup ke D1 sekali per sesi; tanpa ini grup baru
        // tidak pernah muncul di /api/bot/config dan semua fitur per-grup mati.
        debouncedGroupSync = debouncedSyncGroups(() => void syncGroups(sock), 1_000);
        void syncGroups(sock);

        if (activePairRequestId && me) {
          const requestId = activePairRequestId;
          activePairRequestId = null;
          void api.reportConnected(requestId, me).catch(() => log('gagal melaporkan status connected'));
        }

        void api.heartbeat('connected').catch(() => log('heartbeat gagal'));
      }

      if (connection !== 'close') return;

      clearInterval(heartbeat);
      activeHeartbeat = null;
      pairing.stop();
      stopScheduler?.();
      stopScheduler = null;

      const statusCode = (
        lastDisconnect?.error as { output?: { statusCode?: number } } | undefined
      )?.output?.statusCode;

      if (statusCode === DisconnectReason.loggedOut) {
        stopped = true;
        const requestId = activePairRequestId;
        activePairRequestId = null;

        if (requestId) {
          void api.reportFailed(requestId, 'logged_out').catch(() => undefined);
        }
        void api.heartbeat('logged_out').catch(() => undefined);
        void deleteAuthDir(env.authDir);
        log('sesi WhatsApp berakhir; kredensial lokal dihapus');
        return;
      }

      // Status jujur: socket tertutup, jangan biarkan dashboard mengira connected.
      // Saat pairing aktif, status 'pairing' sengaja dipertahankan.
      if (!activePairRequestId) {
        void api.heartbeat('disconnected').catch(() => undefined);
      }

      if (statusCode === DisconnectReason.restartRequired && !state.creds.registered) {
        // Jangan hapus creds di sini: reconnect berikutnya yang membawa creds valid
        // memicu connection 'open' -> status dilaporkan 'connected' ke dashboard.
        pairing.stop();
        log('kode pairing dipakai; menunggu login selesai');
      }

      const delay = backoffDelay(reconnectAttempt);
      reconnectAttempt += 1;
      log(`socket tertutup (kode ${statusCode ?? 'tidak diketahui'}); reconnect dalam ${delay} ms`);
      setTimeout(() => {
        void connect().catch(() => log('reconnect gagal'));
      }, delay);
    });
  }

  // Request yang kodenya sudah dibagikan tetapi socket tak pernah membuka ulang
  // koneksi akan tetap menggantung di code_ready. Bila creds sudah terdaftar,
  // laporkan connected supaya dashboard tidak menunggu selamanya.
  const watchdog = setInterval(() => {
    const id = activePairRequestId;
    if (!id) return;
    void (async () => {
      const me = await registeredJid(env.authDir);
      if (!me) return;
      activePairRequestId = null;
      await api.reportConnected(id, me).catch(() => log('gagal melaporkan status connected'));
    })();
  }, 15_000);

  // Watchdog senyap socket: bila socket tak pernah open dan tak ada
  // connection.update >5 menit, keluar agar systemd (Restart=always) memulihkan.
  const socketSilenceWatchdog = setInterval(() => {
    if (
      shouldExitForSocketSilence({
        lastUpdateAt: lastSocketUpdateAt,
        opened: socketOpened,
        now: Date.now()
      })
    ) {
      log('socket senyap tanpa open lebih dari 5 menit; keluar agar systemd me-restart daemon');
      process.exit(1);
    }
  }, 60_000);
  void socketSilenceWatchdog;

  // Heartbeat level proses: tetap hidup walau connect() gagal sebelum sesi dibuat.
  // Tanpa ini worker mengira bot mati (last_seen_at basi) padahal prosesnya online.
  const livenessHeartbeat = setInterval(() => {
    if (activeHeartbeat) return; // heartbeat sesi aktif sudah menangani
    // Tanpa status: jangan menimpa status sesi yang dilaporkan jalur socket.
    void api.heartbeat().catch(() => undefined);
  }, env.heartbeatMs);
  void api.heartbeat().catch(() => undefined);
  void livenessHeartbeat;

  await connect();
}

void main().catch((error) => {
  // Pesan validasi env aman dicetak; nilai rahasia tidak pernah ikut.
  console.error('[bot] gagal start:', error instanceof Error ? error.message : 'unknown');
  process.exitCode = 1;
});

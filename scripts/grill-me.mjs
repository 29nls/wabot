#!/usr/bin/env node
/**
 * State machine grill-me dua fase.
 *
 *   prepare              cetak konteks untuk Fase A (analisis)
 *   ask --q <teks> ...   simpan pertanyaan pending (deadline +5 menit)
 *   check                cetak IDLE atau DUE (dipakai monitor Fase B)
 *   answer --id --text   jawaban manusia
 *   close --id --answer  auto-answer / tutup pertanyaan
 *   rec --task ...       simpan rekomendasi
 *   rec-status --id ...  ubah status rekomendasi
 *   status               ringkasan state
 *
 * Lock: state/.grill-me.lock (O_EXCL). Stale > 10 menit dianggap mati.
 * Semua perintah idempoten terhadap isi state.
 */
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
  openSync,
  closeSync,
  appendFileSync
} from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const STATE_DIR = path.join(ROOT, 'state');
const STATE_FILE = path.join(STATE_DIR, 'grill-me-state.json');
const BACKUP_FILE = path.join(STATE_DIR, 'grill-me-state.json.bak');
const LOCK_FILE = path.join(STATE_DIR, '.grill-me.lock');
const LOG_FILE = path.join(ROOT, 'logs', 'grill-me', 'cron.log');
const DEADLINE_MS = 5 * 60 * 1000;
const STALE_LOCK_MS = 10 * 60 * 1000;

function log(line) {
  mkdirSync(path.dirname(LOG_FILE), { recursive: true });
  appendFileSync(LOG_FILE, `${new Date().toISOString()} ${line}\n`);
}

function defaultState() {
  return {
    last_run_timestamp: null,
    last_commit_sha: null,
    last_significant_change: null,
    prior_questions: [],
    prior_recommendations: []
  };
}

function readState() {
  if (!existsSync(STATE_FILE)) {
    return defaultState();
  }
  try {
    return JSON.parse(readFileSync(STATE_FILE, 'utf8'));
  } catch {
    // State korup (mis. tulis terabort): pulih dari backup terakhir yang valid.
    try {
      const recovered = JSON.parse(readFileSync(BACKUP_FILE, 'utf8'));
      log('state korup; dipulihkan dari backup');
      return recovered;
    } catch {
      return defaultState();
    }
  }
}

function writeState(state) {
  mkdirSync(STATE_DIR, { recursive: true });
  const tmpFile = path.join(STATE_DIR, `.grill-me-state.json.tmp-${process.pid}`);
  writeFileSync(tmpFile, `${JSON.stringify(state, null, 2)}\n`);
  // Simpan salinan state yang valid saat ini sebagai backup sebelum menimpa.
  if (existsSync(STATE_FILE)) {
    try {
      JSON.parse(readFileSync(STATE_FILE, 'utf8'));
      copyFileSync(STATE_FILE, BACKUP_FILE);
    } catch {
      /* state saat ini sudah korup; backup lama dipertahankan */
    }
  }
  renameSync(tmpFile, STATE_FILE);
}

function acquireLock() {
  mkdirSync(STATE_DIR, { recursive: true });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const fd = openSync(LOCK_FILE, 'wx');
      writeFileSync(fd, `${process.pid} ${new Date().toISOString()}\n`);
      closeSync(fd);
      return true;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      let age = 0;
      try {
        age = Date.now() - statSync(LOCK_FILE).mtimeMs;
      } catch {
        continue;
      }
      if (age > STALE_LOCK_MS) {
        try {
          unlinkSync(LOCK_FILE);
        } catch {
          /* sudah hilang */
        }
        continue;
      }
      return false;
    }
  }
  return false;
}

function releaseLock() {
  try {
    unlinkSync(LOCK_FILE);
  } catch {
    /* sudah hilang */
  }
}

function git(args) {
  try {
    return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch (error) {
    return `<git ${args.join(' ')} gagal: ${error.message.split('\n')[0]}>`;
  }
}

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) {
      out._.push(token);
      continue;
    }
    const key = token.slice(2);
    const next = argv[i + 1];
    const value = next === undefined || next.startsWith('--') ? true : next;
    if (value !== true) i += 1;
    // Flag yang diulang (mis. --q) dikumpulkan sebagai array.
    if (out[key] === undefined) out[key] = value;
    else if (Array.isArray(out[key])) out[key].push(value);
    else out[key] = [out[key], value];
  }
  return out;
}

function runId(state) {
  return (state.last_run_timestamp ?? new Date().toISOString()).replace(/[:.]/g, '').slice(0, 15);
}

function cmdPrepare() {
  if (!acquireLock()) {
    log('prepare: lock gagal diperoleh, keluar tanpa aksi');
    console.log('LOCK_BUSY: run lain sedang berjalan. Keluar tanpa aksi.');
    return;
  }
  try {
    const state = readState();
    const head = git(['rev-parse', 'HEAD']);
    const lastCommit = state.last_commit_sha;
    let commitsSince = 'tidak ada state sebelumnya';
    if (lastCommit) {
      commitsSince =
        lastCommit === head
          ? 'TIDAK ADA commit baru'
          : git(['log', '--oneline', `${lastCommit}..HEAD`]);
    }
    const status = git(['status', '--short']);
    const diffStat = git(['diff', '--stat']);

    console.log('=== STATE TERSIMPAN ===');
    console.log(`last_run_timestamp: ${state.last_run_timestamp ?? '(belum ada)'}`);
    console.log(`last_commit_sha: ${lastCommit ?? '(belum ada)'}`);
    console.log(`last_significant_change: ${state.last_significant_change ?? '(belum ada)'}`);
    const pending = state.prior_questions.filter((q) => q.answered_by === null);
    console.log(`pending_questions: ${pending.length}`);
    for (const q of pending) {
      console.log(`  - ${q.id} | ${q.question} | deadline ${q.deadline}`);
    }
    console.log(`prior_questions: ${state.prior_questions.length} (terjawab: ${state.prior_questions.length - pending.length})`);
    for (const q of state.prior_questions.slice(-5)) {
      console.log(`  - ${q.id} | by=${q.answered_by ?? 'null'} | ${q.question}`);
    }
    console.log(`prior_recommendations: ${state.prior_recommendations.length}`);
    for (const r of state.prior_recommendations) {
      console.log(`  - ${r.id} [${r.priority}] status=${r.status} | ${r.task}`);
    }

    console.log('');
    console.log('=== GIT ===');
    console.log(`HEAD: ${head}`);
    console.log('log --oneline -5:');
    console.log(git(['log', '--oneline', '-5']));
    console.log(`commit baru sejak state: ${commitsSince}`);
    console.log('status --short:');
    console.log(status || '(bersih)');
    console.log('diff --stat (belum di-commit):');
    console.log(diffStat || '(tidak ada)');

    state.last_run_timestamp = new Date().toISOString();
    state.last_commit_sha = head;
    writeState(state);
    log(`prepare ok head=${head} pending=${pending.length}`);
  } finally {
    releaseLock();
  }
}

function cmdAsk(argv) {
  if (!acquireLock()) {
    console.log('LOCK_BUSY');
    return;
  }
  try {
    const state = readState();
    const questions = Array.isArray(argv.q) ? argv.q : [argv.q].filter(Boolean);
    if (questions.length === 0) {
      console.log('Tidak ada pertanyaan untuk disimpan.');
      return;
    }
    const now = new Date();
    const deadline = new Date(now.getTime() + DEADLINE_MS).toISOString();
    const id = runId(state);
    let added = 0;
    questions.forEach((question, index) => {
      const normalized = String(question).trim();
      if (!normalized) return;
      const duplicate = state.prior_questions.some(
        (q) => q.answered_by === null && q.question === normalized
      );
      if (duplicate) return;
      // Suffix dihitung dari pertanyaan milik run ini, bukan index array argumen:
      // `ask` dipanggil terpisah per pertanyaan dan selalu menghasilkan index 0,
      // yang dulu menabrak ID sehingga close hanya bisa menutup entri pertama.
      const sameRun = state.prior_questions.filter((q) => q.id.startsWith(`${id}-q`)).length;
      state.prior_questions.push({
        id: `${id}-q${sameRun + index + 1}`,
        question: normalized,
        asked_at: now.toISOString(),
        deadline,
        answered_by: null,
        answer: null,
        assumptions: []
      });
      added += 1;
    });
    writeState(state);
    log(`ask ok added=${added} deadline=${deadline}`);
    console.log(`Tersimpan ${added} pertanyaan; deadline ${deadline}.`);
  } finally {
    releaseLock();
  }
}

function cmdCheck() {
  const state = readState();
  const pending = state.prior_questions.filter((q) => q.answered_by === null);
  if (pending.length === 0) {
    console.log('IDLE');
    return;
  }
  const due = pending.filter((q) => Date.parse(q.deadline) <= Date.now());
  if (due.length === 0) {
    console.log('IDLE');
    return;
  }
  // Bucket 5 menit: output berubah berkala supaya run Fase B yang gagal
  // (rate limit / crash) tetap memicu percobaan ulang, bukan terkunci di
  // DUE yang sama selamanya dan di-suppress monitor sebagai "no_change".
  const bucket = Math.floor(Date.now() / (5 * 60 * 1000));
  console.log(`DUE ${due.map((q) => q.id).join(',')} t=${bucket}`);
}

function updateQuestion(argv, by) {
  if (!acquireLock()) {
    console.log('LOCK_BUSY');
    return;
  }
  try {
    const state = readState();
    // ID pertanyaan bisa duplikat bila ask dipanggil terpisah dalam menit
    // runId yang sama (semua berakhir -q1). Untuk auto-answer, tutup yang
    // belum terjawab secara FIFO; find pertama saja membuat duplikat
    // berikutnya tidak pernah bisa ditutup.
    const question =
      by === 'auto'
        ? (state.prior_questions.find((q) => q.id === argv.id && q.answered_by === null) ??
          state.prior_questions.find((q) => q.id === argv.id))
        : state.prior_questions.find((q) => q.id === argv.id);
    if (!question) {
      console.log(`Pertanyaan ${argv.id} tidak ditemukan.`);
      return;
    }
    if (question.answered_by !== null && by === 'auto') {
      console.log(`Pertanyaan ${argv.id} sudah dijawab (${question.answered_by}); tidak ditimpa.`);
      return;
    }
    question.answered_by = by;
    question.answer = String(argv.answer ?? '').trim() || null;
    const assumptions = Array.isArray(argv.assumption)
      ? argv.assumption
      : [argv.assumption].filter(Boolean);
    question.assumptions = assumptions.map(String);
    writeState(state);
    log(`close ok id=${argv.id} by=${by}`);
    console.log(`Pertanyaan ${argv.id} ditandai ${by}.`);
  } finally {
    releaseLock();
  }
}

function cmdRec(argv) {
  if (!acquireLock()) {
    console.log('LOCK_BUSY');
    return;
  }
  try {
    const state = readState();
    const task = String(argv.task ?? '').trim();
    if (!task) {
      console.log('--task wajib.');
      return;
    }
    const duplicate = state.prior_recommendations.some(
      (r) => r.task === task && (r.status === 'pending' || r.status === 'in_progress')
    );
    if (duplicate) {
      console.log('Rekomendasi sama masih aktif; tidak diduplikasi.');
      return;
    }
    const id = `r-${runId(state)}-${state.prior_recommendations.length + 1}`;
    state.prior_recommendations.push({
      id,
      task,
      priority: String(argv.priority ?? 'Medium'),
      status: 'pending',
      evidence: String(argv.evidence ?? '')
    });
    writeState(state);
    log(`rec ok id=${id}`);
    console.log(`Rekomendasi ${id} tersimpan.`);
  } finally {
    releaseLock();
  }
}

function cmdRecStatus(argv) {
  if (!acquireLock()) {
    console.log('LOCK_BUSY');
    return;
  }
  try {
    const state = readState();
    const rec = state.prior_recommendations.find((r) => r.id === argv.id);
    if (!rec) {
      console.log(`Rekomendasi ${argv.id} tidak ditemukan.`);
      return;
    }
    rec.status = String(argv.status ?? rec.status);
    if (argv.note) rec.evidence = `${rec.evidence} | ${argv.note}`.trim();
    writeState(state);
    log(`rec-status ok id=${argv.id} status=${rec.status}`);
    console.log(`Rekomendasi ${argv.id} -> ${rec.status}.`);
  } finally {
    releaseLock();
  }
}

function cmdChange(argv) {
  if (!acquireLock()) {
    console.log('LOCK_BUSY');
    return;
  }
  try {
    const state = readState();
    const note = String(argv.note ?? '').trim();
    if (!note) {
      console.log('--note wajib.');
      return;
    }
    state.last_significant_change = new Date().toISOString();
    writeState(state);
    log(`change ok: ${note}`);
    console.log(`Perubahan signifikan dicatat: ${note}`);
  } finally {
    releaseLock();
  }
}

function cmdStatus() {
  const state = readState();
  console.log(JSON.stringify(state, null, 2));
}

const argv = parseArgs(process.argv.slice(2));
const command = argv._[0];
switch (command) {
  case 'prepare':
    cmdPrepare();
    break;
  case 'ask':
    cmdAsk(argv);
    break;
  case 'check':
    cmdCheck();
    break;
  case 'answer':
    updateQuestion(argv, 'human');
    break;
  case 'close':
    updateQuestion(argv, 'auto');
    break;
  case 'rec':
    cmdRec(argv);
    break;
  case 'rec-status':
    cmdRecStatus(argv);
    break;
  case 'change':
    cmdChange(argv);
    break;
  case 'status':
    cmdStatus();
    break;
  default:
    console.log('Perintah: prepare|ask|check|answer|close|rec|rec-status|change|status');
    process.exitCode = 1;
}

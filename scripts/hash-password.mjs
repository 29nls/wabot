import { pbkdf2Sync, randomBytes } from 'node:crypto';

// Password hanya boleh lewat stdin (pipe) atau TTY tanpa echo. Argumen CLI
// ditolak: argv tercatat di shell history dan terlihat di daftar proses (ps).
// Satu-satunya argumen opsional yang diterima adalah iterations numerik.
const iterationsArg = process.argv[2];
if (process.argv.length > 3) {
  console.error('Usage: npm run hash-password -- [iterations]');
  console.error('Password dibaca dari stdin/TTY tanpa echo, bukan dari argumen.');
  process.exit(1);
}

// Cloudflare Workers menolak PBKDF2 di atas 100.000 iterasi saat deriveBits
// (apps/web/src/auth.ts), dan verifyPassword menolak nilai di bawah 100.000,
// jadi satu-satunya jumlah iterasi yang bisa diverifikasi runtime adalah
// tepat 100.000.
const DEFAULT_ITERATIONS = 100000;
let iterations = DEFAULT_ITERATIONS;
if (iterationsArg !== undefined) {
  if (!/^\d+$/.test(iterationsArg)) {
    console.error('Argumen tidak dikenal. Password tidak boleh lewat argumen (terlihat di ps dan shell history).');
    console.error('Usage: npm run hash-password -- [iterations]');
    console.error('Ketik password lewat stdin/TTY tanpa echo.');
    process.exit(1);
  }
  iterations = Number(iterationsArg);
  if (!Number.isInteger(iterations) || iterations !== DEFAULT_ITERATIONS) {
    console.error(`Iterations harus tepat ${DEFAULT_ITERATIONS}: Workers menolak >${DEFAULT_ITERATIONS} dan verifikasi runtime menolak <${DEFAULT_ITERATIONS}.`);
    process.exit(1);
  }
}

function readPasswordFromTty() {
  return new Promise((resolve) => {
    const stdin = process.stdin;
    stdin.setEncoding('utf8');
    stdin.setRawMode(true);
    stdin.resume();
    let buf = '';
    const cleanup = () => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.removeListener('data', onData);
    };
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') {
          cleanup();
          resolve(buf);
          return;
        }
        if (ch === '\x03') { // Ctrl-C
          cleanup();
          process.exit(130);
        }
        if (ch === '\x04') { // Ctrl-D
          cleanup();
          resolve(buf);
          return;
        }
        if (ch === '\x7f' || ch === '\x08') { // Backspace
          buf = buf.slice(0, -1);
          continue;
        }
        buf += ch;
      }
    };
    stdin.on('data', onData);
  });
}

async function readPasswordFromStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString('utf8');
  // Hanya baris pertama; buang terminator baris, spasi lain dipertahankan.
  return text.split(/\r\n|\r|\n/)[0];
}

let password;
if (process.stdin.isTTY) {
  process.stderr.write('Password: ');
  password = await readPasswordFromTty();
  process.stderr.write('\n');
} else {
  password = await readPasswordFromStdin();
}

if (!password) {
  console.error('Password kosong. Ketik password lewat stdin/TTY tanpa echo.');
  process.exit(1);
}

const salt = randomBytes(16);
const hash = pbkdf2Sync(password, salt, iterations, 32, 'sha256');
console.log(`pbkdf2$${iterations}$${salt.toString('base64url')}$${hash.toString('base64url')}`);

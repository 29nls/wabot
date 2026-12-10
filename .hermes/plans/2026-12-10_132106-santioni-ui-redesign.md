# Plan: Redesign UI Wabot Mengikuti Referensi santionispirits.com

Tanggal plan: 2026-12-10 13:21 UTC. HEAD repo saat plan ditulis: `9a97775` (`main == origin/main`, tree bersih).

## Goal

Redesign seluruh tampilan dashboard Wabot (`apps/web/ui`) mengikuti bahasa visual santionispirits.com — stage gelap sinematik, tipografi serif besar, aksen crimson — tanpa menyalin aset, font, copy, atau scene 3D referensi, dan tanpa mengubah kontrak API/worker/bot.

## Current context / assumptions

- Stack UI: React 19 + Vite, satu stylesheet global `apps/web/ui/src/styles.css` (21.142 byte, 1.210 baris), komponen di `apps/web/ui/src/Shell.tsx`, `App.tsx`, `PairPage.tsx`, `GroupsPage.tsx`, `GroupDetailPage.tsx`, `SchedulerPage.tsx`, `CommandsPage.tsx`, `LogsPage.tsx`, `SettingsPage.tsx`. Semua halaman berbagi class contract yang sama (`app-header`, `app-main`, `primary-button`, `status-dot`, `pair-panel`, dst). Redesign = remap token + sentuhan komposisi CSS, bukan rewrite komponen.
- Tema saat ini: light = paper `#f4f1e8`/ink `#17231d`/moss `#1f5a45`/amber `#a8792a`; dark = `#0e1712`/`#e9e5d8`/`#8cc7a6`/`#e0b45b`. Blok dark ada DUA dan harus selalu identik: `@media (prefers-color-scheme: dark)` dan `:root[data-theme="dark"]` di `styles.css:26-68`. Lupa salah satu = bug tema.
- `DESIGN.md` saat ini mendokumentasikan referensi Continuance (commit `9a97775`): token paper Wabot dipertahankan, Continuance hanya sistem tanda. Plan ini mengganti keputusan referensi dari Continuance ke Santioni untuk stage gelap; penanda kotak + loading tersegmentasi dari Continuance tetap dipakai (sudah terpasang, jangan dirombak).
- Bukti referensi yang terukur di sesi plan (2026-12-10):
  - Title/meta: "Santioni Spirits | Cocktails to Indulge Now, Atone Later", deskripsi soal indulgence.
  - Body bg terukur `rgb(18,18,18)` = `#121212`; hex di HTML: `#121212`, `#1d1d1d`, `#f0f0f0`, brand red `#c82924`, link blue `#007bff`/`#0056b3` (kemungkinan fallback).
  - Font proprietary: `Charles Rosie Regular` (display), `GT-Era-Text-Light` (teks), `PPNikkeiMaru-Regular/Ultrabold`. TIDAK boleh diunduh/disalin.
  - `assets/data/uil.1782836328290.json` (270 KB) adalah scene WebGL: `ApproachScene`, `CathedralScene` (`uColor #be261e`, highlight `#971d16`), `ProductsScene` (botol PBR, `uBGColor #c82924`), `AntiGravityScene`, `HandScene`, `DrinkPourScene`, particles. Situs adalah pengalaman 3D imersif, bukan layout dashboard.
  - BLOCKER BUKTI: Chromium lokal (Playwright, UA Chrome 140 + flag WebGL swiftshader) tetap kena gate "YOUR BROWSER IS NOT SUPPORTED" (`<canvas>` tidak pernah muncul). Komposisi hero final referensi BELUM terverifikasi visual di sesi plan. Hanya token/scene inventory di atas yang terbukti.
- Gate proyek: test web 185 + bot 141 hijau di HEAD; `npm run typecheck` exit 0; `npm run build:ui -w @wabot/web` exit 0. UI tidak punya unit test (vitest `apps/web/vitest.config.ts` hanya include `src/**/*.test.ts` = worker tests). Verifikasi UI selama ini = screenshot Playwright + gate penuh. Plan ini mengikuti pola itu (tidak menambah jsdom/dependency baru).
- Deploy worker dari box ini masih terblokir: wrangler belum login (`You are not authenticated`, exit code 0). Plan ini berakhir di push `main`; deploy live adalah langkah owner terpisah dan TIDAK boleh diklaim selesai dari build lokal.
- Standing owner override: push langsung ke `main`, tanpa PR/branch (konteks sesi sebelumnya). Cron Fase B berbagi checkout yang sama dan bisa men-stash pekerjaan kotor untuk probe konflik; commit sesegera mungkin setelah gate hijau, dan jika diff "hilang", cek `git stash list` dulu sebelum menyimpulkan apa pun.

### Skills yang dipakai (dan status install)

| Skill | Status | Peran di plan ini |
|---|---|---|
| `wabot-control` | terinstall, enabled | Wajib. Gate verifikasi repo, jebakan daemon/pairing/deploy, aturan push main. Bacaan pertama implementer. |
| `web-app-improvements` | terinstall, enabled | Prosedur redesign pakai referensi: inspeksi browser dua kali, pattern inventory, map pola ke konten sendiri, larangan salin copy/aset, verifikasi overflow di 375px. |
| `claude-design` | terinstall, enabled | Surface-first: dashboard Wabot adalah surface **Monitor/Operate**, bukan Decide. Dilarang hero marketing + tiga kartu generik. Anti-slop diagnostic sebelum polish. |
| `popular-web-designs` | terinstall, enabled | Vocabulary token. Santioni tidak ada di katalog; analogue terdekat untuk disiplin premium: `templates/apple.md` dan `templates/bmw.md` (baca sebagai acuan type scale/space, bukan untuk disalin). |
| `test-driven-development` | terinstall, enabled | Siklus RED-GREEN untuk token check pada Task 3. |
| `design-md` | BELUM terinstall (opsional) | Hanya jika owner mau `DESIGN.md` diformalkan jadi token spec mesin. Install command dari skill roll-call: `hermes skills install official/creative/design-md`, lalu verifikasi `hermes skills list \| grep design-md` menampilkan enabled. Jika perintah gagal/sintaks beda, berhenti dan laporkan; jangan mengarang flag. Default plan: SKIP, karena `DESIGN.md` repo sudah berfungsi sebagai spec. |
| antislop (project-local) | DIRUJUK `CLAUDE.md:81-94` tapi folder `.claude/` TIDAK ADA di checkout, dan `~/.config/antislop/settings.json` juga tidak ada | HARD GATE Task 1. Mode belum ter-resolve. Implementer dilarang edit UI sebelum mode dipilih owner atau skill direstorasi. |

## Architecture / proposed approach

CSS-first: remap token tema dark ke stage Santioni (`#121212` canvas, `#1d1d1d` panel, `#f0f0f0` ink, crimson `#c82924` untuk aksi primer), samakan panel intro login ke stage yang sama di kedua tema, dan pisahkan token `--ok` agar status sehat tetap hijau secara semantik. Tema light tetap paper-ledger Wabot (preferensi sistem pengguna dihormati; Santioni adalah stage gelap). Tidak ada perubahan TSX selain `theme-color` di `index.html`; tidak ada dependency, font web, gambar, atau WebGL baru. `DESIGN.md` ditulis ulang sebagai keputusan desain final.

## Step-by-step tasks

### Task 1 — Resolve antislop + muat skills (15 menit, gate keras)

Kenapa dulu: `CLAUDE.md:81-94` mewajibkan antislop untuk kerja UINowNow, dan skill `web-app-improvements` (seksi antislop) mewajibkan mode ter-resolve sebelum planning/edit UI. Fakta sesi plan: `.claude/` tidak ada, settings tidak ada = unresolved.

1. Jalankan, catat output persis:

   ```
   cd /home/flowpa/wabot && ls .claude/skills/antislop/SKILL.md ~/.config/antislop/settings.json
   ```

   Expected sekarang: kedua path "No such file or directory".
2. Satu panggilan `clarify` dengan tiga pertanyaan (sesuai skill), lalu BERHENTI menunggu jawaban:
   - Mode: DURING (audit saat membangun) vs AFTER (audit setelah jadi).
   - Deliverable: kode produksi repo vs mockup statis terpisah.
   - Arah: Santioni-adapted dark stage dengan light paper dipertahankan (rekomendasi plan ini) vs Santioni penuh termasuk light mode digelapkan vs hanya login yang dibuat dramatis.
3. Jika owner memilih restorasi skill: `npx antislop-ai --update` (per `CLAUDE.md:93`), verifikasi `.claude/skills/antislop/SKILL.md` ada, baca "Two Usage Modes", lalu terapkan urutan resolusi core-nya. Jika owner tidak memilih dan skill tetap absen, catat keputusan owner di `DESIGN.md` (Task 5) dan lanjut hanya setelah persetujuan eksplisit di chat.
4. Muat skill wajib: `skill_view` untuk `wabot-control`, `web-app-improvements`, `claude-design`; `skill_view(name='popular-web-designs', file_path='templates/apple.md')` dan `templates/bmw.md` sebagai acuan token. Verifikasi install:

   ```
   hermes skills list | grep -E 'wabot-control|claude-design|popular-web-designs|web-app-improvements'
   ```

   Expected: keempatnya muncul dengan status enabled. Setelah mode antislop terpilih, umumkan sekali sebelum edit pertama: `antislop active: <mode> (session override).` (Bahasa mengikuti chat: Indonesia.)

Verify: jawaban clarify tercatat; tidak ada file UI yang tersentuh sebelum gate ini lolos.

### Task 2 — Bukti referensi yang bisa diulang (20 menit)

Tujuan: implementer berikutnya tidak mengarang hero Santioni dari ingatan.

1. Buat direktori dan ambil HTML mentah:

   ```
   mkdir -p ~/.hermes/cache/scratch/santioni-ref
   curl -L --max-time 30 -sS -A 'Mozilla/5.0' https://santionispirits.com/ -o ~/.hermes/cache/scratch/santioni-ref/index.html
   ```

   Expected: file terunduh (sesi plan: 32.519 byte), `grep -o 'CharlesRosie' index.html` menemukan referensi font, `grep -oE '#[0-9a-fA-F]{6}' index.html | sort -u` memuat `#121212 #1d1d1d #c82924 #f0f0f0`.
2. Ambil scene JSON dan ekstrak warna/font:

   ```
   curl -L --max-time 30 -sS 'https://santionispirits.com/assets/data/uil.1782836328290.json' -o ~/.hermes/cache/scratch/santioni-ref/uil.json
   grep -oE "'#[0-9a-fA-F]{6}'" ~/.hermes/cache/scratch/santioni-ref/uil.json | sort -u | head
   ```

   Expected: daftar warna shader termasuk `#be261e`, `#971d16`, `#c82924`. Nama file JSON bisa berubah antar-deploy; jika 404, ambil path dari `grep -oE 'assets/data/uil\.[^"]+' index.html` lalu ulangi.
3. Coba screenshot browser (script pola sesi plan: `createRequire('/home/flowpa/harmony-agent/package.json')`, `chromium.launch({ executablePath: '/usr/bin/chromium', args: ['--no-sandbox','--use-gl=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'] })`, UA Chrome 140, viewport 1440x950, tunggu 9 detik, screenshot + dump `document.title`, `body.innerText`, `!!document.querySelector('canvas')`).
   - Jika settled (ada canvas/teks konten): simpan screenshot desktop+mobile sebagai bukti komposisi, lanjut Task 3.
   - Jika tetap "YOUR BROWSER IS NOT SUPPORTED": STOP di sini. Minta owner screenshot desktop+mobile referensi. Jangan lanjut mendesain dari tebakan. Token di plan ini cukup untuk remap warna, tapi komposisi hero tidak boleh dikarang.

Verify: folder scratch berisi `index.html`, `uil.json`, dan screenshot settled ATAU laporan blokir eksplisit ke owner.

### Task 3 — Token check RED dulu, lalu remap token (30 menit)

1. Tulis `scripts/check-design-tokens.mjs` lengkap (file baru, satu-satunya artefak test baru):

   ```js
   import { readFileSync } from 'node:fs';

   const css = readFileSync(new URL('../apps/web/ui/src/styles.css', import.meta.url), 'utf8');
   const need = ['#121212', '#1d1d1d', '#f0f0f0', '#c82924', '--ok:'];
   let fail = false;
   for (const n of need) {
     if (!css.toLowerCase().includes(n.toLowerCase())) {
       console.error('MISSING', n);
       fail = true;
     }
   }
   if ((css.match(/#121212/g) || []).length < 2) {
     console.error('MISSING dark --paper di kedua blok dark');
     fail = true;
   }
   if (!css.includes('@media (prefers-reduced-motion: reduce)')) {
     console.error('MISSING reduced-motion');
     fail = true;
   }
   if (fail) process.exit(1);
   console.log('DESIGN TOKENS OK');
   ```

2. Jalankan di HEAD sekarang:

   ```
   cd /home/flowpa/wabot && node scripts/check-design-tokens.mjs
   ```

   Expected RED: exit 1 dengan baris `MISSING #121212` dst. Catat outputnya; ini bukti test gagal sebelum implementasi.
3. Patch `apps/web/ui/src/styles.css` — blok `:root` (light): tambah satu token setelah `--button-hover`, dan samakan intro ke stage:

   ```css
   --button: #1f5a45;
   --button-hover: #174936;
   --ok: #1f5a45;
   --danger: #9b2c2c;
   --intro-bg: #121212;
   --intro-ink: #f0f0f0;
   --intro-muted: #b9b9b4;
   --intro-line: #2b2b2b;
   ```

   Ganti nilai `--intro-*` lama (`#11231b/#f4f1e8/#bdc9c0/#355044`) dengan blok di atas. Token paper/ink/muted/line/field light TIDAK diubah.
4. Patch KEDUA blok dark (`@media (prefers-color-scheme: dark)` dan `:root[data-theme="dark"]`) dengan nilai identik persis:

   ```css
   --paper: #121212;
   --ink: #f0f0f0;
   --muted: #b9b9b4;
   --line: #2b2b2b;
   --field: #1d1d1d;
   --field-border: #3a3a3a;
   --button: #c82924;
   --button-hover: #a81f1a;
   --ok: #8cc7a6;
   --button-ink: #fff5f0;
   --accent: #e5534b;
   --accent-soft: #3f3522;
   --danger: #ffb4a8;
   --intro-bg: #121212;
   --intro-ink: #f0f0f0;
   --intro-muted: #b9b9b4;
   --intro-line: #2b2b2b;
   ```

   Alasan `--accent` tidak memakai `#c82924` mentah: crimson asli untuk teks kecil di atas `#121212` berisiko gagal AA. Versi terterangkan `#e5534b` adalah keluarga warna sama. Alasan `--ok` ditambah: `--button` berubah jadi crimson, padahal `--button` juga dipakai status sehat (`.status-dot.ok`, `.pair-outcome.ok`). Hijau tidak boleh jadi merah.
5. Patch dua pemakai semantik sehat di `styles.css`:

   ```css
   .status-dot.ok { background: var(--ok); }
   .pair-outcome.ok { border-left-color: var(--ok); }
   ```

   (Keduanya sekarang `var(--button)`.) `.check-row input { accent-color: var(--button) }` SENGAJA tetap: checkbox adalah kontrol aksi, crimson masuk akal.
6. Jalankan token check lagi. Expected GREEN: `DESIGN TOKENS OK`, exit 0.
7. Verifikasi kontras semua pasangan teks dark dengan script Python ini (tulis ke scratch, jalankan):

   ```python
   def lum(h):
       h = h.lstrip('#')
       rgb = [int(h[i:i+2], 16) / 255 for i in (0, 2, 4)]
       rgb = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in rgb]
       return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]

   def ratio(a, b):
       l1, l2 = lum(a), lum(b)
       return (max(l1, l2) + 0.05) / (min(l1, l2) + 0.05)

   for fg, bg in [('#f0f0f0', '#121212'), ('#b9b9b4', '#121212'), ('#fff5f0', '#c82924'), ('#e5534b', '#121212'), ('#8cc7a6', '#121212'), ('#f0f0f0', '#1d1d1d')]:
       print(fg, 'on', bg, round(ratio(fg, bg), 2))
   ```

   Expected: semua baris ≥ 4.5. Jika ada yang di bawah itu, terangkan fg-nya selangkah (naikkan lightness) dan perbarui nilai yang sama di kedua blok dark + script token check bila hex berubah, lalu jalankan ulang sampai semua ≥ 4.5. Jangan turunkan standar demi warna referensi.

Verify: `node scripts/check-design-tokens.mjs` → `DESIGN TOKENS OK`; kontras semua ≥ 4.5; `grep -c '#121212' apps/web/ui/src/styles.css` ≥ 2 (kedua blok dark + intro).

### Task 4 — Komposisi stage di CSS (30 menit)

Hanya `apps/web/ui/src/styles.css`. Tanpa WebGL, tanpa gambar, tanpa font baru. Tiga perubahan, semua menumpang token Task 3:

1. Intro login jadi stage: pertahankan struktur `.auth-intro` (brand line, headline serif, ledger, disclaimer). Lebarkan napas display:

   ```css
   .auth-intro h1 {
     letter-spacing: -0.02em;
   }
   ```

   dari `-0.035em`. Tidak ada properti lain yang berubah di blok ini. Headline serif sistem (`--font-serif`) adalah substitusi peran untuk Charles Rosie; jangan unduh font referensi (proprietary + menambah request eksternal ke dashboard privat).
2. Samakan headline dashboard:

   ```css
   .app-main h1 {
     letter-spacing: -0.02em;
   }
   ```

   dari `-0.035em`. Mono uppercase, penanda kotak, loading tersegmentasi dari commit `9a97775` tetap tidak disentuh.
3. Panel gelap mengikuti token baru secara otomatis (`--field: #1d1d1d`, `--line: #2b2b2b`). Verifikasi tidak ada nilai hijau hardcoded yang tertinggal di blok dark:

   ```
   grep -nE '#0e1712|#111d17|#2a3a31|#355044|#08110d' apps/web/ui/src/styles.css
   ```

   Expected sesudah Task 3+4: tidak ada match. Jika ada, itu sisa token lama; ganti ke nilai Task 3 padanannya, bukan dibiarkan.

Sengaja TIDAK dikerjakan (YAGNI, catat di `DESIGN.md`): scene WebGL/3D seperti referensi (butuh three.js yang tidak terinstall, aset botol/cathedral proprietary, dan biaya performa besar untuk dashboard operator privat); layering gambar; animasi atmosfer. Surface Wabot adalah Monitor/Operate per `claude-design`: state dan aksi yang terbaca, bukan teater.

Verify: screenshot Task 6 menunjukkan intro gelap `#121212` di kedua tema sistem (light mode: kiri intro gelap, kanan form paper; dark mode: seluruhnya stage).

### Task 5 — Dokumentasi keputusan + theme-color (15 menit)

1. `apps/web/ui/index.html:7`: ganti `<meta name="theme-color" content="#11231b" />` menjadi `content="#121212"`. Tidak ada perubahan lain di file ini.
2. Tulis ulang bagian relevan `DESIGN.md`:
   - Ganti paragraf referensi Continuance (`DESIGN.md:11`) dengan keputusan baru, substansi copy-paste (sesuaikan nomor baris setelah edit):
     > Santionispirits.com is the reference for the dark stage: near-black canvas, warm off-white ink, crimson reserved for primary action and attention. Borrow the mood and token discipline only. Do not copy its 3D scenes, bottle/cathedral imagery, proprietary fonts (Charles Rosie, GT Era Text, PP Nikkei Maru), copy, or slogan. Continuance remains the reference for the sign system: square markers, segmented loading, wide-tracked mono labels.
   - Palette section: tambahkan bahwa tema dark memakai stage `#121212/#1d1d1d/#f0f0f0` dengan crimson `#c82924` untuk aksi primer dan `#e5534b` sebagai accent teks di atas gelap; status sehat memakai `--ok` hijau di kedua tema; intro login selalu stage gelap di kedua tema. Hapus klaim dark lama (`#0e1712` dst) yang sudah tidak berlaku.
   - Typography section: catat substitusi peran font (serif sistem untuk display, sans sistem untuk antarmuka, mono untuk label/ID) dan alasan tidak memakai webfont eksternal.
   - Anti-slop/mode: catat mode antislop yang dipilih di Task 1 dan hasil diagnostic-nya. Jika Task 1 berakhir tanpa restorasi skill karena keputusan owner, catat itu apa adanya.
3. Commit docs terpisah sebelum kode (atomic, mudah di-revert):

   ```
   cd /home/flowpa/wabot && git add DESIGN.md apps/web/ui/index.html && git commit -m "docs(design): Santioni jadi referensi stage gelap — token, batas aset, substitusi font"
   ```

   Expected: 1 commit, 2 file.

### Task 6 — Visual QA desktop + mobile (25 menit)

1. Jalankan dev server dari direktori yang benar (jebakan terverifikasi: config ada di `apps/web/vite.config.ts`, BUKAN `apps/web/ui/`):

   ```
   terminal background=true: cd /home/flowpa/wabot/apps/web && npx vite --config vite.config.ts --port 5173 --host 127.0.0.1
   ```

   Poll sampai output memuat `Local: http://127.0.0.1:5173/`, lalu `curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:5173/` expected `200`. Tanpa worker di 8787, app akan menampilkan state error sesi — itu cukup untuk memverifikasi stage + tipografi; halaman terautentikasi tidak terverifikasi tanpa sesi dan harus dinyatakan apa adanya di laporan.
2. Screenshot dengan pola yang sama seperti sesi sebelumnya (`createRequire('/home/flowpa/harmony-agent/package.json')` → `playwright`, `chromium.launch({ executablePath: '/usr/bin/chromium', args: ['--no-sandbox'] })`) pada viewport 1440x900 dan 390x844, simpan sebagai `~/.hermes/cache/scratch/wabot-design-shots/santioni-wabot-desktop.png` dan `santioni-wabot-mobile.png`. Di script yang sama, ukur overflow:
   `document.documentElement.scrollWidth <= innerWidth` dan setiap `a,button` berukuran > 0 memiliki `getBoundingClientRect().right <= innerWidth + 1`. Print hasil sebagai JSON per viewport.
3. `vision_analyze` kedua screenshot. Expected: intro/state gelap `#121212`, ink `#f0f0f0`, kotak penanda hitam/amber terlihat, tombol primer crimson di dark (atau moss di light), tidak ada teks terpotong/overlap, judul satu blok utuh. Ulangi screenshot dark dengan `page.emulateMedia({ colorScheme: 'dark' })` dan light untuk memastikan kedua tema benar.
4. Matikan dev server lewat `process_manage kill` dengan session id dari langkah 1.

Verify: kedua PNG ada; output ukur overflow `badLinks: []` dan `scrollWidth <= innerWidth` di desktop dan mobile; analisis visual tidak melaporkan kerusakan layout.

### Task 7 — Gate penuh, anti-copy grep, commit + push (20 menit)

1. Jalankan berurutan, catat exit code dan angka persis:

   ```
   cd /home/flowpa/wabot && npm run typecheck
   ```

   Expected: exit 0, tanpa error TS (worker + UI + bot).

   ```
   cd /home/flowpa/wabot && npm run build:ui -w @wabot/web
   ```

   Expected: exit 0, baris `built in ...`, asset CSS di `dist/ui/assets/` ter-build.

   ```
   cd /home/flowpa/wabot && npm test
   ```

   Expected: exit 0, web 185 passed (14 file), bot 141 passed (21 file) pada HEAD `9a97775` (angka boleh naik jika commit lain masuk; turun = STOP dan investigasi).
2. Bukti tidak ada yang disalin dari referensi ke produk:

   ```
   cd /home/flowpa/wabot && grep -RInE 'Santioni|Cocktails|Indulge|KAIKU|Charles Rosie|Nikkei|Gin|Whisky|Vodka' apps/web/ui/src || echo NO_COPY_MATCHES
   ```

   Expected: `NO_COPY_MATCHES`. (`DESIGN.md` memang menyebut Santioni sebagai referensi internal; grep sengaja hanya ke `apps/web/ui/src`.)
3. Pastikan working tree hanya berisi file yang direncanakan: untracked/modified diharapkan hanya `scripts/check-design-tokens.mjs`, `apps/web/ui/src/styles.css` (+ `DESIGN.md`/`index.html` bila Task 5 belum ter-commit). Jika ada file lain, STOP: jangan `git add -A`.
4. Commit kode:

   ```
   cd /home/flowpa/wabot && git add scripts/check-design-tokens.mjs apps/web/ui/src/styles.css && git commit -m "style(web): stage gelap Santioni di tema dark + intro login, token --ok untuk status sehat"
   ```

5. Push langsung ke main (standing owner override) dan verifikasi remote:

   ```
   cd /home/flowpa/wabot && git push origin main && git ls-remote origin refs/heads/main && git rev-parse HEAD
   ```

   Expected: hash `ls-remote` == hash `rev-parse HEAD`; `git status --short -b` bersih `## main...origin/main`.

### Task 8 — Laporan + pelajaran skill (10 menit)

1. Laporan ke owner dalam Bahasa Indonesia, terse, evidence-first: commit hash, file berubah, hasil gate dengan angka, screenshot yang benar-benar diambil, dan batas verifikasi yang jujur (halaman terautentikasi tidak diuji tanpa sesi; worker live belum deploy).
2. Deploy TIDAK dijalankan dari plan ini. Jika owner meminta lanjut: ingatkan bahwa `npm run deploy:worker` berhenti exit 1 selama wrangler belum login; urutan benar adalah owner menjalankan `npx wrangler login` di box, lalu `npm run deploy:worker`. Jangan pernah meminta token/password lewat chat.
3. Patch skill `wabot-control` dengan satu seksi pendek berisi: keputusan referensi Santioni (stage gelap di dark + intro selalu gelap, `--ok` terpisah dari `--button` crimson), substitusi font tanpa webfont, kegagalan gate browser referensi ("YOUR BROWSER IS NOT SUPPORTED" di Chromium lokal walau UA/WebGL flags modern), dan jebakan path config Vite (`apps/web/vite.config.ts`, bukan `ui/`). Anchor patch: akhir file setelah seksi terakhir; baca ekor file dulu (`tail -35`) agar anchor tidak meleset.

## Tests / validation (ringkasan)

- RED→GREEN: `scripts/check-design-tokens.mjs` (Task 3) — gagal di HEAD lama, lolos sesudah remap token.
- Kontras terhitung: script Python Task 3.7, semua pasangan teks ≥ 4.5.
- Visual: screenshot Playwright desktop 1440x900 + mobile 390x844, dua tema sistem, plus ukur overflow DOM (Task 6).
- Gate repo: `npm run typecheck` (exit 0), `npm run build:ui -w @wabot/web` (exit 0), `npm test` (exit 0; web 185, bot 141 di HEAD plan), `git diff --check` (exit 0), grep anti-copy (Task 7).
- Tidak ada unit test UI baru: vitest repo hanya meng-include test worker (`apps/web/src/**/*.test.ts`, environment node). Menambah jsdom/testing-library hanya untuk warna CSS melanggar YAGNI; token check script + screenshot adalah bukti yang proporsional.

## Risks, tradeoffs, and open questions

- [BLOCKER] Antislop belum ter-resolve dan skill project-localnya absen dari checkout. Tanpa jawaban owner di Task 1, plan ini tidak boleh dieksekusi ke edit UI. Ini juga alasan plan berhenti di dokumen.
- [BLOCKER BUKTI] Komposisi settled santionispirits.com belum terlihat di browser lokal mana pun yang dicoba. Jika screenshot owner tidak tersedia, redesign hanya berbasis token terukur + scene inventory — mood benar, komposisi hero tidak terverifikasi. Jangan mengarang.
- Font referensi proprietary dan lisensinya tidak jelas untuk dipakai ulang; substitusi stack sistem adalah keputusan sadar, bukan kekurangan sementara. Jika owner punya lisensi font tersebut, itu task terpisah (unblock di Task 2).
- Crimson sebagai `--button` dark mengubah makna warna tombol primer dari moss ke merah. Dim mitigasi dengan `--ok` untuk status sehat, tetapi `.primary-button` di light tetap moss dan di dark crimson — konsistensi lintas tema adalah tradeoff yang diterima demi identitas stage. Jika owner ingin aksi primer tetap moss di dark, kembalikan `--button` dark ke `#8cc7a6` dan pakai crimson hanya untuk accent; token check dan kontras harus dihitung ulang.
- Tema light sengaja tetap paper terang. Jika owner ingin Santioni penuh termasuk light mode, perlu keputusan baru: samakan blok `:root` light ke stage gelap sama (konsekuensi: toggle tema kehilangan fungsi visual, preferensi `prefers-color-scheme` pengguna diabaikan). Rekomendasi plan: jangan.
- `--accent` dark `#e5534b` dan `--danger` dark `#ffb4a8` berdekatan secara hue. Risiko kebingungan semantik pada teks kecil; script kontras Task 3.7 adalah gate minimal, dan reviewer visual di Task 6 harus memeriksa state error vs penekanan secara eksplisit.
- WebGL/3D ala referensi secara eksplisit di luar scope. Jika owner sebenarnya menginginkan pengalaman imersif literal, itu pekerjaan kelas berbeda (three.js, aset 3D sendiri, budget performa mobile) dan harus di-spike terpisah, bukan diselipkan ke redesign token.
- Deploy live tetap bergantung owner login wrangler. Plan selesai di push `main` + gate hijau; "website sudah berubah" baru benar setelah deploy terverifikasi lewat `/api/health` dan screenshot URL live.
- Cron Fase B aktif di checkout yang sama: jendela kerja kotor harus sesingkat mungkin (commit per task), dan `git stash list` wajib dicek sebelum berasumsi pekerjaan hilang.

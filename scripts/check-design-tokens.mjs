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

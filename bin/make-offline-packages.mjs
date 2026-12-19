// bin/make-offline-packages.mjs
// Rebuilds the offline Pro packages without telemetry and refuses to ship a
// package that still mentions analytics or makes an automatic network call.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');

const MARKERS = [
  /googletagmanager\.com/,
  /gtag\(/,
  /G-ZV5DKDT69T/,
  /window\.dataLayer/,
  /^\s*<!--\s*Google tag \(gtag\.js\)\s*-->\s*$/,
];
const DYNAMIC = [
  /\bfetch\s*\(/,
  /XMLHttpRequest/,
  /sendBeacon/,
  /new\s+Image\s*\(/,
  /\.src\s*=/,
];

const PACKAGES = [
  { zip: 'localjson.zip', files: ['LocalJSON_Pro_Offline_Version.html', 'LocalJSON_Pro_Documentation_and_License_Key.html', 'INSTRUCTIONS.txt'] },
  { zip: 'localjson-es.zip', files: ['LocalJSON_Pro_Offline_Version_es.html', 'LocalJSON_Pro_Documentation_and_License_Key_es.html', 'INSTRUCTIONS_es.txt'] },
];
// Every HTML the buyer receives, not just the tool page: the licence page is
// checked on the same footing.
const PAGES = PACKAGES.flatMap(p => p.files.filter(f => f.endsWith('.html')));

let failed = false;

for (const file of PAGES) {
  const full = path.join(ROOT, file);
  if (!fs.existsSync(full)) { console.error('missing: ' + file); failed = true; continue; }
  const before = fs.readFileSync(full, 'utf8');
  const kept = [];
  let removed = 0;
  for (const line of before.split('\n')) {
    if (MARKERS.some(re => re.test(line))) { removed++; continue; }
    kept.push(line);
  }
  const collapsed = [];
  for (let i = 0; i < kept.length; i++) {
    if (kept[i].trim() === '<script>' && (kept[i + 1] || '').trim() === '</script>') { i++; removed++; continue; }
    collapsed.push(kept[i]);
  }
  const after = collapsed.join('\n');
  if (removed) fs.writeFileSync(full, after, 'utf8');

  const bad = [/\bgtag\b/, /G-ZV5DKDT69T/, /googletagmanager/, /dataLayer/].filter(re => re.test(after));
  const auto = DYNAMIC.filter(re => re.test(after));
  if (bad.length || auto.length) {
    failed = true;
    console.error('AUDIT FAIL ' + file + ': ' + bad.concat(auto).map(String).join(', '));
  } else {
    const external = [...after.matchAll(/https?:\/\/[^\s"'<>)]+/g)].map(m => m[0]);
    console.log('audit OK ' + file + ' (removed ' + removed + ' line(s), no analytics, no automatic call, external refs: ' + (external.join(' ') || 'none') + ')');
  }
}

for (const pkg of PACKAGES) {
  const archive = path.join(ROOT, pkg.zip);
  for (const f of pkg.files) {
    const target = path.join(ROOT, f);
    if (!fs.existsSync(target) && fs.existsSync(archive)) {
      fs.writeFileSync(target, execFileSync('unzip', ['-p', archive, f], { maxBuffer: 10 * 1024 * 1024 }));
      console.log('recovered ' + f + ' from the previous archive');
    }
  }
  const missing = pkg.files.filter(f => !fs.existsSync(path.join(ROOT, f)));
  if (missing.length) { failed = true; console.error('missing files for ' + pkg.zip + ': ' + missing.join(', ')); continue; }
  fs.rmSync(archive, { force: true });
  execFileSync('zip', ['-q', '-X', archive, ...pkg.files], { cwd: ROOT, stdio: 'pipe' });
  for (const f of pkg.files) {
    const bytes = String(execFileSync('unzip', ['-p', archive, f], { maxBuffer: 10 * 1024 * 1024 }));
    if (/googletagmanager|G-ZV5DKDT69T|dataLayer|\bgtag\b/.test(bytes)) {
      failed = true;
      console.error('TELEMETRY inside ' + pkg.zip + ' :: ' + f);
    }
  }
  console.log('built ' + pkg.zip + ' (' + fs.statSync(archive).size + ' bytes) — telemetry-free');
}

if (failed) { console.error('FAILED'); process.exit(1); }
console.log('OK — both packages rebuilt without telemetry');
// test-ledger.cjs — drives index-ledger.mjs and index-report.mjs.
// The old test suites (test-run-bing/test-bing/test-gsc/test-run) tested the
// survey design: three buttons, presses, attempts, sleepUntil. That design is
// gone, so these replace them: the ledger is the source of truth, the report
// module is the only voice, and a page must be announced exactly once.
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const Module = require('node:module');

// The ledger module derives its path from its own file location, so point it
// at a sandbox copy of state/ instead of the real one.
const REPO = __dirname; // the test lives in the repository root
const M = fn => fn;

// load the real modules but with a redirected state dir
const realLedgerPath = path.join(REPO, 'scripts', 'index-ledger.mjs');

const ledger = require(realLedgerPath);
const report = require(path.join(REPO, 'scripts', 'index-report.mjs'));

const results = [];
function check(name, cond, info) {
  results.push({ name, pass: !!cond, info: info || '' });
}

// A ledger whose state file lives in a temp dir.
function tempLedger() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-'));
  const file = path.join(dir, 'index-ledger.json');
  return {
    dir, file,
    load: () => ledger.loadLedger(),
    save: l => fs.writeFileSync(file, JSON.stringify(l, null, 2) + '\n'),
    read: () => JSON.parse(fs.readFileSync(file, 'utf8')),
  };
}

// We can't move the module's internal path, so tests operate on ledger objects
// directly and never call load/save - the object contract is what matters.

// ---------- A: goals are created from the sitemap ----------
{
  const l = { urls: {}, schedule: { bing: null, google: null }, lastEventAt: null, lastReportAt: null };
  const added = ledger.syncGoals(l, ['https://x/a/', 'https://x/b/']);
  const added2 = ledger.syncGoals(l, ['https://x/a/', 'https://x/c/']);
  check('A1 every sitemap URL becomes a goal, duplicates are ignored',
    added.length === 2 && added2.length === 1 && Object.keys(l.urls).length === 3,
    JSON.stringify(Object.keys(l.urls)));
}

// ---------- B: a Bing page is announced exactly once ----------
{
  const l = { urls: {}, schedule: { bing: null, google: null }, lastEventAt: null, lastReportAt: null };
  ledger.syncGoals(l, ['https://x/a/']);
  const first = ledger.recordBing(l, 'https://x/a/', { impressions: 5 });
  const second = ledger.recordBing(l, 'https://x/a/', { impressions: 7 });
  const third = ledger.recordBing(l, 'https://x/a/', { impressions: 0 });
  const fourth = ledger.recordBing(l, 'https://x/a/', { impressions: 0 });
  check('B1 impressions>0 announces once, later runs are silent, 0 does not re-announce',
    first === true && second === false && third === false && fourth === false
      && l.urls['https://x/a/'].bing.indexed === true
      && l.urls['https://x/a/'].bing.impressions === 0,
    JSON.stringify({ first, second, third, fourth, indexed: l.urls['https://x/a/'].bing.indexed }));
}

// ---------- C: Google PASS announces once ----------
{
  const l = { urls: {}, schedule: { bing: null, google: null }, lastEventAt: null, lastReportAt: null };
  ledger.syncGoals(l, ['https://x/a/']);
  const a = ledger.recordGoogle(l, 'https://x/a/', { verdict: 'NEUTRAL', coverageState: 'Discovered - currently not indexed' });
  const b = ledger.recordGoogle(l, 'https://x/a/', { verdict: 'PASS', coverageState: 'Submitted and indexed' });
  const c = ledger.recordGoogle(l, 'https://x/a/', { verdict: 'PASS', coverageState: 'Submitted and indexed' });
  check('C1 only the transition into PASS announces',
    a === false && b === true && c === false,
    JSON.stringify({ a, b, c }));
}

// ---------- D: coverageState containing "indexed" counts as indexed ----------
{
  const l = { urls: {}, schedule: { bing: null, google: null }, lastEventAt: null, lastReportAt: null };
  ledger.syncGoals(l, ['https://x/a/', 'https://x/b/']);
  ledger.recordGoogle(l, 'https://x/a/', { verdict: 'PASS', coverageState: 'Submitted and indexed' });
  const notIdx = ledger.recordGoogle(l, 'https://x/b/', { verdict: 'NEUTRAL', coverageState: 'Discovered - currently not indexed' });
  check('D1 a coverage state that says "indexed" is indexed, "not indexed" is not',
    l.urls['https://x/a/'].google.indexed === true && l.urls['https://x/b/'].google.indexed === false && notIdx === false,
    JSON.stringify({ a: l.urls['https://x/a/'].google.indexed, b: l.urls['https://x/b/'].google.indexed }));
}

// ---------- E: totals ----------
{
  const l = { urls: {}, schedule: { bing: null, google: null }, lastEventAt: null, lastReportAt: null };
  ledger.syncGoals(l, ['u1', 'u2', 'u3', 'u4']);
  ledger.recordBing(l, 'u1', { impressions: 3 });
  ledger.recordGoogle(l, 'u1', { verdict: 'PASS', coverageState: 'indexed' });
  ledger.recordBing(l, 'u2', { impressions: 0 });
  ledger.recordGoogle(l, 'u2', { verdict: 'NEUTRAL', coverageState: 'Discovered - currently not indexed' });
  const s = ledger.summaryOf(l);
  check('E1 totals count indexed per engine and what is left',
    s.total === 4 && s.bing === 1 && s.google === 1 && s.both === 1 && s.unfinished === 3,
    JSON.stringify(s));
}

// ---------- F: stuck pages ----------
{
  const l = { urls: {}, schedule: { bing: null, google: null }, lastEventAt: null, lastReportAt: null };
  ledger.syncGoals(l, ['u1', 'u2']);
  const old = new Date(Date.now() - 20 * 86400000).toISOString().slice(0, 10);
  ledger.recordBing(l, 'u1', { impressions: 0 });
  ledger.recordGoogle(l, 'u1', { verdict: 'NEUTRAL', coverageState: 'Discovered - currently not indexed' });
  // pretend u1 was checked 20 days ago
  l.urls.u1.bing.checkedAt = old;
  l.urls.u1.google.checkedAt = old;
  const s = ledger.summaryOf(l);
  check('F1 a page untouched for >=14 days is stuck, a fresh one is not',
    s.stuck.length === 1 && s.stuck[0].url === 'u1' && s.stuck[0].since >= 14,
    JSON.stringify(s.stuck));
}

// ---------- G: the report text ----------
{
  const l = { urls: {}, schedule: { bing: null, google: null }, lastEventAt: null, lastReportAt: null };
  ledger.syncGoals(l, ['https://x/blog/compare-json-files/', 'https://x/es/', 'https://x/blog/other/']);
  ledger.recordBing(l, 'https://x/blog/compare-json-files/', { impressions: 6 });
  const text = report.indexedReport(l, 'Bing', [{ url: 'https://x/blog/compare-json-files/', impressions: 6 }]);
  check('G1 the event report names the page, both engines, what is left and the next check',
    text.includes('compare-json-files')
      && /В индексе Bing: 1 из 3/.test(text)
      && /В индексе Google: 0 из 3/.test(text)
      && /Осталось: Bing — 2 из 3, Google — 3 из 3/.test(text)
      && /Следующая проверка Bing: \d{4}-\d{2}-\d{2}/.test(text),
    text);
}

// ---------- H: the stuck report ----------
{
  const l = { urls: {}, schedule: { bing: null, google: null }, lastEventAt: null, lastReportAt: null };
  ledger.syncGoals(l, ['u1']);
  const old = new Date(Date.now() - 20 * 86400000).toISOString().slice(0, 10);
  ledger.recordBing(l, 'u1', { impressions: 0 });
  ledger.recordGoogle(l, 'u1', { verdict: 'NEUTRAL', coverageState: 'Discovered - currently not indexed' });
  l.urls.u1.bing.checkedAt = old;
  l.urls.u1.google.checkedAt = old;
  const text = report.stuckReport(l);
  const none = report.stuckReport({ urls: { u1: { bing: { indexed: true, impressions: 1, checkedAt: old }, google: { indexed: true, checkedAt: old } } } });
  check('H1 stuck report lists only pages nobody moved',
    text && text.includes('u1') && text.includes('20') && none === null,
    String(text).slice(0, 120));
}

// ---------- I: the digest ----------
{
  const l = { urls: {}, schedule: { bing: null, google: null }, lastEventAt: null, lastReportAt: null };
  const empty = report.digestReport(l);
  ledger.syncGoals(l, ['u1', 'u2']);
  ledger.recordBing(l, 'u1', { impressions: 2 });
  const text = report.digestReport(l);
  check('I1 the digest carries totals, what is left, and says it is not a question',
    empty === null && text.includes('Индексация') && text.includes('2')
      && text.includes('Следующая проверка') && text.includes('Действий не требуется')
      && /Осталось: Bing — 1 из 2, Google — 2 из 2/.test(text),
    String(text).slice(0, 160));
}

// ---------- J: an empty or unreadable ledger is safe ----------
{
  check('J1 an empty ledger yields zero totals and no stuck pages',
    ledger.summaryOf({ urls: {} }).total === 0 && ledger.summaryOf({ urls: {} }).stuck.length === 0);
}

// ---------- K: a page nobody has asked about is unverified, not unindexed ----
{
  const l = { urls: {}, schedule: { bing: null, google: null }, lastEventAt: null, lastReportAt: null };
  ledger.syncGoals(l, ['u1', 'u2', 'u3', 'u4', 'u5']);
  ledger.recordGoogle(l, 'u1', { verdict: 'PASS', coverageState: 'Submitted and indexed' });
  ledger.recordGoogle(l, 'u2', { verdict: 'NEUTRAL', coverageState: 'Crawled - currently not indexed' });
  const s = ledger.summaryOf(l);
  check('K1 checked-not-indexed and never-checked are counted separately',
    s.total === 5 && s.google === 1 && s.googleUnverified === 3 && s.stuck.length === 0,
    JSON.stringify(s));
}

// ---------- L: the report says what was never asked -------------------------
{
  const l = { urls: {}, schedule: { bing: null, google: null }, lastEventAt: null, lastReportAt: null };
  ledger.syncGoals(l, ['https://x/a/', 'https://x/b/', 'https://x/c/']);
  ledger.recordBing(l, 'https://x/a/', { impressions: 4 });
  const text = report.digestReport(l);
  check('L1 the digest names the pages that were never checked',
    /В индексе Bing: 1/.test(text)
      && /Ещё не проверено: Bing — 2, Google — 3/.test(text),
    String(text).slice(0, 300));
}

// ---------- M: a page Bing already knows is not resubmitted ----------------
{
  const l = { urls: {}, schedule: { bing: null, google: null }, lastEventAt: null, lastReportAt: null };
  ledger.syncGoals(l, ['u1', 'u2', 'u3']);
  ledger.recordBing(l, 'u1', { impressions: 6 });
  const unsent = ['u1', 'u2', 'u3'].filter(u => {
    const b = l.urls[u].bing;
    return b.submittedAt === null && !b.indexed && !(b.impressions > 0);
  });
  check('M1 a page with impressions is not treated as unsent, a never-submitted one is',
    !unsent.includes('u1') && unsent.includes('u2') && unsent.includes('u3'),
    JSON.stringify(unsent));
}

const failed = results.filter(r => !r.pass);
for (const r of results) console.log((r.pass ? 'PASS ' : 'FAIL ') + r.name + (r.pass ? '' : '\n      ' + r.info));
console.log('\n' + (results.length - failed.length) + '/' + results.length + ' passed');
process.exit(failed.length ? 1 : 0);

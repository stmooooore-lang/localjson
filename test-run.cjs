// test-run.cjs — drives test-gsc.cjs across the reviewer's scenarios.
// Each scenario is a fresh child process against the real pick-url.js.
'use strict';
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const A = 'https://localjson-black.vercel.app/blog/compare-json-files/';
const B = 'https://localjson-black.vercel.app/blog/map-vendor-json/';
const BQ = 'https://localjson-black.vercel.app/blog/map-vendor-json/?a=1&b=2';
const DISCOVERED = 'Discovered - currently not indexed';
const CRAWLED = 'Crawled - currently not indexed';
const today = new Date().toISOString().slice(0, 10);
const daysAgo = n => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

// HTML that escapeHtml() would have produced for a URL with a query string.
const AMP = String.fromCharCode(38);
// Build the entity by code point so this file itself cannot be mangled by
// whatever wrote it: the message text must contain a literal '&'.
const escaped = s => String(s).split(AMP).join(AMP + 'amp;');

function press(cb, urlInMessage, askedUrlState) {
  const text = '🔔 Запрос индексирования\n\n<code>' + escaped(urlInMessage) + '</code>\n\nЧто ответил Google?';
  return {
    update_id: 700,
    callback_query: { id: 'cb1', data: cb, message: { message_id: 5, text } },
  };
}

function run(scenario) {
  const r = spawnSync('node', [path.join(__dirname, 'test-gsc.cjs'), JSON.stringify(scenario)], { encoding: 'utf8', timeout: 9000 });
  const line = (r.stdout || '').split('\n').find(l => l.startsWith('RESULT: '));
  if (!line) return { crash: true, stderr: (r.stderr || '').split('\n').slice(0, 6), code: r.status };
  return JSON.parse(line.slice('RESULT: '.length));
}

const results = [];
const check = (name, cond, detail) => {
  results.push({ name, pass: !!cond, detail: cond ? '' : detail });
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : '\n      ' + detail));
};

// ---- A: legacy string state migrates; "done" removes the URL from the message ----
{
  const out = run({
    state: { pending: [A, B], lastUpdateId: 0, lastSentDate: daysAgo(10), askedUrl: null },
    verdicts: { [A]: { verdict: 'NEUTRAL', coverageState: DISCOVERED }, [B]: { verdict: 'NEUTRAL', coverageState: DISCOVERED } },
    updates: [press('done', B, null)],
  });
  check('A1 legacy strings become objects, B gone by value, A prompted',
    out.pending.length === 1 && out.pending[0].url === A && typeof out.pending[0] === 'object'
      && out.sent.length === 1 && out.sent[0].includes('compare-json-files')
      && out.marks.some(m => m.startsWith('answer:') && m.includes(B)),
    JSON.stringify(out).slice(0, 400));
}

// ---- A2: press on a URL with a query string resolves from the message text ----
{
  const out = run({
    state: { pending: [A, BQ], lastUpdateId: 0, lastSentDate: daysAgo(10), askedUrl: null },
    verdicts: { [A]: { verdict: 'NEUTRAL', coverageState: DISCOVERED }, [BQ]: { verdict: 'NEUTRAL', coverageState: DISCOVERED } },
    updates: [press('done', BQ, null)],
  });
  check('A2 query-string URL resolved & removed; keyboard cleared, message kept',
    out.pending.length === 1 && out.pending[0].url === A && out.marks.includes('editMarkup')
      && !out.marks.some(m => m === 'deleteMessage'),
    JSON.stringify(out).slice(0, 400));
}

// ---- B: three quota refusals park the URL, then silence (no "all indexed") ----
{
  let state = { pending: [{ url: A, lastAsked: daysAgo(10), lastCoverage: DISCOVERED, quotaCount: 0, parked: false, parkedCoverage: null }], lastUpdateId: 0, lastSentDate: daysAgo(10), askedUrl: null };
  let out;
  for (let i = 1; i <= 3; i++) {
    out = run({ state, verdicts: { [A]: { verdict: 'NEUTRAL', coverageState: DISCOVERED } }, updates: [press('quota', A, state.askedUrl)] });
    state.pending = out.pending; state.askedUrl = out.askedUrl; state.lastSentDate = out.lastSentDate || daysAgo(10);
  }
  const parked = out.pending[0];
  check('B1 after 3 refusals URL is parked and stays in the queue',
    parked && parked.parked === true && parked.quotaCount === 3 && parked.url === A,
    JSON.stringify(out.pending).slice(0, 300));
  const quiet = run({ state, verdicts: { [A]: { verdict: 'NEUTRAL', coverageState: DISCOVERED } } });
  check('B2 parked queue is silent, and does not claim everything is indexed',
    quiet.sent.length === 0 && !quiet.marks.some(m => m.startsWith('send')),
    JSON.stringify(quiet).slice(0, 300));
}

// ---- C: unpark only for the actionable state; errors never unpark ----
{
  const out = run({
    state: { pending: [{ url: A, lastAsked: null, lastCoverage: DISCOVERED, quotaCount: 3, parked: true, parkedCoverage: DISCOVERED }], lastUpdateId: 0, lastSentDate: daysAgo(10), askedUrl: null },
    verdicts: { [A]: { verdict: 'NEUTRAL', coverageState: CRAWLED } },
  });
  const e = out.pending[0] || {};
  check('C1 "Crawled - currently not indexed" unparks and announces the change',
    out.pending[0] && e.parked === false && e.quotaCount === 0 && e.lastAsked === null
      && out.sent.length === 1 && out.sent[0].includes('изменил состояние'),
    JSON.stringify(out).slice(0, 400));
}
{
  const out = run({
    state: { pending: [{ url: A, lastAsked: null, lastCoverage: DISCOVERED, quotaCount: 3, parked: true, parkedCoverage: DISCOVERED }], lastUpdateId: 0, lastSentDate: daysAgo(10), askedUrl: null },
    verdicts: { [A]: 429 },
  });
  const e = out.pending[0] || {};
  check('C2 HTTP 429 during inspection leaves the park untouched and sends nothing',
    e.parked === true && e.quotaCount === 3 && out.sent.length === 0,
    JSON.stringify(out).slice(0, 300));
}
{
  const out = run({
    state: { pending: [{ url: A, lastAsked: null, lastCoverage: DISCOVERED, quotaCount: 3, parked: true, parkedCoverage: DISCOVERED }], lastUpdateId: 0, lastSentDate: daysAgo(10), askedUrl: null },
    verdicts: { [A]: { verdict: 'NEUTRAL', coverageState: 'URL is unknown to Google' } },
  });
  check('C3 a different not-indexed state keeps it parked',
    out.pending[0].parked === true && out.sent.length === 0,
    JSON.stringify(out).slice(0, 300));
}

// ---- D: PASS drops the URL -------------------------------------------------
{
  const out = run({
    state: { pending: [A, B], lastUpdateId: 0, lastSentDate: daysAgo(10), askedUrl: null },
    verdicts: { [A]: { verdict: 'PASS', coverageState: 'Submitted and indexed' }, [B]: { verdict: 'NEUTRAL', coverageState: DISCOVERED } },
  });
  // Two messages by design now: the unified event report for the page Google
  // just took, and the separate task prompt for the page that still needs a
  // press. The survey era sent one of these; the founder's brief asks for both.
  check('D1 indexed URL is dropped, the event is reported and the other is prompted',
    out.pending.length === 1 && out.pending[0].url === B
      && out.sent.some(t => t.includes('теперь в индексе Google'))
      && out.sent.some(t => t.includes('Запрос индексирования')),
    JSON.stringify(out).slice(0, 300));
}

// ---- E: ASK_EVERY_N_DAYS gating -------------------------------------------
{
  const fresh = { pending: [{ url: A, lastAsked: today, lastCoverage: DISCOVERED, quotaCount: 0, parked: false, parkedCoverage: null }], lastUpdateId: 0, lastSentDate: daysAgo(10), askedUrl: null };
  const out = run({ state: fresh, verdicts: { [A]: { verdict: 'NEUTRAL', coverageState: DISCOVERED } } });
  check('E1 a URL asked today is not asked again', out.sent.length === 0, JSON.stringify(out).slice(0, 300));
}
{
  const stale = { pending: [{ url: A, lastAsked: daysAgo(4), lastCoverage: DISCOVERED, quotaCount: 0, parked: false, parkedCoverage: null }], lastUpdateId: 0, lastSentDate: daysAgo(10), askedUrl: null };
  const out = run({ state: stale, verdicts: { [A]: { verdict: 'NEUTRAL', coverageState: DISCOVERED } } });
  check('E2 a URL last asked 4 days ago is prompted again',
    out.sent.length === 1 && out.pending[0].lastAsked === today && out.askedUrl === A,
    JSON.stringify(out).slice(0, 300));
}

// ---- F: everything already sent today gates the send ----------------------
{
  const state = { pending: [{ url: A, lastAsked: daysAgo(9), lastCoverage: DISCOVERED, quotaCount: 0, parked: false, parkedCoverage: null }], lastUpdateId: 0, lastSentDate: today, askedUrl: A };
  const out = run({ state, verdicts: { [A]: { verdict: 'NEUTRAL', coverageState: DISCOVERED } } });
  check('F1 lastSentDate=today suppresses the prompt', out.sent.length === 0, JSON.stringify(out).slice(0, 300));
}

// ---- G1: no queue file at all must seed from the repo-root sitemap ---------
{
  const fs = require('node:fs');
  fs.rmSync(require('node:path').join(__dirname, 'state', 'gsc-queue.json'), { force: true });
  const out = run({});
  fs.rmSync(require('node:path').join(__dirname, 'state', 'gsc-queue.json'), { force: true });
  const sitemapUrls = (() => {
    const xml = fs.readFileSync(require('node:path').join(__dirname, 'sitemap.xml'), 'utf8');
    return [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map(m => m[1]);
  })();
  check('G1 first run seeds every sitemap URL and prompts the first',
    out.pending && out.pending.length === sitemapUrls.length && out.pending[0].url === sitemapUrls[0]
      && out.sent.length === 1 && out.sent[0].includes('Homepage'),
    JSON.stringify({ expected: sitemapUrls.length, got: out.pending && out.pending.length }).slice(0, 300));
}

// ---- summary ---------------------------------------------------------------
const failed = results.filter(r => !r.pass);
console.log('\n' + (results.length - failed.length) + '/' + results.length + ' passed');
process.exit(failed.length ? 1 : 0);
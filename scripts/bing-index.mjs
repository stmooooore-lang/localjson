// bing-index.mjs — Bing indexing as part of the unified indexing process.
//
// The founder's requirement: one process, one source of truth, event reports
// with totals and next-check dates. No surveys, no "attempts", no buttons for
// the founder to verify negatives. Bing has a submission API and an
// impressions count; we use both fully automatically.
//
// State: state/index-ledger.json (shared with GSC bot).
//   The old state/bing-queue.json is now a legacy file - we still read it once
//   on first run to migrate history, then the ledger is the single source.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createTelegram, escapeHtml } from './telegram.mjs';
import { loadLedger, saveLedger, recordBing, recordBingSubmitted, syncGoals, digestDue, markDigestSent } from './index-ledger.mjs';
import { indexedReport, digestReport, sendReport } from './index-report.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LEGACY_STATE_PATH = path.join(ROOT, 'state', 'bing-queue.json');

const API = 'https://www.bing.com/webmaster/api.svc/json/';

const BING_API_KEY = process.env.BING_API_KEY;
const BING_SITE_URL = process.env.BING_SITE_URL || 'https://localjson-black.vercel.app/';

const BATCH_SIZE = 10; // Bing accepts 10 URLs per SubmitUrlBatch call.

// --- legacy migration -------------------------------------------------------

function migrateLegacyState(ledger) {
  try {
    const raw = fs.readFileSync(LEGACY_STATE_PATH, 'utf8');
    const state = JSON.parse(raw);
    if (state.pending?.length) {
      for (const entry of state.pending) {
        if (entry.url) {
          recordBingSubmitted(ledger, entry.url, entry.submittedAt);
        }
      }
      // Only migrate once - rename the legacy file so we don't re-read it.
      fs.renameSync(LEGACY_STATE_PATH, LEGACY_STATE_PATH + '.migrated.' + Date.now());
      console.log('[bing] migrated ' + state.pending.length + ' URLs from legacy state');
    }
  } catch {
    // No legacy state or unreadable - fine.
  }
}

// --- Bing API ---------------------------------------------------------------

async function bingGet(endpoint, params, label) {
  const url = new URL(API + endpoint);
  url.searchParams.set('apikey', BING_API_KEY);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);

  const res = await fetch(url, { headers: { 'User-Agent': 'localjson-indexer/1.0' } });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    console.warn('[' + label + '] HTTP ' + res.status + ': ' + txt.slice(0, 200));
    return null;
  }
  return res.json();
}

async function getQuota() {
  return bingGet('GetUrlSubmissionQuota', { siteUrl: BING_SITE_URL }, 'quota');
}

async function submitBatch(urls) {
  const res = await bingGet('SubmitUrlBatch', { siteUrl: BING_SITE_URL, urlList: urls }, 'submit');
  return res && res.d === null ? { ok: true } : { ok: false, error: res };
}

async function impressionsOf(url) {
  const res = await bingGet('GetPageQueryStats', { siteUrl: BING_SITE_URL, page: url }, 'stats');
  if (!res || !Array.isArray(res.d)) return null;
  return res.d.reduce((sum, row) => sum + (Number(row.Impressions) || 0), 0);
}

// --- sitemap ----------------------------------------------------------------

function readSitemapUrls() {
  const sitemapPath = path.join(ROOT, 'sitemap.xml');
  try {
    const xml = fs.readFileSync(sitemapPath, 'utf8');
    return xml.match(/<loc>(.*?)<\/loc>/g)
      ?.map(s => s.replace(/<\/?loc>/g, '').trim())
      ?.filter(Boolean) || [];
  } catch {
    console.warn('[bing] cannot read sitemap.xml');
    return [];
  }
}

// --- main -------------------------------------------------------------------

async function main() {
  if (!process.env.TELEGRAM_BOT_TOKEN || !process.env.TELEGRAM_CHAT_ID) {
    console.error('[bing] TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are required');
    process.exit(1);
  }
  if (!BING_API_KEY) {
    console.error('[bing] BING_API_KEY is not configured - nothing can be submitted');
    process.exit(1);
  }

  const tg = createTelegram({
    token: process.env.TELEGRAM_BOT_TOKEN,
    chatId: process.env.TELEGRAM_CHAT_ID,
  });

  // The ledger is the single source of truth. Load it first.
  const ledger = loadLedger();
  migrateLegacyState(ledger);

  // 1. Sync goals from the sitemap: every URL the site publishes is a goal.
  const sitemapUrls = readSitemapUrls();
  const added = syncGoals(ledger, sitemapUrls);
  console.log(added.length
    ? '[bing] added ' + added.length + ' new goal(s) from sitemap'
    : '[bing] ledger already covers all sitemap URLs');

  // 2. Check impressions for every URL we know about - this is the event
  // source for "indexed" transitions.
  const quota = await getQuota();
  if (!quota) {
    console.log('[bing] quota unavailable - no submission or impression check this run');
    saveLedger(ledger);
    process.exit(0);
  }
  let left = quota.daily;
  console.log('[bing] daily quota left: ' + left + ' of ' + quota.daily);

  const confirmed = [];
  for (const url of Object.keys(ledger.urls)) {
    const impressions = await impressionsOf(url);
    if (impressions === null) continue;
    // Record to ledger - returns true only on the transition INTO indexed.
    const flipped = recordBing(ledger, url, { impressions, indexed: impressions > 0 });
    if (flipped) confirmed.push({ url, impressions });
  }

  if (confirmed.length) {
    saveLedger(ledger); // persist the flips so we don't re-announce
    const note = indexedReport(ledger, 'Bing', confirmed);
    const sent = await sendReport(note);
    console.log(sent
      ? '[bing] reported ' + confirmed.length + ' newly indexed page(s)'
      : '[bing] could not send report');
  }

  // 3. Submit new URLs that have never been sent.
  let leftQuota = quota.daily;
  // A page with recorded impressions is already known to Bing; treating it as
  // unsent would resubmit it every run and burn quota. submittedAt is only
  // absent for submissions that predate the unified ledger.
  const unsent = Object.keys(ledger.urls).filter(u => {
    const b = ledger.urls[u].bing;
    return b.submittedAt === null && !b.indexed && !(b.impressions > 0);
  });
  for (let i = 0; i < unsent.length && leftQuota > 0; i += BATCH_SIZE) {
    const batch = unsent.slice(i, i + BATCH_SIZE);
    const result = await submitBatch(batch);
    if (!result.ok) break;
    leftQuota -= batch.length;
    for (const url of batch) recordBingSubmitted(ledger, url, todayIso());
    saveLedger(ledger);
  }

  console.log('[bing] submitted ' + (quota.daily - leftQuota) + ' URL(s); quota left: ' + leftQuota);

  // 4. Weekly digest - the only routine message, and only once a week: the
  // ledger decides, so two bots running the same day cannot double it.
  if (digestDue(ledger)) {
    const digest = digestReport(ledger);
    const sent = await sendReport(digest);
    if (sent) {
      markDigestSent(ledger);
      saveLedger(ledger);
      console.log('[bing] weekly digest sent');
    }
  }

  saveLedger(ledger);
  console.log('[bing] done');
}

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

main().catch(err => {
  console.error('[fatal] ' + (err && err.stack ? err.stack : err));
  process.exit(1);
});

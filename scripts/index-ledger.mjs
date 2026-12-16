// index-ledger.mjs — the single source of truth for "what is indexed where".
//
// Two engines, one process. Bing has a submission API and a readable
// impressions count, so it is actionable in full. Google has no submission
// API, only URL Inspection, so for Google the process is "observed, not
// driven": the ledger records what Google said and when to ask again.
//
// The founder's requirement is a process, not an alert box: after every event
// he must see which page moved, how many are indexed, how many are left, and
// when the next check happens. Everything the bots do lands here first and
// only then becomes a message.
//
// State: state/index-ledger.json
//   {
//     urls: {
//       "<url>": { bing: {indexed,impressions,submittedAt,checkedAt},
//                  google: {indexed,verdict,coverageState,checkedAt} }
//     },
//     schedule: { bing, google }, lastEventAt, lastReportAt
//   }

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// LEDGER_DIR lets a test point the ledger elsewhere, so a suite never writes
// the real process state. Production sets nothing and gets state/.
const LEDGER_PATH = process.env.LEDGER_DIR
  ? path.join(process.env.LEDGER_DIR, 'index-ledger.json')
  : path.join(ROOT, 'state', 'index-ledger.json');

export const GOAL_EVERY_DAYS = 3;   // how often an unfinished page is re-checked
export const STUCK_AFTER_DAYS = 14; // after this long unfinished, the founder hears about it

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function addDays(iso, days) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function daysBetween(from, to) {
  const a = new Date(from + 'T00:00:00Z').getTime();
  const b = new Date(to + 'T00:00:00Z').getTime();
  return Math.round((b - a) / 86400000);
}

function emptyEntry() {
  return {
    bing: { indexed: false, impressions: 0, submittedAt: null, checkedAt: null },
    google: { indexed: false, verdict: null, coverageState: null, checkedAt: null },
  };
}

const emptyLedger = () => ({ urls: {}, schedule: { bing: null, google: null }, lastEventAt: null, lastReportAt: null, lastDigestAt: null });

export function loadLedger() {
  let raw = null;
  try {
    raw = fs.readFileSync(LEDGER_PATH, 'utf8');
  } catch {
    return emptyLedger();
  }
  try {
    const parsed = JSON.parse(raw);
    return {
      urls: parsed.urls || {},
      schedule: parsed.schedule || { bing: null, google: null },
      lastEventAt: parsed.lastEventAt || null,
      lastReportAt: parsed.lastReportAt || null,
      lastDigestAt: parsed.lastDigestAt || null,
    };
  } catch {
    return emptyLedger();
  }
}

export function saveLedger(ledger) {
  fs.mkdirSync(path.dirname(LEDGER_PATH), { recursive: true });
  const tmp = LEDGER_PATH + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(ledger, null, 2) + '\n');
  fs.renameSync(tmp, LEDGER_PATH);
}

function entryFor(ledger, url) {
  if (!ledger.urls[url]) ledger.urls[url] = emptyEntry();
  return ledger.urls[url];
}

export function recordBing(ledger, url, { impressions, indexed }) {
  const e = entryFor(ledger, url);
  const before = e.bing.indexed === true;
  e.bing.checkedAt = todayIso();
  e.bing.impressions = Number(impressions) || 0;
  // Impressions are the strongest available evidence of being indexed, so they
  // win over an explicit indexed:false. A drop back to 0 must not un-index.
  // Sticky: a page that once had impressions stays indexed even if a later
  // query returns 0, so a quiet week cannot un-index a page and re-announce it.
  e.bing.indexed = e.bing.indexed || e.bing.impressions > 0 || indexed === true;
  const now = e.bing.indexed;
  return now && !before;
}

export function recordBingSubmitted(ledger, url, when) {
  const e = entryFor(ledger, url);
  e.bing.submittedAt = when;
  return false;
}

// Google: verdict PASS means indexed, anything else does not. The coverage
// state is what actually tells the founder what to do, so it is kept verbatim.
export function recordGoogle(ledger, url, { verdict, coverageState }) {
  const e = entryFor(ledger, url);
  const before = e.google.indexed === true;
  e.google.checkedAt = todayIso();
  e.google.verdict = verdict || null;
  e.google.coverageState = coverageState || null;
  // "Discovered - currently not indexed" contains the word "indexed" inside
  // a negation, so a plain /indexed/ test would call an unindexed page
  // indexed. Only verdict PASS, or a state that says indexed without a
  // negation in front of it, is a page Google holds.
  // The marker must not contain the word "indexed" either, or the test below
  // would match the marker and undo the whole point of the negation check.
  const state = String(coverageState || '').replace(/\bnot indexed\b/gi, 'NEG');
  const indexed = verdict === 'PASS' || /indexed/i.test(state);
  e.google.indexed = indexed;
  return indexed && !before;
}

// Every URL the sitemap says must exist is a goal, so a newly published post
// appears in the process instead of being invisible until someone notices.
export function syncGoals(ledger, sitemapUrls) {
  const added = [];
  for (const url of sitemapUrls) {
    if (!ledger.urls[url]) {
      ledger.urls[url] = emptyEntry();
      added.push(url);
    }
  }
  return added;
}

export function summaryOf(ledger) {
  let total = 0, bing = 0, google = 0, both = 0;
  let bingChecked = 0, googleChecked = 0;
  const stuck = [];
  const today = todayIso();
  for (const url of Object.keys(ledger.urls)) {
    const e = ledger.urls[url];
    total += 1;
    const b = e.bing.indexed === true;
    const g = e.google.indexed === true;
    if (e.bing.checkedAt) bingChecked += 1;
    if (e.google.checkedAt) googleChecked += 1;
    if (b) bing += 1;
    if (g) google += 1;
    if (b && g) both += 1;
    // Only a page that was actually checked and did not move can be stuck.
    if ((!b || !g) && (e.bing.checkedAt || e.google.checkedAt)) {
      const since = Math.max(daysBetween(e.bing.checkedAt || today, today), daysBetween(e.google.checkedAt || today, today));
      if (since >= STUCK_AFTER_DAYS) stuck.push({ url, since, bing: b, google: g });
    }
  }
  return {
    total, bing, google, both,
    // Unverified is not the same as unindexed: five pages nobody has asked
    // about must not be reported as five pages Google refused.
    bingUnverified: Math.max(0, total - bingChecked),
    googleUnverified: Math.max(0, total - googleChecked),
    unfinished: Math.max(0, total - both),
    stuck,
  };
}

// The weekly digest is a routine message, so it must be rate-limited in the
// ledger itself: otherwise every run of either bot would send it, which is
// exactly the spam the founder complained about.
export function digestDue(ledger, everyDays = 7) {
  if (everyDays <= 0) return false;
  const last = ledger.lastDigestAt;
  if (!last) return true;
  return daysBetween(last, todayIso()) >= everyDays;
}

export function markDigestSent(ledger) {
  ledger.lastDigestAt = todayIso();
}

export function nextCheckAt(days = GOAL_EVERY_DAYS) {
  return addDays(todayIso(), days);
}

export function scheduleOf(ledger) {
  return {
    bing: ledger.schedule.bing || nextCheckAt(),
    google: ledger.schedule.google || nextCheckAt(),
  };
}

export function setSchedule(ledger, engine, when) {
  ledger.schedule[engine] = when;
}

export { todayIso, addDays, LEDGER_PATH };

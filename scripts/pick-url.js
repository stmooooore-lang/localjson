// pick-url.js - event-driven queue for GSC "Request indexing" reminders.
//
// The Google Search Console "Request indexing" quota is small, unknown, and
// per-property. Measured on this property it has refused two URLs every day
// for a month (founder's screenshot, 2026-11-30), so the previous behaviour -
// one Telegram prompt per day and one wasted quota press per click - is a
// slow-burn test of whether the property's status changes.
//
// This version is an event queue driven by Google's own answers:
//
//  - A URL is inspected on its schedule; the URL Inspection API has its own
//    separate quota (~2000/day per property) and does not consume the request
//    quota at all.
//  - "quota" means "Google refused the press" - three in a row park the URL
//    until Google changes it. Parked URLs stay in the queue, so a blacklist
//    never forms.
//  - A parked URL unpark only for the one coverageState where asking again
//    is actually the remedy: "Crawled - currently not indexed". A change into
//    another not-indexed state, or an inspection error, keeps it parked -
//    unparking on noise would restart the loop we are stopping.
//  - Nothing needs asking and no press needs acknowledging = silence. Sending
//    "everything is indexed" while two URLs are stuck is false.
//
// State: state/gsc-queue.json
//   pending: [{url, lastAsked, lastCoverage, quotaCount, parked, parkedCoverage}]
//   - lastAsked  date of the last prompt for this URL
//   - quotaCount consecutive "My limits reached" presses
//   - parked     no prompt for this URL until Google changes its state
//
// Startup phrase (default): silence - it is a wrong name for this state.

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const STATE_PATH = path.join(__dirname, '..', 'state', 'gsc-queue.json');
// sitemap.xml sits at the repository root; blog/assets/ only holds images.
const SITEMAP_PATH = path.join(__dirname, '..', 'sitemap.xml');
const SITEMAP_URL = 'https://localjson-black.vercel.app/sitemap.xml';

const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID;
const GSC_SERVICE_ACCOUNT_JSON = process.env.GSC_SERVICE_ACCOUNT_JSON;

const ASK_EVERY_N_DAYS = Number(process.env.ASK_EVERY_N_DAYS || '3');
const PARK_AFTER_QUOTA = Number(process.env.PARK_AFTER_QUOTA || '3');

// Only the coverageState where pressing "Request indexing" again is the
// documented remedy. Everything else inspected while parked leaves the park
// alone; a URL that becomes fully indexed is dropped, not unparked.
const COVERAGE_ASK_AGAIN = 'Crawled - currently not indexed';

// Prompts go out in a morning window (UTC). A reminder at 23:00 cannot
// be acted on, and a reminder at 03:00 is noise.
// Configurable because the founder's day is not UTC, and so that a test can
// exercise the send path without waiting for the window. Defaults are the
// intended production window: 05:00-10:00 UTC.
const ASK_WINDOW = {
  startH: Number(process.env.ASK_WINDOW_START_H || '5'),
  endH: Number(process.env.ASK_WINDOW_END_H || '10'),
};

// Dynamic import for the shared ESM ledger and report modules.
let ledgerModule, reportModule;
async function loadESModules() {
  if (!ledgerModule) {
    ledgerModule = await import('./index-ledger.mjs');
    reportModule = await import('./index-report.mjs');
  }
}

// Google has no request-indexing quota at all - the model doesn't know a
// property's quota until the UI reports the refuse.
const RESULT_QUOTA_REFUSED_CODES = ['RATE_LIMIT_EXCEEDED', 'RESOURCE_EXHAUSTED'];

const GSC_SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';

// One click from the prompt straight into GSC's URL inspection with the
// address already filled in - the founder should never have to paste a URL.
function inspectLink(url) {
  return 'https://search.google.com/search-console/url-inspection?'
    + 'resource_id=' + encodeURIComponent(SITE_URL) + '&url=' + encodeURIComponent(url);
}

// --- moment helpers -------------------------------------------------------

// Day boundaries are UTC everywhere - parseDate, formatDate and daysBetween
// all agree with each other, and with the morning window below, which reads
// UTC hours. Using local midnight here would, in any timezone ahead of UTC,
// stamp "yesterday" on a message sent at 12:00 local, and the day gate would
// let the same prompt out twice.
function startOfDay(date) {
  const d = new Date(date);
  d.setUTCHours(0, 0, 0, 0);
  return d;
}

function addDays(date, days) {
  const d = startOfDay(date);
  d.setDate(d.getDate() + Number(days || 0));
  return d;
}

function daysBetween(fromDate, toDate) {
  const MS_PER_DAY = 24 * 60 * 60 * 1000;
  return Math.round((startOfDay(toDate) - startOfDay(fromDate)) / MS_PER_DAY);
}

function formatDate(date) {
  return startOfDay(date).toISOString().slice(0, 10);
}

function parseDate(value) {
  if (!value) return null;
  const d = new Date(String(value) + 'T00:00:00Z');
  const iso = d.toISOString().slice(0, 10);
  if (String(value) !== iso) {
    console.warn('[state] ignoring unparseable date: ' + JSON.stringify(value));
    return null;
  }
  return d;
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// --- state ----------------------------------------------------------------

// The queue file is plain JSON. The fallback below is a safety net, not a
// normal path: a truncated state file - or one left unmerged by a failed
// push - must not reset lastSentDate, which would send the same prompt twice.
function loadState() {
  const fallback = () => ({
    pending: [],
    lastUpdateId: 0,
    lastSentDate: '',
    askedUrl: null,
    lastSecondsUrl: null,
  });
  let raw;
  try {
    raw = fs.readFileSync(STATE_PATH, 'utf8');
  } catch (err) {
    console.warn('[state] no queue file - seeding from sitemap on first save');
    return {
      pending: [],
      lastUpdateId: 0,
      lastSentDate: '',
      askedUrl: null,
      lastSecondsUrl: null,
    };
  }
  let state;
  try {
    state = JSON.parse(raw);
  } catch (err) {
    console.error('[state] queue file unreadable, starting empty: ' + err.message);
    const salvaged = raw.match(/"lastSentDate"\s*:\s*"(\d{4}-\d{2}-\d{2})"/);
    if (salvaged) {
      // Keep the gate we do know about, lose everything we cannot parse.
      return {
        pending: [],
        lastUpdateId: 0,
        lastSentDate: salvaged[1],
        askedUrl: null,
        lastSecondsUrl: null,
      };
    }
    return fallback();
  }
  return migrateState(state);
}

// Format history: array of plain strings (very old) an array of
// entries (current). Both map to objects. Fields are preserved verbatim, so
// nothing is lost in transition and an unknown field isn't discarded.
function migrateState(state) {
  if (!Array.isArray(state.pending)) state.pending = [];
  const today = formatDate(new Date());
  state.pending = state.pending.map(entry => {
    if (typeof entry === 'string') {
      return normaliseEntry({
        url: entry,
        lastAsked: null,
        lastCoverage: null,
        quotaCount: 0,
        parked: false,
        parkedCoverage: null,
      }, today);
    }
    return normaliseEntry(entry, today);
  });
  return state;
}

function normaliseEntry(entry, today) {
  const lastAsked = parseDate(entry.lastAsked);
  return {
    ...entry,
    url: String(entry.url),
    lastAsked: lastAsked ? formatDate(lastAsked) : null,
    // A day in the future or a nonsense value must not block the URL.
    quotaCount: Number(entry.quotaCount) || 0,
    parked: Boolean(entry.parked),
    parkedCoverage: entry.parkedCoverage ? String(entry.parkedCoverage) : null,
    lastCoverage: entry.lastCoverage ? String(entry.lastCoverage) : null,
  };
}

function saveState(state) {
  // Write to a temporary file and rename, so a failure never leaves a
  // truncated queue - which loadState() has to parse.
  const tmp = STATE_PATH + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n');
  fs.renameSync(tmp, STATE_PATH);
}

function readSitemapUrls() {
  try {
    const xml = fs.readFileSync(SITEMAP_PATH, 'utf8');
    const urls = [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map(m => m[1]);
    if (urls.length === 0) console.warn('[sitemap] no URLs found in blog/assets/sitemap.xml');
    return urls;
  } catch (err) {
    console.error('[sitemap] ' + err.message);
    return [];
  }
}

// Seed a fresh queue from the live sitemap, so a blog post is tracked the day
// it appears. Existing entries are preserved, unknown ones dropped.
function seedFromSitemap(state) {
  const existing = new Set(state.pending.map(e => e.url));
  for (const url of readSitemapUrls()) {
    if (!existing.has(url)) {
      state.pending.push(normaliseEntry({
        url,
        lastAsked: null,
        lastCoverage: null,
        quotaCount: 0,
        parked: false,
        parkedCoverage: null,
      }, formatDate(new Date())));
    }
  }
  return state;
}

// --- GSC -----------------------------------------------------------------

async function createGsc() {
  if (!GSC_SERVICE_ACCOUNT_JSON) return null;
  let credentials;
  try {
    credentials = JSON.parse(GSC_SERVICE_ACCOUNT_JSON);
  } catch (err) {
    console.error('[gsc] GSC_SERVICE_ACCOUNT_JSON is not valid JSON: ' + err.message);
    return null;
  }
  if (!credentials || credentials.type !== 'service_account') {
    console.error('[gsc] credentials are not a service_account object');
    return null;
  }
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const claim = Buffer.from(JSON.stringify({
    iss: credentials.client_email,
    scope: GSC_SCOPE,
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  })).toString('base64url');
  const signingInput = header + '.' + claim;
  const sign = crypto.createSign('RSA-SHA256');
  sign.update(signingInput);
  const signature = sign.sign(credentials.private_key, 'base64url');
  const assertion = signingInput + '.' + signature;

  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion,
        }),
      });
      if (tokenRes.status === 429) {
        console.warn('[gsc] token rejected as rate-limited (attempt ' + attempt + ')');
        await sleep(3000 * attempt);
        continue;
      }
      if (!tokenRes.ok) {
        console.error('[gsc] token request failed: ' + tokenRes.status);
        return null;
      }
      const { access_token } = await tokenRes.json();
      if (!access_token) {
        console.error('[gsc] token response had no access_token');
        return null;
      }
      return async (url) => {
        for (let inspectAttempt = 1; inspectAttempt <= 4; inspectAttempt++) {
          try {
            const res = await fetch('https://searchconsole.googleapis.com/v1/urlInspection/index:inspect', {
              method: 'POST',
              headers: {
                Authorization: 'Bearer ' + access_token,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({ inspectionUrl: url, siteUrl: SITE_URL }),
            });
            if (res.status === 429) {
              console.error('[gsc] inspection rate-limited (HTTP 429)');
              return { error: true };
            }
            if (!res.ok) {
              console.error('[gsc] inspection failed: HTTP ' + res.status + ' for ' + url);
              return { error: true };
            }
            return await res.json();
          } catch (err) {
            console.error('[gsc] inspection network error for ' + url + ': ' + err.message);
            return { error: true };
          }
        }
        return { error: true };
      };
    } catch (err) {
      console.error('[gsc] token network error: ' + err.message);
      return null;
    }
  }
  return null;
}

const SITE_URL = 'https://localjson-black.vercel.app/';

const VERDICT_PASS = 'PASS';
const VERDICT_NEUTRAL = 'NEUTRAL';

function verdictOf(inspectionResult) {
  if (!inspectionResult) return null;
  const r = inspectionResult.inspectionResult;
  if (!r || r.error) return null;
  const s = r.indexStatusResult;
  if (!s) return null;
  return { verdict: s.verdict, coverageState: s.coverageState || '' };
}

// Inspects every queued URL, parked ones included, because a parked URL
// changing state is exactly what this bot exists to notice. Dropped URLs are
// gone. Errors leave the entry untouched - an error is not a coverage change.
async function filterIndexedUrls(state, gsc) {
  await loadESModules();
  const ledger = ledgerModule.loadLedger();
  // sitemap.xml is the goal list for the process; the queue is only the
  // subset that needs a press. Without this sync the ledger would only ever
  // learn about the URLs somebody added to the queue by hand.
  const sitemapUrls = readSitemapUrls();
  ledgerModule.syncGoals(ledger, sitemapUrls);
  let changed = false;
  let resumedNote = '';

  for (let i = 0; i < state.pending.length; i++) {
    const entry = state.pending[i];
    const result = await gsc(entry.url);
    if (result && result.error) {
      console.warn('[gsc] inspection failed for ' + entry.url + ' - entry left untouched');
      continue;
    }
    const v = verdictOf(result);
    if (!v) {
      console.warn('[gsc] no verdict for ' + entry.url);
      continue;
    }
    const stateLine = v.verdict + ' / ' + v.coverageState;

    if (v.verdict === VERDICT_PASS) {
      console.log('[gsc] INDEXED: ' + entry.url + ' - dropped from the queue');
      ledgerModule.recordGoogle(ledger, entry.url, { verdict: v.verdict, coverageState: v.coverageState });
      ledgerModule.saveLedger(ledger);
      const note = reportModule.indexedReport(ledger, 'Google', [{ url: entry.url }]);
      await reportModule.sendReport(note);
      state.pending.splice(i, 1);
      i--;
      changed = true;
      continue;
    }

    if (entry.parked) {
      if (v.verdict === VERDICT_NEUTRAL && v.coverageState === COVERAGE_ASK_AGAIN) {
        // The only not-indexed state where a new press is the documented
        // remedy: Google crawled it and did not take it. Every other state
        // keeps the park, including errors and "Discovered".
        entry.parked = false;
        entry.parkedCoverage = null;
        entry.quotaCount = 0;
        entry.lastCoverage = v.coverageState;
        entry.lastAsked = null;
        // The event report rides inside resumedNote, which main() sends
        // exactly once. Sending it here too delivered the same event twice.
        ledgerModule.recordGoogle(ledger, entry.url, { verdict: v.verdict, coverageState: v.coverageState });
        const progress = reportModule.indexedReport(ledger, 'Google', [{ url: entry.url }]);
        ledgerModule.saveLedger(ledger);
        const note = '🔄 <b>Google изменил состояние:</b> ' + escapeHtml(entry.url) + '\n'
          + progress + '\n'
          + 'Запрос индексирования снова уместен.\n'
          + '<a href="' + inspectLink(entry.url) + '">Открыть проверку URL в Search Console</a>';
        resumedNote += '\n' + note;
        console.log('[gsc] unparked: ' + entry.url + ' -> ' + stateLine);
        changed = true;
        continue;
      }
      if (v.coverageState !== entry.lastCoverage) {
        // Still parked, but record the movement so the next compare is
        // against today, not against the day it was parked.
        entry.lastCoverage = v.coverageState;
        changed = true;
      }
      // The inspection happened, so it belongs in the ledger even though the
      // URL is parked: without this, a page parked for weeks reported itself
      // as "never checked" while the queue log said otherwise.
      ledgerModule.recordGoogle(ledger, entry.url, { verdict: v.verdict, coverageState: v.coverageState });
      ledgerModule.saveLedger(ledger);
      console.log('[gsc] parked: ' + entry.url + ' (' + stateLine + ') - no prompt');
      continue;
    }

    if (v.coverageState !== entry.lastCoverage) {
      entry.lastCoverage = v.coverageState;
      changed = true;
    }
    // Record every inspection to the ledger so the process has a full picture.
    ledgerModule.recordGoogle(ledger, entry.url, { verdict: v.verdict, coverageState: v.coverageState });
    ledgerModule.saveLedger(ledger);
    console.log('[gsc] queued: ' + entry.url + ' (' + stateLine + ')');
  }

  // 5. The queue only ever held the two pages that needed a press. The
  // process is "what is indexed where", so every sitemap URL is inspected
  // too - the URL Inspection quota is ~2000/day and 7 URLs is nothing. Without
  // this the report says "Google 0 of 7", which is a lie about five pages that
  // were simply never asked.
  const queued = new Set(state.pending.map(e => e.url));
  for (const url of Object.keys(ledger.urls)) {
    if (queued.has(url)) continue;
    const result = await gsc(url);
    const v = result && !result.error ? verdictOf(result) : null;
    if (!v) {
      console.warn('[gsc] no verdict for ' + url);
      continue;
    }
    const flipped = ledgerModule.recordGoogle(ledger, url, { verdict: v.verdict, coverageState: v.coverageState });
    if (flipped) {
      console.log('[gsc] INDEXED (outside the queue): ' + url);
      const report = reportModule.indexedReport(ledger, 'Google', [{ url }]);
      await reportModule.sendReport(report);
    }
  }
  ledgerModule.saveLedger(ledger);

  // 6. Stuck pages report - pages with no progress for >=14 days
  const stuck = reportModule.stuckReport(ledger);
  if (stuck) {
    await reportModule.sendReport(stuck);
    console.log('[gsc] stuck pages report sent');
  }

  // 7. Weekly digest - the only routine message, gated by the ledger so the
  // two bots cannot send it twice in the same week.
  if (ledgerModule.digestDue(ledger)) {
    const digest = reportModule.digestReport(ledger);
    const sent = await reportModule.sendReport(digest);
    if (sent) {
      ledgerModule.markDigestSent(ledger);
      ledgerModule.saveLedger(ledger);
      console.log('[gsc] weekly digest sent');
    }
  }

  // Every URL parked is the designed state, not an error case: it means the
  // property has been asked three times and Google keeps refusing.
  if (!changed && state.pending.length > 0 && state.pending.every(e => e.parked)) {
    return { resumedNote, silent: true };
  }
  return { resumedNote, silent: false };
}

// Which URL does this button belong to? The prompt puts the URL in a <code>
// block; the state's remembered answer is the fallback for prompts sent
// before this version. Payload is parsed by hand because the URL has to be
// read out of an escaped HTML string, not a query parameter.
function askedUrlFromMessage(callbackQuery) {
  const text = callbackQuery && callbackQuery.message ? callbackQuery.message.text : '';
  if (text) {
    const match = text.match(/<code>([\s\S]*?)<\/code>/);
    if (match) {
      let url = match[1].trim();
      url = url.replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<').replace(/&gt;/g, '>');
      return url;
    }
  }
  return null;
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// --- telegram helpers -----------------------------------------------------

const TG_API = 'https://api.telegram.org/bot';

async function tg(method, body) {
  const res = await fetch(TG_API + TELEGRAM_BOT_TOKEN + '/' + method, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return res.json();
}

function pathQueries(url) {
  try {
    const u = new URL(url);
    const p = u.pathname.split('/').filter(Boolean);
    let q = p[p.length - 1] || u.hostname;
    if (u.pathname === '/' || p.length === 0) q = 'Homepage';
    if (u.search) q += (q === 'Homepage' ? '' : '?') + u.search.replace(/^\?/, '');
    return q;
  } catch {
    return String(url);
  }
}

// --- main -----------------------------------------------------------------

async function main() {
  if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) {
    console.error('[bot] TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are required');
    process.exit(1);
  }
  if (!GSC_SERVICE_ACCOUNT_JSON) {
    console.error('[bot] GSC_SERVICE_ACCOUNT_JSON is not configured - running without inspection');
  }

  const state = loadState();

  const today = formatDate(new Date());
  const firstRun = !fs.existsSync(STATE_PATH);
  if (firstRun) seedFromSitemap(state);

  const gsc = await createGsc();

  // Presses first, then the day's prompt: a URL closed this morning must not
  // be asked for again today.
  let offset = Number(state.lastUpdateId || 0);
  let handledAPress = false;

  if (gsc) {
    for (let poll = 0; poll < 3; poll++) {
      const data = await tg('getUpdates', { offset, timeout: 0, allowed_updates: ['callback_query'] });
      const updates = (data && data.ok && data.result) || [];
      if (updates.length === 0) break;

      for (const update of updates) {
        offset = Number(update.update_id) + 1;
        if (!update.callback_query) continue;

        const cb = update.callback_query;
        const answer = String(cb.data || '');
        const url = askedUrlFromMessage(cb) || state.askedUrl || null;
        if (!url) {
          console.error('[press] cannot resolve which URL the button belongs to; ignoring');
          continue;
        }
        const entry = state.pending.find(e => e.url === url);
        if (!entry) {
          await tg('answerCallbackQuery', {
            callback_query_id: cb.id,
            text: 'URL уже снят с очереди.',
          });
          continue;
        }

        if (answer === 'done') {
          // Confirm to the requester immediately, then the next prompt is
          // for the next URL.
          state.pending = state.pending.filter(e => e.url !== entry.url);
          handledAPress = true;
          state.askedUrl = null;
          await tg('answerCallbackQuery', {
            callback_query_id: cb.id,
            text: '✅ Готово: ' + entry.url,
          });
          console.log('[press] done: ' + entry.url);
        } else if (answer === 'quota') {
          if (!entry.parked) {
            entry.quotaCount += 1;
            if (entry.quotaCount >= PARK_AFTER_QUOTA) {
              // Three refusals in a row: the property has no quota for this
              // URL now. Park it, keep it in the queue, and reopen only if
              // Google itself moves it to "Crawled - currently not indexed".
              entry.parked = true;
              entry.parkedCoverage = entry.lastCoverage || null;
              entry.quotaCount = PARK_AFTER_QUOTA;
              state.askedUrl = null;
              await tg('answerCallbackQuery', {
                callback_query_id: cb.id,
                text: '🅿️ Ок, запрос не повторяется: ' + entry.url
                  + '\nВернусь, когда Google сменит состояние.',
              });
              console.log('[press] parked after ' + PARK_AFTER_QUOTA + ' refusals: ' + entry.url);
            } else {
              await tg('answerCallbackQuery', {
                callback_query_id: cb.id,
                text: 'Понял: ' + entry.url
                  + '\nПопыток без успеха: ' + entry.quotaCount + '/' + PARK_AFTER_QUOTA,
              });
              console.log('[press] quota refusal ' + entry.quotaCount + '/' + PARK_AFTER_QUOTA + ': ' + entry.url);
            }
          }
        } else {
          await tg('answerCallbackQuery', { callback_query_id: cb.id });
          console.warn('[press] unknown callback_data: ' + answer);
        }
        // Buttons are single-use: remove the keyboard so a second press on a
        // stale prompt cannot act twice, but keep the message as evidence.
        if (cb.message && cb.message.message_id) {
          await tg('editMessageReplyMarkup', {
            chat_id: TELEGRAM_CHAT_ID,
            message_id: cb.message.message_id,
            reply_markup: { inline_keyboard: [] },
          }).catch(() => {});
        }
      }
      if (updates.length < 100) break;
    }
  }

  // Save the offset immediately: if anything below fails, tomorrow's run must
  // not re-read today's presses and act on them twice.
  state.lastUpdateId = offset;
  let inspection = { resumedNote: '', silent: false };

  if (gsc) {
    inspection = await filterIndexedUrls(state, gsc);
    if (inspection.resumedNote) handledAPress = true;
  }

  // If a press was handled, or Google changed something, send an immediate
  // acknowledgement instead of waiting for the morning gate.
  if (handledAPress && inspection.resumedNote) {
    const ack = await tg('sendMessage', {
      chat_id: TELEGRAM_CHAT_ID,
      text: inspection.resumedNote,
      parse_mode: 'HTML',
    });
    if (ack && ack.ok) console.log('[bot] resume notice sent');
    saveState(state);
    return;
  }

  // ---- day gate ----------------------------------------------------------
  const alreadySentToday = state.lastSentDate === today;

  if (alreadySentToday) {
    console.log('[gate] already sent today - no prompt');
    saveState(state);
    return;
  }

  // Events that happened during inspection must be reported even when the
  // day gate would otherwise stay silent.
  if (inspection.silent && !inspection.resumedNote) {
    console.log('[queue] nothing to ask - silent');
    saveState(state);
    return;
  }

  const due = state.pending.find(entry => {
    if (entry.parked) return false;
    if (!entry.lastAsked) return true;
    const days = daysBetween(new Date(entry.lastAsked), new Date());
    return days >= ASK_EVERY_N_DAYS;
  });

  if (!due) {
    // No prompt is due for any URL. The queue may hold parked and not-yet-due
    // entries; either way today's job is already done by the inspection
    // above. This is the state the "All pages indexed" message used to lie about.
    console.log('[queue] no URL is due today - silent');
    saveState(state);
    return;
  }

  // Morning window: prompts go out early enough that the founder sees them
  // before his working day, not at 23:00 when nothing can be done.
  const hour = new Date().getUTCHours();
  if (hour < ASK_WINDOW.startH || hour >= ASK_WINDOW.endH) {
    console.log('[queue] outside the morning window (' + hour + ' UTC) - no prompt');
    saveState(state);
    return;
  }

  const name = pathQueries(due.url);
  let message = '🔔 <b>Запрос индексирования</b>\n\n'
    + '<b>' + escapeHtml(name) + '</b>\n'
    + '<code>' + escapeHtml(due.url) + '</code>\n\n'
    + '<a href="' + inspectLink(due.url) + '">Открыть проверку этого URL в Search Console</a>\n\n'
    + 'Нажмите там «Request indexing» и скажите, что ответил Google.';
  if (inspection.resumedNote) message += '\n' + inspection.resumedNote;

  const replyMarkup = {
    inline_keyboard: [
      [
        { text: '✅ Запросил', callback_data: 'done' },
        { text: '⚠️ Квота', callback_data: 'quota' },
      ],
    ],
  };

  const sent = await tg('sendMessage', {
    chat_id: TELEGRAM_CHAT_ID,
    text: message,
    parse_mode: 'HTML',
    reply_markup: replyMarkup,
  });

  if (sent && sent.ok) {
    state.askedUrl = due.url;
    state.lastSentDate = today;
    due.lastAsked = today;
    console.log('[bot] prompt sent for: ' + due.url);
  } else {
    console.error('[bot] sendMessage failed: ' + JSON.stringify(sent));
  }
  saveState(state);
}

main().catch(err => {
  console.error('[fatal] ' + (err && err.stack ? err.stack : err));
  process.exit(1);
});
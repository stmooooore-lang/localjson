// bing-index.mjs — Bing indexing, automated, founder only verifies.
//
// Bing is not Google: it has a public submission API with a readable quota,
// so this bot submits by itself and asks the founder only once a day, and
// only when an answer is needed. Google has no such API, which is why
// scripts/pick-url.js asks instead of submitting.
//
// Verified against the live API on 2026-11-29 (property confirmed, key from
// Bing Webmaster Tools -> Settings -> API Access):
//   GET  GetUrlSubmissionQuota?apikey=..&siteUrl=..  -> {d:{DailyQuota,MonthlyQuota}}
//   POST SubmitUrlBatch?apikey=..  body {"siteUrl":..,"urlList":[..]}   (urlList!)
//   GET  GetPageQueryStats?apikey=..&siteUrl=..&page=.. -> {d:[{Impressions,Clicks,Query}]}
// Impressions > 0 proves a page is indexed. Impressions = 0 proves nothing,
// and a human cannot confirm a negative either, so 0 impressions leads to a
// resubmission, never to a question: the founder's role is to read a report,
// the two buttons are optional shortcuts for when he did look himself.
//
// Env: BING_API_KEY (secret), BING_SITE_URL, BING_ASK_AFTER_DAYS, BING_ASK_EVERY_DAYS,
//      BING_GIVE_UP_AFTER_ATTEMPTS, BING_GIVE_UP_REST_DAYS,
//      TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID.
// State: state/bing-queue.json  pending:[{url,submittedAt,lastImpressions,askedAt}]

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createTelegram, escapeHtml } from './telegram.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STATE_PATH = path.join(ROOT, 'state', 'bing-queue.json');

const API = 'https://www.bing.com/webmaster/api.svc/json/';

const BING_API_KEY = process.env.BING_API_KEY;
const BING_SITE_URL = process.env.BING_SITE_URL || 'https://localjson-black.vercel.app/';
const ASK_AFTER_DAYS = Number(process.env.BING_ASK_AFTER_DAYS || '3');
const ASK_EVERY_DAYS = Number(process.env.BING_ASK_EVERY_DAYS || '3');

// After this many resubmission cycles with zero impressions the page is put to
// rest for a while instead of being resubmitted forever; the rest is stored on
// the entry as sleepUntil, so the page stays visible in the queue file.
const GIVE_UP_AFTER_ATTEMPTS = Number(process.env.BING_GIVE_UP_AFTER_ATTEMPTS || '3');
const GIVE_UP_REST_DAYS = Number(process.env.BING_GIVE_UP_REST_DAYS || '30');

// One weekly proof-of-life report instead of a message per action. Set
// BING_DIGEST_EVERY_DAYS=0 to turn it off; the bot then only writes when
// something is confirmed or genuinely stuck.
// Number('0') is falsy, so a plain || would turn "off" back into 7.
const DIGEST_EVERY_DAYS = process.env.BING_DIGEST_EVERY_DAYS === undefined
  ? 7
  : Number(process.env.BING_DIGEST_EVERY_DAYS);

// A 03:00 question about Bing cannot be acted on; it is noise. Surveys go out
// in the founder's morning, like the GSC prompt. Events (a page confirmed by
// impressions) are not surveys and still go out immediately.
// The hour the survey is judged against. Tests can pin it so that "outside
// the window" is a fact and not a coincidence of when the suite runs.
function askHour() {
  const fake = process.env.BING_FAKE_HOUR;
  return fake ? Number(fake) : new Date().getUTCHours();
}

const ASK_WINDOW = {
  startH: Number(process.env.BING_ASK_WINDOW_START_H || '5'),
  endH: Number(process.env.BING_ASK_WINDOW_END_H || '10'),
};
const BATCH_SIZE = 10; // Bing accepts 10 URLs per SubmitUrlBatch call.

// --- state -----------------------------------------------------------------

function normaliseEntry(entry, today) {
  const askedAt = entry.askedAt ? String(entry.askedAt) : null;
  const submittedAt = entry.submittedAt ? String(entry.submittedAt) : null;
  return {
    ...entry,
    url: String(entry.url),
    submittedAt,
    askedAt,
    lastImpressions: Number(entry.lastImpressions) || 0,
    attempts: Number(entry.attempts) || 0,
    sleepUntil: entry.sleepUntil ? String(entry.sleepUntil) : null,
  };
}

function addDays(iso, days) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function loadState() {
  let raw = null;
  try {
    raw = fs.readFileSync(STATE_PATH, 'utf8');
  } catch {
    return { pending: [], confirmed: [], lastQuestionDate: '', answeredUrl: null };
  }
  let state;
  try {
    state = JSON.parse(raw);
  } catch (err) {
    console.error('[bing] queue file unreadable, starting empty: ' + err.message);
    const salvaged = raw.match(/"lastQuestionDate"\s*:\s*"(\d{4}-\d{2}-\d{2})"/);
    return {
      pending: [],
      // Never lose the one-question-per-day gate on a corrupt file: that is
      // exactly how a bot becomes spam.
      lastQuestionDate: salvaged ? salvaged[1] : '',
      answeredUrl: null,
      confirmed: [],
    };
  }
  if (!Array.isArray(state.pending)) state.pending = [];
  state.pending = state.pending.map(e => normaliseEntry(e, todayIso()));
  // Pages Bing already reports impressions for are remembered here, so the
  // top-up does not re-add them every run and the founder is not told twice.
  if (!Array.isArray(state.confirmed)) state.confirmed = [];
  return state;
}

function saveState(state) {
  const tmp = STATE_PATH + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n');
  fs.renameSync(tmp, STATE_PATH);
}

function readSitemapUrls() {
  try {
    const xml = fs.readFileSync(path.join(ROOT, 'sitemap.xml'), 'utf8');
    return [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map(m => m[1]);
  } catch {
    return [];
  }
}

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function daysAgo(n) {
  return new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
}

function daysBetweenISO(a, b) {
  const ms = new Date(b + 'T00:00:00Z').getTime() - new Date(a + 'T00:00:00Z').getTime();
  return Math.round(ms / 86400000);
}

// --- Bing API --------------------------------------------------------------

async function bingGet(method, params, label) {
  const q = new URLSearchParams({ apikey: BING_API_KEY, ...params });
  try {
    const res = await fetch(API + method + '?' + q.toString());
    if (!res.ok) {
      console.error('[bing] ' + label + ' failed: HTTP ' + res.status);
      return null;
    }
    return await res.json();
  } catch (err) {
    console.error('[bing] ' + label + ' network error: ' + err.message);
    return null;
  }
}

async function bingPost(method, body, label) {
  try {
    const res = await fetch(API + method + '?apikey=' + BING_API_KEY, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      console.error('[bing] ' + label + ' failed: HTTP ' + res.status);
      return null;
    }
    return { ok: true, body: await res.json().catch(() => null) };
  } catch (err) {
    console.error('[bing] ' + label + ' network error: ' + err.message);
    return null;
  }
}

// Returns {DailyQuota, MonthlyQuota} or null when the key/property is not
// usable. A null quota means "do not submit", never "assume unlimited".
async function getQuota() {
  const res = await bingGet('GetUrlSubmissionQuota', { siteUrl: BING_SITE_URL }, 'GetUrlSubmissionQuota');
  if (!res || !res.d) return null;
  const quota = res.d;
  if (!Number.isFinite(Number(quota.DailyQuota))) return null;
  return { daily: Number(quota.DailyQuota), monthly: Number(quota.MonthlyQuota) };
}

// Bing returns {d:null} on success; anything unparsable is treated as failure
// so a URL is not marked submitted when it was not.
async function submitBatch(urls) {
  const res = await bingPost('SubmitUrlBatch', { siteUrl: BING_SITE_URL, urlList: urls }, 'SubmitUrlBatch');
  // A real success answers {d:null}. No body at all, or an unparsable one, is
  // treated as failure so the URLs stay unsent for the next run.
  if (!res || res.body === null) return { ok: false, urls: [] };
  return { ok: true, urls };
}

// Sums impressions across every query the page appeared for. 0 is a valid
// answer ("not indexed, or indexed but never shown"), so the caller must
// treat it as "unknown", not as "not indexed".
async function impressionsOf(url) {
  const res = await bingGet('GetPageQueryStats', { siteUrl: BING_SITE_URL, page: url }, 'GetPageQueryStats');
  if (!res || !Array.isArray(res.d)) return null;
  return res.d.reduce((sum, row) => sum + (Number(row.Impressions) || 0), 0);
}

// --- telegram helpers ------------------------------------------------------

// Which URL does the button belong to? Read from the message itself: the
// state's remembered answer can be stale (same defect as the GSC bot had).
function askedUrlFromMessage(callbackQuery) {
  const text = callbackQuery && callbackQuery.message ? callbackQuery.message.text : '';
  if (!text) return null;
  const match = text.match(/<code>([\s\S]*?)<\/code>/);
  if (!match) return null;
  return match[1]
    .trim()
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

// A first run with no state file is useless unless the queue knows what the
// site contains: seed it from the live sitemap, then let quota decide.
function topUpFromSitemap(state) {
  const existing = new Set(state.pending.map(e => e.url));
  let added = 0;
  for (const url of readSitemapUrls()) {
    const confirmed = (state.confirmed || []).includes(url);
    if (!existing.has(url) && !confirmed) {
      state.pending.push(normaliseEntry({ url, submittedAt: null, askedAt: null, lastImpressions: 0 }));
      added++;
    }
  }
  return added;
}

// --- main ------------------------------------------------------------------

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

  const state = loadState();
  // Top-up every run, not only on a first run: a URL added to the sitemap later
  // (a new blog post) must reach the queue without anybody remembering to
  // re-seed it by deleting the state file.
  const added = topUpFromSitemap(state);
  console.log(added > 0
    ? '[bing] queue top-up: ' + added + ' new URL(s) from the sitemap'
    : '[bing] queue already covers every sitemap URL');
  const today = todayIso();

  // The digest is due on its own schedule, so it is decided before anything
  // else: this way an early return below cannot swallow a week of silence.
  await sendDigestIfDue(state, tg, today);

  // --- 1. button presses ---------------------------------------------------
  for (let poll = 0; poll < 3; poll++) {
    const data = await tg.getUpdates(Number(state.lastUpdateId || 0));
    const updates = (data && data.ok && data.result) || [];
    if (!updates.length) break;

    for (const update of updates) {
      state.lastUpdateId = Number(update.update_id) + 1;
      if (!update.callback_query) continue;
      const cb = update.callback_query;
      const answer = String(cb.data || '');
      const url = askedUrlFromMessage(cb) || state.answeredUrl || null;
      if (!url) {
        console.error('[press] cannot resolve which URL the button belongs to; ignoring');
        continue;
      }
      const entry = state.pending.find(e => e.url === url);
      if (!entry) {
        await tg.answerCallbackQuery(cb.id, 'URL уже снят с очереди.');
        continue;
      }

      if (answer === 'yes') {
        state.pending = state.pending.filter(e => e.url !== url);
        // The founder's confirmation is evidence like any other: without this
        // the top-up above re-adds the page on the very next run and the
        // question comes back.
        if (!(state.confirmed || []).includes(url)) {
          state.confirmed = (state.confirmed || []).concat(url);
        }
        await tg.answerCallbackQuery(cb.id, '✅ Снято с очереди: ' + url);
        console.log('[press] founder confirms indexed: ' + url);
      } else if (answer === 'no') {
        entry.submittedAt = null; // resubmit on the next quota
        entry.askedAt = null;
        await tg.answerCallbackQuery(cb.id, '↻ Верну в очередь: ' + url);
        console.log('[press] founder says not indexed: ' + url);
      } else if (answer === 'later') {
        entry.askedAt = today;
        await tg.answerCallbackQuery(cb.id, '⏳ Спрошу снова через ' + ASK_EVERY_DAYS + ' дн.');
        console.log('[press] later: ' + url);
      } else {
        await tg.answerCallbackQuery(cb.id);
        console.warn('[press] unknown callback_data: ' + answer);
      }
      // Keep the message as evidence, remove the keyboard.
      if (cb.message && cb.message.message_id) {
        await tg.editMessageText(process.env.TELEGRAM_CHAT_ID, cb.message.message_id, url).catch(() => {});
      }
    }
    if (updates.length < 100) break;
  }
  saveState(state);

  // --- 2. quota ------------------------------------------------------------
  const quota = await getQuota();
  if (!quota) {
    // Without a readable quota the bot must not guess: submitting anyway would
    // burn the property's daily allowance blindly.
    console.log('[bing] quota unavailable - no submission this run');
    saveState(state);
    return;
  }
  let left = quota.daily;
  console.log('[bing] daily quota left: ' + left + ' of ' + quota.daily);

  // --- 3. auto-confirm by impressions -------------------------------------
  let submittedNow = 0;
  const confirmedNow = [];
  for (const entry of state.pending) {
    const impressions = await impressionsOf(entry.url);
    if (impressions === null) {
      console.warn('[bing] no query stats for ' + entry.url + ' - leaving as is');
      continue;
    }
    entry.lastImpressions = impressions;
    if (impressions > 0) {
      console.log('[bing] INDEXED by impressions: ' + entry.url + ' (' + impressions + ')');
      entry._indexed = true;
      confirmedNow.push({ url: entry.url, impressions });
    }
  }
  if (confirmedNow.length) {
    state.pending = state.pending.filter(e => !e._indexed);
    // Remembered, so the top-up above does not add them back tomorrow.
    state.confirmed = (state.confirmed || []).concat(confirmedNow.map(c => c.url));
    saveState(state);
    // Silent otherwise: this is how a page leaves the queue, and the founder
    // needs to know it happened at all.
    const note = '📌 <b>Bing уже индексирует — снял с очереди:</b>\n'
      + confirmedNow.map(c => '• <code>' + escapeHtml(c.url) + '</code> — ' + c.impressions + ' показ(ов)').join('\n');
    const sent = await tg.sendMessage(note);
    console.log(sent && sent.ok
      ? '[bing] reported ' + confirmedNow.length + ' confirmed page(s) to the founder'
      : '[bing] could not report confirmed page(s) to Telegram');
  }

  // --- 4. submit within quota ---------------------------------------------
  for (let i = 0; i < state.pending.length && left > 0; i++) {
    const batch = [];
    for (let j = i; j < state.pending.length && batch.length < BATCH_SIZE && left > 0; j++) {
      const entry = state.pending[j];
      if (entry.submittedAt === null) batch.push(entry.url);
    }
    if (!batch.length) break;
    const result = await submitBatch(batch);
    if (!result.ok) {
      console.error('[bing] batch failed: ' + batch.join(', '));
      break; // leave these URLs unsent instead of marking them sent
    }
    left -= batch.length;
    submittedNow += batch.length;
    for (const url of batch) {
      const entry = state.pending.find(e => e.url === url);
      if (entry) entry.submittedAt = today;
    }
    saveState(state);
  }
  console.log('[bing] submitted ' + submittedNow + ' URL(s); quota left: ' + left);

  // --- 5. at most one question per day ------------------------------------
  const alreadyAskedToday = state.lastQuestionDate === today;
  if (alreadyAskedToday) {
    console.log('[bing] question already asked today - staying silent');
    saveState(state);
    return;
  }
  // A survey respects the morning window; holding one consumes nothing.
  {
    const h = askHour();
    if (h < ASK_WINDOW.startH || h >= ASK_WINDOW.endH) {
      console.log('[bing] outside the morning window (' + h + ' UTC) - question held for the morning');
      saveState(state);
      return;
    }
  }

  const due = state.pending.find(e => {
    if (e.sleepUntil && e.sleepUntil > today) return false; // resting after give-up
    if (e.submittedAt === null) return false; // never reported about an unsent URL
    const sinceSubmit = daysBetweenISO(e.submittedAt, today);
    if (sinceSubmit < ASK_AFTER_DAYS) return false;
    if (e.askedAt) return daysBetweenISO(e.askedAt, today) >= ASK_EVERY_DAYS;
    return true;
  });
  if (!due) {
    console.log('[bing] no page is due a question - staying silent');
    saveState(state);
    return;
  }

  // Impressions = 0 cannot be answered by anyone, so the bot does not ask: it
  // requeues the page for a fresh submission and reports that it did. The two
  // buttons are for the founder who looked himself; not pressing them is a
  // perfectly valid answer and nothing is held against the page.
  const wasSubmittedAt = due.submittedAt;
  const attempts = due.attempts + 1;
  due.attempts = attempts;
  due.askedAt = today;
  due.sleepUntil = null;
  due.submittedAt = null; // resubmitted on the next run, the quota allows it

  const name = path.basename(new URL(due.url).pathname);
  const waited = attempts >= GIVE_UP_AFTER_ATTEMPTS;
  if (waited) {
    due.attempts = 0;
    due.sleepUntil = addDays(today, GIVE_UP_REST_DAYS);
    // A routine "I resubmitted, attempt 1" is not something the founder can
    // act on, so it stays a log line. Only two things are worth his inbox:
    // a result (impressions > 0, above) and a problem - this one, where three
    // attempts happened and nothing showed up.
    const message = '📤 <b>Bing не показывает страницу</b>\n\n'
      + '<b>' + escapeHtml(name) + '</b>\n'
      + '<code>' + escapeHtml(due.url) + '</code>\n'
      + '<a href="' + escapeHtml(due.url) + '">Открыть страницу</a>\n\n'
      + 'Показов в Bing: 0 после ' + attempts + ' попыток с ' + wasSubmittedAt + '.\n'
      + 'Убрал в дальний ящик до ' + due.sleepUntil + ' — вернусь сам.\n'
      + 'Посмотрите глазами, если хотите: кнопками это чиниться не будет.';
    const sent = await tg.sendMessage(message, {
      inline_keyboard: [
        [
          { text: 'Индексирована', callback_data: 'yes' },
          { text: 'Нет', callback_data: 'no' },
        ],
      ],
    });
    if (sent && sent.ok) {
      state.lastQuestionDate = today;
      console.log('[bing] resting ' + due.url + ' until ' + due.sleepUntil);
    } else {
      console.error('[bing] sendMessage failed');
    }
  } else {
    console.log('[bing] resubmitted ' + due.url + ' (attempt ' + attempts + ') - log only, nothing for the founder to do');
  }
  saveState(state);
}

// --- weekly digest: the only proof of life the founder gets ------------------
async function sendDigestIfDue(state, tg, today) {
  if (DIGEST_EVERY_DAYS <= 0) return; // off: only events reach the founder
  if (state.lastDigestDate === today) return;
  if (daysBetweenISO(state.lastDigestDate || '1970-01-01', today) < DIGEST_EVERY_DAYS) return;
  const waiting = state.pending.filter(e => !e.sleepUntil && e.submittedAt !== null).length;
  const resting = state.pending.filter(e => e.sleepUntil).length;
  const confirmed = (state.confirmed || []).length;
  if (waiting + resting + confirmed === 0) return;
  const message = '📊 <b>Bing за ' + DIGEST_EVERY_DAYS + ' дней</b>\n\n'
    + 'Снято как индексируемые: ' + confirmed + '\n'
    + 'Ожидают показов: ' + waiting + '\n'
    + 'В дальнем ящике: ' + resting + '\n\n'
    + 'Действий не требуется — это отчёт, а не вопрос.';
  const sent = await tg.sendMessage(message);
  if (sent && sent.ok) {
    state.lastDigestDate = today;
    console.log('[bing] weekly digest sent');
  }
}

main().catch(err => {
  console.error('[fatal] ' + (err && err.stack ? err.stack : err));
  process.exit(1);
});
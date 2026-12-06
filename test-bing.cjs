// test-bing.cjs — mock-driven tests for the real scripts/bing-index.mjs.
// Usage: node test-bing.cjs '<json scenario>'   (prints RESULT: <json>)
// Nothing is stubbed except the network: real signing logic, real state file,
// real shared Telegram layer.
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const STATE = path.join(__dirname, 'state', 'bing-queue.json');
const scenario = JSON.parse(process.argv[2] || '{}');

const hadState = Object.prototype.hasOwnProperty.call(scenario, 'state');
if (hadState) {
  fs.writeFileSync(STATE, JSON.stringify(scenario.state, null, 2) + '\n');
} else {
  fs.rmSync(STATE, { force: true });
}

process.env.BING_API_KEY = 'test-key';
process.env.BING_SITE_URL = 'https://localjson-black.vercel.app/';
process.env.BING_ASK_WINDOW_START_H = '0';
process.env.BING_ASK_WINDOW_END_H = '24';
if (scenario.hour !== undefined) process.env.BING_FAKE_HOUR = String(scenario.hour);
// Digest off by default: a scenario tests one thing, and an unrelated weekly
// report would show up as a phantom message in its expectations.
process.env.BING_DIGEST_EVERY_DAYS = String(scenario.digestDays === undefined ? 0 : scenario.digestDays);
if (scenario.askWindow) {
  process.env.BING_ASK_WINDOW_START_H = String(scenario.askWindow[0]);
  process.env.BING_ASK_WINDOW_END_H = String(scenario.askWindow[1]);
}
process.env.TELEGRAM_BOT_TOKEN = 'test-token';
process.env.TELEGRAM_CHAT_ID = '42';
process.env.BING_ASK_AFTER_DAYS = String(scenario.askAfterDays || 3);
process.env.BING_ASK_EVERY_DAYS = String(scenario.askEveryDays || 3);

const today = new Date().toISOString().slice(0, 10);
const sent = [];
const markups = [];
const marks = [];
const submitted = [];
let getUpdatesCalls = 0;
const AMP = String.fromCharCode(38);

globalThis.fetch = async (url, opts) => {
  const u = String(url);
  const rawBody = opts && opts.body ? String(opts.body) : '';
  const body = rawBody && rawBody.startsWith('{') ? JSON.parse(rawBody) : {};
  const json = o => ({ ok: o.ok !== false, status: o.status || 200, json: async () => o });

  if (u.includes('api.telegram.org/bot')) {
    if (u.includes('/getUpdates')) {
      getUpdatesCalls += 1;
      if (getUpdatesCalls === 1 && scenario.updates) return json({ ok: true, result: scenario.updates });
      return json({ ok: true, result: [] });
    }
    if (u.includes('/sendMessage')) { sent.push(body.text); markups.push(body.reply_markup || null); marks.push('send'); return json({ ok: true, result: { message_id: 1 } }); }
    if (u.includes('/answerCallbackQuery')) { marks.push('answer:' + (body.text || '')); return json({ ok: true }); }
    if (u.includes('/editMessageText')) { marks.push('edit:' + body.text); return json({ ok: true }); }
    return json({ ok: true });
  }
  if (u.includes('GetUrlSubmissionQuota')) {
    if (scenario.quota === false) return { ok: false, status: 500, json: async () => ({ error: 'no key' }) };
    return json({ d: { DailyQuota: scenario.quota === undefined ? 100 : scenario.quota, MonthlyQuota: 200 } });
  }
  if (u.includes('SubmitUrlBatch')) {
    if (scenario.batchOk === false) return { ok: true, json: async () => ({ d: null }) };
    submitted.push(...(body.urlList || []));
    return json({ d: null });
  }
  if (u.includes('GetPageQueryStats')) {
    const page = new URL(u).searchParams.get('page');
    const n = (scenario.impressions || {})[page];
    return json({ d: [{ Impressions: n === undefined ? 0 : n, Clicks: 0, Query: 'test' }] });
  }
  return json({ ok: false, status: 404 });
};

(async () => {
  await import('./scripts/bing-index.mjs');
  const startedAt = Date.now();
  while (Date.now() - startedAt < 1600) await new Promise(r => setTimeout(r, 80));

  const state = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : { pending: [] };
  process.stdout.write('RESULT: ' + JSON.stringify({
    pending: state.pending,
    confirmed: state.confirmed || [],
    lastQuestionDate: state.lastQuestionDate || null,
    lastUpdateId: state.lastUpdateId || null,
    submitted,
    sent,
    markups,
    marks,
  }) + '\n');
})();
// test-gsc.cjs — mock-driven tests for the real scripts/pick-url.js.
// Usage: node test-gsc.cjs '<json scenario>'   (prints RESULT: <json>)
// The scenario describes the state file, the presses to deliver, and the
// verdict GSC returns per URL. Nothing is stubbed except the network.
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const STATE = path.join(__dirname, 'state', 'gsc-queue.json');

const scenario = JSON.parse(process.argv[2] || '{}');
// A missing queue file is its own scenario: the bot must seed itself from
// the sitemap, and the path it reads is the thing under test.
const today = new Date().toISOString().slice(0, 10);
const daysAgo = n => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

// --- state file -----------------------------------------------------------
// scenario.state omitted => the queue file must not exist at all, which is the
// first-run scenario. Writing "undefined" into it would fake an existing file
// and hide the seeding path.
const hadState = Object.prototype.hasOwnProperty.call(scenario, 'state');
if (hadState) {
  fs.writeFileSync(STATE, JSON.stringify(scenario.state, null, 2) + '\n');
} else {
  fs.rmSync(STATE, { force: true });
}

// --- fake service account (real key so the JWT signing actually runs) ------
const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
process.env.TELEGRAM_BOT_TOKEN = 'test-token';
process.env.TELEGRAM_CHAT_ID = '42';
process.env.GSC_SERVICE_ACCOUNT_JSON = JSON.stringify({ type: 'service_account', client_email: 'x@y.iam.gserviceaccount.com', private_key: privateKey });
process.env.ASK_EVERY_N_DAYS = String(scenario.askEveryNDays || 3);
// Tests run at any hour of the day; the window is a production knob.
process.env.ASK_WINDOW_START_H = '0';
process.env.ASK_WINDOW_END_H = '24';
process.env.PARK_AFTER_QUOTA = String(scenario.parkAfter || 3);

// --- network mock ---------------------------------------------------------
const sent = [];
const marks = [];
let getUpdatesCalls = 0;
const verdicts = scenario.verdicts || {};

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
    if (u.includes('/sendMessage')) { sent.push(body.text); marks.push('send'); return json({ ok: true, result: { message_id: 1 } }); }
    if (u.includes('/answerCallbackQuery')) { marks.push('answer:' + (body.text || '')); return json({ ok: true }); }
    if (u.includes('/editMessageReplyMarkup')) { marks.push('editMarkup'); return json({ ok: true }); }
    return json({ ok: true });
  }
  if (u.includes('oauth2.googleapis.com/token')) return json({ ok: true, access_token: 'fake' });
  if (u.includes('searchconsole.googleapis.com')) {
    const target = body.inspectionUrl;
    const v = verdicts[target];
    if (v === 429) return { ok: false, status: 429, json: async () => ({ error: 'rate' }) };
    if (v === 'error') return { ok: false, status: 500, json: async () => ({ error: 'boom' }) };
    const rr = { inspectionResult: { indexStatusResult: { verdict: v.verdict, coverageState: v.coverageState } } };
    return json(rr);
  }
  return json({ ok: false, status: 404 });
};

// --- run the real script --------------------------------------------------
require('./scripts/pick-url.js');

// The module calls main() at load; it is async, so wait for it to settle.
// main() finishes in milliseconds against the mock; 1.6s is ample and keeps
// the whole suite inside one terminal run.
const startedAt = Date.now();
(async () => {
  while (Date.now() - startedAt < 1600) {
    await new Promise(r => setTimeout(r, 80));
  }
  const state = JSON.parse(fs.readFileSync(STATE, 'utf8'));
  process.stdout.write('RESULT: ' + JSON.stringify({
    pending: state.pending,
    askedUrl: state.askedUrl || null,
    lastSentDate: state.lastSentDate || null,
    sent,
    marks,
  }) + '\n');
  if (hadState) {
    fs.writeFileSync(path.join(__dirname, 'state', 'gsc-queue.json'), JSON.stringify(scenario.state, null, 2) + '\n');
  }
})();
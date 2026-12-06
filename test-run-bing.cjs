// test-run-bing.cjs — drives test-bing.cjs across the Bing bot's scenarios.
'use strict';
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const HOME = 'https://localjson-black.vercel.app/';
const A = 'https://localjson-black.vercel.app/blog/compare-json-files/';
const B = 'https://localjson-black.vercel.app/blog/map-vendor-json/';
const today = new Date().toISOString().slice(0, 10);
const daysAgo = n => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
const addDays = (iso, n) => new Date(new Date(iso + 'T00:00:00Z').getTime() + n * 86400000).toISOString().slice(0, 10);
const STATE = path.join(__dirname, 'state', 'bing-queue.json');
const AMP = String.fromCharCode(38);

const escaped = s => String(s).split(AMP).join(AMP + 'amp;');

function press(cb, urlInMessage) {
  return {
    update_id: 800,
    callback_query: { id: 'c1', data: cb, message: { message_id: 9, text: 'Вопрос\n\n<code>' + escaped(urlInMessage) + '</code>' } },
  };
}

function run(scenario) {
  const r = spawnSync('node', [path.join(__dirname, 'test-bing.cjs'), JSON.stringify(scenario)], { encoding: 'utf8', timeout: 9000 });
  const line = (r.stdout || '').split('\n').find(l => l.startsWith('RESULT: '));
  if (!line) return { crash: true, stderr: (r.stderr || '').split('\n').slice(0, 6), code: r.status };
  return JSON.parse(line.slice('RESULT: '.length));
}

const results = [];
const check = (name, cond, detail) => {
  results.push({ name, pass: !!cond });
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : '\n      ' + detail));
};

// ---- A: first run seeds, submits within quota, asks nothing ---------------
{
  const out = run({});
  check('A1 first run: 7 sitemap URLs submitted, no question asked yet',
    out.pending.length === 7 && out.submitted.length === 7 && out.sent.length === 0
      && out.pending.every(e => e.submittedAt === today),
    JSON.stringify({ n: out.pending.length, submitted: out.submitted.length, sent: out.sent.length }).slice(0, 300));
}

// ---- B: three days after submission, exactly one question -----------------
{
  const out = run({
    state: { pending: [{ url: A, submittedAt: daysAgo(4), askedAt: null, lastImpressions: 0 }, { url: B, submittedAt: daysAgo(1), askedAt: null, lastImpressions: 0 }], lastQuestionDate: '', answeredUrl: null },
  });
  // The three answers live in the inline keyboard, not in the message text.
  const buttons = (out.markups[0] && out.markups[0].inline_keyboard[0] || []).map(b => b.text);
  const asked = out.pending.find(e => e.askedAt === today);
  check('B1 a due page is resubmitted and reported, with two optional buttons',
    out.sent.length === 1 && asked && asked.url === A && out.lastQuestionDate === today
      && asked.submittedAt === null && asked.attempts === 1
      && buttons.length === 2 && buttons[0] === 'Индексирована' && buttons[1] === 'Нет'
      && out.sent[0].includes('Переотправляю в Bing') && out.sent[0].includes('Ничего делать не нужно'),
    JSON.stringify({ sent: out.sent.length, buttons, asked }).slice(0, 400));
}

// ---- C: "No" answer reopens the URL for resubmission ----------------------
{
  const out = run({
    state: { pending: [{ url: A, submittedAt: daysAgo(4), askedAt: today, lastImpressions: 0 }], lastQuestionDate: daysAgo(1), answeredUrl: null },
    updates: [press('no', A)],
  });
  // "Нет" means "I checked, it is not there": the URL is reopened AND
  // resubmitted on the same run, because it had not been sent today. The
  // top-up adds the sitemap URLs the queue was missing, so the queue is no
  // longer just the pressed URL.
  const aAfter = out.pending.find(e => e.url === A);
  check('C1 "Нет" reopens the URL and resubmits it in the same run',
    !!aAfter && out.submitted.includes(A) && aAfter.submittedAt === today
      && aAfter.askedAt === null
      && out.pending.length === 7
      && out.marks.some(m => m.startsWith('answer:') && m.includes('Верну в очередь'))
      && out.marks.some(m => m.startsWith('edit:')),
    JSON.stringify(out).slice(0, 400));
}

// ---- D: impressions prove indexing without asking -------------------------
{
  const out = run({
    state: { pending: [{ url: A, submittedAt: daysAgo(9), askedAt: daysAgo(6), lastImpressions: 0 }, { url: B, submittedAt: daysAgo(2), askedAt: null, lastImpressions: 0 }], lastQuestionDate: daysAgo(3), answeredUrl: null },
    impressions: { [A]: 4 },
  });
  const droppedA = !out.pending.some(e => e.url === A);
  const keptB = out.pending.some(e => e.url === B);
  const noteSent = out.sent.some(t => t.includes(A) && t.includes('уже индексирует'));
  check('D1 impressions > 0 drop the URL, tell the founder and remember it',
    droppedA && keptB && out.sent.length === 1 && noteSent
      && out.confirmed.includes(A)
      && out.pending.length === 6,
    JSON.stringify({ droppedA, keptB, sent: out.sent.length, confirmed: out.confirmed }).slice(0, 400));
}

// ---- E: unreadable quota means no submission at all -----------------------
{
  const out = run({
    state: { pending: [{ url: A, submittedAt: null, askedAt: null, lastImpressions: 0 }], lastQuestionDate: '', answeredUrl: null },
    quota: false,
  });
  check('E1 no quota => nothing submitted, nothing sent, URL stays queued',
    out.submitted.length === 0 && out.sent.length === 0
      && out.pending.length === 7 && out.pending.some(e => e.url === A && e.submittedAt === null),
    JSON.stringify(out).slice(0, 300));
}

// ---- F: "Позже" defers the question by ASK_EVERY_DAYS ---------------------
{
  const out = run({
    state: { pending: [{ url: A, submittedAt: daysAgo(5), askedAt: daysAgo(4), lastImpressions: 0 }], lastQuestionDate: daysAgo(2), answeredUrl: null },
    updates: [press('later', A)],
  });
  check('F1 "Позже" sets askedAt=today and keeps the URL queued',
    out.pending[0].askedAt === today && out.pending[0].submittedAt === daysAgo(5),
    JSON.stringify(out).slice(0, 300));
}

// ---- G: one question per calendar day ------------------------------------
{
  const out = run({
    state: { pending: [{ url: A, submittedAt: daysAgo(9), askedAt: daysAgo(6), lastImpressions: 0 }], lastQuestionDate: today, answeredUrl: null },
  });
  check('G1 asked today already => silence, no second question',
    out.sent.length === 0,
    JSON.stringify(out).slice(0, 300));
}

// ---- H: a failed submit batch must not mark URLs as sent ------------------
{
  const out = run({
    state: { pending: [{ url: A, submittedAt: null, askedAt: null, lastImpressions: 0 }], lastQuestionDate: '', answeredUrl: null },
  });
  const re = run({
    state: { pending: [{ url: A, submittedAt: null, askedAt: null, lastImpressions: 0 }], lastQuestionDate: '', answeredUrl: null },
  });
  check('H1 a second identical run tops up and still submits the unsent URLs',
    out.submitted.length === 7 && re.submitted.length === 7
      && out.pending.find(e => e.url === A).submittedAt === today,
    JSON.stringify({ a: out.submitted.length, b: re.submitted.length }).slice(0, 200));
}

// ---- I: top-up on a run that is not the first ------------------------------
{
  const out = run({
    state: { pending: [{ url: B, submittedAt: daysAgo(2), askedAt: null, lastImpressions: 0 }], lastQuestionDate: daysAgo(1), answeredUrl: null },
  });
  const urls = new Set(out.pending.map(e => e.url));
  check('I1 a later run tops the queue up from the sitemap',
    out.pending.length === 7 && urls.has(A) && urls.has(HOME)
      && out.submitted.length === 6,
    JSON.stringify({ n: out.pending.length, submitted: out.submitted.length }).slice(0, 300));
}

// ---- J: a confirmed page is not re-added and not reported twice ------------
{
  const first = run({
    state: { pending: [{ url: A, submittedAt: daysAgo(4), askedAt: null, lastImpressions: 0 }], lastQuestionDate: daysAgo(1), answeredUrl: null },
    impressions: { [A]: 9 },
  });
  const again = run({
    state: { pending: [{ url: B, submittedAt: daysAgo(1), askedAt: null, lastImpressions: 0 }], confirmed: first.confirmed, lastQuestionDate: daysAgo(1), answeredUrl: null },
  });
  const reAdded = again.pending.some(e => e.url === A);
  const reReported = again.sent.some(t => t.includes('уже индексирует'));
  check('J1 a remembered page is neither re-queued nor reported again',
    first.confirmed.includes(A) && !reAdded && !reReported && again.pending.length === 6,
    JSON.stringify({ reAdded, reReported, n: again.pending.length }).slice(0, 300));
}

// ---- K: nothing confirmed means no note ------------------------------------
{
  const out = run({
    state: { pending: [{ url: A, submittedAt: daysAgo(9), askedAt: daysAgo(6), lastImpressions: 0 }], lastQuestionDate: daysAgo(3), answeredUrl: null },
  });
  check('K1 no confirmed page => no report note',
    !out.sent.some(t => t.includes('уже индексирует')) && out.confirmed.length === 0,
    JSON.stringify({ confirmed: out.confirmed }).slice(0, 200));
}

// ---- L: "Индексирована" is remembered, so the top-up does not re-ask -------
{
  const out = run({
    state: { pending: [{ url: A, submittedAt: daysAgo(4), askedAt: null, lastImpressions: 0 }], lastQuestionDate: daysAgo(1), answeredUrl: null },
    updates: [press('yes', A)],
  });
  const re = run({
    state: { pending: [], confirmed: out.confirmed, lastQuestionDate: daysAgo(1), answeredUrl: null },
  });
  check('L1 "Индексирована" keeps the page out of the queue and out of the next run',
    !out.pending.some(e => e.url === A) && out.confirmed.includes(A)
      && !re.pending.some(e => e.url === A) && re.sent.length === 0,
    JSON.stringify({ confirmed: out.confirmed, n: re.pending.length }).slice(0, 300));
}

// ---- M: a survey is held outside the window instead of arriving at 03:00 --
{
  const out = run({
    askWindow: [5, 10], hour: 3,
    state: { pending: [{ url: A, submittedAt: daysAgo(4), askedAt: null, lastImpressions: 0 }], lastQuestionDate: daysAgo(1), answeredUrl: null },
  });
  check('M1 03:00 UTC holds the survey: nothing sent, nothing consumed',
    out.sent.length === 0 && out.pending.some(e => e.url === A && e.askedAt === null),
    JSON.stringify(out).slice(0, 300));
}
{
  const out = run({
    askWindow: [5, 10], hour: 7,
    state: { pending: [{ url: A, submittedAt: daysAgo(4), askedAt: null, lastImpressions: 0 }], lastQuestionDate: daysAgo(1), answeredUrl: null },
  });
  check('M2 inside the window the page is resubmitted and reported',
    out.sent.length === 1 && out.pending.some(e => e.url === A && e.askedAt === today)
      && out.sent[0].includes('Переотправляю в Bing')
      && out.sent[0].includes('Если всё же посмотрели сами'),
    JSON.stringify({ sent: out.sent.length }).slice(0, 200));
}

// ---- N: after N fruitless cycles the page rests, then comes back -----------
{
  const second = run({
    state: { pending: [{ url: A, submittedAt: daysAgo(4), askedAt: daysAgo(3), lastImpressions: 0, attempts: 2 }], lastQuestionDate: daysAgo(1), answeredUrl: null },
  });
  const rested = second.pending.find(e => e.url === A);
  check('N1 the third fruitless cycle puts the page to rest for a month',
    rested.attempts === 0 && rested.submittedAt === null && rested.sleepUntil === addDays(today, 30)
      && second.sent.some(t => t.includes('Bing не показывает страницу')),
    JSON.stringify({ sleepUntil: rested.sleepUntil }).slice(0, 200));
}
{
  const out = run({
    state: { pending: [{ url: A, submittedAt: daysAgo(9), askedAt: daysAgo(3), lastImpressions: 0, attempts: 0, sleepUntil: addDays(today, -1) }], lastQuestionDate: daysAgo(1), answeredUrl: null },
  });
  const back = out.pending.find(e => e.url === A);
  check('N2 the rest is over: the page is resubmitted and the counter restarts',
    back.attempts === 1 && back.sleepUntil === null
      && out.sent.some(t => t.includes('Переотправляю в Bing')),
    JSON.stringify(back).slice(0, 250));
}

const failed = results.filter(r => !r.pass);
console.log('\n' + (results.length - failed.length) + '/' + results.length + ' passed');
process.exit(failed.length ? 1 : 0);
// index-report.mjs — the only place that formats and sends Telegram messages
// about the indexing process. The bots write events to the ledger; this
// module turns those events into the founder's required format:
//
//   "Проиндексирована <page>. В индексе: X из Y (Bing), A из B (Google).
//   Осталось: Z. Следующая проверка: <date>."
//
// No surveys, no "how many impressions", no buttons except for the GSC
// action prompt which is a separate message the founder must act on.

import { createTelegram, escapeHtml } from './telegram.mjs';
import { summaryOf, nextCheckAt } from './index-ledger.mjs';

export function indexedReport(ledger, engine, confirmed) {
  const today = new Date().toISOString().slice(0, 10);
  const { total, bing, google, bingUnverified, googleUnverified } = summaryOf(ledger);
  const nextBing = nextCheckAt();
  const nextGoogle = nextCheckAt();

  const lines = [];
  for (const c of confirmed) {
    const name = c.url.split('/').filter(Boolean).pop() || c.url;
    lines.push(`✅ ${escapeHtml(name)} теперь в индексе ${engine}.`);
  }
  lines.push(
    `В индексе Bing: ${bing} из ${total}`,
    `В индексе Google: ${google} из ${total}`,
    `Осталось: Bing — ${total - bing} из ${total}, Google — ${total - google} из ${total}`,
    (bingUnverified || googleUnverified
      ? `Ещё не проверено: Bing — ${bingUnverified}, Google — ${googleUnverified}`
      : ''),
    `Следующая проверка Bing: ${nextBing}, Google: ${nextGoogle}`
  );
  return lines.join('\n');
}

export function stuckReport(ledger) {
  const { stuck } = summaryOf(ledger);
  if (!stuck.length) return null;
  const lines = ['🆘 <b>Страницы застряли в индексации:</b>'];
  for (const s of stuck) {
    const name = s.url.split('/').filter(Boolean).pop() || s.url;
    lines.push(
      `• ${escapeHtml(name)}: ${s.since} дн. без движения (Bing: ${s.bing ? '✅' : '❌'}, Google: ${s.google ? '✅' : '❌'})`
    );
  }
  lines.push('Проверьте в GSC: Request indexing или посмотрите, что блокирует.');
  return lines.join('\n');
}

export function digestReport(ledger) {
  const { total, bing, google, bingUnverified, googleUnverified, stuck } = summaryOf(ledger);
  if (total === 0) return null;
  const nextBing = nextCheckAt();
  const nextGoogle = nextCheckAt();
  return `📊 <b>Индексация за неделю</b>\n\n${total} URL всего\nВ индексе Bing: ${bing}\nВ индексе Google: ${google}\nОсталось: Bing — ${total - bing} из ${total}, Google — ${total - google} из ${total}\n${bingUnverified || googleUnverified ? 'Ещё не проверено: Bing — ' + bingUnverified + ', Google — ' + googleUnverified + '\n' : ''}${stuck.length ? 'Застряли (' + stuck.length + '): ' + stuck.map(s => s.url.split('/').filter(Boolean).pop()).join(', ') : ''}\n\nСледующая проверка: ${nextBing} / ${nextGoogle}\nДействий не требуется — это отчёт, а не вопрос.`;
}

export async function sendReport(text) {
  const tg = createTelegram({
    token: process.env.TELEGRAM_BOT_TOKEN,
    chatId: process.env.TELEGRAM_CHAT_ID,
  });
  const sent = await tg.sendMessage(text, { parse_mode: 'HTML' });
  return sent && sent.ok;
}

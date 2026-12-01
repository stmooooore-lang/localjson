// telegram.mjs - shared Telegram Bot API layer for the repo's bots.
//
// Two bots now talk to Telegram: the GSC indexing-reminder bot
// (scripts/pick-url.js) and the Bing index bot (scripts/bing-index.mjs).
// Keeping one implementation of the API calls here is deliberate - an earlier
// copy of this logic ended up duplicated inside pick-url.js and produced
// "SyntaxError: Identifier 'API' has already been declared". This module is
// the fix for that bug class, not a convenience.
//
// Contract: every call returns the parsed JSON body on success and null on
// failure, so callers treat null as "Telegram did not take it" instead of
// having to catch. Retries are internal (3 attempts, 10s apart, 20s timeout).

const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 10000;
const FETCH_TIMEOUT_MS = 20000;

// Telegram's HTML parse mode rejects raw &, < and >, so any URL carrying a
// query string has to be escaped before it goes into a message.
export const escapeHtml = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function createTelegram({ token, chatId }) {
  if (!token || !chatId) {
    throw new Error('createTelegram() requires both token and chatId');
  }
  const API = 'https://api.telegram.org/bot' + token;

  async function tg(method, body, label) {
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
        let res;
        try {
          res = await fetch(API + '/' + method, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal: controller.signal,
          });
        } finally {
          clearTimeout(timer);
        }
        const data = await res.json();
        if (!res.ok) {
          console.error('[' + label + '] API error (attempt ' + attempt + '):', data);
          if (attempt < MAX_ATTEMPTS) {
            await new Promise(r => setTimeout(r, RETRY_DELAY_MS));
            continue;
          }
          return null;
        }
        return data;
      } catch (err) {
        console.warn(
          '[' + label + '] network error (attempt ' + attempt + '/' + MAX_ATTEMPTS + '): ' + err.message
        );
        if (attempt < MAX_ATTEMPTS) {
          await new Promise(r => setTimeout(r, RETRY_DELAY_MS));
          continue;
        }
        return null;
      }
    }
    return null;
  }

  // Only callback_query updates are consumed: plain messages have no meaning
  // for a button-driven bot, and filtering keeps the offset bookkeeping small.
  const getUpdates = (offset) =>
    tg('getUpdates', { offset, timeout: 0, allowed_updates: ['callback_query'] }, 'getUpdates');

  // Answering with text is what makes a press visible to the user; answering
  // without it only stops the spinner silently.
  const answerCallbackQuery = (id, text) =>
    tg(
      'answerCallbackQuery',
      text ? { callback_query_id: id, text } : { callback_query_id: id },
      'answerCallback'
    );

  // Replaces the prompt text and drops the inline keyboard in one call, so
  // buttons visually disappear once acted on. Non-fatal: Telegram rejects
  // edits on messages older than 48h or when nothing changed.
  const editMessageText = (chatId, messageId, text) =>
    tg(
      'editMessageText',
      {
        chat_id: chatId,
        message_id: messageId,
        text,
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [] },
      },
      'editMessageText'
    );

  // replyMarkup is passed through as-is; undefined is dropped by
  // JSON.stringify, which yields a plain-text message.
  const sendMessage = (text, replyMarkup) =>
    tg(
      'sendMessage',
      { chat_id: chatId, text, parse_mode: 'HTML', reply_markup: replyMarkup },
      'sendMessage'
    );

  return { tg, escapeHtml, getUpdates, answerCallbackQuery, editMessageText, sendMessage };
}
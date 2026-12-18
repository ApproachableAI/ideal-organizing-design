/**
 * Automatic text replies for Ideal Organizing + Design.
 *
 * Allo has no auto-reply for incoming texts, so this does it through Allo's API.
 * Every 5 minutes it reads new texts sent to the 757 line. When one arrives
 * while the office is closed (evenings, weekends, or a closed date below), it
 * texts back once from the 757 number. The reply shows in Allo's conversation
 * like any other text.
 *
 * It never replies:
 *   - more than once per person within COOLDOWN_HOURS,
 *   - to STOP / HELP / other opt-out words, or to short codes,
 *   - to team phones (CONFIG.SKIP_NUMBERS in Code.gs),
 *   - if anyone (a teammate, or Allo's missed-call text) texted that person
 *     in the last RECENT_OUTBOUND_MINUTES or after their message.
 *
 * Lives in the same Apps Script project as Code.gs and uses its helpers.
 * Setup: README.md, "Automatic text replies".
 */

var TEXTS = {
  // true = send nothing, only log what would happen.
  DRY_RUN: true,

  // Office hours, Eastern (CONFIG.TIME_ZONE): Monday (1) to Friday (5), 9:00 to 17:00.
  OPEN_DAYS: [1, 2, 3, 4, 5],
  OPEN_HOUR: 9,
  CLOSE_HOUR: 17,

  // Days the office is closed all day (Eastern dates). Add next year's as Tria announces them.
  CLOSED_DATES: ['2026-12-23', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03'],

  AFTER_HOURS_MESSAGE: "Hi, it's Ideal Organizing + Design! Thanks for your text. Our office is closed right now. We're open Mon-Fri, 9-5 Eastern, and we'll get back to you then.",
  HOLIDAY_MESSAGE: "Hi, it's Ideal Organizing + Design! Thanks for your text. Our office is closed for the holidays. We'll get back to you as soon as we're back.",

  // Only answer texts this recent (so turning it on never replies to old texts).
  MAX_AGE_MINUTES: 60,
  // One reply per person in this many hours.
  COOLDOWN_HOURS: 12,
  // Skip if anyone texted this person this recently.
  RECENT_OUTBOUND_MINUTES: 30,

  NO_REPLY_WORDS: ['STOP', 'STOPALL', 'UNSUBSCRIBE', 'CANCEL', 'END', 'QUIT', 'HELP', 'INFO', 'START', 'UNSTOP', 'OPTOUT', 'REVOKE'],
  LOG_TAB: 'Auto text replies'
};

/** The function the 5-minute trigger runs. */
function replyToTexts() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;
  try { runTextReplies_(Date.now()); } finally { lock.releaseLock(); }
}

/** Run once by hand to turn the text replies on (every 5 minutes). */
function installTextTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'replyToTexts') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('replyToTexts').timeBased().everyMinutes(5).create();
  Logger.log('Trigger installed: replyToTexts every 5 minutes.');
}

/** Run by hand to see what it would do with the last day of texts. Sends nothing. */
function dryRunTexts() {
  TEXTS.DRY_RUN = true;
  TEXTS.MAX_AGE_MINUTES = 24 * 60;
  runTextReplies_(Date.now());
}

function runTextReplies_(now) {
  var windowMin = Math.max(TEXTS.MAX_AGE_MINUTES, TEXTS.COOLDOWN_HOURS * 60, TEXTS.RECENT_OUTBOUND_MINUTES);
  var texts = fetchAlloTexts_(new Date(now - windowMin * 60000));
  var state = loadTextState_();
  var summary = { seen: 0, replied: 0, open: 0, skipped: 0 };

  // Latest outbound text time per number, to avoid double-texting.
  var lastOut = {};
  texts.forEach(function (t) {
    if (t.direction !== 'OUTBOUND') return;
    var n = t.contact_number, ts = new Date(t.date).getTime();
    if (!lastOut[n] || ts > lastOut[n]) lastOut[n] = ts;
  });

  texts.forEach(function (t) {
    if (t.direction !== 'INBOUND') return;
    var ts = new Date(t.date).getTime();
    if (now - ts > TEXTS.MAX_AGE_MINUTES * 60000) return;
    if (state.done[t.id]) return;
    summary.seen++;
    var number = t.contact_number;
    var why = skipReason_(t, number, ts, now, state, lastOut);
    var closed = closedKind_(ts);
    if (!why && !closed) { why = 'office open'; summary.open++; }
    else if (why) summary.skipped++;
    if (why) { state.done[t.id] = now; logText_('skip (' + why + ')', number, ts); return; }

    var message = closed === 'holiday' ? TEXTS.HOLIDAY_MESSAGE : TEXTS.AFTER_HOURS_MESSAGE;
    if (TEXTS.DRY_RUN) {
      Logger.log('DRY RUN: would text ' + formatNumber_(number) + ' (' + closed + ') for their text at ' + fmtTime_(ts));
    } else {
      sendText_(number, message);
      appendTextLog_([fmtTime_(now), formatNumber_(number), fmtTime_(ts), closed]);
    }
    state.numbers[number] = now;
    state.done[t.id] = now;
    summary.replied++;
  });

  if (!TEXTS.DRY_RUN) saveTextState_(state, now);
  Logger.log('Texts: ' + JSON.stringify(summary));
  return summary;
}

function skipReason_(t, number, ts, now, state, lastOut) {
  if (!/^\+1\d{10}$/.test(number || '')) return 'short code or non-US';
  if (CONFIG.SKIP_NUMBERS.indexOf(number) !== -1) return 'team number';
  var word = String(t.content || '').trim().toUpperCase().replace(/[^A-Z]/g, '');
  if (TEXTS.NO_REPLY_WORDS.indexOf(word) !== -1) return 'opt-out or help keyword';
  if (state.numbers[number] && now - state.numbers[number] < TEXTS.COOLDOWN_HOURS * 3600000) return 'already replied';
  var out = lastOut[number];
  if (out && (out >= ts || now - out < TEXTS.RECENT_OUTBOUND_MINUTES * 60000)) return 'someone already texted them';
  return '';
}

/** 'holiday', 'after hours', or '' (office open) for a moment in time. */
function closedKind_(ts) {
  var d = new Date(ts);
  var day = Utilities.formatDate(d, CONFIG.TIME_ZONE, 'yyyy-MM-dd');
  if (TEXTS.CLOSED_DATES.indexOf(day) !== -1) return 'holiday';
  var dow = Number(Utilities.formatDate(d, CONFIG.TIME_ZONE, 'u'));
  var hour = Number(Utilities.formatDate(d, CONFIG.TIME_ZONE, 'H'));
  if (TEXTS.OPEN_DAYS.indexOf(dow) === -1 || hour < TEXTS.OPEN_HOUR || hour >= TEXTS.CLOSE_HOUR) return 'after hours';
  return '';
}

function fetchAlloTexts_(since) {
  var out = [];
  for (var page = 1; page <= 10; page++) {
    var res = alloPost_('/v2/api/conversations/items/search', {
      allo_number: CONFIG.ALLO_NUMBER, type: 'SMS', sort: 'DATE_ASC',
      date: { from: since.toISOString() }, page: page
    });
    var items = (res && res.data) || [];
    out = out.concat(items);
    if (!res || !res.pagination || !res.pagination.has_more || items.length === 0) break;
  }
  return out;
}

function sendText_(to, message) {
  return fetchJson_('https://api.withallo.com/v1/api/sms', {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Api-Key ' + secret_('ALLO_API_KEY') },
    payload: JSON.stringify({ from: CONFIG.ALLO_NUMBER, to: to, message: message })
  });
}

function fmtTime_(ts) { return Utilities.formatDate(new Date(ts), CONFIG.TIME_ZONE, 'yyyy-MM-dd HH:mm'); }

function logText_(what, number, ts) {
  if (TEXTS.DRY_RUN) Logger.log('DRY RUN: ' + what + ': ' + formatNumber_(number) + ' at ' + fmtTime_(ts));
}

/** A tab on the existing "Allo calls with no Streak box" sheet. */
function appendTextLog_(row) {
  var ss = reviewSheet_().getParent();
  var tab = ss.getSheetByName(TEXTS.LOG_TAB);
  if (!tab) {
    tab = ss.insertSheet(TEXTS.LOG_TAB);
    tab.appendRow(['Replied at (ET)', 'Number', 'Their text at (ET)', 'Why']);
  }
  tab.appendRow(row);
}

function loadTextState_() {
  var raw = PropertiesService.getScriptProperties().getProperty('TEXT_STATE');
  var s = raw ? JSON.parse(raw) : {};
  return { done: s.done || {}, numbers: s.numbers || {} };
}

function saveTextState_(state, now) {
  var keepMs = 3 * 86400000;
  Object.keys(state.done).forEach(function (k) { if (now - state.done[k] > keepMs) delete state.done[k]; });
  Object.keys(state.numbers).forEach(function (k) { if (now - state.numbers[k] > keepMs) delete state.numbers[k]; });
  PropertiesService.getScriptProperties().setProperty('TEXT_STATE', JSON.stringify(state));
}

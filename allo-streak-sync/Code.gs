/**
 * Allo → Streak call sync for Ideal Organizing + Design.
 *
 * Runs inside the info@idealorganizers.com Google account (Apps Script),
 * on a 15-minute time trigger. It fills the two gaps in Allo's built-in
 * Streak integration:
 *
 *   1. A caller who isn't on any Streak box (a new caller): the script
 *      creates a Streak contact and a box in NEW PIPELINE, stage
 *      "New Lead / Initial Outreach Sent", Lead Source "Phone Call", with a
 *      "Call back" task. Allo's own integration then logs the call onto
 *      that box; if it hasn't within the grace period, the script writes
 *      the call note itself.
 *   2. A caller who IS on a box but whose call never reached Streak:
 *      after the grace period the script writes the call note onto every
 *      box the caller is on, the same way Allo does.
 *
 * Calls Allo already logged are left alone, so there is only ever one
 * call note per call. Outbound calls to people with no box get no box;
 * they're listed on the "Allo calls with no Streak box" sheet for review.
 *
 * Setup and maintenance: see README.md in this folder.
 */

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

var CONFIG = {
  // The Allo line to watch.
  ALLO_NUMBER: '+17575127427',

  // Where new callers go: NEW PIPELINE, stage "New Lead / Initial Outreach Sent".
  PIPELINE_KEY: 'agxzfm1haWxmb29nYWVyOgsSDE9yZ2FuaXphdGlvbiITaWRlYWxvcmdhbml6ZXJzLmNvbQwLEghXb3JrZmxvdxiAgOWC6-mRCgw',
  TEAM_KEY: 'agxzfm1haWxmb29nYWVyEQsSBFRlYW0YgICGi9nm8QkM',
  STAGE_KEY: '5001',

  // NEW PIPELINE field keys.
  FIELD_LEAD_SOURCE: '1037',
  LEAD_SOURCE_PHONE_CALL: '9018',
  FIELD_INQUIRY_DATE: '1041',
  FIELD_CALLER_PHONE: '1081',
  FIELD_LEAD_SUMMARY: '1078',

  // Numbers that never create boxes or notes (team phones and test lines):
  // Tria's 407 cell, Ty, the 719 spare line, Jenn.
  SKIP_NUMBERS: ['+14077028915', '+17196415169', '+17192806984', '+17576330265'],

  // Outbound calls with these results never connected; they're ignored (Allo doesn't log them either).
  UNCONNECTED_RESULTS: ['CLOSED', 'FAILED', 'FAILED_EXTERNAL', 'BLOCKED'],

  // Wait this long after a call before acting, so Allo can finish its summary.
  MIN_AGE_MINUTES: 10,
  // Give Allo's own integration this long to log a call before writing it ourselves.
  NATIVE_GRACE_MINUTES: 180,
  // How far back each run looks.
  LOOKBACK_HOURS: 48,
  // A Streak call note counts as "this call" if it starts within this window.
  MATCH_WINDOW_MINUTES: 60,

  TASK_TEXT: 'Call this lead',
  // Due an hour after the call, moved to the next weekday 9:00 AM ET if that lands outside 9–5 Mon–Fri.
  TASK_DUE_MINUTES: 60,
  REVIEW_SHEET_NAME: 'Allo calls with no Streak box',
  TIME_ZONE: 'America/New_York',

  // true = write nothing, only log what would happen.
  DRY_RUN: false
};

// ---------------------------------------------------------------------------
// Entry points
// ---------------------------------------------------------------------------

/** The function the 15-minute trigger runs. */
function syncAlloToStreak() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return; // a previous run is still going
  try {
    runSync_(Date.now());
  } finally {
    lock.releaseLock();
  }
}

/** Run once by hand during setup: creates the 15-minute trigger. */
function installTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'syncAlloToStreak') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('syncAlloToStreak').timeBased().everyMinutes(15).create();
  Logger.log('Trigger installed: syncAlloToStreak every 15 minutes.');
}

/** Run by hand to see what the script would do, without writing anything. */
function dryRun() {
  CONFIG.DRY_RUN = true;
  runSync_(Date.now());
}

// ---------------------------------------------------------------------------
// Main logic
// ---------------------------------------------------------------------------

function runSync_(now) {
  var state = loadState_();
  var calls = fetchAlloCalls_(new Date(now - CONFIG.LOOKBACK_HOURS * 3600000));
  var summary = { seen: calls.length, native: 0, noted: 0, created: 0, review: 0, waiting: 0, skipped: 0, errors: 0 };
  var errors = [];

  calls.forEach(function (call) {
    // One bad call must never stop the others: log it, retry it next run, carry on.
    try { syncOneCall_(call, state, summary, now); }
    catch (e) { summary.errors++; errors.push(call.id + ': ' + e.message); Logger.log('Call ' + call.id + ' failed: ' + e.message); }
  });

  pruneState_(state, now);
  saveState_(state);
  Logger.log(JSON.stringify(summary));
  // Still mark the run as failed in Executions (and Google's failure email) when a call errored.
  if (errors.length) throw new Error(errors.length + ' call(s) failed; the rest synced. ' + errors.join(' | ').slice(0, 900));
  return summary;
}

function syncOneCall_(call, state, summary, now) {
    var rec = state.calls[call.id];
    if (rec && rec.done) return;

    var number = call.contact_number;
    var start = new Date(call.date).getTime();
    var ageMin = (now - start) / 60000;

    if (CONFIG.SKIP_NUMBERS.indexOf(number) !== -1) {
      markDone_(state, call.id, 'skip', now); summary.skipped++; return;
    }
    if (call.direction === 'OUTBOUND' && CONFIG.UNCONNECTED_RESULTS.indexOf(call.result) !== -1) {
      markDone_(state, call.id, 'unconnected', now); summary.skipped++; return;
    }
    if (ageMin < CONFIG.MIN_AGE_MINUTES) { summary.waiting++; return; }

    // The team deleted the box this script made for this call (spam, personal, duplicate): leave it deleted.
    if (rec && rec.box && rec.box !== 'dry-run' && !boxExists_(rec.box)) {
      if (state.numbers[number] && state.numbers[number].box === rec.box) delete state.numbers[number];
      markDone_(state, call.id, 'box-deleted', now); summary.skipped++; return;
    }

    var boxKeys = boxesForNumber_(number, state);

    if (boxKeys.length === 0) {
      if (call.direction === 'INBOUND') {
        var boxKey = createLeadBox_(call, number, now);
        if (boxKey) {
          state.numbers[number] = { box: boxKey, t: now };
          state.calls[call.id] = { done: false, box: boxKey, t: now };
          summary.created++;
        }
      } else {
        addReviewRow_(call);
        markDone_(state, call.id, 'review', now); summary.review++;
      }
      return;
    }

    if (hasAlloNote_(boxKeys, call, start)) {
      markDone_(state, call.id, 'native', now); summary.native++; return;
    }
    if (ageMin < CONFIG.NATIVE_GRACE_MINUTES) { summary.waiting++; return; }

    var full = alloGet_('/v2/api/conversations/items/' + encodeURIComponent(call.id));
    full = (full && full.data) ? full.data : (full || call);
    boxKeys.forEach(function (bk) { writeCallNote_(bk, full, start); });
    markDone_(state, call.id, 'noted', now); summary.noted++;
}

// ---------------------------------------------------------------------------
// Allo
// ---------------------------------------------------------------------------

function fetchAlloCalls_(since) {
  var out = [];
  for (var page = 1; page <= 25; page++) {
    var res = alloPost_('/v2/api/conversations/items/search', {
      allo_number: CONFIG.ALLO_NUMBER,
      type: 'CALL',
      sort: 'DATE_ASC',
      date: { from: since.toISOString() },
      page: page
    });
    var items = (res && res.data) || [];
    out = out.concat(items);
    if (!res || !res.pagination || !res.pagination.has_more || items.length === 0) break;
  }
  return out;
}

function alloPost_(path, body) {
  return fetchJson_('https://api.withallo.com' + path, {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Api-Key ' + secret_('ALLO_API_KEY') },
    payload: JSON.stringify(body)
  });
}

function alloGet_(path) {
  return fetchJson_('https://api.withallo.com' + path, {
    method: 'get',
    headers: { Authorization: 'Api-Key ' + secret_('ALLO_API_KEY') }
  });
}

// ---------------------------------------------------------------------------
// Streak
// ---------------------------------------------------------------------------

function streak_(method, path, body) {
  var opts = {
    method: method,
    headers: { Authorization: 'Basic ' + Utilities.base64Encode(secret_('STREAK_API_KEY') + ':') }
  };
  if (body !== undefined) {
    opts.contentType = 'application/json';
    opts.payload = JSON.stringify(body);
  }
  return fetchJson_('https://api.streak.com' + path, opts);
}

/** Every Streak box the caller's contact is on (any pipeline). */
function boxesForNumber_(number, state) {
  var keys = {};
  var remembered = state.numbers[number];
  if (remembered) {
    if (remembered.box === 'dry-run' || boxExists_(remembered.box)) keys[remembered.box] = true;
    else delete state.numbers[number];
  }

  var res = streak_('get', '/api/v1/search?query=' + encodeURIComponent(number));
  var contacts = (res && res.results && res.results.contacts) || [];
  contacts.forEach(function (c) {
    var match = (c.phoneNumbers || []).some(function (p) { return sameNumber_(p, number); });
    if (!match) return;
    var cursor = null;
    for (var i = 0; i < 10; i++) {
      var r = streak_('get', '/api/v2/contacts/' + c.key + '/boxes' + (cursor ? '?cursor=' + encodeURIComponent(cursor) : ''));
      ((r && r.results) || []).forEach(function (b) { keys[b.key || b.boxKey] = true; });
      if (!r || !r.hasNextPage) break;
      cursor = r.cursor;
    }
  });
  return Object.keys(keys).filter(function (k) { return k && k !== 'undefined' && k !== 'dry-run'; });
}

/** True if Allo (or this script) already put a note for this call on one of the boxes. */
function hasAlloNote_(boxKeys, call, start) {
  var dir = call.direction === 'INBOUND' ? 'Inbound' : 'Outbound';
  var windowMs = CONFIG.MATCH_WINDOW_MINUTES * 60000;
  return boxKeys.some(function (bk) {
    var r;
    try { r = streak_('get', '/api/v2/boxes/' + bk + '/meetings'); }
    catch (e) { if (e.code === 404) return false; throw e; }
    return ((r && r.results) || []).some(function (m) {
      var text = stripTags_(m.notes);
      return m.meetingType === 'CALL_LOG' &&
        text.indexOf('Allo ' + dir) === 0 &&
        Math.abs(m.startTimestamp - start) <= windowMs;
    });
  });
}

/** False if the box was deleted in Streak. Cached for one run. */
var BOX_EXISTS_ = {};
function boxExists_(boxKey) {
  if (boxKey in BOX_EXISTS_) return BOX_EXISTS_[boxKey];
  var ok = true;
  try { streak_('get', '/api/v1/boxes/' + boxKey); }
  catch (e) { if (e.code === 404) ok = false; else throw e; }
  BOX_EXISTS_[boxKey] = ok;
  return ok;
}

function createLeadBox_(call, number, now) {
  var person = (call.contacts && call.contacts[0] && call.contacts[0].name) || '';
  var when = Utilities.formatDate(new Date(call.date), CONFIG.TIME_ZONE, 'MMM d, h:mm a');
  var name = 'Phone lead – ' + (person || formatNumber_(number)) + ' – ' + when;

  if (CONFIG.DRY_RUN) { Logger.log('DRY RUN: would create box "' + name + '"'); return 'dry-run'; }

  var box = streak_('post', '/api/v2/pipelines/' + CONFIG.PIPELINE_KEY + '/boxes',
    { name: name, stageKey: CONFIG.STAGE_KEY });
  var boxKey = box && (box.boxKey || box.key);
  if (!boxKey) throw new Error('Streak did not return a box key');

  setField_(boxKey, CONFIG.FIELD_LEAD_SOURCE, CONFIG.LEAD_SOURCE_PHONE_CALL);
  setField_(boxKey, CONFIG.FIELD_INQUIRY_DATE, new Date(call.date).getTime());
  setField_(boxKey, CONFIG.FIELD_CALLER_PHONE, formatNumber_(number));
  if (call.summary) setField_(boxKey, CONFIG.FIELD_LEAD_SUMMARY, stripMarkdown_(call.summary).slice(0, 500));

  var parts = person.split(' ');
  var contact = streak_('post', '/api/v2/teams/' + CONFIG.TEAM_KEY + '/contacts', {
    givenName: parts[0] || 'Caller',
    familyName: parts.slice(1).join(' ') || formatNumber_(number),
    phoneNumbers: [number]
  });
  if (contact && contact.key) streak_('post', '/api/v1/boxes/' + boxKey, { contacts: [{ key: contact.key }] });

  streak_('post', '/api/v2/boxes/' + boxKey + '/tasks', {
    text: CONFIG.TASK_TEXT,
    dueDate: dueTime_(now + CONFIG.TASK_DUE_MINUTES * 60000)
  });
  return boxKey;
}

/** Next moment inside business hours (Mon–Fri, 9:00–16:59 Eastern), in 15-minute steps. */
function dueTime_(t) {
  t = Math.ceil(t / 900000) * 900000;
  for (var i = 0; i < 4 * 24 * 4; i++) {
    var parts = Utilities.formatDate(new Date(t), CONFIG.TIME_ZONE, 'u H').split(' ');
    var day = Number(parts[0]), hour = Number(parts[1]);
    if (day >= 1 && day <= 5 && hour >= 9 && hour < 17) return t;
    t += 900000;
  }
  return t;
}

function setField_(boxKey, fieldKey, value) {
  streak_('post', '/api/v1/boxes/' + boxKey + '/fields/' + fieldKey, { value: value });
}

/** Writes a call note in the same layout Allo's own integration uses. */
function writeCallNote_(boxKey, call, start) {
  var labels = { ANSWERED: 'Answered', TRANSFERRED_EXTERNAL: 'Forwarded to cell', VOICEMAIL: 'Voicemail',
    CLOSED: 'No answer', RECEIVED: 'Missed', FAILED: 'Failed', TRANSFERRED_AI: 'AI receptionist' };
  var dir = call.direction === 'INBOUND' ? 'Inbound' : 'Outbound';
  var html = '<h3>Allo ' + dir + ' Call - ' + (labels[call.result] || call.result) + '</h3>';
  if (call.user && call.user.name) html += '<h4>Made By:</h4><p>' + escapeHtml_(call.user.name) + '</p>';
  if (call.summary) html += '<h4>Summary:</h4>' + markdownToHtml_(call.summary);
  if (call.recording_url) html += '<h4>Recording:</h4><p>' + escapeHtml_(call.recording_url) + '</p>';
  html += '<p><em>Added by the Allo-to-Streak sync (Allo did not log this call itself).</em></p>';

  if (CONFIG.DRY_RUN) { Logger.log('DRY RUN: would add call note to box ' + boxKey); return; }
  var seconds = call.recording_duration || call.duration || 0;
  streak_('post', '/api/v2/boxes/' + boxKey + '/meetings', {
    meetingType: 'CALL_LOG',
    startTimestamp: start,
    duration: seconds * 1000,
    notes: html
  });
}

// ---------------------------------------------------------------------------
// Review sheet (outbound calls to people with no box)
// ---------------------------------------------------------------------------

function addReviewRow_(call) {
  var row = [
    Utilities.formatDate(new Date(call.date), CONFIG.TIME_ZONE, 'yyyy-MM-dd HH:mm'),
    call.direction, call.result,
    (call.contacts && call.contacts[0] && call.contacts[0].name) || '',
    formatNumber_(call.contact_number),
    call.recording_duration || 0
  ];
  if (CONFIG.DRY_RUN) { Logger.log('DRY RUN: would list on review sheet: ' + row.join(' | ')); return; }
  reviewSheet_().appendRow(row);
}

function reviewSheet_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('REVIEW_SHEET_ID');
  var ss = null;
  if (id) { try { ss = SpreadsheetApp.openById(id); } catch (e) { ss = null; } }
  if (!ss) {
    ss = SpreadsheetApp.create(CONFIG.REVIEW_SHEET_NAME);
    ss.getSheets()[0].appendRow(['Call time (ET)', 'Direction', 'Result', 'Allo name', 'Number', 'Talk time (s)']);
    props.setProperty('REVIEW_SHEET_ID', ss.getId());
  }
  return ss.getSheets()[0];
}

// ---------------------------------------------------------------------------
// State (which calls are finished), kept in Script Properties
// ---------------------------------------------------------------------------

function loadState_() {
  var raw = PropertiesService.getScriptProperties().getProperty('SYNC_STATE');
  var s = raw ? JSON.parse(raw) : {};
  return { calls: s.calls || {}, numbers: s.numbers || {} };
}

function saveState_(state) {
  if (CONFIG.DRY_RUN) return;
  PropertiesService.getScriptProperties().setProperty('SYNC_STATE', JSON.stringify(state));
}

function markDone_(state, id, how, now) {
  state.calls[id] = { done: true, how: how, t: now };
}

function pruneState_(state, now) {
  var keepMs = (CONFIG.LOOKBACK_HOURS + 24) * 3600000;
  Object.keys(state.calls).forEach(function (k) { if (now - state.calls[k].t > keepMs) delete state.calls[k]; });
  Object.keys(state.numbers).forEach(function (k) { if (now - state.numbers[k].t > 7 * 86400000) delete state.numbers[k]; });
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function fetchJson_(url, opts) {
  opts.muteHttpExceptions = true;
  for (var attempt = 0; attempt < 3; attempt++) {
    var resp = UrlFetchApp.fetch(url, opts);
    var code = resp.getResponseCode();
    if (code >= 200 && code < 300) {
      var text = resp.getContentText();
      return text ? JSON.parse(text) : {};
    }
    if (code < 500 && code !== 429) {
      var err = new Error(opts.method.toUpperCase() + ' ' + url.split('?')[0] + ' failed: ' + code + ' ' + resp.getContentText().slice(0, 200));
      err.code = code;
      throw err;
    }
    Utilities.sleep(2000 * (attempt + 1));
  }
  throw new Error(opts.method.toUpperCase() + ' ' + url.split('?')[0] + ' kept failing');
}

function secret_(name) {
  var v = PropertiesService.getScriptProperties().getProperty(name);
  if (!v) throw new Error('Missing Script Property ' + name + ' (see README.md, setup step 3).');
  return v;
}

function digits_(s) { return String(s || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, ''); }
function sameNumber_(a, b) { return digits_(a) !== '' && digits_(a) === digits_(b); }

function formatNumber_(e164) {
  var d = digits_(e164);
  return d.length === 10 ? '(' + d.slice(0, 3) + ') ' + d.slice(3, 6) + '-' + d.slice(6) : String(e164);
}

function stripTags_(s) { return String(s || '').replace(/<[^>]+>/g, '').trim(); }

function escapeHtml_(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function inlineMd_(s) {
  return escapeHtml_(s)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, '$1<em>$2</em>');
}

function markdownToHtml_(md) {
  var out = [], inList = false;
  String(md).split(/\r?\n/).forEach(function (line) {
    var l = line.replace(/\s+$/, '');
    var li = l.match(/^\s*[-*]\s+(.*)/);
    if (li) {
      if (!inList) { out.push('<ul>'); inList = true; }
      out.push('<li>' + inlineMd_(li[1]) + '</li>');
      return;
    }
    if (inList) { out.push('</ul>'); inList = false; }
    var h = l.match(/^(#{1,6})\s+(.*)/);
    if (h) {
      var n = Math.min(h[1].length + 1, 4);
      out.push('<h' + n + '>' + inlineMd_(h[2]) + '</h' + n + '>');
    } else if (l.trim()) {
      out.push('<p>' + inlineMd_(l.trim()) + '</p>');
    }
  });
  if (inList) out.push('</ul>');
  return out.join('');
}

function stripMarkdown_(md) {
  return String(md).replace(/^#+\s*/gm, '').replace(/\*\*/g, '').replace(/^\s*[-*]\s+/gm, '• ').replace(/\n{2,}/g, '\n').trim();
}

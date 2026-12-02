// GPM Lead Responder — the auto-reply itself
//
// processNewGuestCards() runs every 5 minutes (installResponder() in
// Responder.gs sets that up). For each new AppFolio guest-card email in this
// mailbox it finds the property row and the live listings, then acts on the
// row's Status:
//   Off   → ignored completely: nothing sent, nothing logged
//   Draft → nothing sent (logged only)
//   Test  → the email the prospect WOULD get goes to the PM instead
//   Live  → the email goes to the prospect, with Reply-To set to the PM
// Every decision is written to the ResponderLog tab of the profiles sheet.
// Only guest cards received AFTER installResponder() was first run are
// answered, so turning it on never replies to old leads.

var RESPONDER_LOG_TAB = 'ResponderLog';
var RESPONDER_LOG_HEADER = ['Logged', 'Received', 'Action', 'Property', 'Status', 'SentTo', 'Prospect', 'ProspectEmail',
  'Outcome', 'Unit', 'UnitsShown', 'Bookable', 'Reason', 'Headline', 'MsgId'];
var RESPONDER_SEARCH = 'from:guestcards@appfolio.com newer_than:2d';
var REPEAT_WINDOW_DAYS = 14;  // one auto-reply per prospect per property in this window
var MAX_ERROR_RETRIES = 3;
var RESPONDER_TIME_BUDGET_MS = 4.5 * 60 * 1000;
var ALERT_EMAIL = 'matt@greenpropertymgt.com'; // copied on every "no posted unit" alert
var OFFICE_DAYS = [1, 2, 3, 4, 5];             // Mon-Fri (ISO weekday numbers)
var OFFICE_START_HOUR = 9, OFFICE_END_HOUR = 17; // 9:00-17:00 America/Detroit

function installResponder() {
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('RESPONDER_START')) props.setProperty('RESPONDER_START', String(Date.now()));
  var exists = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'processNewGuestCards'; });
  if (!exists) ScriptApp.newTrigger('processNewGuestCards').timeBased().everyMinutes(5).create();
  responderLogSheet_();
  fillBlankDefaults_();
  ensureStatusDropdown_();
  Logger.log('Responder on. Answers guest cards received after ' + new Date(Number(props.getProperty('RESPONDER_START'))) +
    '. Only rows with Status Test or Live send anything.');
}

// Writes code defaults (e.g. ApplicationFee $50) into blank Defaults-tab
// cells so the sheet shows what the emails actually say.
function fillBlankDefaults_() {
  var ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('PROFILES_SHEET_ID'));
  var sheet = ss.getSheetByName(DEFAULTS_TAB);
  var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 2).getValues();
  DEFAULTS.forEach(function (d) {
    if (!d[1]) return;
    rows.forEach(function (r, i) {
      if (r[0] === d[0] && String(r[1]).trim() === '') sheet.getRange(i + 2, 2).setValue(d[1]);
    });
  });
}

function uninstallResponder() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'processNewGuestCards') ScriptApp.deleteTrigger(t);
  });
  Logger.log('Responder off.');
}

function processNewGuestCards() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return; // previous run still going
  try {
    var startedAt = Date.now();
    var since = Number(PropertiesService.getScriptProperties().getProperty('RESPONDER_START'));
    if (!since) return;

    var log = responderLogSheet_();
    var history = readResponderHistory_(log);
    var quiet = loadQuietIds_();
    Object.keys(quiet).forEach(function (id) { history.done[id] = true; });
    var profiles = null, listings = null, rows = [];

    var threads = GmailApp.search(RESPONDER_SEARCH, 0, 100);
    var messages = [];
    GmailApp.getMessagesForThreads(threads).forEach(function (msgs) {
      msgs.forEach(function (m) {
        if (m.getDate().getTime() < since) return;
        if (m.getFrom().indexOf('guestcards@appfolio.com') < 0) return;
        if (history.done[m.getId()]) return;
        messages.push(m);
      });
    });
    messages.sort(function (a, b) { return a.getDate() - b.getDate(); });

    for (var i = 0; i < messages.length && Date.now() - startedAt < RESPONDER_TIME_BUDGET_MS; i++) {
      var msg = messages[i];
      try {
        profiles = profiles || loadProfiles_();
        listings = listings || fetchAllListings_();
        var row = handleGuestCard_(msg, profiles, listings, history);
        if (row) rows.push(row); else quiet[msg.getId()] = Date.now();
      } catch (err) {
        rows.push(logRow_(msg, 'ERROR', null, null, {}, '', String(err && err.message || err)));
      }
    }
    saveQuietIds_(quiet);
    if (rows.length) log.getRange(log.getLastRow() + 1, 1, rows.length, RESPONDER_LOG_HEADER.length).setValues(rows);
  } finally {
    lock.releaseLock();
  }
}

function handleGuestCard_(msg, profiles, listings, history) {
  var card = parseGuestCard_(msg.getSubject(), msg.getBody());
  var match = matchCard_(card, listings, profiles.properties);
  var p = match.profile;

  if (match.outcome === 'NO_PROFILE' || match.outcome === 'AMBIGUOUS') {
    var alerted = sendUnmatchedAlert_(card, msg, match);
    return logRow_(msg, alerted ? 'ALERT' : 'SKIP', card, match, {}, alerted ? ALERT_EMAIL : '', match.reason);
  }
  if (p.Status === 'Off') return null; // no log row; remembered in QUIET_IDS so it isn't re-read
  if (p.Status !== 'Test' && p.Status !== 'Live') return logRow_(msg, 'SKIP', card, match, {}, '', 'Row is ' + (p.Status || 'blank'));
  if (!card.email) return logRow_(msg, 'SKIP', card, match, {}, '', 'No prospect email on the guest card');
  if (p.Status === 'Live' && p.Missing) return logRow_(msg, 'BLOCKED', card, match, {}, '', 'Row is Live but missing: ' + p.Missing);

  var key = card.email + '|' + p.Property;
  var answeredRecently = history.recent[key] && Date.now() - history.recent[key] < REPEAT_WINDOW_DAYS * 864e5;

  // Nothing posted for a property they just inquired about means the listing
  // and the lead don't line up — the PM (and Matt) must look. The prospect
  // only gets the holding reply when the office is closed.
  if (match.outcome === 'NO_VACANCY') {
    var afterHours = !isOfficeHours_(msg.getDate());
    sendNoListingAlert_(p, card, msg, afterHours && !answeredRecently);
    if (!afterHours) return logRow_(msg, 'ALERT', card, match, {}, '', 'No posted unit found; PM alerted, prospect left to the PM (office hours)');
    if (answeredRecently) return logRow_(msg, 'ALERT', card, match, {}, '', 'No posted unit found; PM alerted; prospect already answered recently');
  } else if (answeredRecently) {
    return logRow_(msg, 'SKIP', card, match, {}, '', 'Already answered this prospect for this property in the last ' + REPEAT_WINDOW_DAYS + ' days');
  }

  var mail = renderEmail_(p, profiles, firstName_(card.name), match);
  var to, subject;
  if (p.Status === 'Live') {
    to = card.email;
    subject = mail.subject;
  } else {
    to = p.PMEmail || PREVIEW_FALLBACK_EMAIL;
    subject = '[TEST — would go to ' + card.email + '] ' + mail.subject;
  }
  var options = { htmlBody: mail.html, name: SENDER_NAME };
  if (p.PMEmail) options.replyTo = p.PMEmail;
  GmailApp.sendEmail(to, subject, mail.text, options);
  history.recent[key] = Date.now();

  var action = (match.outcome === 'NO_VACANCY' ? 'ALERT+' : '') + (p.Status === 'Live' ? 'SENT' : 'TEST');
  return logRow_(msg, action, card, match, mail, to,
    match.outcome === 'NO_VACANCY' ? 'No posted unit found; PM alerted; after-hours holding reply sent' : match.reason);
}

// Guest cards for Off rows: handled without a log row, so their IDs are kept
// in a Script Property for a few days (longer than the 2-day search window).
function loadQuietIds_() {
  var raw = PropertiesService.getScriptProperties().getProperty('QUIET_IDS');
  var ids = raw ? JSON.parse(raw) : {};
  var cutoff = Date.now() - 4 * 864e5;
  Object.keys(ids).forEach(function (id) { if (ids[id] < cutoff) delete ids[id]; });
  return ids;
}

function saveQuietIds_(ids) {
  PropertiesService.getScriptProperties().setProperty('QUIET_IDS', JSON.stringify(ids));
}

// Adds "Off" to the Status dropdown of an existing sheet.
function ensureStatusDropdown_() {
  var ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('PROFILES_SHEET_ID'));
  var sheet = ss.getSheetByName(PROPERTIES_TAB);
  var header = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  var c = header.indexOf('Status') + 1;
  sheet.getRange(2, c, 99, 1).setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInList(STATUS_VALUES, true).build());
  sheet.getRange(1, c).setNote(PROPERTY_HEADER_NOTES.Status);

  // One time: every row still on Draft becomes Off, so nothing is logged
  // for a property until someone deliberately moves it to Draft/Test/Live.
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('DRAFT_TO_OFF_DONE')) return;
  var range = sheet.getRange(2, c, sheet.getLastRow() - 1, 1);
  range.setValues(range.getValues().map(function (r) { return [r[0] === 'Draft' ? 'Off' : r[0]]; }));
  props.setProperty('DRAFT_TO_OFF_DONE', '1');
}

function isOfficeHours_(date) {
  var day = Number(Utilities.formatDate(date, 'America/Detroit', 'u'));
  var hour = Number(Utilities.formatDate(date, 'America/Detroit', 'H'));
  return OFFICE_DAYS.indexOf(day) >= 0 && hour >= OFFICE_START_HOUR && hour < OFFICE_END_HOUR;
}

// To the PM, cc Matt: the lead could not be matched to a posted unit, so no
// listing links went out. Test rows tag the subject so nobody chases a test.
function sendNoListingAlert_(p, card, msg, prospectGetsHoldingReply) {
  var to = p.PMEmail || ALERT_EMAIL;
  var subject = (p.Status === 'Test' ? '[TEST] ' : '') + 'Lead not auto-answered: ' + p.Property + ' — no posted unit found';
  var lines = [
    'A guest card came in for ' + p.Property + ', but nothing is posted to the website for it right now,',
    'so the auto-responder could not send listing links.',
    '',
    prospectGetsHoldingReply
      ? 'It came in after hours, so the prospect got a short holding reply saying you will follow up.'
      : 'The prospect has NOT been emailed. Please follow up with them directly.',
    '',
    'Prospect: ' + (card.name || '(no name)'),
    'Email: ' + (card.email || '(none)'),
    'Phone: ' + (card.phone || '(none)'),
    'Card: ' + (card.headline || '') + (card.interestedIn ? ' / ' + card.interestedIn : ''),
    'Source: ' + (card.source || ''),
    'Received: ' + Utilities.formatDate(msg.getDate(), 'America/Detroit', 'EEE M/d h:mm a'),
    'Comments: ' + (card.comments || '(none)'),
    '',
    'If the unit should be posted, post it to the website in AppFolio so the next lead gets links automatically.'
  ];
  var options = { name: SENDER_NAME };
  if (to.toLowerCase() !== ALERT_EMAIL) options.cc = ALERT_EMAIL;
  GmailApp.sendEmail(to, subject, lines.join('\n'), options);
}

// Failsafe: a lead that matches no row (or 2+ rows) gets NO reply, so Matt
// hears about it on the next 5-minute run. One email per lead, at most
// UNMATCHED_ALERTS_PER_DAY a day (then one "limit reached" email). Jefferson
// (hilltop) is out of this project on purpose and never alerts.
var UNMATCHED_ALERTS_PER_DAY = 25;
var UNMATCHED_ALERT_SKIP_ACCOUNTS = ['hilltoprealtymanagement'];

function sendUnmatchedAlert_(card, msg, match) {
  var props = PropertiesService.getScriptProperties();
  // Switched on by the property scan once every property has a row, so the
  // alert doesn't fire for the ~100 properties that aren't on the sheet yet.
  if (props.getProperty('UNMATCHED_ALERTS_ON') !== '1') return false;
  if (UNMATCHED_ALERT_SKIP_ACCOUNTS.indexOf(card.account) >= 0) return false;
  var today = Utilities.formatDate(new Date(), 'America/Detroit', 'yyyy-MM-dd');
  var count = JSON.parse(props.getProperty('UNMATCHED_ALERTS') || '{}');
  var n = count[today] || 0;
  if (n > UNMATCHED_ALERTS_PER_DAY) return false;
  props.setProperty('UNMATCHED_ALERTS', JSON.stringify((function (o) { o[today] = n + 1; return o; })({})));
  if (n === UNMATCHED_ALERTS_PER_DAY) {
    GmailApp.sendEmail(ALERT_EMAIL, 'Lead responder: unmatched-lead alerts paused for today',
      UNMATCHED_ALERTS_PER_DAY + ' leads today matched no row. More alerts are paused until tomorrow; every one is still in the ResponderLog tab (Action SKIP).',
      { name: SENDER_NAME });
    return false;
  }
  var ambiguous = match.outcome === 'AMBIGUOUS';
  var lines = [
    ambiguous ? 'This lead matched MORE THAN ONE property row, so nobody was emailed:' :
      'This lead matched NO MatchPhrase in the Lead Response Profiles sheet, so nobody was emailed:',
    '',
    'Card: ' + (card.headline || '(no headline)') + (card.interestedIn ? ' / Interested in: ' + card.interestedIn : ''),
    'Subject: ' + (card.subject || ''),
    'AppFolio account: ' + (card.account || '(unknown)'),
    'Why: ' + match.reason,
    '',
    'Prospect: ' + (card.name || '(no name)') + ' · ' + (card.email || 'no email') + ' · ' + (card.phone || 'no phone'),
    'Received: ' + Utilities.formatDate(msg.getDate(), 'America/Detroit', 'EEE M/d h:mm a'),
    '',
    ambiguous ? 'Fix: make the rows\' MatchPhrases not overlap.' :
      'Fix: add the property (or the phrase the card uses) to its row\'s MatchPhrases. A property we never auto-answer can get a row with Status Off, which silences this alert.',
    'The prospect has NOT been answered. Forward to the PM if it needs a person.'
  ];
  GmailApp.sendEmail(ALERT_EMAIL, (ambiguous ? 'Lead matched 2+ rows: ' : 'Lead matched no property: ') + (card.headline || card.subject),
    lines.join('\n'), { name: SENDER_NAME });
  return true;
}

function logRow_(msg, action, card, match, mail, sentTo, reason) {
  card = card || {};
  match = match || {};
  return [new Date(), msg.getDate(), action, match.profile ? match.profile.Property : '', match.profile ? match.profile.Status : '',
    sentTo || '', card.name || '', card.email || '', match.outcome || '', match.unit ? match.unit.address : '',
    mail.unitsShown === undefined ? '' : mail.unitsShown, mail.bookable === undefined ? '' : mail.bookable,
    reason || '', card.headline || '', msg.getId()];
}

// done: message IDs already handled (an ERROR counts once it has failed
// MAX_ERROR_RETRIES times). recent: last SENT/TEST time per prospect|property.
function readResponderHistory_(log) {
  var done = {}, errors = {}, recent = {};
  var n = log.getLastRow() - 1;
  if (n > 0) {
    var take = Math.min(n, 5000);
    var col = function (name) { return RESPONDER_LOG_HEADER.indexOf(name); };
    log.getRange(log.getLastRow() - take + 1, 1, take, RESPONDER_LOG_HEADER.length).getValues().forEach(function (r) {
      var id = r[col('MsgId')], action = String(r[col('Action')]).replace(/^REDO /, '');
      if (action === 'ERROR') {
        errors[id] = (errors[id] || 0) + 1;
        if (errors[id] >= MAX_ERROR_RETRIES) done[id] = true;
      } else {
        done[id] = true;
      }
      if (action === 'SENT' || action === 'TEST') {
        var key = String(r[col('ProspectEmail')]).toLowerCase() + '|' + r[col('Property')];
        recent[key] = Math.max(recent[key] || 0, new Date(r[col('Logged')]).getTime());
      }
    });
  }
  return { done: done, recent: recent };
}

function responderLogSheet_() {
  var ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('PROFILES_SHEET_ID'));
  var sheet = ss.getSheetByName(RESPONDER_LOG_TAB);
  if (!sheet) {
    sheet = ss.insertSheet(RESPONDER_LOG_TAB);
    sheet.getRange(1, 1, 1, RESPONDER_LOG_HEADER.length).setValues([RESPONDER_LOG_HEADER]).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

// "chandler unknown" → "Chandler"; anything odd → "there".
function firstName_(name) {
  var first = String(name || '').trim().split(/\s+/)[0] || '';
  if (!/^[A-Za-z][A-Za-z'-]{1,}$/.test(first) || /^unknown$/i.test(first)) return 'there';
  // Keep "JoNisa" as typed; only fix all-lowercase or ALL-CAPS names.
  if (first === first.toLowerCase() || first === first.toUpperCase()) first = first.charAt(0).toUpperCase() + first.slice(1).toLowerCase();
  return first;
}

// Re-answer leads that got a false "no posted unit" alert (2026-12-02: Oak
// Valley units are posted at 2839, the row only knew 2935). Looks at
// ResponderLog rows from the last 36 hours with Outcome NO_VACANCY and no reply
// sent, re-matches each card against today's sheet + listings, and replies the
// normal way when it now finds units. One reply per prospect (the 14-day rule).
//   previewMissedLeads()  → logs who WOULD get a reply. Sends nothing.
//   sendMissedLeads()     → sends them and adds normal ResponderLog rows.
function previewMissedLeads() { return redoMissedLeads_(false); }
function sendMissedLeads() { return redoMissedLeads_(true); }

function redoMissedLeads_(send) {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var log = responderLogSheet_();
    var history = readResponderHistory_(log);
    var col = function (name) { return RESPONDER_LOG_HEADER.indexOf(name); };
    var n = log.getLastRow() - 1;
    var rows = n > 0 ? log.getRange(2, 1, n, RESPONDER_LOG_HEADER.length).getValues() : [];
    var cutoff = Date.now() - 36 * 3600e3;
    var redone = {};
    rows.forEach(function (r) { if (/^REDO/.test(r[col('Action')])) redone[r[col('MsgId')]] = true; });
    var profiles = loadProfiles_(), listings = fetchAllListings_();
    var out = [], newRows = [], seen = {};
    rows.forEach(function (r) {
      var id = r[col('MsgId')];
      if (r[col('Outcome')] !== 'NO_VACANCY' || r[col('Action')] !== 'ALERT') return;
      if (new Date(r[col('Logged')]).getTime() < cutoff || redone[id] || seen[id]) return;
      seen[id] = true;
      var msg = GmailApp.getMessageById(id);
      var card = parseGuestCard_(msg.getSubject(), msg.getBody());
      var match = matchCard_(card, listings, profiles.properties);
      var key = card.email + '|' + (match.profile && match.profile.Property);
      var line = card.name + ' <' + card.email + '> ' + (match.profile ? match.profile.Property : '?') + ': ' + match.outcome +
        ' (' + match.building.length + ' units)';
      if (match.outcome !== 'UNIT' && match.outcome !== 'BUILDING') { out.push('STILL NO UNIT  ' + line); return; }
      if (match.profile.Status !== 'Live' && match.profile.Status !== 'Test') { out.push('ROW NOT LIVE   ' + line); return; }
      if (history.recent[key]) { out.push('ALREADY SENT   ' + line); return; }
      if (!send) { history.recent[key] = Date.now(); out.push('WOULD SEND     ' + line); return; }
      var row = handleGuestCard_(msg, profiles, listings, history);
      row[col('Action')] = 'REDO ' + row[col('Action')];
      newRows.push(row);
      out.push(row[col('Action')] + '  ' + line);
    });
    if (newRows.length) log.getRange(log.getLastRow() + 1, 1, newRows.length, RESPONDER_LOG_HEADER.length).setValues(newRows);
    Logger.log((send ? 'SENT:\n' : 'PREVIEW, nothing sent:\n') + (out.join('\n') || 'No missed leads in the last 36 hours.'));
  } finally {
    lock.releaseLock();
  }
}

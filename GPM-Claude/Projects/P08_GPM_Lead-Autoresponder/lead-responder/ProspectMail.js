// GPM Lead Responder — prospects who write to automation@ instead of the PM
//
// Live auto-replies are sent FROM automation@ with Reply-To set to the PM
// (Live requires PMEmail, so Reply-To is always there). Some mail apps ignore
// Reply-To, and some prospects write to the sender address on purpose, so a
// prospect can end up in this inbox where nobody reads it.
//
// checkProspectMail() runs every 10 minutes (installProspectMailCheck()). It
// looks at the last 3 days of mail in this inbox and treats a message as a
// prospect's when EITHER
//   • the sender's address is a ProspectEmail in ResponderLog (we have had a
//     guest card from them), or
//   • its subject is a reply ("Re: ...") that names a property row.
// Each one is sent to that property's PM with Reply-To = the prospect, so the
// PM just hits Reply. If the row has no PM email it goes to Matt instead.
// Everything else in this inbox (other automations' mail) is left alone.
// Every forward is logged on the ProspectMail tab; a message is handled once.

var PROSPECT_MAIL_TAB = 'ProspectMail';
var PROSPECT_MAIL_HEADER = ['Logged', 'Received', 'From', 'Subject', 'Property', 'SentTo', 'How matched', 'MsgId'];
var PROSPECT_MAIL_SEARCH = 'newer_than:3d -in:sent -in:trash -in:spam -in:chats';
var PROSPECT_MAIL_SKIP_SENDERS = /(@greenpropertymgt\.com|guestcards@appfolio\.com|mailer-daemon|postmaster|no-?reply|notifications?@)/i;

function installProspectMailCheck() {
  var exists = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'checkProspectMail'; });
  if (!exists) ScriptApp.newTrigger('checkProspectMail').timeBased().everyMinutes(10).create();
  prospectMailSheet_();
  checkProspectMail();
  Logger.log('Prospect mail check on (every 10 min). Forwards are logged on the ' + PROSPECT_MAIL_TAB + ' tab.');
}

function uninstallProspectMailCheck() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'checkProspectMail') ScriptApp.deleteTrigger(t);
  });
  Logger.log('Prospect mail check off.');
}

function checkProspectMail() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return; // the responder (or a previous check) is running; next run picks it up
  try {
    var sheet = prospectMailSheet_();
    var done = {};
    if (sheet.getLastRow() > 1) {
      sheet.getRange(2, PROSPECT_MAIL_HEADER.length, sheet.getLastRow() - 1, 1).getValues()
        .forEach(function (r) { done[r[0]] = true; });
    }

    var candidates = [];
    GmailApp.getMessagesForThreads(GmailApp.search(PROSPECT_MAIL_SEARCH, 0, 100)).forEach(function (msgs) {
      msgs.forEach(function (m) {
        if (done[m.getId()]) return;
        var from = senderAddress_(m.getFrom());
        if (!from || PROSPECT_MAIL_SKIP_SENDERS.test(from)) return;
        candidates.push({ msg: m, from: from });
      });
    });
    if (!candidates.length) return;

    var profiles = loadProfiles_();
    var byProperty = {};
    profiles.properties.forEach(function (p) { byProperty[p.Property] = p; });
    var known = knownProspects_();

    var rows = [];
    candidates.forEach(function (c) {
      var property = known[c.from], how = 'Sender is a prospect in ResponderLog';
      if (!property) {
        property = propertyFromReplySubject_(c.msg.getSubject(), profiles.properties);
        how = 'Reply subject names the property';
      }
      if (!property) return; // not a prospect: other automations' mail, leave it alone
      var p = byProperty[property] || {};
      var to = p.PMEmail || ALERT_EMAIL;
      sendProspectMailToPm_(c.msg, c.from, property, to, !p.PMEmail);
      c.msg.markRead();
      rows.push([new Date(), c.msg.getDate(), c.from, c.msg.getSubject(), property, to, how, c.msg.getId()]);
    });
    if (rows.length) sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, PROSPECT_MAIL_HEADER.length).setValues(rows);
  } finally {
    lock.releaseLock();
  }
}

function sendProspectMailToPm_(msg, from, property, to, noPm) {
  var when = Utilities.formatDate(msg.getDate(), 'America/Detroit', 'EEE M/d h:mm a');
  var note = (noPm ? 'NO PM EMAIL on the "' + property + '" row, so this came to Matt. ' : '') +
    'A prospect for ' + property + ' emailed the automation inbox instead of the PM. ' +
    'Nobody has answered it. Hit Reply to answer them directly (Reply-To is the prospect).';
  var html = '<div style="font-family:Arial,sans-serif;font-size:14px;background:#fff3cd;border:1px solid #e0c36b;padding:10px;margin-bottom:12px">' +
    escapeHtml_(note) + '</div>' +
    '<div style="font-family:Arial,sans-serif;font-size:13px;color:#555">From: ' + escapeHtml_(msg.getFrom()) +
    '<br>Sent: ' + escapeHtml_(when) + '<br>Subject: ' + escapeHtml_(msg.getSubject()) + '</div><hr>' +
    (msg.getBody() || escapeHtml_(msg.getPlainBody()));
  var text = note + '\n\nFrom: ' + msg.getFrom() + '\nSent: ' + when + '\nSubject: ' + msg.getSubject() +
    '\n\n' + msg.getPlainBody();
  GmailApp.sendEmail(to, 'Prospect email for ' + property + ': ' + (msg.getSubject() || '(no subject)'), text, {
    htmlBody: html, replyTo: from, name: SENDER_NAME, attachments: msg.getAttachments()
  });
}

// prospect email (lowercase) → Property of their most recent ResponderLog row.
function knownProspects_() {
  var log = responderLogSheet_();
  var out = {}, n = log.getLastRow() - 1;
  if (n <= 0) return out;
  var take = Math.min(n, 5000);
  var iEmail = RESPONDER_LOG_HEADER.indexOf('ProspectEmail'), iProp = RESPONDER_LOG_HEADER.indexOf('Property');
  log.getRange(log.getLastRow() - take + 1, 1, take, RESPONDER_LOG_HEADER.length).getValues().forEach(function (r) {
    var email = String(r[iEmail] || '').trim().toLowerCase();
    if (email && r[iProp]) out[email] = r[iProp]; // later rows overwrite: most recent property wins
  });
  return out;
}

// "Re: ... 33 Lafayette ..." → "33 Lafayette" (longest property name found).
function propertyFromReplySubject_(subject, properties) {
  var s = String(subject || '').toLowerCase();
  if (!/^\s*re\s*:/.test(s)) return '';
  var best = '';
  properties.forEach(function (p) {
    var name = String(p.Property || '').toLowerCase();
    if (name.length > 3 && s.indexOf(name) >= 0 && name.length > best.length) best = p.Property;
  });
  return best;
}

function senderAddress_(from) {
  var m = String(from || '').match(/<([^>]+)>/);
  return (m ? m[1] : String(from || '')).trim().toLowerCase();
}

function prospectMailSheet_() {
  var ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('PROFILES_SHEET_ID'));
  var sheet = ss.getSheetByName(PROSPECT_MAIL_TAB);
  if (!sheet) {
    sheet = ss.insertSheet(PROSPECT_MAIL_TAB);
    sheet.getRange(1, 1, 1, PROSPECT_MAIL_HEADER.length).setValues([PROSPECT_MAIL_HEADER]).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

// One-time look back (read only, nothing forwarded): emails Matt every
// prospect message in this inbox from the last BACKLOG_DAYS days, so anything
// older than the 3-day live window can be handed to the PM by hand.
var PROSPECT_MAIL_BACKLOG_DAYS = 60;

function prospectMailLast7Days() {
  prospectMailBacklogReport(7);
}

function prospectMailBacklogReport(days) {
  if (typeof days !== 'number') days = PROSPECT_MAIL_BACKLOG_DAYS; // the editor's Run passes an event object
  var profiles = loadProfiles_();
  var known = knownProspects_();
  var found = [];
  var q = 'newer_than:' + days + 'd -in:sent -in:trash -in:spam -in:chats';
  for (var start = 0; start < 1000; start += 100) {
    var threads = GmailApp.search(q, start, 100);
    GmailApp.getMessagesForThreads(threads).forEach(function (msgs) {
      msgs.forEach(function (m) {
        var from = senderAddress_(m.getFrom());
        if (!from || PROSPECT_MAIL_SKIP_SENDERS.test(from)) return;
        var property = known[from] || propertyFromReplySubject_(m.getSubject(), profiles.properties);
        if (property) found.push(Utilities.formatDate(m.getDate(), 'America/Detroit', 'M/d h:mm a') + ' | ' + property +
          ' | ' + m.getFrom() + ' | ' + m.getSubject());
      });
    });
    if (threads.length < 100) break;
  }
  var body = found.length
    ? found.length + ' prospect email(s) reached the automation inbox in the last ' + days + ' days:\n\n' + found.join('\n')
    : 'No prospect emails reached the automation inbox in the last ' + days + ' days.';
  GmailApp.sendEmail(ALERT_EMAIL, 'Lead responder: prospect emails in the automation inbox (' + found.length + ')', body, { name: SENDER_NAME });
  Logger.log(body);
}

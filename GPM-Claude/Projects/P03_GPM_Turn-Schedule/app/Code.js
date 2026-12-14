/**
 * P03 GPM Turns: Spencer's scheduling assistant (MVP, 2026-11-06).
 *
 * Flow: PMI Scope form -> recommended schedule -> Spencer books vendors by hand, checks steps
 * off -> Tech Prep + Move-out forms -> rent ready. No automated vendor contact in the MVP.
 *
 * Data: Supabase (Executive Dash / warehouse project), tables p03_turns + p03_turn_settings
 * (db/001_turn_app.sql). Property + unit dropdowns come from dim_property / dim_unit.
 *
 * Script Properties (Matt sets these once):
 *   SUPABASE_URL          - same project as the warehouse pipeline
 *   SUPABASE_SERVICE_KEY  - service_role key (server side only, never sent to the browser)
 *   EMAIL_TEST_TO         - optional; when set, every app email goes ONLY to this address
 *   cal_<turnId>          - written by the app (calendar event ids per turn); don't edit by hand
 *   mail_<turnId>[_test]  - written by the app (the turn's Gmail thread, see sendTurnMail_); don't edit by hand
 */

var TZ = 'America/Detroit';
var TURN_COLS = ['property_id', 'unit_id', 'property_label', 'unit_label', 'af_wo_number', 'move_out_date',
  'move_in_date', 'rent_ready_date', 'stage', 'scope', 'tech_prep', 'move_out_check', 'steps', 'archived'];

function doGet(e) {
  // Tech calendar (Matt 2026-11-18): its own read-only page at <url>?view=tech, same turn data.
  if (e && e.parameter && e.parameter.view === 'tech') {
    return HtmlService.createTemplateFromFile('Tech').evaluate()
      .setTitle('GPM Tech Calendar')
      .addMetaTag('viewport', 'width=device-width, initial-scale=1')
      .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
  }
  return HtmlService.createTemplateFromFile('Index').evaluate()
    .setTitle('GPM Turns')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}

function include(name) { return HtmlService.createHtmlOutputFromFile(name).getContent(); }

// ---------- Supabase ----------

function sbRequest_(method, path, body, prefer) {
  var props = PropertiesService.getScriptProperties();
  var url = props.getProperty('SUPABASE_URL'), key = props.getProperty('SUPABASE_SERVICE_KEY');
  if (!url || !key) throw new Error('Setup needed: SUPABASE_URL and SUPABASE_SERVICE_KEY Script Properties are not set.');
  var opts = {
    url: url.replace(/\/$/, '') + '/rest/v1/' + path, method: method, muteHttpExceptions: true,
    headers: { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', Prefer: prefer || 'return=representation' }
  };
  if (body !== undefined) opts.payload = JSON.stringify(body);
  return opts;
}

/** A READ that hits a brief outage (no connection, 429, 5xx) is tried once more. Writes are never repeated. */
function sb_(method, path, body, prefer) {
  var opts = sbRequest_(method, path, body, prefer), resp;
  try { resp = UrlFetchApp.fetch(opts.url, opts); } catch (e) { if (method !== 'get') throw e; }
  if (method === 'get' && (!resp || resp.getResponseCode() === 429 || resp.getResponseCode() >= 500)) {
    Utilities.sleep(500);
    resp = UrlFetchApp.fetch(opts.url, opts);
  }
  return sbParse_(resp);
}

/** Several reads at the same time; any that fails is re-read on its own by sb_. */
function sbGetAll_(paths) {
  var resps;
  try { resps = UrlFetchApp.fetchAll(paths.map(function (p) { return sbRequest_('get', p); })); } catch (e) { resps = []; }
  return paths.map(function (p, i) {
    return resps[i] && resps[i].getResponseCode() === 200 ? sbParse_(resps[i]) : sb_('get', p);
  });
}

function sbParse_(resp) {
  var code = resp.getResponseCode(), text = resp.getContentText();
  if (code < 200 || code >= 300) throw new Error('Database error ' + code + ': ' + text.slice(0, 300));
  return text ? JSON.parse(text) : null;
}

function userEmail_() {
  try { return Session.getActiveUser().getEmail() || ''; } catch (e) { return ''; }
}

// ---------- API (called from the browser with google.script.run) ----------

function apiBoot() {
  var r = sbGetAll_(['p03_turn_settings?id=eq.config&select=value', 'p03_turns?archived=eq.false&select=*&order=move_out_date.asc.nullslast']);
  var settingsRows = r[0], turns = r[1];
  return { user: userEmail_(), settings: settingsRows.length ? settingsRows[0].value : null, turns: turns };
}

/** laterCalendar = true: the page calls apiSyncCalendar itself right after, so a save doesn't wait for Google Calendar. */
function apiSaveTurn(turn, laterCalendar) {
  var done = function (row) { return laterCalendar === true ? row : withCalendar_(row); };
  var row = {};
  TURN_COLS.forEach(function (c) { if (turn[c] !== undefined) row[c] = turn[c] === '' ? null : turn[c]; });
  row.updated_by = userEmail_();
  row.updated_at = new Date().toISOString();
  if (!turn.id) {
    if (!row.property_label) throw new Error('Pick a property first.');
    row.created_by = row.updated_by;
    return done(sb_('post', 'p03_turns', row)[0]);
  }
  var out = sb_('patch', 'p03_turns?id=eq.' + encodeURIComponent(turn.id), row);
  if (!out.length) throw new Error('Turn not found (it may have been deleted).');
  return done(out[0]);
}

/** Puts one turn's SAVED dates on the calendar. Returns '' or what went wrong. */
function apiSyncCalendar(id) { return syncCalendarSafe_({ id: id }, true); }

/** One turn, fresh from Supabase (the client re-reads it when a tab opens, so edits from another phone show up). */
/** Tech calendar data (read only): open turns trimmed to what a tech needs (techTurn_ in Describe.js). */
function apiTechBoot() {
  var r = sbGetAll_(['p03_turn_settings?id=eq.config&select=value',
    'p03_turns?archived=eq.false&select=id,property_label,unit_label,af_wo_number,move_out_date,' +
    'rent_ready_date,scope,tech_prep,steps&order=move_out_date.asc.nullslast']);
  var settings = r[0].length ? r[0][0].value || {} : {}, turns = r[1];
  return { techProperties: settings.techProperties || null, turns: turns.map(function (t) { return techTurn_(t, settings); }),
    at: new Date().toISOString() };
}

function apiTurn(id) {
  var rows = sb_('get', 'p03_turns?id=eq.' + encodeURIComponent(id || '') + '&select=*');
  return rows.length ? rows[0] : null;
}

function apiArchiveTurn(id, archived) {
  return withCalendar_(sb_('patch', 'p03_turns?id=eq.' + encodeURIComponent(id),
    { archived: archived !== false, updated_by: userEmail_(), updated_at: new Date().toISOString() })[0]);
}

/** Syncs the saved row to Google Calendar; a failure only adds row.calendarError. */
function withCalendar_(row) {
  var err = syncCalendarSafe_(row);
  if (err && row && typeof row === 'object') row.calendarError = err;
  return row;
}

function apiArchivedTurns() {
  return sb_('get', 'p03_turns?archived=eq.true&select=*&order=updated_at.desc&limit=100');
}

function apiSaveSettings(value) {
  CacheService.getScriptCache().remove('settings_v1');
  return sb_('post', 'p03_turn_settings?on_conflict=id',
    [{ id: 'config', value: value, updated_by: userEmail_(), updated_at: new Date().toISOString() }],
    'resolution=merge-duplicates,return=representation')[0].value;
}

/**
 * 2026-11-23 tickler auto-fill + mismatch flags: AppFolio tenant tickler Move-out / Move-in events from the warehouse
 * (fact_tenant_tickler, pulled by the warehouse pipeline; weekly until the daily switch), last 120 days onward.
 * Read only. The app fills EMPTY move-out / move-in fields from it and flags turns whose dates differ (never overwrites).
 */
function apiTickler() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('tickler_v1');
  if (hit) return JSON.parse(hit);
  var since = Utilities.formatDate(new Date(Date.now() - 120 * 86400000), TZ, 'yyyy-MM-dd');
  var rows = sb_('get', 'fact_tenant_tickler?event_type=in.(Move-out,Move-in)&event_date=gte.' + since +
    '&select=property_id,unit_id,unit_label_af,event_type,event_date,last_seen_report_week&order=event_date.asc&limit=5000');
  try { cache.put('tickler_v1', JSON.stringify(rows), 1800); } catch (e) { /* too big for cache: fine */ }
  return rows;
}

/**
 * Property picker list for NEW turns / scope edits. 2026-12-08: archived properties (a row in public.property_archive,
 * set from the Property Directory app; they stay active=true in dim_property) are left out, matched on property_id.
 * Existing turns at an archived property are untouched: they carry their own property_id + property_label.
 * Cache: 'props_v2' for 1 hour so a newly archived property drops out the same day (the Directory app cannot clear
 * this script's cache). If the archive read fails the full list is still returned (the turn app stays usable), the
 * failure is logged with console.error, and that unfiltered list is NOT cached so the next call retries.
 */
var PROPS_CACHE_KEY = 'props_v2', PROPS_CACHE_SECONDS = 3600;
function apiProperties() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get(PROPS_CACHE_KEY);
  if (hit) return JSON.parse(hit);
  var rows = sb_('get', 'dim_property?active=eq.true&select=property_id,canonical_address,af_property_name,af_account,property_type&order=canonical_address.asc');
  var archived;
  try {
    archived = {};
    sb_('get', 'property_archive?select=property_id').forEach(function (r) { archived[r.property_id] = true; });
  } catch (e) {
    console.error('apiProperties: property_archive read FAILED, archived properties are NOT filtered out of the picker ' +
      '(not cached, retried on the next call): ' + (e && e.message || e));
    return rows;
  }
  rows = rows.filter(function (p) { return !archived[p.property_id]; });
  try { cache.put(PROPS_CACHE_KEY, JSON.stringify(rows), PROPS_CACHE_SECONDS); } catch (e) { /* too big for cache: fine */ }
  return rows;
}

function apiUnits(propertyId) {
  if (!/^[0-9a-f-]{36}$/i.test(propertyId || '')) return [];
  return sb_('get', 'dim_unit?active=eq.true&property_id=eq.' + propertyId + '&select=unit_id,unit_label_af&order=unit_label_af.asc');
}

/**
 * Emails the AppFolio WO description built from the saved Tech Prep (text builder: Describe.js).
 * Reads the turn fresh from Supabase, sends one email, stamps tech_prep.email_sent_at.
 */
function apiSendTechPrepEmail(turnId) {
  var rows = sb_('get', 'p03_turns?id=eq.' + encodeURIComponent(turnId || '') + '&select=*');
  if (!rows.length) throw new Error('Turn not found (it may have been deleted).');
  var turn = rows[0];
  if (!turn.tech_prep) throw new Error('This turn has no Tech Prep saved yet, so there is nothing to email.');
  var settingsRows = sb_('get', 'p03_turn_settings?id=eq.config&select=value');
  var mail = buildTechPrepMail(turn, settingsRows.length ? settingsRows[0].value : {}, emailTestTo_());
  var msg = sendTurnMail_(turn, mail, emailTestTo_());
  var sentAt = new Date().toISOString();
  var tp = turn.tech_prep;
  tp.email_sent_at = sentAt;
  sb_('patch', 'p03_turns?id=eq.' + encodeURIComponent(turn.id), { tech_prep: tp });
  return { to: msg.to, cc: msg.cc || '', subject: msg.subject, sentAt: sentAt };
}

/**
 * Emails Jason + Spencer the turn's schedule (text built in the app, same as the old Copy button). Honours EMAIL_TEST_TO.
 * Stamps scope.schedule_emailed_at (Run 2: the client sends it once on the first PMI Scope submit).
 */
function apiEmailSchedule(turnId, text) {
  var rows = sb_('get', 'p03_turns?id=eq.' + encodeURIComponent(turnId || '') + '&select=id,property_label,unit_label,move_out_date,scope');
  if (!rows.length) throw new Error('Turn not found (it may have been deleted).');
  if (!String(text || '').trim()) throw new Error('The schedule is empty.');
  var mail = buildScheduleMail(rows[0], String(text).slice(0, 20000), emailTestTo_());
  var msg = sendTurnMail_(rows[0], mail, emailTestTo_());
  var sentAt = new Date().toISOString();
  var scope = rows[0].scope || {};
  scope.schedule_emailed_at = sentAt;
  sb_('patch', 'p03_turns?id=eq.' + encodeURIComponent(rows[0].id), { scope: scope });
  return { to: msg.to, cc: msg.cc || '', subject: msg.subject, sentAt: sentAt };
}

/**
 * V1 (2026-11-11): the AppFolio WO description for Spencer's "Copy for AppFolio WO" button. Built from the
 * SAVED Tech Prep (same builder as the email), so it is identical to the email's top block. Sends nothing.
 */
function apiWoDescription(turnId) {
  var rows = sb_('get', 'p03_turns?id=eq.' + encodeURIComponent(turnId || '') + '&select=*');
  if (!rows.length) throw new Error('Turn not found (it may have been deleted).');
  var turn = rows[0];
  if (!turn.tech_prep) throw new Error('Tech Prep is not saved yet, so there is no WO description.');
  var settings = cachedSettings_();
  var d = describeTechPrep(turn, CHECK_ROOMS_SERVER, settings);
  return { subject: d.subject, paste: d.paste, wo: turn.af_wo_number || '' };
}

/**
 * Run 2 (2026-11-11): the ONE move-out email (text builder: describeMoveOutMail in Describe.js). To Jason + Spencer,
 * cc Matt (all app emails cc Matt since 2026-11-23). mode 'applied' = after Apply (move_out_check.impact, stamps impact.email_sent_at); 'pending' = submitted
 * without Apply (move_out_check.pending_impact, stamps pending_impact.alert_sent_at). No mode: 'applied' if impact exists.
 */
function apiSendMoveOutEmail(turnId, mode) {
  var rows = sb_('get', 'p03_turns?id=eq.' + encodeURIComponent(turnId || '') + '&select=*');
  if (!rows.length) throw new Error('Turn not found (it may have been deleted).');
  var turn = rows[0];
  var mo = turn.move_out_check || {};
  if (mode !== 'applied' && mode !== 'pending') mode = mo.impact ? 'applied' : 'pending';
  var applied = mode === 'applied', impact = applied ? mo.impact : mo.pending_impact;
  if (!impact) throw new Error(applied ? 'Apply the scope changes to the schedule first, then send.' : 'No scope change preview saved on this turn.');
  var settingsRows = sb_('get', 'p03_turn_settings?id=eq.config&select=value');
  var others = [];
  if ((impact.moved || []).some(function (m) { return m.was_confirmed; })) {
    try {
      others = sb_('get', 'p03_turns?archived=eq.false&select=id,property_label,unit_label,steps,archived');
    } catch (e) {
      console.error('Move-out email: other open turns could not be read: ' + e.message);
      others = { error: e.message || String(e) };
    }
  }
  var mail = buildMoveOutMail(turn, impact, applied, others, settingsRows.length ? settingsRows[0].value : {}, emailTestTo_());
  var msg = sendTurnMail_(turn, mail, emailTestTo_());
  var sentAt = new Date().toISOString();
  if (applied) impact.email_sent_at = sentAt; else impact.alert_sent_at = sentAt;
  sb_('patch', 'p03_turns?id=eq.' + encodeURIComponent(turn.id), { move_out_check: mo });
  return { to: msg.to, cc: msg.cc || '', subject: msg.subject, sentAt: sentAt };
}

/**
 * 2026-11-30: emails the PM Spencer picked (move_out_check.deposit_pm) the final security deposit charges
 * (builder: buildDepositMail in Describe.js). Its own email, NOT the turn thread (the PM is not on that thread).
 * The client sends it once on the first move-out Submit; the Resend button sends it again on purpose.
 * Stamps move_out_check.deposit_email = {sent_at, pm, to}.
 */
function apiSendDepositEmail(turnId) {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000); // the move-out email patches move_out_check too: don't let one stamp wipe the other
  try {
    var rows = sb_('get', 'p03_turns?id=eq.' + encodeURIComponent(turnId || '') + '&select=*');
    if (!rows.length) throw new Error('Turn not found (it may have been deleted).');
    var turn = rows[0];
    if (!turn.move_out_check || !turn.move_out_check.submitted_at) throw new Error('Submit the Move-out check first.');
    var mail = buildDepositMail(turn, emailTestTo_());
    var msg = { to: mail.to.join(','), cc: mail.cc.join(','), subject: mail.subject, text: mail.text, html: mail.html };
    Gmail.Users.Messages.send({ raw: mimeRaw_(msg, '') }, 'me');
    var sentAt = new Date().toISOString(), mo = turn.move_out_check;
    mo.deposit_email = { sent_at: sentAt, pm: mail.pm, to: msg.to };
    sb_('patch', 'p03_turns?id=eq.' + encodeURIComponent(turn.id), { move_out_check: mo });
    return { to: msg.to, cc: msg.cc, subject: msg.subject, sentAt: sentAt, pm: mail.pm };
  } finally {
    lock.releaseLock();
  }
}

/** Old clients: the NOT applied alert is now the merged move-out email in 'pending' mode. */
function apiSendMoveOutAlert(turnId) { return apiSendMoveOutEmail(turnId, 'pending'); }

// ---------- 2026-11-23 one Gmail thread per turn ----------

/**
 * Sends a turn email (mail = build*Mail in Describe.js) into that turn's ONE Gmail thread, via the Gmail advanced
 * service (MailApp can't set threadId / In-Reply-To). Script Property mail_<turnId> (mail_<turnId>_test in test mode)
 * = {threadId, msgId, subject} from the turn's first email; later emails reuse that subject and reply to msgId, so
 * the thread holds for the sender AND the recipients. If the stored thread is gone, a new one is started.
 */
function sendTurnMail_(turn, mail, testTo) {
  var props = PropertiesService.getScriptProperties();
  var key = 'mail_' + turn.id + (testTo ? '_test' : '');
  var lock = LockService.getScriptLock();
  lock.waitLock(30000); // two emails for a new turn at once must not start two threads
  try {
    var th = null;
    try { th = JSON.parse(props.getProperty(key) || 'null'); } catch (e) { th = null; }
    var msg = { to: mail.to.join(','), cc: mail.cc.join(','), subject: (th && th.subject) || mail.subject, text: mail.text, html: mail.html };
    var res = null;
    if (th && th.threadId) {
      try {
        res = Gmail.Users.Messages.send({ raw: mimeRaw_(msg, th.msgId), threadId: th.threadId }, 'me');
      } catch (e) {
        console.error('Turn thread ' + th.threadId + ' unusable, starting a new one: ' + e.message);
        th = null;
      }
    }
    if (!res) {
      res = Gmail.Users.Messages.send({ raw: mimeRaw_(msg, '') }, 'me');
      props.setProperty(key, JSON.stringify({ threadId: res.threadId, msgId: messageIdOf_(res.id), subject: msg.subject }));
    }
    return msg;
  } finally {
    lock.releaseLock();
  }
}

/** The RFC Message-ID Gmail gave a sent message ('' if it can't be read: the thread still holds for the sender). */
function messageIdOf_(id) {
  try {
    var m = Gmail.Users.Messages.get('me', id, { format: 'metadata', metadataHeaders: ['Message-ID'] });
    var h = ((m.payload && m.payload.headers) || []).filter(function (x) { return /^message-id$/i.test(x.name); })[0];
    return h ? h.value : '';
  } catch (e) {
    console.error('Could not read Message-ID of ' + id + ': ' + e.message);
    return '';
  }
}

/** multipart/alternative (plain + html), UTF-8, base64url for Gmail.Users.Messages.send. replyTo = first message's Message-ID. */
function mimeRaw_(m, replyTo) {
  var b64 = function (x) { return Utilities.base64Encode(x, Utilities.Charset.UTF_8); };
  var wrap = function (x) { return b64(x).replace(/.{76}/g, '$&\r\n'); };
  var boundary = 'p03_' + Utilities.getUuid().replace(/-/g, '');
  var L = ['To: ' + m.to];
  if (m.cc) L.push('Cc: ' + m.cc);
  L.push('Subject: =?UTF-8?B?' + b64(m.subject) + '?=', 'MIME-Version: 1.0');
  if (replyTo) L.push('In-Reply-To: ' + replyTo, 'References: ' + replyTo);
  L.push('Content-Type: multipart/alternative; boundary="' + boundary + '"', '',
    '--' + boundary, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', wrap(m.text),
    '--' + boundary, 'Content-Type: text/html; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', wrap(m.html),
    '--' + boundary + '--', '');
  return Utilities.base64EncodeWebSafe(L.join('\r\n'), Utilities.Charset.UTF_8);
}

function emailTestTo_() {
  return cleanTestTo(PropertiesService.getScriptProperties().getProperty('EMAIL_TEST_TO'));
}

// ---------- R4.6 Google Calendar sync (event list: calendarEvents in Describe.js) ----------

function calendar_(settings) {
  var id = (settings && settings.calendarId) || 'primary';
  var cal = id === 'primary' ? CalendarApp.getDefaultCalendar() : CalendarApp.getCalendarById(id);
  if (!cal) throw new Error('Calendar not found: ' + id);
  return cal;
}

function detroitDate_(s) { return Utilities.parseDate(s.length > 10 ? s : s + ' 00:00', TZ, 'yyyy-MM-dd HH:mm'); }

/**
 * Upserts one event per step + rent ready on automation@'s calendar. Mapping stepKey -> {id, h} lives in
 * Script Property cal_<turnId> (not in the turn row, so a client save can't clobber it). Unchanged events
 * (same hash) are skipped unless force. Archived turn = delete all + the key.
 * reread: take the turn from the database once it is this call's turn, so syncs that queued up all write the newest dates.
 */
function syncTurnCalendar_(turn, settings, force, reread) {
  if (!turn || !turn.id) return;
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  if (reread) {
    try { turn = apiTurn(turn.id); } catch (e) { lock.releaseLock(); throw e; }
    if (!turn) { lock.releaseLock(); return; }
  }
  var props = PropertiesService.getScriptProperties(), pk = 'cal_' + turn.id;
  var map = JSON.parse(props.getProperty(pk) || '{}');
  try {
    var cal = calendar_(settings);
    var events = turn.archived ? [] : calendarEvents(turn, ScriptApp.getService().getUrl());
    var want = {};
    events.forEach(function (ev) {
      want[ev.key] = true;
      var h = eventHash(ev), old = map[ev.key];
      if (old && old.h === h && !force) return;
      var e = old ? cal.getEventById(old.id) : null;
      var start = detroitDate_(ev.start), end = detroitDate_(ev.end);
      if (e) {
        e.setTitle(ev.title);
        e.setDescription(ev.description);
        if (ev.allDay) e.setAllDayDates(start, end); else e.setTime(start, end);
      } else {
        e = ev.allDay ? cal.createAllDayEvent(ev.title, start, end, { description: ev.description })
          : cal.createEvent(ev.title, start, end, { description: ev.description });
      }
      map[ev.key] = { id: e.getId(), h: h };
    });
    Object.keys(map).forEach(function (k) {
      if (want[k]) return;
      var e = cal.getEventById(map[k].id);
      if (e) e.deleteEvent();
      delete map[k];
    });
  } finally {
    if (Object.keys(map).length) props.setProperty(pk, JSON.stringify(map)); else props.deleteProperty(pk);
    lock.releaseLock();
  }
}

/** Settings for the calendar sync, cached 5 minutes (apiSaveSettings clears it). */
function cachedSettings_() {
  var cache = CacheService.getScriptCache(), hit = cache.get('settings_v1');
  if (hit) return JSON.parse(hit);
  var s = sb_('get', 'p03_turn_settings?id=eq.config&select=value');
  var value = s.length ? s[0].value : {};
  try { cache.put('settings_v1', JSON.stringify(value), 300); } catch (e) { /* too big for cache: fine */ }
  return value;
}

/** Calendar sync that never fails a save: returns '' or the error message (also logged). */
function syncCalendarSafe_(turn, reread) {
  try {
    syncTurnCalendar_(turn, cachedSettings_(), false, reread);
    return '';
  } catch (e) {
    console.error('Calendar sync failed for turn ' + (turn && turn.id) + ': ' + e.message);
    return e.message || String(e);
  }
}

/** Run once from the editor (Code.js) to backfill: syncs every open turn, clears events of turns no longer open. */
function apiSyncAllCalendar() {
  var s = sb_('get', 'p03_turn_settings?id=eq.config&select=value');
  var settings = s.length ? s[0].value : {};
  var turns = sb_('get', 'p03_turns?archived=eq.false&select=*');
  var open = {}, failed = 0;
  turns.forEach(function (t) {
    open[t.id] = true;
    try { syncTurnCalendar_(t, settings, true); } catch (e) { failed++; console.error('Turn ' + t.id + ': ' + e.message); }
  });
  var keys = PropertiesService.getScriptProperties().getKeys().filter(function (k) { return k.indexOf('cal_') === 0 && !open[k.slice(4)]; });
  keys.forEach(function (k) {
    try { syncTurnCalendar_({ id: k.slice(4), archived: true }, settings, true); } catch (e) { failed++; console.error(k + ': ' + e.message); }
  });
  Logger.log('Calendar sync: %s open turns, %s closed turns cleared, %s failed', turns.length, keys.length, failed);
}

/** Run from the editor (Code.js) after setting Script Properties: confirms the tables exist + are granted. */
function checkSetup() {
  var t = sb_('get', 'p03_turns?select=id&limit=1');
  var s = sb_('get', 'p03_turn_settings?select=id&limit=1');
  var p = sb_('get', 'dim_property?select=property_id&limit=1');
  Logger.log('OK: p03_turns rows=%s, settings rows=%s, dim_property reachable=%s', t.length, s.length, p.length > 0);
  // Touches every scope so running this from the editor forces consent for all of them, and proves them.
  var settingsRows = sb_('get', 'p03_turn_settings?id=eq.config&select=value');
  var cal = calendar_(settingsRows.length ? settingsRows[0].value : {});
  Logger.log('Calendar: OK %s', cal.getName());
  Logger.log('Gmail (turn threads): OK %s', Gmail.Users.getProfile('me').emailAddress);
  Logger.log('EMAIL_TEST_TO: %s', emailTestTo_() || '(off: real recipients)');
}

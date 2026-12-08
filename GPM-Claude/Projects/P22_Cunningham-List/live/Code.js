// ---------- Entry points ----------

// RETIRED 2026-12 (stage 3): the Wednesday proposal is gone. New properties now
// come in through the Property Directory, which P22 reads on every sync. The
// Wednesday trigger may still exist until Matt runs removeWeeklyTrigger();
// until then this does nothing (no email, no Truth write).
function weeklyRun() {
  Logger.log('weeklyRun is retired: new properties come in through the Property Directory. Run removeWeeklyTrigger() once.');
}

// Run once from the editor (Code.js) to delete the Wednesday trigger.
function removeWeeklyTrigger() {
  let n = 0;
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'weeklyRun')
    .forEach(t => { ScriptApp.deleteTrigger(t); n++; });
  Logger.log('Removed ' + n + ' weeklyRun trigger(s).');
}

// Full Thursday flow, but the list goes to REPORT_TO only. Nothing reaches
// Cunningham. The test CSV is still saved to the Drive folder.
function testRun() {
  const sent = exportList(true);
  sendDiscrepancyReport(sent);
}

// ---------- 1. Export ----------

// [address, pm] rows sent to Cunningham. Shared by the email export and the API.
// Built from the Property Directory (Supabase), not the Truth tab: the active,
// non-archived directory properties (same rule as the directory's
// directoryBaseline_), PM = property_assignment.pm, plus each property's extra
// streets (property_street) with the parent's PM. Pass the archive from
// fetchArchive_() to skip a second Supabase read. ANY failed read throws, so a
// sync keeps the last good Cunningham sheet; there is no fallback to Truth.
function buildList_(archive) {
  archive = archive || fetchArchive_();
  const seen = new Set();
  const list = [];
  // No Units=0 skip any more: every active directory property has units in the
  // rent roll (Truth's 0-unit Watson row duplicated 318 College Ave NE, which
  // the addressKey_ dedupe already handles).
  const props = readDirectory_(archive);
  props.forEach(p => {
    const k = addressKey_(p.address);
    if (seen.has(k)) return;
    seen.add(k);
    list.push([normalizeAddress_(p.address) || p.address, p.pm]);   // Address.js
  });
  // Extra street addresses inherit the PM of the property they belong to.
  props.forEach(p => {
    p.streets.forEach(street => {
      const k = addressKey_(street);
      if (seen.has(k) || archive.keys.has(k)) return;
      seen.add(k);
      list.push([street, p.pm]);
    });
  });
  return list;
}

function exportList(testOnly) {
  const list = buildList_();

  const date = Utilities.formatDate(new Date(), 'America/Detroit', 'yyyy-MM-dd');
  const csv = [['Property Address', 'Property Manager']].concat(list)
    .map(row => row.map(csvCell_).join(',')).join('\r\n');
  const blob = Utilities.newBlob(csv, 'text/csv', `GPM Property List ${date}.csv`);
  const file = exportFolder_().createFile(blob);
  PropertiesService.getScriptProperties().setProperty('LAST_SENT_FILE_ID', file.getId());

  const live = !!CONFIG.CUNNINGHAM_EMAIL && !testOnly;
  const body =
    `Hello,\n\nAttached is Green Property Management's current property list ` +
    `(${list.length} properties) with the property manager for each address. ` +
    `This replaces any earlier list.\n\nIf you have any questions, please reach out to ${CONFIG.CONTACT_NAME} ` +
    `at ${CONFIG.CONTACT_EMAIL}.\n\nThank you,\nGreen Property Management`;
  MailApp.sendEmail({
    to: live ? CONFIG.CUNNINGHAM_EMAIL : CONFIG.REPORT_TO,
    cc: live ? CONFIG.REPORT_TO : '',
    subject: (live ? '' : '[DRY RUN - not sent to Cunningham] ') +
             `Green Property Management - Property List ${date}`,
    replyTo: CONFIG.CONTACT_EMAIL,
    body: body,
    attachments: [blob],
  });
  return { list: list, date: date, live: live };
}

// ---------- 2. Discrepancy report ----------

function sendDiscrepancyReport(sent) {
  if (!sent) sent = lastSentList_();
  const sentKeys = new Map(sent.list.map(([addr, pm]) => [addressKey_(addr), { addr, pm }]));

  // Archived in the Property Directory = not managed by us: never "missing".
  const archive = fetchArchive_();
  const dir = readDirectory_(archive);
  const extras = new Set();   // extra streets (property_street) aren't AppFolio properties
  dir.forEach(p => p.streets.forEach(st => extras.add(addressKey_(st))));
  const sb = fetchManagedProperties_(archive);
  const sbKeys = new Map();
  sb.forEach(p => sbKeys.set(addressKey_(p.canonical_address), p));

  const missingFromList = [];   // active in AppFolio/Supabase, not on the list
  sbKeys.forEach((p, k) => {
    if (!sentKeys.has(k)) missingFromList.push(p);
  });
  const notInSupabase = [];     // on the list, not active in AppFolio/Supabase
  // Extra addresses aren't properties in AppFolio, so they'd always show here.
  sentKeys.forEach((v, k) => { if (!sbKeys.has(k) && !extras.has(k)) notInSupabase.push(v); });

  const n = missingFromList.length + notInSupabase.length;
  const li = arr => arr.length ? '<ul>' + arr.join('') + '</ul>' : '<p><i>None.</i></p>';
  const html =
    `<p>Compared the property list ${sent.label || (sent.live ? 'sent to Cunningham' : 'prepared (dry run)')} ` +
    `on ${sent.date} (${sent.list.length} properties) with the ${sb.length} active properties in Supabase ` +
    `(AppFolio rent roll). ${archive.ids.size} properties archived in the Property Directory are ignored.</p>` +
    `<h3>In AppFolio, missing from the list (${missingFromList.length})</h3>` +
    `<p>Check it in the Property Directory: it needs a PM and a distinct address, or archive it there if we don't manage it.</p>` +
    li(missingFromList.map(p => `<li>${esc_(p.af_property_name || p.canonical_address)} ` +
      `(${esc_(p.property_type || '?')}, account ${esc_(p.af_account)})</li>`)) +
    `<h3>On the list, not active in AppFolio (${notInSupabase.length})</h3>` +
    `<p>Probably no longer managed. Archive it in the Property Directory.</p>` +
    li(notInSupabase.map(v => `<li>${esc_(v.addr)} (${esc_(v.pm)})</li>`));

  MailApp.sendEmail({
    to: CONFIG.REPORT_TO,
    subject: `Cunningham list vs AppFolio: ${n ? n + ' discrepanc' + (n === 1 ? 'y' : 'ies') : 'no discrepancies'} (${sent.date})`,
    htmlBody: html,
  });
}

// ---------- Helpers ----------

// House number + first street word, ignoring punctuation and a leading
// direction: "2201 Oakwood Ave NE, Grand Rapids" -> "2201 OAKWOOD",
// "31 E Ash" -> "31 ASH". Sheet and AppFolio spell suffixes differently, so
// the rest of the address is deliberately not compared. A house-number range
// keeps its first number ("5924-5934 Christie" -> "5924 CHRISTIE"); stripping
// the hyphen used to glue it into "59245934" and break the match. "O-680"
// isn't a range, so it still becomes "O680".
function addressKey_(addr) {
  const t = String(addr).toUpperCase().replace(/^(\d+)-\d+\b/, '$1')
    .replace(/[.,#-]/g, '').split(/\s+/).filter(Boolean);
  if (!t.length) return '';
  let i = 1;
  if (['N', 'S', 'E', 'W', 'NE', 'NW', 'SE', 'SW'].includes(t[i])) i++;
  return t[0] + ' ' + (t[i] || '');
}

// GET <SUPABASE_URL>/rest/v1/<path> with the service key. Throws on non-200.
function supabaseGet_(path) {
  const p = PropertiesService.getScriptProperties();
  // Trim stray spaces/quotes picked up when pasting into Script Properties.
  const clean = v => String(v || '').trim().replace(/^["']|["']$/g, '').replace(/\/+$/, '');
  const url = clean(p.getProperty('SUPABASE_URL')), key = clean(p.getProperty('SUPABASE_SERVICE_KEY'));
  if (!url || !key) throw new Error('Set SUPABASE_URL and SUPABASE_SERVICE_KEY in Script Properties');
  const res = UrlFetchApp.fetch(`${url}/rest/v1/${path}`,
    { headers: { apikey: key, Authorization: 'Bearer ' + key }, muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) {
    throw new Error('Supabase ' + path.split('?')[0] + ' ' + res.getResponseCode() + ': ' + res.getContentText());
  }
  return JSON.parse(res.getContentText());
}

// The Property Directory's active, non-archived properties (same rule as the
// directory's directoryBaseline_: dim_property active, not in property_archive),
// as [{ id, address, pm, streets: [extra street addresses] }].
// PM = property_assignment.pm (the directory's PM), falling back to the AppFolio
// pm_name the way the directory page does. Extra streets = property_street.
// Every read throws on failure (property_street missing included).
function readDirectory_(archive) {
  const ids = (archive || fetchArchive_()).ids;
  const props = fetchActiveProperties_();
  const pmById = {};
  supabaseGet_('property_assignment?select=property_id,pm&limit=5000').forEach(r => { pmById[r.property_id] = r.pm; });
  const streetsById = {};
  supabaseGet_('property_street?select=property_id,street&limit=5000').forEach(r => {
    (streetsById[r.property_id] = streetsById[r.property_id] || []).push(String(r.street).trim());
  });
  return props.filter(p => !ids.has(p.property_id)).map(p => ({
    id: p.property_id,
    address: propertyAddress_(p),   // Proposal.js: full "street, city, MI zip"
    pm: String(pmById[p.property_id] || p.pm_name || '').trim(),
    streets: (streetsById[p.property_id] || []).map(st => normalizeAddress_(st) || st),
  }));
}

function fetchActiveProperties_() {
  const rows = supabaseGet_(
    'dim_property?select=property_id,canonical_address,af_property_name,property_type,af_account,pm_name&active=eq.true&limit=5000');
  if (!rows.length) throw new Error('Supabase returned 0 active properties; refusing to report');
  return rows;
}

// Properties archived in the GPM Property Directory (public.property_archive).
// Archived properties stay active in dim_property and keep their Truth row, so
// every reader filters them out itself. A failed read THROWS: it must never
// look like "nothing archived".
// { ids: Set of archived property_id, keys: Set of their addressKey_ }.
// One embedded-resource call (FK property_archive -> dim_property), so the URL
// stays the same length however many are archived (GAS caps URLs at ~2 KB).
// Keys come from canonical_address AND the address in af_property_name
// (propertyAddress_, Proposal.js), to catch either spelling on Truth.
function fetchArchive_() {
  const rows = supabaseGet_(
    'property_archive?select=property_id,dim_property(canonical_address,af_property_name)&limit=5000');
  const ids = new Set(), keys = new Set();
  rows.forEach(r => {
    ids.add(r.property_id);
    const d = r.dim_property;
    if (!d) return;
    if (d.canonical_address) keys.add(addressKey_(d.canonical_address));
    const named = d.af_property_name && propertyAddress_(d);   // falls back to canonical_address
    if (named) keys.add(addressKey_(named));
  });
  keys.delete('');
  return { ids: ids, keys: keys };
}

// Active properties minus the archived ones: what P22 compares the list with.
function fetchManagedProperties_(archive) {
  const ids = (archive || fetchArchive_()).ids;
  return fetchActiveProperties_().filter(p => !ids.has(p.property_id));
}

function lastSentList_() {
  const id = PropertiesService.getScriptProperties().getProperty('LAST_SENT_FILE_ID');
  if (!id) throw new Error('No list exported yet; run exportList first');
  const file = DriveApp.getFileById(id);
  const rows = Utilities.parseCsv(file.getBlob().getDataAsString()).slice(1);
  const date = (file.getName().match(/\d{4}-\d{2}-\d{2}/) || [''])[0];
  return { list: rows, date: date, live: !!CONFIG.CUNNINGHAM_EMAIL };
}

function exportFolder_() {
  const it = DriveApp.getFoldersByName(CONFIG.EXPORT_FOLDER_NAME);
  return it.hasNext() ? it.next() : DriveApp.createFolder(CONFIG.EXPORT_FOLDER_NAME);
}

function csvCell_(v) {
  const s = String(v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function esc_(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

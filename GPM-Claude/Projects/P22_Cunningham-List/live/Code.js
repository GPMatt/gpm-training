// ---------- Entry points ----------

// Run once from the editor: adds 2201 Oakwood (if missing) and installs the
// Thursday trigger. Safe to re-run.
function setup() {
  addOakwoodRow_();
  removeRows_(['1044 Muskegon', '1133 Dogwood']);   // no longer managed (Matt, 2026-10-14)
  installWeeklyTrigger();
}

// Cunningham bills $99 per emailed list (2026-10-15), so the weekly run never
// emails them; they read the live Cunningham sheet / API instead (Sync.js).
// Matt gets a proposed update with a review-and-approve link (Proposal.js).
function weeklyRun() {
  sendProposal_();
}

// Run once from the editor to move the weekly email to Wednesday noon.
function installWeeklyTrigger() {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'weeklyRun')
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('weeklyRun').timeBased()
    .onWeekDay(CONFIG.TRIGGER_DAY).atHour(CONFIG.TRIGGER_HOUR).create();
  Logger.log('Weekly trigger installed.');
}

// Full Thursday flow, but the list goes to REPORT_TO only. Nothing reaches
// Cunningham. The test CSV is still saved to the Drive folder.
function testRun() {
  const sent = exportList(true);
  sendDiscrepancyReport(sent);
}

// ---------- 1. Export ----------

// [address, pm] rows sent to Cunningham. Shared by the email export and the API.
// Truth rows archived in the Property Directory are left off (their row stays
// on Truth), and so are the extra addresses that belong to them. Pass the
// archive from fetchArchive_() to skip a second Supabase read; a failed
// archive read throws, so a sync keeps the last good Cunningham sheet.
function buildList_(archive) {
  const archived = (archive || fetchArchive_()).keys;
  const seen = new Set();
  const list = [];
  readAssignments_().forEach(r => {
    if (!r.address || r.units === 0) return;   // skips the 0-unit Watson corporate row
    const k = addressKey_(r.address);
    if (seen.has(k) || archived.has(k)) return;
    seen.add(k);
    list.push([normalizeAddress_(r.address) || r.address, r.pm]);   // Address.js
  });
  // Extra street addresses inherit the PM of the Truth row they belong to.
  const pmByKey = new Map(list.map(([addr, pm]) => [addressKey_(addr), pm]));
  CONFIG.EXTRA_ADDRESSES.forEach(([addr, parent]) => {
    const k = addressKey_(addr), pk = addressKey_(parent);
    if (seen.has(k) || archived.has(k) || !pmByKey.has(pk)) return;   // archived parent: not in pmByKey
    seen.add(k);
    list.push([addr, pmByKey.get(pk)]);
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
  const extras = new Set(CONFIG.EXTRA_ADDRESSES.map(([addr]) => addressKey_(addr)));

  // Archived in the Property Directory = not managed by us: never "missing".
  const archive = fetchArchive_();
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
    `<p>Add to the Truth tab with a PM, or archive it in the Property Directory if we don't manage it.</p>` +
    li(missingFromList.map(p => `<li>${esc_(p.af_property_name || p.canonical_address)} ` +
      `(${esc_(p.property_type || '?')}, account ${esc_(p.af_account)})</li>`)) +
    `<h3>On the list, not active in AppFolio (${notInSupabase.length})</h3>` +
    `<p>Probably no longer managed. Remove from the Truth tab.</p>` +
    li(notInSupabase.map(v => `<li>${esc_(v.addr)} (${esc_(v.pm)})</li>`));

  MailApp.sendEmail({
    to: CONFIG.REPORT_TO,
    subject: `Cunningham list vs AppFolio: ${n ? n + ' discrepanc' + (n === 1 ? 'y' : 'ies') : 'no discrepancies'} (${sent.date})`,
    htmlBody: html,
  });
}

// ---------- Helpers ----------

function readAssignments_() {
  const values = SpreadsheetApp.getActive().getSheetByName(CONFIG.TAB).getDataRange().getValues();
  const h = values[0].map(String);
  const col = name => {
    const i = h.indexOf(name);
    if (i < 0) throw new Error(`Column "${name}" not found on ${CONFIG.TAB}`);
    return i;
  };
  const cName = col('Property Name'), cAddr = col('Property Address'), cUnits = col('Units'), cPm = col('PM');
  return values.slice(1).map(r => ({
    name: String(r[cName]).trim(),
    address: String(r[cAddr]).trim(),
    units: r[cUnits] === '' ? null : Number(r[cUnits]),
    pm: String(r[cPm]).trim(),
  }));
}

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

function addOakwoodRow_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(CONFIG.TAB);
  const exists = readAssignments_().some(r => addressKey_(r.address) === '2201 OAKWOOD');
  if (exists) { Logger.log('2201 Oakwood already on the sheet.'); return; }
  // Tech left blank on purpose: not assigned yet.
  sh.appendRow(['Oakwood Ave - Joy Smith', '2201 Oakwood Ave NE Grand Rapids, MI 49505',
                1, 'Mike Green', '', 'Single-Family', 'Joy Smith']);
  Logger.log('Added 2201 Oakwood Ave NE.');
}

// Run once from the editor: adds Christie (in AppFolio 11, missing from Truth;
// PM Mike per Matt 2026-10-19). Its other 5 addresses come from EXTRA_ADDRESSES.
function addChristieRow() {
  const sh = SpreadsheetApp.getActive().getSheetByName(CONFIG.TAB);
  const exists = readAssignments_().some(r => addressKey_(r.address) === '5924 CHRISTIE');
  if (exists) { Logger.log('Christie already on the sheet.'); return; }
  // Tech, type and owner left blank: not known yet.
  sh.appendRow(['Christie', '5924 Christie Ave SE, Kentwood, MI 49508', 6, 'Mike Green', '', '', '']);
  syncPublicSheet();
  Logger.log('Added 5924 Christie Ave SE and synced the Cunningham sheet.');
}

// Run once from the editor: removes 36 34th St SE (Jody). The owner sold it,
// the tenant moved out 9/30, and it's been inactive in AppFolio since 10/21
// (Matt, 2026-11-05). Then re-syncs the Cunningham sheet.
function remove34thRow() {
  removeRows_(['36 34th']);
  syncPublicSheet();
  Logger.log('Cunningham sheet synced.');
}

// Run once from the editor: removes the 6 Truth rows that are inactive in
// AppFolio 11 / Supabase (Matt, 2026-11-18). 717 5th's extra address (719 5th)
// drops with it. Then re-syncs the Cunningham sheet.
function removeInactive20261118() {
  removeRows_(['36 34th', '717 5th', '2159 Galewood', '4860 Pinedell', '4877 River', '4890 Pinedell']);
  syncPublicSheet();
  Logger.log('Cunningham sheet synced.');
}

// Run once from the editor: 65 Monroe Center goes from Blake to Laura Porter
// (Matt, 2026-11-18). Then re-syncs the Cunningham sheet.
function assignMonroeToLaura() {
  setPm_('65 Monroe', 'Laura Porter');
  syncPublicSheet();
  Logger.log('Cunningham sheet synced.');
}

// Sets the PM on every Truth row whose address matches the key.
function setPm_(address, pm) {
  const sh = SpreadsheetApp.getActive().getSheetByName(CONFIG.TAB);
  const c = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String).indexOf('PM');
  if (c < 0) throw new Error('Column "PM" not found on ' + CONFIG.TAB);
  const k = addressKey_(address);
  let n = 0;
  readAssignments_().forEach((r, i) => {
    if (addressKey_(r.address) !== k) return;
    sh.getRange(i + 2, c + 1).setValue(pm);
    n++;
    Logger.log(r.address + ': ' + r.pm + ' -> ' + pm);
  });
  if (!n) throw new Error('No Truth row matches ' + address);
}

// Deletes Truth rows whose address matches one of the given keys.
// Bottom-up so earlier row numbers stay valid.
function removeRows_(addresses) {
  const sh = SpreadsheetApp.getActive().getSheetByName(CONFIG.TAB);
  const targets = new Set(addresses.map(addressKey_));
  const rows = readAssignments_();
  for (let i = rows.length - 1; i >= 0; i--) {
    if (targets.has(addressKey_(rows[i].address))) {
      sh.deleteRow(i + 2);
      Logger.log('Removed ' + rows[i].address);
    }
  }
}

function csvCell_(v) {
  const s = String(v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function esc_(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

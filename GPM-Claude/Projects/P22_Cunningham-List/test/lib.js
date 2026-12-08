// Shared GAS sandbox for the P22 node tests. Loads GAS source files into a vm
// with stubbed UrlFetchApp (serves a Supabase snapshot), PropertiesService,
// SpreadsheetApp, MailApp, LockService, ScriptApp. Nothing leaves this process.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const LIVE = path.join(__dirname, '..', 'live');
const FILES = ['Config.js', 'Address.js', 'Code.js', 'Proposal.js', 'Sync.js', 'Api.js'];

// snap = { dim, assignment, archive:[{property_id}], street:[{property_id,street}] | null (= table missing) }
// opts.status = { <table>: httpCode } makes that table fail.
// opts.sources = { file: source text } overrides (used to run the OLD master code).
function makeEnv(snap, opts) {
  opts = opts || {};
  const calls = [], mails = [], writes = [], triggers = [];
  const props = Object.assign({ SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_KEY: 'k', API_KEY: 'a'.repeat(32), PUBLIC_SHEET_ID: 'pub' }, opts.props || {});
  const resp = (code, body) => ({ getResponseCode: () => code, getContentText: () => JSON.stringify(body) });
  const sheetValues = {};   // PUBLIC sheet content, by tab
  const mkSheet = (name) => ({
    clearContents() { writes.push(['clear', name]); sheetValues[name] = []; return this; },
    getRange(a, b, c, d) { const self = this; return { setValues(v) { writes.push(['set', name, a, b, v]); if (name === 'Properties' && a === 2) sheetValues[name] = v; return this; },
      setFontWeight() { return this; }, setValue(v) { writes.push(['value', name, a, v]); return this; }, getValue() { return 'x Last updated 2026-12-08'; } }; },
    setFrozenRows() {}, getDataRange() { return { getValues: () => [['Property Address', 'Property Manager']].concat(sheetValues[name] || opts.sheetRows || []) }; },
  });
  const ctx = {
    console, Logger: { log: () => {} },
    ScriptApp: { WeekDay: { WEDNESDAY: 'WEDNESDAY' },
      getProjectTriggers: () => opts.triggers || [], deleteTrigger: t => triggers.push(['delete', t.getHandlerFunction()]),
      newTrigger: () => { throw new Error('newTrigger must not be called'); } },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = v; }, deleteProperty: k => { delete props[k]; } }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    Utilities: { formatDate: () => '2026-12-08', getUuid: () => 'u' },
    HtmlService: { createHtmlOutput: h => ({ html: h, setTitle() { return this; } }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: s => ({ text: s, setMimeType() { return this; } }) },
    UrlFetchApp: { fetch: url => {
      calls.push(url);
      const q = url.replace('https://x.supabase.co/rest/v1/', '');
      const table = q.split('?')[0];
      if (opts.status && opts.status[table]) return resp(opts.status[table], { message: 'boom' });
      if (table === 'property_archive') {
        return resp(200, snap.archive.map(a => { const d = snap.dim.find(r => r.property_id === a.property_id);
          return { property_id: a.property_id, dim_property: d ? { canonical_address: d.canonical_address, af_property_name: d.af_property_name } : null }; }));
      }
      if (table === 'dim_property') return resp(200, snap.dim);
      if (table === 'property_assignment') return resp(200, snap.assignment);
      if (table === 'property_street') return snap.street ? resp(200, snap.street) : resp(404, { code: 'PGRST205' });
      throw new Error('unexpected fetch ' + url);
    } },
    SpreadsheetApp: { getActive: () => ({ getSheetByName: n => { if (opts.truth && n === 'Truth') return { getDataRange: () => ({ getValues: () => opts.truth }) };
        throw new Error('P22 must not touch ' + n); } }),
      openById: () => ({ getSheetByName: mkSheet }) },
    MailApp: { sendEmail: m => mails.push(m) },
  };
  vm.createContext(ctx);
  const src = FILES.map(f => (opts.sources && opts.sources[f]) || fs.readFileSync(path.join(LIVE, f), 'utf8')).join('\n;\n');
  const names = ['buildList_', 'fetchArchive_', 'fetchManagedProperties_', 'readDirectory_', 'sendDiscrepancyReport', 'syncPublicSheet',
    'doGet', 'weeklyRun', 'removeWeeklyTrigger', 'reviewPage_', 'applyProposal', 'exportList', 'CONFIG'];
  vm.runInContext(src + '\n;this.__t = {};' + names.map(n => `if (typeof ${n} !== 'undefined') this.__t.${n} = ${n};`).join('\n') +
    '\nthis.__t.sheetValues = undefined;', ctx);
  ctx.__t.sheetValues = sheetValues;
  return Object.assign(ctx.__t, { calls, mails, writes, triggers, props });
}

module.exports = { makeEnv, LIVE };

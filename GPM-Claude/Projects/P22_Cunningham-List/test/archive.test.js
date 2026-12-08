// Node harness for the Property Directory archive filter (2026-12-08).
// Loads the live/*.js GAS files into a sandbox with stubbed UrlFetchApp,
// PropertiesService, SpreadsheetApp and MailApp. Nothing leaves this process.
//   node GPM-Claude/Projects/P22_Cunningham-List/test/archive.test.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const LIVE = path.join(__dirname, '..', 'live');
const FILES = ['Config.js', 'Address.js', 'Code.js', 'Proposal.js', 'Sync.js', 'Api.js'];

const ARCH_GRAND = 'a-grand', ARCH_MICH = 'a-mich', ARCH_FULTON = 'a-fulton';

// Truth tab: Property Name, Property Address, Units, PM
function truth(extraRows) {
  return [['Property Name', 'Property Address', 'Units', 'PM']].concat([
    ['Union', '9 Union Ave NE, Grand Rapids, MI 49503', 1, 'Blake Roush'],
    ['Oakwood', '2201 Oakwood Ave NE, Grand Rapids, MI 49505', 1, 'Mike Green'],
    ['Lake Michigan', 'O-680 Lake Michigan Dr NW, Grand Rapids, MI 49534', 4, 'Laura Porter'],
    ['Watson corp', '100 Watson St, Grand Rapids, MI 49503', 0, 'Blake Roush'],
  ], extraRows || []);
}

const DIM = [
  { property_id: 'p-union', canonical_address: '9 Union Ave NE', af_property_name: 'Union', property_type: 'SF', af_account: '11', pm_name: 'Blake Roush' },
  { property_id: 'p-oak', canonical_address: '2201 Oakwood Ave NE', af_property_name: 'Oakwood', property_type: 'SF', af_account: '11', pm_name: 'Mike Green' },
  { property_id: 'p-lm', canonical_address: 'O-680 Lake Michigan Dr NW', af_property_name: 'LM', property_type: 'MF', af_account: '11', pm_name: 'Laura Porter' },
  { property_id: ARCH_GRAND, canonical_address: '1787 Grand Ridge Court', af_property_name: 'Green Miscellaneous', property_type: '', af_account: '11', pm_name: null },
  { property_id: ARCH_MICH, canonical_address: '1050 Michigan St NE', af_property_name: '1050 Michigan', property_type: 'MF', af_account: '11', pm_name: null },
  { property_id: ARCH_FULTON, canonical_address: '1205 Fulton St W', af_property_name: '1205 W Fulton', property_type: 'MF', af_account: '11', pm_name: null },
  { property_id: 'p-new', canonical_address: '77 New St SE', af_property_name: 'New', property_type: 'SF', af_account: '11', pm_name: null },
];

function makeEnv(opts) {
  opts = opts || {};
  const archived = opts.archived || [];
  const calls = [];
  const mails = [];
  const props = { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_KEY: 'k', IGNORED_KEYS: '[]' };
  const resp = (code, body) => ({ getResponseCode: () => code, getContentText: () => JSON.stringify(body) });
  const ctx = {
    console,
    Logger: { log: () => {} },
    ScriptApp: { WeekDay: { WEDNESDAY: 'WEDNESDAY' } },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: k => (k in props ? props[k] : null),
      setProperty: (k, v) => { props[k] = v; },
      deleteProperty: k => { delete props[k]; },
    }) },
    UrlFetchApp: { fetch: (url) => {
      calls.push(url);
      const pathQ = url.replace('https://x.supabase.co/rest/v1/', '');
      if (pathQ.startsWith('property_archive?')) {
        if (opts.archiveStatus && opts.archiveStatus !== 200) return resp(opts.archiveStatus, { message: 'boom' });
        assert.strictEqual(pathQ, 'property_archive?select=property_id,dim_property(canonical_address,af_property_name)&limit=5000');
        const dim = (opts.dim || DIM).concat(opts.archiveOnlyDim || []);
        return resp(200, archived.map(id => {
          const d = dim.find(r => r.property_id === id);
          return { property_id: id,
            dim_property: d ? { canonical_address: d.canonical_address, af_property_name: d.af_property_name } : null };
        }));
      }
      if (pathQ.startsWith('dim_property?select=property_id,canonical_address,af_property_name')) {
        return resp(200, opts.dim || DIM);
      }
      if (pathQ.startsWith('property_rollout?')) return resp(200, []);
      throw new Error('unexpected fetch ' + url);
    } },
    SpreadsheetApp: { getActive: () => ({ getSheetByName: () => ({
      getDataRange: () => ({ getValues: () => opts.truth || truth() }),
    }) }) },
    MailApp: { sendEmail: m => mails.push(m) },
  };
  vm.createContext(ctx);
  const src = FILES.map(f => fs.readFileSync(path.join(LIVE, f), 'utf8')).join('\n;\n');
  // const/function declarations stay script-scoped; expose what the tests need.
  vm.runInContext(src + '\n;this.__t = { buildList_, buildProposal_, sendDiscrepancyReport, fetchArchive_, fetchManagedProperties_, CONFIG };', ctx);
  return Object.assign(ctx.__t, { calls, mails });
}

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('NOT_MANAGED is gone from CONFIG', () => {
  const t = makeEnv();
  assert.strictEqual(t.CONFIG.NOT_MANAGED, undefined);
});

test('archive read failure throws (never "nothing archived")', () => {
  for (const code of [401, 404, 500]) {
    const t = makeEnv({ archiveStatus: code });
    assert.throws(() => t.fetchArchive_(), /property_archive/);
    assert.throws(() => t.buildList_(), /property_archive/);
    assert.throws(() => t.buildProposal_(), /property_archive/);
    assert.throws(() => t.sendDiscrepancyReport({ list: [['9 Union Ave NE, Grand Rapids, MI 49503', 'B']], date: 'd', live: true }), /property_archive/);
    assert.strictEqual(t.mails.length, 0);
  }
});

test('buildList_ output identical with nothing on Truth archived (today)', () => {
  const none = makeEnv({ archived: [] }).buildList_();
  const today = makeEnv({ archived: [ARCH_GRAND, ARCH_MICH, ARCH_FULTON] }).buildList_();
  assert.deepStrictEqual(JSON.parse(JSON.stringify(today)), JSON.parse(JSON.stringify(none)));
  // Includes the 3 O-680 extra addresses inherited from the Truth row.
  assert.strictEqual(none.length, 2 + 1 + 3);
  assert.ok(none.some(r => r[0].startsWith('O-682')));
});

test('buildList_ skips an archived Truth row and its EXTRA_ADDRESSES', () => {
  // Archive the O-680 Lake Michigan property (on Truth, with 3 extras).
  const t = makeEnv({ archived: ['p-lm'] });
  const list = t.buildList_();
  assert.deepStrictEqual(JSON.parse(JSON.stringify(list.map(r => r[0]))), [
    '9 Union Ave NE, Grand Rapids, MI 49503', '2201 Oakwood Ave NE, Grand Rapids, MI 49505']);
});

test('buildList_ skips an archived property that sits on Truth (1050 Michigan)', () => {
  const extra = [['1050 Michigan', '1050 Michigan St NE, Grand Rapids, MI 49503', 6, 'Blake Roush']];
  const kept = makeEnv({ archived: [], truth: truth(extra) }).buildList_();
  assert.ok(kept.some(r => r[0].startsWith('1050 Michigan')));
  const dropped = makeEnv({ archived: [ARCH_MICH], truth: truth(extra) }).buildList_();
  assert.ok(!dropped.some(r => r[0].startsWith('1050 Michigan')));
  assert.strictEqual(dropped.length, kept.length - 1);
});

test('proposal never adds an archived property; non-archived still proposed', () => {
  const t = makeEnv({ archived: [ARCH_GRAND, ARCH_MICH, ARCH_FULTON] });
  const prop = t.buildProposal_();
  const adds = prop.changes.filter(c => c.kind === 'add').map(c => c.key);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(adds)), ['77 NEW']);
  assert.strictEqual(prop.changes.filter(c => c.kind === 'remove').length, 0);
  assert.strictEqual(prop.sbCount, DIM.length - 3);

  // Without the archive the 3 would be proposed (proves the filter is what hides them).
  const none = makeEnv({ archived: [] }).buildProposal_();
  assert.strictEqual(none.changes.filter(c => c.kind === 'add').length, 4);
});

test('proposal: archived property on Truth is not proposed for add or remove', () => {
  const extra = [['1050 Michigan', '1050 Michigan St NE, Grand Rapids, MI 49503', 6, 'Blake Roush']];
  const prop = makeEnv({ archived: [ARCH_MICH], truth: truth(extra) }).buildProposal_();
  assert.ok(!prop.changes.some(c => c.key === '1050 MICHIGAN'));
});

test('proposal fetches the archive once and passes it to buildList_', () => {
  const t = makeEnv({ archived: [ARCH_GRAND] });
  t.buildProposal_();
  assert.strictEqual(t.calls.filter(u => u.includes('property_archive?')).length, 1);
});

test('discrepancy report never flags an archived property as missing', () => {
  const t = makeEnv({ archived: [ARCH_GRAND, ARCH_MICH, ARCH_FULTON] });
  const list = t.buildList_();
  t.sendDiscrepancyReport({ list: list, date: '2026-12-08', live: true });
  assert.strictEqual(t.mails.length, 1);
  const html = t.mails[0].htmlBody;
  assert.ok(html.includes('missing from the list (1)'), html);
  assert.ok(html.includes('New'));
  assert.ok(!/Grand Ridge|Green Miscellaneous|1050 Michigan|Fulton/.test(html));
  assert.ok(html.includes('3 properties archived in the Property Directory are ignored'));
  assert.ok(html.includes('archive it in the Property Directory'));
  assert.ok(!html.includes('NOT_MANAGED'));
  assert.ok(t.mails[0].subject.includes('1 discrepancy'));
});

test('60 archived ids: one fixed-length request, URL under the 2 KB GAS cap', () => {
  const many = [];
  for (let i = 0; i < 60; i++) {
    many.push({ property_id: '00000000-0000-4000-8000-' + String(i).padStart(12, '0'),
      canonical_address: (5000 + i) + ' Archive St SE', af_property_name: 'Arch ' + i, property_type: 'SF', af_account: '11', pm_name: null });
  }
  const t = makeEnv({ archived: many.map(r => r.property_id).concat('p-lm'), archiveOnlyDim: many });
  const a = t.fetchArchive_();
  assert.strictEqual(a.ids.size, 61);
  assert.strictEqual(a.keys.size, 61);
  assert.ok(a.keys.has('5059 ARCHIVE') && a.keys.has('O680 LAKE'));
  const archiveCalls = t.calls.filter(u => u.includes('property_archive') || u.includes('property_id=in.'));
  assert.strictEqual(archiveCalls.length, 1);
  assert.ok(archiveCalls[0].length < 2000, archiveCalls[0].length);
  // And the list still drops the archived Truth row + its extras.
  assert.deepStrictEqual(JSON.parse(JSON.stringify(t.buildList_().map(r => r[0]))), [
    '9 Union Ave NE, Grand Rapids, MI 49503', '2201 Oakwood Ave NE, Grand Rapids, MI 49505']);
});

test('archive keys also come from the address in af_property_name', () => {
  // canonical_address spelled oddly; the AppFolio name carries the Truth spelling.
  const odd = { property_id: 'p-odd', canonical_address: '2201-2203 Oak Wood Ave NE',
    af_property_name: 'Oakwood - 2201 Oakwood Ave NE Grand Rapids, MI 49505' };
  const t = makeEnv({ archived: ['p-odd'], archiveOnlyDim: [odd] });
  const keys = [...t.fetchArchive_().keys].sort();
  assert.deepStrictEqual(keys, ['2201 OAK', '2201 OAKWOOD']);
  assert.ok(!t.buildList_().some(r => r[0].startsWith('2201 Oakwood')));
  // A name with no parsable address falls back to canonical_address only.
  const t2 = makeEnv({ archived: ['x'], archiveOnlyDim: [{ property_id: 'x', canonical_address: '1787 Grand Ridge Court', af_property_name: 'Green Miscellaneous' }] });
  assert.deepStrictEqual([...t2.fetchArchive_().keys], ['1787 GRAND']);
});

let failed = 0;
for (const [name, fn] of tests) {
  try { fn(); console.log('PASS ' + name); }
  catch (e) { failed++; console.log('FAIL ' + name + '\n  ' + (e.stack || e).toString().split('\n').slice(0, 3).join('\n  ')); }
}
console.log(`\n${tests.length - failed}/${tests.length} passed`);
process.exit(failed ? 1 : 0);

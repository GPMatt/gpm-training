// Run: node app-test/properties.test.js  (from the P03 folder)
// apiProperties() (app/Code.js) with UrlFetchApp / CacheService / PropertiesService stubbed. No network.
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const src = fs.readFileSync(path.join(__dirname, '../app/Code.js'), 'utf8');

const PROPS = [
  { property_id: 'aaaaaaaa-0000-0000-0000-000000000001', canonical_address: '1050 Michigan St NE', af_account: '11' },
  { property_id: 'aaaaaaaa-0000-0000-0000-000000000002', canonical_address: '1205 West Fulton St', af_account: '11' },
  { property_id: 'aaaaaaaa-0000-0000-0000-000000000003', canonical_address: '900 Leonard St NW', af_account: '11' }
];

function env(opts) {
  const store = {}, puts = [], fetched = [], errors = [];
  const resp = (code, body) => ({ getResponseCode: () => code, getContentText: () => JSON.stringify(body) });
  const ctx = {
    console: { log() {}, error: m => errors.push(String(m)) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => ({ SUPABASE_URL: 'https://x.supabase.co/', SUPABASE_SERVICE_KEY: 'k' })[k] }) },
    Utilities: { sleep() {} },
    CacheService: { getScriptCache: () => ({
      get: k => (k in store ? store[k] : null),
      put: (k, v, s) => { store[k] = v; puts.push({ k, s }); },
      remove: k => { delete store[k]; }
    }) },
    UrlFetchApp: { fetch: (url, o) => {
      fetched.push(url);
      if (/\/dim_property\?/.test(url)) return resp(200, PROPS);
      if (/\/property_archive\?/.test(url)) return opts.archiveFail ? resp(500, { message: 'boom' }) : resp(200, opts.archived.map(id => ({ property_id: id })));
      throw new Error('unexpected fetch ' + url);
    } }
  };
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  return { ctx, store, puts, fetched, errors };
}

let n = 0;
function t(name, fn) { fn(); n++; console.log('ok  ' + name); }

t('archived properties are left out, matched on property_id', () => {
  const e = env({ archived: [PROPS[0].property_id, PROPS[1].property_id] });
  const out = e.ctx.apiProperties();
  assert.equal(JSON.stringify(out.map(p => p.canonical_address)), '["900 Leonard St NW"]');
  assert.ok(e.fetched.some(u => u === 'https://x.supabase.co/rest/v1/property_archive?select=property_id'));
});

t('no archive rows: full list', () => {
  assert.equal(env({ archived: [] }).ctx.apiProperties().length, 3);
});

t('cache key props_v2, 1 hour TTL, old props_v1 never read', () => {
  const e = env({ archived: [PROPS[0].property_id] });
  e.store.props_v1 = JSON.stringify(PROPS); // stale 6-hour cache from the old code
  const out = e.ctx.apiProperties();
  assert.equal(out.length, 2);
  assert.equal(JSON.stringify(e.puts), '[{"k":"props_v2","s":3600}]');
  // second call is served from props_v2 without another fetch
  const before = e.fetched.length;
  assert.equal(e.ctx.apiProperties().length, 2);
  assert.equal(e.fetched.length, before);
});

t('archive read failure: list still returned, logged loudly, NOT cached', () => {
  const e = env({ archived: [], archiveFail: true });
  const out = e.ctx.apiProperties();
  assert.equal(out.length, 3);
  assert.equal(e.errors.length, 1);
  assert.match(e.errors[0], /property_archive read FAILED/);
  assert.match(e.errors[0], /Database error 500/);
  assert.equal(e.puts.length, 0);
  assert.ok(!('props_v2' in e.store));
});

t('dim_property read failure still throws (client shows "Could not load properties")', () => {
  const e = env({ archived: [] });
  e.ctx.UrlFetchApp.fetch = () => ({ getResponseCode: () => 503, getContentText: () => 'down' });
  assert.throws(() => e.ctx.apiProperties(), /Database error 503/);
});

t('a read that fails once is tried again; a write never is', () => {
  const e = env({ archived: [] });
  let calls = 0;
  e.ctx.UrlFetchApp.fetch = () => { calls++; return { getResponseCode: () => calls === 1 ? 503 : 200, getContentText: () => '[{"id":1}]' }; };
  assert.equal(e.ctx.apiTurn('x').id, 1);
  assert.equal(calls, 2);
  calls = 0;
  assert.throws(() => e.ctx.sb_('post', 'p03_turns', {}), /Database error 503/);
  assert.equal(calls, 1);
});

t('apiBoot reads both tables at once, and re-reads only the one that failed', () => {
  const e = env({ archived: [] });
  const single = [], ok = b => ({ getResponseCode: () => 200, getContentText: () => JSON.stringify(b) });
  e.ctx.UrlFetchApp.fetchAll = rs => { assert.equal(rs.length, 2); return [ok([{ value: { a: 1 } }]), { getResponseCode: () => 500, getContentText: () => '' }]; };
  e.ctx.UrlFetchApp.fetch = url => { single.push(url); return ok([{ id: 't1' }]); };
  const r = e.ctx.apiBoot();
  assert.equal(JSON.stringify([r.settings, r.turns]), '[{"a":1},[{"id":"t1"}]]');
  assert.equal(single.length, 1);
});

t('apiSaveTurn: calendar is left to the page only when asked', () => {
  const e = env({ archived: [] });
  let synced = 0;
  e.ctx.syncCalendarSafe_ = () => { synced++; return ''; };
  e.ctx.UrlFetchApp.fetch = () => ({ getResponseCode: () => 200, getContentText: () => '[{"id":"t1"}]' });
  e.ctx.apiSaveTurn({ id: 't1', stage: 'ready' }, true); assert.equal(synced, 0);
  e.ctx.apiSaveTurn({ id: 't1', stage: 'ready' }); assert.equal(synced, 1);
});

console.log(n + ' tests passed');

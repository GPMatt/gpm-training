// Node tests for P22 stage 3c: Cunningham list built from the Property Directory.
//   node GPM-Claude/Projects/P22_Cunningham-List/test/s3c.test.js
const assert = require('assert');
const { makeEnv } = require('./lib');

const D = (id, name, canon, pm, extra) => Object.assign({ property_id: id, af_account: '11', af_property_name: name, canonical_address: canon, property_type: 'MF', pm_name: pm, active: true }, extra || {});
function snap(over) {
  return Object.assign({
    dim: [
      D('p-union', 'Union - 9 Union Ave NE Grand Rapids, MI 49503', '9 Union Ave NE', 'AppFolio Blake'),
      D('p-oak', '2201 Oakwood Ave NE Grand Rapids, MI 49505', '2201 Oakwood Ave NE', null),
      D('p-lm', 'O-680 Lake Michigan Dr NW Grand Rapids, MI 49534', 'O-680 Lake Michigan Dr NW', 'Laura Porter'),
      D('p-mich', '1050 Michigan - 1050 Michigan St NE Grand Rapids, MI 49503', '1050 Michigan St NE', null),
      D('p-oldcorp', 'Watson corp - 318 College Ave NE Grand Rapids, MI 49503', '318 College Ave NE', 'Mike Green'),
    ],
    assignment: [
      { property_id: 'p-union', pm: 'Blake Roush', tech: 'T' }, { property_id: 'p-oak', pm: 'Mike Green', tech: null },
      { property_id: 'p-lm', pm: 'Laura Porter', tech: null }, { property_id: 'p-mich', pm: 'Blake Roush', tech: null },
      { property_id: 'p-oldcorp', pm: null, tech: null },
    ],
    archive: [{ property_id: 'p-mich' }],
    street: [
      { property_id: 'p-lm', street: 'O-682 Lake Michigan Dr NW, Grand Rapids, MI 49534', source: 'p22_seed' },
      { property_id: 'p-lm', street: 'O-684 Lake Michigan Dr NW, Grand Rapids, MI 49534', source: 'admin' },
      { property_id: 'p-mich', street: '1052 Michigan St NE, Grand Rapids, MI 49503', source: 'admin' },   // archived parent
    ],
  }, over || {});
}
const J = x => JSON.parse(JSON.stringify(x));
const tests = [];
const test = (n, f) => tests.push([n, f]);

test('list = active non-archived directory properties, PM from property_assignment, streets inherit PM', () => {
  const t = makeEnv(snap());
  assert.deepStrictEqual(J(t.buildList_()), [
    ['9 Union Ave NE, Grand Rapids, MI 49503', 'Blake Roush'],     // assignment wins over pm_name
    ['2201 Oakwood Ave NE, Grand Rapids, MI 49505', 'Mike Green'],
    ['O-680 Lake Michigan Dr NW, Grand Rapids, MI 49534', 'Laura Porter'],
    ['318 College Ave NE, Grand Rapids, MI 49503', 'Mike Green'],  // no assignment pm -> AppFolio pm_name
    ['O-682 Lake Michigan Dr NW, Grand Rapids, MI 49534', 'Laura Porter'],
    ['O-684 Lake Michigan Dr NW, Grand Rapids, MI 49534', 'Laura Porter'],
  ]);   // 1050 Michigan archived: neither it nor its extra street
});

test('inactive properties are not requested (active=eq.true) and Truth is never touched', () => {
  const t = makeEnv(snap());   // SpreadsheetApp.getActive().getSheetByName('Truth') throws in the stub
  t.buildList_();
  assert.ok(t.calls.some(u => /^https:\/\/x\.supabase\.co\/rest\/v1\/dim_property\?.*active=eq\.true/.test(u)));
});

test('dedupe by addressKey_: a street already listed is not added twice', () => {
  const s = snap(); s.street.push({ property_id: 'p-union', street: '9 Union Ave NE, Grand Rapids, MI 49503', source: 'admin' });
  assert.strictEqual(makeEnv(s).buildList_().filter(r => r[0].startsWith('9 Union')).length, 1);
});

test('streets are formatted by normalizeAddress_', () => {
  const s = snap(); s.street = [{ property_id: 'p-union', street: '11 Union Avenue NE Grand Rapids, MI 49503', source: 'admin' }];
  assert.ok(makeEnv(s).buildList_().some(r => r[0] === '11 Union Ave NE, Grand Rapids, MI 49503'));
});

test('outage: any failed read throws (no fallback to Truth)', () => {
  for (const table of ['dim_property', 'property_assignment', 'property_archive', 'property_street'])
    for (const code of [401, 404, 500]) {
      const t = makeEnv(snap(), { status: { [table]: code } });
      assert.throws(() => t.buildList_(), new RegExp(table), table + ' ' + code);
    }
});

test('property_street table missing = throws (migration 012 not run)', () => {
  assert.throws(() => makeEnv(snap({ street: null })).buildList_(), /property_street/);
});

test('outage: syncPublicSheet throws and writes nothing to the Cunningham sheet', () => {
  const t = makeEnv(snap(), { status: { property_assignment: 500 } });
  assert.throws(() => t.syncPublicSheet(), /property_assignment/);
  assert.strictEqual(t.writes.length, 0);
});

test('sync writes the sorted list to the Cunningham sheet', () => {
  const t = makeEnv(snap());
  t.syncPublicSheet();
  const set = t.writes.find(w => w[0] === 'set' && w[2] === 2);
  assert.strictEqual(set[4].length, 6);
  assert.deepStrictEqual(J(set[4].map(r => r[0]).slice(0, 2)), ['9 Union Ave NE, Grand Rapids, MI 49503', '318 College Ave NE, Grand Rapids, MI 49503']);
});

test('empty directory refuses (0 properties)', () => {
  assert.throws(() => makeEnv(snap({ dim: [] })).buildList_(), /0 active properties/);
});

test('archive: one fixed-length request, 60 archived ids stay under the 2 KB URL cap', () => {
  const s = snap();
  for (let i = 0; i < 60; i++) { const id = 'a' + i; s.dim.push(D(id, 'Arch ' + i, (5000 + i) + ' Archive St SE', null)); s.archive.push({ property_id: id }); }
  const t = makeEnv(s);
  assert.strictEqual(t.buildList_().length, 6);
  const c = t.calls.filter(u => u.includes('property_archive'));
  assert.strictEqual(c.length, 1);
  assert.ok(c[0].length < 2000);
});

test('Wednesday proposal retired: weeklyRun does nothing', () => {
  const t = makeEnv(snap());
  t.weeklyRun();
  assert.strictEqual(t.mails.length, 0);
  assert.strictEqual(t.calls.length, 0);
});

test('?review= page says retired; applyProposal refuses', () => {
  const t = makeEnv(snap());
  const out = t.doGet({ parameter: { review: 'tok' } });
  assert.ok(/Retired: new properties now come in through the Property Directory/.test(out.html));
  assert.throws(() => t.applyProposal('tok', { a0: { action: 'apply' } }), /Retired/);
  assert.strictEqual(t.calls.length, 0);
});

test('removeWeeklyTrigger deletes only weeklyRun triggers', () => {
  const trig = n => ({ getHandlerFunction: () => n });
  const t = makeEnv(snap(), { triggers: [trig('weeklyRun'), trig('syncPublicSheet'), trig('onTruthEdit')] });
  t.removeWeeklyTrigger();
  assert.deepStrictEqual(J(t.triggers), [['delete', 'weeklyRun']]);
});

test('API shape unchanged: ok/updated/count/properties[address,property_manager]/contacts, sorted', () => {
  const t = makeEnv(snap(), { sheetRows: [['9 Union Ave NE, Grand Rapids, MI 49503', 'Blake Roush'], ['2201 Oakwood Ave NE, Grand Rapids, MI 49505', 'Mike Green']] });
  const r = JSON.parse(t.doGet({ parameter: { key: 'a'.repeat(32) } }).text);
  assert.deepStrictEqual(J(Object.keys(r)), ['ok', 'updated', 'count', 'properties', 'contacts']);
  assert.deepStrictEqual(J(r.properties), [   // house numbers in numeric order: 9 before 2201
    { address: '9 Union Ave NE, Grand Rapids, MI 49503', property_manager: 'Blake Roush' },
    { address: '2201 Oakwood Ave NE, Grand Rapids, MI 49505', property_manager: 'Mike Green' }]);
  assert.strictEqual(r.count, 2);
  assert.strictEqual(JSON.parse(t.doGet({ parameter: { key: 'bad' } }).text).error, 'unauthorized');
  assert.strictEqual(t.calls.length, 0);   // the API never reads Supabase: it serves the sheet
});

test('discrepancy report works from the directory and names the directory, not Truth', () => {
  const t = makeEnv(snap());
  t.sendDiscrepancyReport({ list: t.buildList_(), date: '2026-12-08', live: true });
  assert.strictEqual(t.mails.length, 1);
  assert.ok(t.mails[0].subject.includes('no discrepancies'), t.mails[0].subject);
  assert.ok(!/Truth/.test(t.mails[0].htmlBody));
});

test('no code path writes the Truth tab', () => {
  const fs = require('fs'), path = require('path');
  const { LIVE } = require('./lib');
  fs.readdirSync(LIVE).filter(f => f.endsWith('.js')).forEach(f => {
    const src = fs.readFileSync(path.join(LIVE, f), 'utf8');
    assert.ok(!/CONFIG\.TAB\)/.test(src.replace(/e\.range\.getSheet\(\)\.getName\(\) !== CONFIG\.TAB/, '')), f + ' reads/writes CONFIG.TAB');
    assert.ok(!/appendRow|deleteRow|insertRow/.test(src), f + ' writes rows');
  });
});

let failed = 0;
for (const [name, fn] of tests) {
  try { fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e.stack || e).split('\n').slice(0, 4).join('\n     ')); }
}
console.log(`\n${tests.length - failed}/${tests.length} passed`);
process.exit(failed ? 1 : 0);

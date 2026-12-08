// Parity check: OLD Cunningham list (Truth tab snapshot + master code) vs NEW
// (directory snapshot + this branch's code). READ-ONLY inputs, prints differences.
//   node test/fetch_snapshot.js            (GET-only Supabase snapshot)
//   node test/parity.js [truth.csv] [snapshot.json]
// property_street does not exist until migration 012 runs; when the snapshot has
// street = null, the 36 seed rows are simulated from the migration's INSERT.
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { makeEnv } = require('./lib');

const SCRATCH = '/private/tmp/claude-501/s/928533568605/scratchpad';
const truthCsv = process.argv[2] || SCRATCH + '/truth/truth-2026-12-08.csv';
const snap = JSON.parse(fs.readFileSync(process.argv[3] || SCRATCH + '/p22/snapshot.json', 'utf8'));

function parseCsv(t) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else if (c !== '\r') cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows;
}
const truth = parseCsv(fs.readFileSync(truthCsv, 'utf8')).filter(r => r.length > 1);
// The GAS code reads Units as Number(); a CSV gives strings, so mimic getValues().
const truthVals = truth.map((r, i) => i === 0 ? r : r.map((v, j) => j === 2 && v !== '' ? Number(v) : v));

if (!snap.street) {
  const migPath = '/Users/gpmatt/AgenticTerminal/GPM-Claude/Projects/gpm-warehouse-pipeline/db/migrations/012_stage3_streets.sql';
  const sql = fs.readFileSync(migPath, 'utf8');
  snap.street = [];
  const re = /\('([0-9a-f-]{36})', '([^']*)', '([^']*)'\)/g; let m;
  while ((m = re.exec(sql))) {
    const d = snap.dim.find(r => r.property_id === m[1] && r.af_property_name === m[2] && r.active);
    if (d) snap.street.push({ property_id: m[1], street: m[3], source: 'p22_seed' });   // same join the migration does
  }
  console.log('NOTE property_street not in Supabase yet: simulated ' + snap.street.length + ' seed rows from migration 012');
}

const oldSources = {};
for (const f of ['Config.js', 'Address.js', 'Code.js', 'Proposal.js', 'Sync.js', 'Api.js']) {
  oldSources[f] = execFileSync('git', ['show', 'master:GPM-Claude/Projects/P22_Cunningham-List/live/' + f],
    { cwd: path.join(__dirname, '..'), encoding: 'utf8' });
}
// OLD: master code, Truth snapshot; its archive/active reads come from the same Supabase snapshot.
const oldEnv = makeEnv(snap, { sources: oldSources, truth: truthVals });
const oldList = oldEnv.buildList_();
const newEnv = makeEnv(snap);
const newList = newEnv.buildList_();

const k = a => a.toUpperCase().replace(/^(\d+)-\d+\b/, '$1').replace(/[.,#-]/g, '').split(/\s+/).slice(0, 2).join(' ');
const O = new Map(oldList.map(r => [k(r[0]), r])), N = new Map(newList.map(r => [k(r[0]), r]));
console.log(`OLD ${oldList.length} rows, NEW ${newList.length} rows`);
const exact = (a, b) => a[0] === b[0] && a[1] === b[1];
let same = 0;
const onlyOld = [], onlyNew = [], pm = [], addr = [];
O.forEach((r, key) => { const n = N.get(key);
  if (!n) onlyOld.push(r); else if (r[1] !== n[1]) pm.push([r, n]); else if (r[0] !== n[0]) addr.push([r, n]); else same++; });
N.forEach((r, key) => { if (!O.has(key)) onlyNew.push(r); });
console.log('identical rows:', same);
console.log('\nONLY IN OLD (removed by the directory read):'); onlyOld.forEach(r => console.log('  -', r.join(' | ')));
console.log('\nONLY IN NEW (added):'); onlyNew.forEach(r => console.log('  +', r.join(' | ')));
console.log('\nPM CHANGED:'); pm.forEach(([a, b]) => console.log(`  ~ ${a[0]}: ${a[1]} -> ${b[1]}`));
console.log('\nADDRESS TEXT CHANGED (same property):'); addr.forEach(([a, b]) => console.log(`  ~ "${a[0]}" -> "${b[0]}"`));

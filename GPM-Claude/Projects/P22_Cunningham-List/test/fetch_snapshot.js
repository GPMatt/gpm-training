// READ-ONLY (GET only) Supabase snapshot for parity.js. Output stays outside the repo.
//   node test/fetch_snapshot.js [/path/to/warehouse/.env] [outfile]
'use strict';
const fs = require('fs');
const envPath = process.argv[2] || '/Users/gpmatt/AgenticTerminal/GPM-Claude/Projects/gpm-warehouse-pipeline/.env';
const out = process.argv[3] || '/private/tmp/claude-501/s/928533568605/scratchpad/p22/snapshot.json';
const env = {};
fs.readFileSync(envPath, 'utf8').split('\n').forEach(l => {
  const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
});
const BASE = env.SUPABASE_URL.replace(/\/+$/, ''), KEY = env.SUPABASE_SERVICE_KEY;
async function get(p) {
  const rows = [];
  for (let off = 0; ; off += 1000) {
    const res = await fetch(`${BASE}/rest/v1/${p}`, { method: 'GET',
      headers: { apikey: KEY, Authorization: 'Bearer ' + KEY, Prefer: 'count=exact', Range: `${off}-${off + 999}` } });
    if (!res.ok) throw new Error(`${p} -> ${res.status} ${await res.text()}`);
    const page = await res.json(); rows.push(...page);
    const total = parseInt((res.headers.get('content-range') || '/0').split('/')[1], 10);
    if (rows.length >= total || !page.length) break;
  }
  return rows;
}
(async () => {
  const snap = {
    dim: await get('dim_property?active=eq.true&select=property_id,af_account,af_property_name,canonical_address,property_type,pm_name,active,business_id'),
    assignment: await get('property_assignment?select=property_id,pm,tech'),
    archive: await get('property_archive?select=property_id'),
    street: await get('property_street?select=property_id,street,source').catch(e => { console.error('NOTE property_street unreadable (migration 012 not run?): ' + e.message.slice(0, 80)); return null; }),
  };
  fs.writeFileSync(out, JSON.stringify(snap, null, 1));
  console.log(Object.fromEntries(Object.entries(snap).map(([k, v]) => [k, v ? v.length : null])));
})().catch(e => { console.error(e.message); process.exit(1); });

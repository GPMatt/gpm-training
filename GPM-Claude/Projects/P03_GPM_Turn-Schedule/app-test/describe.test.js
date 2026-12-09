// Run: node app-test/describe.test.js  (from the P03 folder)
const fs = require('fs'), path = require('path'), assert = require('assert'), vm = require('vm');
const read = f => fs.readFileSync(path.join(__dirname, '../app', f), 'utf8');
const D = {};
vm.createContext(D);
vm.runInContext(read('Describe.js'), D);
const cfg = {};
new Function('ctx', read('Config.html').replace(/<\/?script>/g, '') + ';ctx.CHECK_ROOMS=CHECK_ROOMS;ctx.FORMS=FORMS;')(cfg);
let n = 0;
function t(name, fn) { fn(); n++; console.log('ok  ' + name); }
const plain = x => JSON.parse(JSON.stringify(x)); // vm objects come from another realm

// 2361 #4 (PAPER_CHECKLIST.md): 2 bed / 1 bath, exterior + basement N/A.
function example2361() {
  const allNa = k => Object.fromEntries(cfg.CHECK_ROOMS.find(r => r.id === k).items.map((_, i) => [i, { s: 'na' }]));
  return {
    id: 'x', property_label: '2361 Example St SW', unit_label: '#4', af_wo_number: '18171-1',
    tech_prep: {
      done_by: 'Spencer', bedrooms: '2', bathrooms: '1', rekey: 'OK as is', keys_mailbox: 1,
      checklist: {
        exterior: allNa('exterior'), basement: allNa('basement'),
        kitchen: { 11: { s: 'fix', note: 'Cabinets stay open' } },
        bed1: { 4: { s: 'fix', note: 'Replace blinds', charge: true } },
        bed2: { 4: { s: 'fix', note: 'Replace blinds', charge: true } }
      }
    }
  };
}

const EXPECTED_2361 = [
  'Kitchen: Cabinets stay open.',
  '',
  'Bedroom 1: Replace blinds. (Charge Tenant)',
  '',
  'Bedroom 2: Replace blinds. (Charge Tenant)',
  '',
  'Keys: 1 mailbox key left.',
  '',
  '---- Not for the work order ----',
  '',
  'Filled by: Spencer'
].join('\n');

t('(a) 2361 #4 exact text + subject', () => {
  const d = D.describeTechPrep(example2361(), D.CHECK_ROOMS_SERVER, {});
  assert.equal(d.text, EXPECTED_2361);
  assert.equal(d.subject, 'Turn WO description: 2361 Example St SW #4 (WO 18171-1)');
  assert.ok(d.html.includes('<hr>') && d.html.includes('<p>Kitchen: Cabinets stay open.</p>'));
  console.log('\n' + d.text + '\n');
});

t('(a2) deterministic', () => {
  assert.equal(D.describeTechPrep(example2361(), D.CHECK_ROOMS_SERVER, {}).text, D.describeTechPrep(example2361(), D.CHECK_ROOMS_SERVER, {}).text);
});

const TEAM = ['jason@greenpropertymgt.com', 'spencer@greenpropertymgt.com'];
const TECH_RE = /riley@|bill@|wesley@|zed@/i;

t('(E1) Tech Prep email: To Jason + Spencer, cc Matt, never a tech (Riley / Bill / Wesley / custom tech)', () => {
  const tp = { techProperties: [{ tech: 'Zed', email: 'zed@greenpropertymgt.com', walks: true, addresses: ['900 Leonard St NW'] }] };
  [['2860 Taft Avenue SW,', {}], ['3608 Havana Ave SW', {}], ['547 Cherry Street SE', {}], ['900 Leonard St NW', {}],
    ['900 Leonard St NW', tp], ['2340 Michael Ave SW', { billProperties: ['2340 Michael Ave SW'] }]].forEach(([addr, settings]) => {
    const turn = example2361(); turn.property_label = addr;
    const m = plain(D.buildTechPrepMail(turn, settings, ''));
    assert.deepEqual(m.to, TEAM, addr);
    assert.deepEqual(m.cc, ['matt@greenpropertymgt.com'], addr);
    assert.ok(!TECH_RE.test(JSON.stringify(m)), addr);
  });
  assert.equal(D.techPrepRecipients, undefined); // tech routing is gone server side
});

t('(R4) cleanTestTo: strips space + trailing punctuation, throws on junk', () => {
  assert.equal(D.cleanTestTo('  matt@greenpropertymgt.com. '), 'matt@greenpropertymgt.com');
  assert.equal(D.cleanTestTo('Matt@GreenPropertyMgt.com,;'), 'matt@greenpropertymgt.com');
  assert.equal(D.cleanTestTo(''), '');
  assert.equal(D.cleanTestTo(null), '');
  assert.equal(D.cleanTestTo('  '), '');
  assert.throws(() => D.cleanTestTo('matt at gpm'), /EMAIL_TEST_TO is not a valid email: matt at gpm/);
  assert.throws(() => D.cleanTestTo('matt@'), /not a valid email/);
});

t('(R4.8) blinds rows under Parts to order; old fields as fallback', () => {
  const turn = { tech_prep: { bedrooms: '2', bathrooms: '1', blinds_count: 9, blinds_sizes: 'ignored',
    blinds: [{ room: 'bed1', window: 'North', size: '35x64' }, { room: 'living', window: 'Front left', size: '23x64' },
      { room: 'sunroom', window: '', size: '30x64' }, { room: '', window: '', size: '' }] } };
  assert.equal(D.describeTechPrep(turn, D.CHECK_ROOMS_SERVER, {}).text, [
    'No repairs found at the PMI.', '', '---- Not for the work order ----', '',
    'Parts to order:',
    '- Blinds to replace: 3',
    '  - Bedroom 1, North: 35x64',
    '  - Living room, Front left: 23x64',
    '  - sunroom: 30x64'
  ].join('\n'));
  delete turn.tech_prep.blinds;
  assert.ok(D.describeTechPrep(turn, D.CHECK_ROOMS_SERVER, {}).text.endsWith('- Blinds to replace: 9 (sizes: ignored)'));
});

t('(c) EMAIL_TEST_TO: only test address, [TEST] subject, first line names real recipients', () => {
  const turn = example2361();
  const m = plain(D.buildTechPrepMail(turn, {}, ' matt@greenpropertymgt.com '));
  assert.deepEqual(m.to, ['matt@greenpropertymgt.com']);
  assert.deepEqual(m.cc, []);
  assert.equal(m.subject, '[TEST] Turn: 2361 Example St SW #4');
  const first = m.text.split('\n')[0];
  assert.equal(first, 'TEST: real recipients would be To: jason@greenpropertymgt.com, spencer@greenpropertymgt.com; Cc: matt@greenpropertymgt.com');
  const LINK = '\n\nTurn schedule: ' + D.LINK_URL;
  assert.equal(m.text, first + '\n\nTurn WO description: 2361 Example St SW #4 (WO 18171-1)\n\n' + EXPECTED_2361 + LINK);
  assert.ok(m.html.startsWith('<p>TEST: real recipients'));
  const real = plain(D.buildTechPrepMail(turn, {}, ''));
  assert.deepEqual(real.to, TEAM);
  assert.deepEqual(real.cc, ['matt@greenpropertymgt.com']);
  assert.equal(real.text, 'Turn WO description: 2361 Example St SW #4 (WO 18171-1)\n\n' + EXPECTED_2361 + LINK);
  assert.equal(real.subject, 'Turn: 2361 Example St SW #4');
});

t('(rooms+) extra rooms only print when added (rooms_on); standard rooms skip when in rooms_off', () => {
  const tp = { bedrooms: '1', bathrooms: '1', checklist: { patio: { 1: { s: 'fix', note: 'Slider sticks' } }, hall: { 3: { s: 'fix', note: 'Replace' } }, entry: { 1: { s: 'fix', note: 'Rekey' } } } };
  const txt = x => D.describeTechPrep({ tech_prep: Object.assign({}, tp, x) }, D.CHECK_ROOMS_SERVER, {}).text.split('\n---- ')[0];
  assert.ok(!/Patio|Hallway/.test(txt({})), 'extras off by default');
  const on = txt({ rooms_on: ['patio', 'hall'], rooms_off: ['entry'] });
  assert.ok(/Patio \/ balcony: Sliding door track \+ rollers - slider sticks\./.test(on), on);
  assert.ok(/Hallway: Smoke detector - replace\./.test(on), on);
  assert.ok(!/Entry/.test(on), on);
  assert.ok(on.indexOf('Patio') < on.indexOf('Hallway'), 'walk order');
});

t('(d) CHECK_ROOMS_SERVER deep-equals Config.html CHECK_ROOMS', () => {
  assert.deepStrictEqual(plain(D.CHECK_ROOMS_SERVER), plain(cfg.CHECK_ROOMS));
});

t('(e) no Riley unless done_by is Riley; full sections', () => {
  const turn = {
    property_label: '547 Cherry St SE', unit_label: null, af_wo_number: null,
    scope: { pmi_timer: { start: '2026-11-09T14:00:00Z', end: '2026-11-09T14:45:00Z' } },
    tech_prep: {
      done_by: 'Spencer', bedrooms: '1', bathrooms: '1', tech_hours: 6, rekey: 'Re-key', lock_type: 'Kwikset',
      rekey_parts: 'Kwikset pins', keys_entry: '1', keys_charge: true,
      parts: [{ item: 'Shower head', qty: 1, store: 'Ace' }, { item: '', qty: 2 }],
      blinds_count: 1, blinds_sizes: '35x64', furnace_filter_size: '16x25x1',
      pmi_timer: { start: '2026-11-09T15:05:00Z', end: '2026-11-09T16:20:00Z' },
      checklist: {
        living: { 3: { s: 'fix', note: 'missing blinds on one window', charge: true } },
        bath1: { 1: { s: 'fix', note: 'Crack in tile around tub faucet' }, 5: { s: 'fix' } },
        basement: { 2: { s: 'nc', note: 'tenant boxes in the way' }, 3: { s: 'nc' } }
      }
    }
  };
  const d = D.describeTechPrep(turn, D.CHECK_ROOMS_SERVER, {});
  assert.ok(!/riley/i.test(d.text + d.subject + d.html));
  assert.equal(d.subject, 'Turn WO description: 547 Cherry St SE');
  assert.equal(d.text, [
    'Living room: Missing blinds on one window. (Charge Tenant)',
    '',
    'Bathroom: Crack in tile around tub faucet. Shower curtain.',
    '',
    'Keys: 1 entry key left (2 required). Re-key entry lock (Kwikset). (Charge Tenant)',
    '',
    '---- Not for the work order ----',
    '',
    'Parts to order:',
    '- 1 x Shower head (Ace)',
    '- Lock parts: Kwikset pins',
    '- Blinds to replace: 1 (sizes: 35x64)',
    '- Furnace filter size: 16x25x1',
    '',
    'Not checked at the PMI:',
    '- Basement: Washer (tenant boxes in the way)',
    '- Basement: Dryer',
    '',
    'Tech hours estimate: 6',
    'PMI time: Mon Nov 9, 2026 10:05 AM to 11:20 AM (1.3 h)', // tech_prep.pmi_timer wins over scope.pmi_timer
    'Filled by: Spencer'
  ].join('\n'));
  turn.tech_prep.done_by = 'Riley';
  assert.ok(D.describeTechPrep(turn, D.CHECK_ROOMS_SERVER, {}).text.endsWith('Filled by: Riley'));
});

t('no fixes + no keys -> "No repairs found at the PMI."; html escapes', () => {
  const d = D.describeTechPrep({ property_label: 'A <b> & Co', tech_prep: { bedrooms: '1', bathrooms: '1' } }, D.CHECK_ROOMS_SERVER, {});
  assert.equal(d.text, 'No repairs found at the PMI.');
  assert.equal(d.html, '<p>No repairs found at the PMI.</p>');
  const e = D.describeTechPrep({ tech_prep: { bathrooms: '1', checklist: { bath1: { 0: { s: 'fix', note: 'Fan <loud> & "rattles"!' } } } } }, D.CHECK_ROOMS_SERVER, {});
  assert.equal(e.text, 'Bathroom: Fan <loud> & "rattles"!');
  assert.ok(e.html.includes('Fan &lt;loud&gt; &amp; &quot;rattles&quot;!'));
});

t('PMI time in EST (winter) and DST boundary', () => {
  const line = timer => D.describeTechPrep({ tech_prep: { pmi_timer: timer } }, D.CHECK_ROOMS_SERVER, {}).text.split('\n').pop();
  assert.equal(line({ start: '2026-12-01T14:00:00Z', end: '2026-12-01T15:30:00Z' }), 'PMI time: Tue Dec 1, 2026 9:00 AM to 10:30 AM (1.5 h)');
  assert.equal(line({ start: '2026-11-01T05:30:00Z', end: '2026-11-01T06:30:00Z' }), 'PMI time: Sun Nov 1, 2026 1:30 AM to 1:30 AM (1 h)'); // fall back
});

// ---------- E3: the ONE move-out email (applied / NOT applied + conflict section) ----------
const eng = {};
new Function('ctx', (read('Config.html') + read('Engine.html')).replace(/<\/?script>/g, '') + ';ctx.E=Engine;ctx.S=DEFAULT_SETTINGS;')(eng);

function moveOutTurn() {
  return {
    id: 'x', property_label: '2361 Example St SW', unit_label: '#4', af_wo_number: '18171-1',
    move_out_check: {
      scope_matches: 'No',
      changes: [
        { type: 'add', trade: 'flooring', size: 'lvp', note: 'Kitchen + bath' },
        { type: 'resize', trade: 'paint', size: 'color' },
        { type: 'remove', trade: 'carpetclean' },
        { type: 'tech', note: 'Replace closet door', hours: 2 },
        { type: 'vendor', note: 'Glass company for cracked window' }
      ],
      impact: {
        applied_at: '2026-11-19T20:00:00Z', rr_before: '2026-11-24', rr_after: '2026-11-30',
        moved: [
          { key: 'tech', label: 'Tech', vendor: 'Riley', before: '2026-11-20', after: '2026-11-23', was_confirmed: true },
          { key: 'paint', label: 'Paint', vendor: 'Trevor', before: '2026-11-23', after: '2026-11-25', was_confirmed: true },
          { key: 'clean', label: 'Clean', vendor: 'GR Cleaning Co / Up & Up', before: '2026-11-24', after: '2026-11-30', was_confirmed: false }
        ]
      }
    }
  };
}

function alertTurn() {
  const t = moveOutTurn();
  t.move_out_check.done_by = 'Spencer';
  t.move_out_check.pending_impact = {
    computed_at: '2026-11-19T20:00:00Z', rr_before: '2026-11-24', rr_after: '2026-11-30',
    moved: [
      { key: 'tech', label: 'Tech', vendor: 'Riley', before: '2026-11-20', after: '2026-11-23', before_end: '2026-11-20', after_end: '2026-11-23', was_confirmed: true },
      { key: 'carpetclean', label: 'Carpet cleaning', vendor: 'Stanley Steemer', before: '2026-11-24', after: null, before_end: '2026-11-24', after_end: null, was_confirmed: true },
      { key: 'clean', label: 'Clean', vendor: 'Up & Up', before: '2026-11-24', after: '2026-11-30', was_confirmed: false }
    ]
  };
  delete t.move_out_check.impact;
  return t;
}

function otherTurns() {
  return [
    { id: 'x', property_label: '2361 Example St SW', unit_label: '#4', steps: [{ key: 'paint', label: 'Paint', vendor: 'Trevor', start: '2026-11-25', status: 'booked' }] }, // same turn: skipped
    { id: 'o1', property_label: '90 Wealthy St SE', unit_label: '2B', steps: [
      { key: 'paint', label: 'Paint', vendor: 'trevor ', start: '2026-12-01', status: 'booked' },
      { key: 'clean', label: 'Clean', vendor: 'Up & Up', start: '2026-12-02', status: 'open' },
      { key: 'paint', label: 'Paint', vendor: 'Trevor', start: '2027-01-15', status: 'open' }] },     // > 15 business days: out
    { id: 'o2', property_label: '445 Knapp St NE', unit_label: null, steps: [
      { key: 'tech', label: 'Tech', vendor: 'Riley', start: '2026-11-19', status: 'resched' },
      { key: 'paint', label: 'Paint', vendor: 'Trevor', start: '2026-11-18', status: 'done' }] },
    { id: 'o3', archived: true, property_label: '1 Old St', steps: [{ key: 'paint', label: 'Paint', vendor: 'Trevor', start: '2026-11-24', status: 'booked' }] }
  ];
}

const CHANGES = [
  'Changes:',
  '- Add Flooring (LVP / vinyl) - Kitchen + bath',
  '- Paint: size now Color change (2 days)',
  '- Remove Carpet cleaning',
  '- New tech item: Replace closet door (+2 h)',
  '- Other vendor item: Glass company for cracked window'
].join('\n');

const EXPECTED_APPLIED = [
  'Scope changed at move-out; the schedule has been updated.',
  '',
  'Rent ready moves from Tue Nov 24 to Mon Nov 30 (+3 business days).', // skips Thanksgiving
  '',
  CHANGES,
  '',
  'Confirmed vendors whose date moved:',
  '- Tech - Riley: Fri Nov 20 -> Mon Nov 23',
  '- Paint - Trevor: Mon Nov 23 -> Wed Nov 25',
  '',
  'Other dates that moved:',
  '- Clean - GR Cleaning Co / Up & Up: Tue Nov 24 -> Mon Nov 30',
  '',
  'Same vendors on other open turns (within 15 business days):',
  '- Trevor: Wed Nov 18 Paint at 445 Knapp St NE (Done)',
  '- Riley: Thu Nov 19 Tech at 445 Knapp St NE (Reschedule)',
  '- Trevor: Tue Dec 1 Paint at 90 Wealthy St SE 2B (Confirmed)'
].join('\n');

const EXPECTED_PENDING = [
  'Scope changed at move-out; the schedule has NOT been updated yet. Open the turn and tap Apply to schedule.',
  '',
  'If applied, rent ready would move from Tue Nov 24 to Mon Nov 30 (+3 business days).',
  '',
  CHANGES,
  '',
  'Confirmed vendors whose date would move:',
  '- Tech - Riley: Fri Nov 20 -> Mon Nov 23',
  '- Carpet cleaning - Stanley Steemer: Tue Nov 24 -> removed',
  '',
  'Same vendors on other open turns (within 15 business days):',
  'None found'
].join('\n');

t('(E3a) applied: exact merged text (named vendors, other dates, same-vendor section) + subject + html', () => {
  const turn = moveOutTurn();
  const d = D.describeMoveOutMail(turn, turn.move_out_check.impact, true, otherTurns(), eng.S);
  assert.equal(d.text, EXPECTED_APPLIED);
  assert.equal(d.subject, 'Turn schedule changed: 2361 Example St SW #4 (WO 18171-1)');
  assert.ok(d.html.includes('<p>Changes:<br>- Add Flooring (LVP / vinyl) - Kitchen + bath<br>'));
  console.log('\n' + d.text + '\n');
  // No catalog in settings: raw keys, still no crash.
  assert.ok(D.describeMoveOutMail(turn, turn.move_out_check.impact, true, [], {}).text.includes('- Add flooring (lvp) - Kitchen + bath'));
});

t('(E3b) pending: NOT applied text, no "Other dates", removed step, None found + subject', () => {
  const turn = alertTurn();
  const d = D.describeMoveOutMail(turn, turn.move_out_check.pending_impact, false, [], eng.S);
  assert.equal(d.text, EXPECTED_PENDING);
  assert.equal(d.subject, 'Turn scope changed, NOT applied: 2361 Example St SW #4 (WO 18171-1)');
  console.log('\n' + d.text + '\n');
});

t('(E3c) no confirmed vendor moved: says so, no same-vendor section; rent ready stays / earlier', () => {
  const turn = { id: 'y', property_label: '547 Cherry St SE', move_out_check: { scope_matches: 'No',
    changes: [{ type: 'tech', note: 'Tighten railing' }],
    impact: { rr_before: '2026-12-04', rr_after: '2026-12-04', moved: [{ key: 'clean', label: 'Clean', vendor: 'Up & Up', before: '2026-12-03', after: '2026-12-04', was_confirmed: false }] } } };
  const imp = turn.move_out_check.impact;
  assert.equal(D.describeMoveOutMail(turn, imp, true, otherTurns(), eng.S).text, [
    'Scope changed at move-out; the schedule has been updated.',
    '',
    'Rent ready stays Fri Dec 4.',
    '',
    'Changes:',
    '- New tech item: Tighten railing',
    '',
    'No confirmed vendors moved.',
    '',
    'Other dates that moved:',
    '- Clean - Up & Up: Thu Dec 3 -> Fri Dec 4'
  ].join('\n'));
  assert.equal(D.describeMoveOutMail(turn, imp, true, [], eng.S).subject, 'Turn schedule changed: 547 Cherry St SE');
  assert.equal(D.describeMoveOutMail(turn, imp, false, [], eng.S).text, [
    'Scope changed at move-out; the schedule has NOT been updated yet. Open the turn and tap Apply to schedule.',
    '',
    'If applied, rent ready would stay Fri Dec 4.',
    '',
    'Changes:',
    '- New tech item: Tighten railing',
    '',
    'No confirmed vendors would move.'
  ].join('\n'));
  const earlier = { rr_before: '2026-12-07', rr_after: '2026-12-04', moved: [] };
  assert.equal(D.describeMoveOutMail(turn, earlier, true, [], eng.S).text.split('\n\n')[1],
    'Rent ready moves earlier, from Mon Dec 7 to Fri Dec 4 (-1 business day).');
});

t('(E3d) recipients: To Jason + Spencer, cc Matt, at a Bill and a Wesley property; test switch', () => {
  ['3608 Havana Ave SW', '547 Cherry St SE', '900 Leonard St NW'].forEach(addr => {
    const turn = moveOutTurn(); turn.property_label = addr;
    const m = plain(D.buildMoveOutMail(turn, turn.move_out_check.impact, true, otherTurns(), eng.S, ''));
    assert.deepEqual(m.to, TEAM, addr);
    assert.deepEqual(m.cc, ['matt@greenpropertymgt.com'], addr);
    assert.ok(!TECH_RE.test(m.to.concat(m.cc).join(',')), addr);
    assert.equal(m.subject, 'Turn: ' + addr + ' #4');
    assert.equal(m.text, 'Turn schedule changed: ' + addr + ' #4 (WO 18171-1)\n\n' + EXPECTED_APPLIED + '\n\nTurn schedule: ' + D.LINK_URL);
  });
  const turn = moveOutTurn();
  const m = plain(D.buildMoveOutMail(turn, turn.move_out_check.impact, true, otherTurns(), eng.S, 'matt@greenpropertymgt.com'));
  assert.deepEqual(m.to, ['matt@greenpropertymgt.com']);
  assert.deepEqual(m.cc, []);
  assert.equal(m.subject, '[TEST] Turn: 2361 Example St SW #4');
  assert.equal(m.text, 'TEST: real recipients would be To: jason@greenpropertymgt.com, spencer@greenpropertymgt.com; Cc: matt@greenpropertymgt.com\n\nTurn schedule changed: 2361 Example St SW #4 (WO 18171-1)\n\n' + EXPECTED_APPLIED + '\n\nTurn schedule: ' + D.LINK_URL);
  const a = alertTurn();
  const p = plain(D.buildMoveOutMail(a, a.move_out_check.pending_impact, false, [], eng.S, 'matt@greenpropertymgt.com'));
  assert.equal(p.subject, '[TEST] Turn: 2361 Example St SW #4');
  assert.equal(p.text, 'TEST: real recipients would be To: jason@greenpropertymgt.com, spencer@greenpropertymgt.com; Cc: matt@greenpropertymgt.com\n\nTurn scope changed, NOT applied: 2361 Example St SW #4 (WO 18171-1)\n\n' + EXPECTED_PENDING + '\n\nTurn schedule: ' + D.LINK_URL);
  // old separate builders are gone
  ['describeMoveOut', 'describeMoveOutAlert', 'buildMoveOutAlertMail', 'describeConflictReview', 'buildConflictReviewMail']
    .forEach(f => assert.equal(D[f], undefined, f));
});

// Gmail advanced service mock: decodes the raw MIME back into {to, cc, subject, body, inReplyTo, threadId}.
function gasMailMocks(C, sent, opts) {
  opts = opts || {};
  const dec = b => Buffer.from(b.replace(/\r\n/g, ''), 'base64').toString('utf8');
  C.Utilities = {
    Charset: { UTF_8: 'utf8' }, getUuid: () => '1111-2222',
    base64Encode: s => Buffer.from(s, 'utf8').toString('base64'),
    base64EncodeWebSafe: s => Buffer.from(s, 'utf8').toString('base64url')
  };
  C.LockService = { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }) };
  let n = 0;
  C.Gmail = { Users: { Messages: {
    send: (res) => {
      if (opts.failThread && res.threadId === opts.failThread) throw new Error('Requested entity was not found.');
      const raw = Buffer.from(res.raw, 'base64url').toString('utf8');
      const [head, ...rest] = raw.split('\r\n\r\n');
      const hdr = k => (head.split('\r\n').find(l => l.toLowerCase().startsWith(k.toLowerCase() + ': ')) || '').slice(k.length + 2);
      const subj = hdr('Subject').replace(/^=\?UTF-8\?B\?(.*)\?=$/, (_, b) => dec(b));
      const parts = raw.split('--p03_11112222');
      const body = dec(parts[1].split('\r\n\r\n')[1]);
      const id = 'm' + (++n), threadId = res.threadId || 't' + n;
      sent.push({ to: hdr('To'), cc: hdr('Cc'), subject: subj, body, inReplyTo: hdr('In-Reply-To'), references: hdr('References'), threadId: res.threadId || '', html: dec(parts[2].split('\r\n\r\n')[1]) });
      return { id, threadId };
    },
    get: (me, id) => ({ payload: { headers: [{ name: 'Message-Id', value: '<' + id + '@mail.gmail.com>' }] } })
  } } };
}

t('(11/23) one Gmail thread per turn: first email stores it, later emails reply into it, test mode separate, dead thread restarts', () => {
  const C = { console: { error: () => {} } };
  vm.createContext(C);
  vm.runInContext(read('Describe.js') + '\n' + read('Code.js'), C);
  const store = {}, sent = [];
  let testTo = '';
  C.PropertiesService = { getScriptProperties: () => ({ getProperty: k => k === 'EMAIL_TEST_TO' ? testTo : (store[k] || null), setProperty: (k, v) => { store[k] = v; } }) };
  gasMailMocks(C, sent, { failThread: 'dead' });
  const turn = { id: '8a3671e2-0000-4000-8000-000000000001', property_label: '547 Cherry St SE', unit_label: '108', move_out_date: '2026-12-15' };
  const mk = (kind, t) => { const m = C.buildScheduleMail(t, kind, testTo); return C.sendTurnMail_(t, m, testTo); };
  mk('one', turn);
  assert.equal(sent[0].subject, 'Turn: 547 Cherry St SE 108 · #8A3671');
  assert.equal(sent[0].threadId, ''); assert.equal(sent[0].inReplyTo, '');
  assert.equal(sent[0].cc, 'matt@greenpropertymgt.com');
  assert.deepEqual(JSON.parse(store['mail_8a3671e2-0000-4000-8000-000000000001']), { threadId: 't1', msgId: '<m1@mail.gmail.com>', subject: 'Turn: 547 Cherry St SE 108 · #8A3671' });
  // move-out date changed later: subject stays the stored one, reply goes into the same thread
  const r = mk('two', Object.assign({}, turn, { move_out_date: '2026-12-18' }));
  assert.equal(r.subject, 'Turn: 547 Cherry St SE 108 · #8A3671');
  assert.equal(sent[1].subject, sent[0].subject);
  assert.equal(sent[1].threadId, 't1');
  assert.equal(sent[1].inReplyTo, '<m1@mail.gmail.com>'); assert.equal(sent[1].references, '<m1@mail.gmail.com>');
  assert.equal(sent[1].body, 'PMI Scope submitted: turn schedule\n\ntwo\n\nOpen this turn (scope): ' + C.LINK_URL + '?turn=8a3671e2-0000-4000-8000-000000000001&tab=scope');
  // a different turn gets its own thread
  mk('three', { id: 'b0c1d2e3-0000', property_label: '547 Cherry St SE', unit_label: '108' }); // NEXT turn, same unit
  assert.equal(sent[2].threadId, ''); assert.equal(sent[2].subject, 'Turn: 547 Cherry St SE 108 · #B0C1D2');
  // test mode: own thread, never mixes into the real one
  testTo = 'matt@greenpropertymgt.com';
  mk('four', turn);
  assert.equal(sent[3].threadId, ''); assert.equal(sent[3].subject, '[TEST] Turn: 547 Cherry St SE 108 · #8A3671');
  assert.equal(sent[3].to, 'matt@greenpropertymgt.com'); assert.equal(sent[3].cc, '');
  assert.ok(store['mail_8a3671e2-0000-4000-8000-000000000001_test']);
  // stored thread deleted from the inbox: starts a fresh one and re-stores it
  testTo = '';
  store['mail_8a3671e2-0000-4000-8000-000000000001'] = JSON.stringify({ threadId: 'dead', msgId: '<x>', subject: 'Turn: old' });
  mk('five', turn);
  assert.equal(sent[4].threadId, ''); assert.equal(sent[4].subject, 'Turn: old');
  assert.equal(JSON.parse(store['mail_8a3671e2-0000-4000-8000-000000000001']).threadId, 't5');
  // non-ASCII survives the MIME round trip
  mk('Tub · 2 days → done', turn);
  assert.ok(sent[5].body.includes('Tub · 2 days → done\n\nOpen this turn (scope): '));
});

t('(E3e) other open turns unreadable: email STILL sends, section says why, error logged', () => {
  const C = { console: { error: msg => C.logged.push(msg) }, logged: [] };
  vm.createContext(C);
  vm.runInContext(read('Describe.js') + '\n' + read('Code.js'), C);
  const turn = moveOutTurn(), sent = [], patches = [];
  C.PropertiesService = { getScriptProperties: () => ({ getProperty: k => k === 'EMAIL_TEST_TO' ? '' : null, setProperty: () => {} }) };
  gasMailMocks(C, sent);
  C.sb_ = (method, p, body) => {
    if (method === 'patch') { patches.push(body); return [turn]; }
    if (p.indexOf('p03_turn_settings') === 0) return [{ value: eng.S }];
    if (p.indexOf('p03_turns?archived=eq.false') === 0) throw new Error('Database error 503: timeout');
    return [JSON.parse(JSON.stringify(turn))];
  };
  const r = C.apiSendMoveOutEmail('x', 'applied');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'jason@greenpropertymgt.com,spencer@greenpropertymgt.com');
  assert.equal(sent[0].cc, 'matt@greenpropertymgt.com');
  assert.equal(sent[0].body, 'Turn schedule changed: 2361 Example St SW #4 (WO 18171-1)\n\n' + EXPECTED_APPLIED.split('\n\nSame vendors on other open turns')[0] +
    '\n\nSame vendors on other open turns: could not be read (Database error 503: timeout)\n\nTurn schedule: ' + C.LINK_URL);
  assert.equal(patches[0].move_out_check.impact.email_sent_at, r.sentAt);
  assert.equal(C.logged.length, 1);
  assert.ok(C.logged[0].includes('Database error 503: timeout'));
});

t('(m4) bizDiffServer_ + fmtDay_ match Engine over 2026-2027', () => {
  for (let a = '2026-01-01'; a < '2027-12-31'; a = eng.E.addDays(a, 5)) {
    for (const k of [-9, -1, 1, 3, 12]) {
      const b = eng.E.addDays(a, k);
      assert.equal(D.bizDiffServer_(a, b), eng.E.bizDiff(a, b), a + ' -> ' + b);
    }
    assert.equal(D.fmtDay_(a), eng.E.fmt(a));
  }
});

// ---------- R4.6 calendar events ----------
t('(R4.6) calendarEvents: titles, all-day vs timed, rent ready, duplicate keys', () => {
  const turn = { id: 'x', property_label: '2361 Example St SW', unit_label: '#4', af_wo_number: '18171-1', rent_ready_date: '2026-11-30',
    steps: [
      { key: 'tech', label: 'Tech', vendor: 'Riley', start: '2026-11-23', end: '2026-11-23', time: '09:00', hours: 4, status: 'done' },
      { key: 'drywall', label: 'Drywall / plaster', vendor: 'Matt Luschas', start: '2026-11-24', end: '2026-11-25', time: '09:00', hours: 16, status: 'booked' },
      { key: 'paint', label: 'Paint', vendor: 'Trevor', start: '2026-11-27', end: '2026-11-27', time: '', status: 'resched' },
      { key: 'clean', label: 'Clean', vendor: '', start: '2026-11-30', end: '2026-11-30', time: '13:30', hours: 0, status: 'open' },
      { key: 'carpetclean', label: 'Carpet cleaning', vendor: '', start: null, end: null, status: 'open' },
      { key: 'clean', label: 'Clean', vendor: 'Up & Up', start: '2026-11-30', end: '2026-11-30', time: '', status: 'booked' }
    ] };
  const ev = plain(D.calendarEvents(turn, 'https://script.google.com/a/macros/x/exec'));
  assert.deepEqual(ev.map(e => [e.key, e.title, e.allDay, e.start, e.end]), [
    ['tech', '✓ Tech · Riley · 2361 Example St SW #4', false, '2026-11-23 09:00', '2026-11-23 13:00'],
    ['drywall', 'Drywall / plaster · Matt Luschas · 2361 Example St SW #4', true, '2026-11-24', '2026-11-26'],
    ['paint', 'Paint · Trevor · 2361 Example St SW #4 [Reschedule]', true, '2026-11-27', '2026-11-28'],
    ['clean', 'Clean · no vendor · 2361 Example St SW #4 [Not booked]', false, '2026-11-30 13:30', '2026-11-30 21:30'],
    ['clean#2', 'Clean · Up & Up · 2361 Example St SW #4', true, '2026-11-30', '2026-12-01'],
    ['_rentready', 'Rent ready · 2361 Example St SW #4', true, '2026-11-30', '2026-12-01']
  ]);
  // Rent ready only on the Rent ready event (R5.4)
  assert.equal(ev[1].description, 'Status: Confirmed\nWO: 18171-1\nGPM Turns: https://script.google.com/a/macros/x/exec');
  assert.equal(ev[5].description, 'WO: 18171-1\nRent ready: Mon Nov 30\nGPM Turns: https://script.google.com/a/macros/x/exec');
  ev.forEach(e => console.log('  ' + e.title));
  // hash: stable, changes when the event changes
  const url = 'https://script.google.com/a/macros/x/exec';
  assert.equal(D.eventHash(ev[0]), D.eventHash(plain(D.calendarEvents(turn, url))[0]));
  // a rent-ready change rewrites only the Rent ready event
  const moved = Object.assign({}, turn, { rent_ready_date: '2026-12-01' });
  const ev2 = plain(D.calendarEvents(moved, url));
  assert.deepEqual(ev2.slice(0, 5).map(D.eventHash), ev.slice(0, 5).map(D.eventHash));
  assert.notEqual(D.eventHash(ev2[5]), D.eventHash(ev[5]));
  turn.steps[0].status = 'booked';
  assert.notEqual(D.eventHash(ev[0]), D.eventHash(plain(D.calendarEvents(turn, url))[0]));
  assert.deepEqual(plain(D.calendarEvents({ steps: [] }, '')), []);
});

// ---------- Round 5: Fix line wording + rooms_off ----------
t('(R5.1) fix line: note alone when it names the item, else "<Item> - <note>"', () => {
  assert.equal(D.fixText_('Faucet', 'New one'), 'Faucet - new one.');
  assert.equal(D.fixText_('Countertops', 'Stain'), 'Countertops - stain.');
  assert.equal(D.fixText_('Window blinds', 'Missing blinds on one window'), 'Missing blinds on one window.'); // Spencer's sample
  assert.equal(D.fixText_('Window blinds', 'replace blind'), 'Replace blind.');                               // plural-insensitive
  assert.equal(D.fixText_('Cabinets / drawers', 'Cabinets stay open'), 'Cabinets stay open.');
  assert.equal(D.fixText_('Tub faucet', 'Crack in tile around tub faucet'), 'Crack in tile around tub faucet.');
  assert.equal(D.fixText_('GFCI protecting', 'GFCI trips'), 'GFCI trips.');
  assert.equal(D.fixText_('Outlet / switch covers', 'GFCI missing'), 'Outlet / switch covers - GFCI missing.'); // keeps caps
  assert.equal(D.fixText_('2 key min', 'only one key'), 'Only one key.');
  assert.equal(D.fixText_('Disposal', ''), 'Disposal.');
  assert.equal(D.fixText_('Faucet', 'leaks!'), 'Faucet - leaks!');
});

// Approximates Matt's 151 Sweet test email ("Kitchen: New one. Stain.").
function sweet151() {
  return {
    id: 's', property_label: '151 Sweet St NE', unit_label: 'Unit 1', af_wo_number: '18300-1',
    tech_prep: {
      done_by: 'Spencer', bedrooms: '1', bathrooms: '1', rekey: 'OK as is', keys_entry: 1, keys_charge: true,
      rooms_off: ['basement'],
      checklist: {
        exterior: { 0: { s: 'fix', note: 'Button broken' } },
        living: { 3: { s: 'fix', note: 'Missing blinds on one window', charge: true } },
        kitchen: { 3: { s: 'fix', note: 'New one' }, 10: { s: 'fix', note: 'Stain' }, 11: { s: 'fix', note: 'Cabinets stay open' } },
        basement: { 1: { s: 'fix', note: 'No filter' }, 2: { s: 'nc', note: 'tenant boxes' } },     // room off: skipped
        bath1: { 9: { s: 'fix', note: 'Loose toilet seat' }, 15: { s: 'fix', note: 'missing 2' }, 4: { s: 'fix' } },
        bed1: { 1: { s: 'nc', note: 'tenant asleep' } }
      }
    }
  };
}

const EXPECTED_151 = [
  'Exterior: Garage opener - button broken.',
  '',
  'Living room: Missing blinds on one window. (Charge Tenant)',
  '',
  'Kitchen: Faucet - new one. Countertops - stain. Cabinets stay open.',
  '',
  'Bathroom: Shower caulk. Loose toilet seat. Outlet / switch covers - missing 2.',
  '',
  'Keys: 1 entry key left (2 required). (Charge Tenant)',
  '',
  '---- Not for the work order ----',
  '',
  'Not checked at the PMI:',
  '- Bedroom: Window panes (tenant asleep)',
  '',
  'Filled by: Spencer'
].join('\n');

t('(R5.1+2) 151 Sweet re-rendered; rooms_off skips fix + not-checked lines', () => {
  const d = D.describeTechPrep(sweet151(), D.CHECK_ROOMS_SERVER, {});
  assert.equal(d.text, EXPECTED_151);
  console.log('\n' + d.text + '\n');
  const on = sweet151(); delete on.tech_prep.rooms_off;
  const t2 = D.describeTechPrep(on, D.CHECK_ROOMS_SERVER, {}).text;
  assert.ok(t2.includes('Basement: No filter.'));
  assert.ok(t2.includes('- Basement: Washer (tenant boxes)'));
  on.tech_prep.rooms_off = { basement: true, bath1: false }; // object form works too
  assert.equal(D.describeTechPrep(on, D.CHECK_ROOMS_SERVER, {}).text, EXPECTED_151);
});

t('(V1) paste = the email text above the divider, nothing below it', () => {
  const d = D.describeTechPrep(example2361(), D.CHECK_ROOMS_SERVER, {});
  assert.equal(d.paste, d.text.split('\n\n---- Not for the work order ----')[0]);
  assert.ok(!/Not for the work order|Parts to order|Filled by/.test(d.paste));
});

t('(V1) Porch light is the LAST Exterior item (answers are stored by index)', () => {
  const ext = D.CHECK_ROOMS_SERVER.find(r => r.id === 'exterior').items;
  assert.equal(ext[ext.length - 1], 'Porch light');
  assert.equal(ext.indexOf('Garage / storage room for items left behind'), 4);
});

t('(11/11) Eastpointe measure day becomes its own calendar event', () => {
  const ev = plain(D.calendarEvents({ property_label: '900 Leonard St NW', unit_label: '108', rent_ready_date: '2026-12-10',
    steps: [{ key: 'flooring', label: 'Flooring', vendor: 'Eastpointe Interiors', start: '2026-12-02', end: '2026-12-02', status: 'booked', measure: '2026-11-25' }] }, ''));
  const m = ev.find(e => e.key.indexOf('_measure') === 0);
  assert.equal(m.title, 'Flooring measure · Eastpointe Interiors · 900 Leonard St NW 108');
  assert.equal(m.start, '2026-11-25');
});

t('(12/09) email link opens the turn on its Scope tab; no/odd id = plain app link', () => {
  const id = 'abcdef12-3456-4789-8abc-def012345678';
  const m = plain(D.buildScheduleMail({ id, property_label: '547 Cherry St SE', unit_label: '6C' }, 'x', ''));
  assert.ok(m.text.endsWith('\n\nOpen this turn (scope): https://gpmatt.github.io/gpm-turns/?turn=' + id + '&tab=scope'), m.text);
  assert.ok(m.html.includes('<a href="https://gpmatt.github.io/gpm-turns/?turn=' + id + '&amp;tab=scope">'), m.html);
  assert.equal(D.turnLink({ id: 'x"><script>' }), D.LINK_URL);
  assert.equal(D.turnLink(null), D.LINK_URL);
});

t('(E2) schedule email: To Jason + Spencer, cc Matt, test switch respected', () => {
  const r = plain(D.buildScheduleMail({ property_label: '547 Cherry St SE', unit_label: '108', move_out_date: '2026-12-15' }, 'line 1', ''));
  assert.deepEqual(r.to, TEAM);
  assert.deepEqual(r.cc, ['matt@greenpropertymgt.com']);
  assert.equal(r.subject, 'Turn: 547 Cherry St SE 108');
  assert.equal(r.text, 'PMI Scope submitted: turn schedule\n\nline 1\n\nTurn schedule: ' + D.LINK_URL);
  assert.ok(r.html.includes('<a href="' + D.LINK_URL + '">'), r.html);
  const tst = plain(D.buildScheduleMail({ property_label: 'x' }, 'line 1', 'matt@greenpropertymgt.com'));
  assert.deepEqual(tst.to, ['matt@greenpropertymgt.com']); assert.deepEqual(tst.cc, []);
  assert.equal(tst.subject, '[TEST] Turn: x');
  assert.equal(tst.text, 'TEST: real recipients would be To: jason@greenpropertymgt.com, spencer@greenpropertymgt.com; Cc: matt@greenpropertymgt.com\n\nPMI Scope submitted: turn schedule\n\nline 1\n\nTurn schedule: ' + D.LINK_URL);
});

t('(Run 2b B8) buffer days are all-day calendar events on flagged turns only', () => {
  const base = { property_label: '90 Wealthy St SE', unit_label: '2', move_out_date: '2026-11-25', rent_ready_date: '2026-12-01',
    steps: [{ key: 'tech', label: 'Tech', vendor: 'Riley', start: '2026-11-30', end: '2026-11-30', status: 'open' }] };
  const old = plain(D.calendarEvents(Object.assign({ scope: {} }, base), ''));
  assert.deepEqual(old.map(e => e.key), ['tech', '_rentready']);
  const ev = plain(D.calendarEvents(Object.assign({ scope: { buffers: true } }, base), ''));
  assert.deepEqual(ev.map(e => e.key), ['tech', '_buffer_start', '_buffer_end', '_rentready']);
  const s = ev[1], e = ev[2];
  assert.deepEqual([s.title, s.allDay, s.start, s.end], ['Buffer: trash-out if needed – 90 Wealthy St SE 2', true, '2026-11-27', '2026-11-28']); // skips Thanksgiving
  assert.deepEqual([e.title, e.allDay, e.start, e.end], ['Buffer: final unit check – 90 Wealthy St SE 2', true, '2026-12-01', '2026-12-02']);
  assert.deepEqual(plain(D.calendarEvents(Object.assign({ scope: { buffers: true, skip_buffer_start: true } }, base), '')).map(e => e.key), ['tech', '_buffer_end', '_rentready']);
  assert.deepEqual(plain(D.calendarEvents(Object.assign({ scope: { buffers: true, skip_buffer_end: true } }, base), '')).map(e => e.key), ['tech', '_buffer_start', '_rentready']);
  assert.equal(plain(D.calendarEvents(Object.assign({ scope: { buffers: true } }, base, { move_out_date: '2026-11-20' }), ''))[1].start, '2026-11-23'); // Fri -> Mon
});

t('(11/30) room note lands on that room\'s WO line, even with no fixes', () => {
  const x = example2361();
  x.tech_prep.room_notes = { kitchen: 'pantry door off track', living: 'ceiling fan wobbles' };
  const d = D.describeTechPrep(x, D.CHECK_ROOMS_SERVER, {});
  assert.ok(d.paste.includes('Kitchen: Cabinets stay open. Note: Pantry door off track.'), d.paste);
  assert.ok(d.paste.includes('Living room: Note: Ceiling fan wobbles.'), d.paste);
});

t('(11/30) deposit PM dropdown matches PM_EMAILS', () => {
  const f = cfg.FORMS.moveout.sections.flatMap(s => s.fields).find(f => f.id === 'deposit_pm');
  assert.deepEqual(f.options.slice().sort(), Object.keys(plain(D.PM_EMAILS)).sort());
});

t('(11/30) deposit email: PM To, cc Spencer + Matt, charges + waived + notes + keys/photos', () => {
  const turn = { id: 'abcdef123456', property_label: 'Victory on Leonard', unit_label: '#204', af_wo_number: '555-1', move_out_date: '2026-11-20',
    move_out_check: { submitted_at: 'x', done_by: 'Spencer', done_date: '2026-11-21', deposit_pm: 'Blake', keys_received: true, photos_whole_unit: false,
      deposit_notes: 'Tenant left a couch', damages: [
        { src: 'tech', desc: 'Window blinds: Replace blinds', room: 'Bedroom', charge: true, note: '$40' },
        { src: 'scope', desc: 'Carpet stain', room: 'Living room', charge: false, note: '' },
        { src: 'moveout', desc: '', room: '', charge: null }] } };
  const m = plain(D.buildDepositMail(turn, ''));
  assert.deepEqual(m.to, ['blake@greenpropertymgt.com']);
  assert.deepEqual(m.cc, ['spencer@greenpropertymgt.com', 'matt@greenpropertymgt.com']);
  assert.equal(m.subject, 'Security deposit: Victory on Leonard #204 · #ABCDEF');
  ['Charge the tenant:\n- Window blinds: Replace blinds (Bedroom): $40', 'Reviewed, NOT charged:\n- Carpet stain (Living room)',
   'Deposit notes:\nTenant left a couch', 'Keys received: Yes', 'photographed (on the WO): No', '(WO 555-1)', 'Move-out: Fri Nov 20']
    .forEach(s => assert.ok(m.text.includes(s), s + '\n---\n' + m.text));
  assert.ok(m.text.endsWith('\n\n' + (D.turnLink(turn) === D.LINK_URL ? 'Turn schedule: ' : 'Open this turn (scope): ') + D.turnLink(turn)));
  // no charges = release the full deposit; test switch = only the test address
  turn.move_out_check.damages = [];
  const t2 = plain(D.buildDepositMail(turn, 'matt@greenpropertymgt.com'));
  assert.ok(t2.text.includes('No tenant charges. Release the full deposit.'));
  assert.deepEqual(t2.to, ['matt@greenpropertymgt.com']); assert.deepEqual(t2.cc, []);
  assert.ok(t2.subject.startsWith('[TEST] '));
  turn.move_out_check.deposit_pm = '';
  assert.throws(() => D.buildDepositMail(turn, ''), /Pick the PM/);
});

console.log(n + ' tests passed');

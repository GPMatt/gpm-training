// Local tests for the PM app page (../lead-responder/PmAppPage.html).
//
//   node run-tests.js
//
// Runs the page's script against a minimal fake DOM and a fake google.script;
// nothing touches Google. All data is made up. Lives outside lead-responder on
// purpose: clasp pushes every .js under that folder.

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const PAGE = fs.readFileSync(path.join(__dirname, '..', 'lead-responder', 'PmAppPage.html'), 'utf8');
const SCRIPT = PAGE.match(/<script>([\s\S]*)<\/script>/)[1];

const unesc = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');

// ---------- fake DOM: only what the page uses ----------

function element(id) {
  let html = '', value = '', options = null, links = [];
  return {
    id, style: {}, disabled: false, checked: false, textContent: '', onclick: null, onchange: null,
    classList: { add() {}, remove() {} },
    insertAdjacentHTML(_, h) { html = h + html; },
    get innerHTML() { return html; },
    set innerHTML(h) {
      html = String(h);
      links = (html.match(/<a\s[^>]*>/g) || []).map(tag => ({ tag, target: '', rel: '' }));
      const found = html.match(/<option[^>]*>[^<]*/g);
      if (found) {
        options = found.map(o => { const v = o.match(/value="([^"]*)"/); return unesc(v ? v[1] : o.replace(/<option[^>]*>/, '')); });
        value = options[0];
      }
    },
    // Like a real <select>: a value with no matching option selects nothing.
    get value() { return value; },
    set value(v) { value = options && !options.includes(String(v)) ? '' : String(v); },
    querySelectorAll() { return links; }
  };
}

function load(opts = {}) {
  const els = {}, calls = [], timers = [], confirms = [], alerts = [], later = [];
  const $ = id => {
    if (id === 'retryBtn' && !els.topMsg.innerHTML.includes('id="retryBtn"')) return null;
    return els[id] || (els[id] = element(id));
  };
  const radios = { Status: ['Off', 'Test', 'Live'], ShowingMode: ['auto', 'custom', 'off'] };
  Object.keys(radios).forEach(n => { radios[n] = radios[n].map(value => ({ name: n, value, checked: false })); });
  const listeners = {};
  const document = {
    getElementById: $,
    querySelectorAll(sel) { const m = sel.match(/name=(\w+)/); return m ? radios[m[1]] : []; },
    querySelector(sel) { return radios[sel.match(/name=(\w+)/)[1]].find(r => r.checked) || null; },
    addEventListener(type, fn) { listeners[type] = fn; }
  };

  const runner = (ok, bad) => new Proxy({}, {
    get(_, key) {
      if (key === 'withSuccessHandler') return f => runner(f, bad);
      if (key === 'withFailureHandler') return f => runner(ok, f);
      return (...args) => { calls.push({ fn: key, args, ok, bad }); };
    }
  });

  // Browser history as Google exposes it to the sandboxed page.
  const hist = { stack: [{ ...(opts.address || {}) }], i: 0, handler: null, log: [] };
  const fire = () => hist.handler && hist.handler({ state: {}, location: { parameter: { ...hist.stack[hist.i] } } });
  const write = how => (state, params) => {
    hist.log.push(how);
    if (how === 'push') { hist.stack.splice(hist.i + 1); hist.stack.push({ ...params }); hist.i++; }
    else hist.stack[hist.i] = { ...params };
    if (opts.fireOnPush) fire();
  };
  const script = { run: runner() };
  if (!opts.noHistory) {
    script.history = { push: write('push'), replace: write('replace'), setChangeHandler: f => { hist.handler = f; } };
    script.url = { getLocation: f => later.push(() => f({ parameter: { ...hist.stack[hist.i] } })) };
  }

  const ctx = {
    document, google: { script },
    confirm: text => { confirms.push(text); return ctx.answer; },
    alert: text => alerts.push(text),
    setTimeout: fn => timers.push(fn), clearTimeout: n => { timers[n - 1] = null; },
    answer: true
  };
  vm.createContext(ctx);
  vm.runInContext(SCRIPT, ctx);

  const app = {
    ctx, $, calls, confirms, alerts, hist, radios,
    get S() { return ctx.S; },
    get here() { return hist.stack[hist.i]; },
    pending: fn => calls.filter(c => c.fn === fn && !c.done),
    answer(fn, value, failed) {
      const c = app.pending(fn)[0];
      assert(c, 'no pending ' + fn);
      c.done = true;
      (failed ? c.bad : c.ok)(value);
      return c;
    },
    timeout() { timers.splice(0, timers.length, ...timers.map(f => (f && f(), null))); },
    init(data) { app.answer('pmAppInit', data || INIT); later.splice(0).forEach(f => f()); },
    pick(name) { $('prop').value = name; $('prop').onchange(); },
    load(name) { app.answer('pmAppLoad', view(name)); },
    open(name) { app.pick(name); app.load(name); },
    type() { listeners.input({ target: { closest: () => true } }); $('About').value = 'typed'; },
    back() { hist.i--; fire(); },
    forward() { hist.i++; fire(); },
    shown: () => $('work').style.display === 'grid' ? $('formTitle').textContent : ''
  };
  return app;
}

// ---------- made-up data ----------

const INIT = {
  user: 'pat@example.com', directoryUrl: 'https://example.com/directory',
  pms: [{ name: 'Pat Example', email: 'pat@example.com' }, { name: 'Sam Sample', email: 'sam@example.com' }],
  properties: [
    { name: 'Alder Court', pm: 'Pat Example', status: 'Off' },
    { name: 'Birch Flats', pm: 'Pat Example', status: 'Live' },
    { name: 'Cedar & Co', pm: 'Sam Sample', status: '' }
  ]
};

function view(name) {
  return {
    name, row: { Status: 'Off', ShowingMode: 'auto', PM: 'Pat Example', PMEmail: 'pat@example.com' }, missing: [], notes: [],
    voteColumn: true, defaults: { CreditMin: '600', IncomeMultiple: '3', CosignerPolicy: '' }, missingFields: [],
    units: [], totalUnits: 0, subject: 'Hello', bookable: 0, shownCount: 0, lastReviewed: '',
    html: '<p><a href="https://example.com/a">Apply</a> <a href="https://example.com/b" style="x">Book</a></p>'
  };
}

// ---------- tests ----------

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('no property in the address: start, nothing written', () => {
  const a = load(); a.init();
  assert.strictEqual(a.$('who').value, 'Pat Example');
  assert.strictEqual(a.shown(), '');
  assert.strictEqual(a.pending('pmAppLoad').length, 0);
  assert.strictEqual(a.hist.log.length, 0);
});

test('opening with a property in the address lands on it', () => {
  const a = load({ address: { pm: 'Pat Example', property: 'Birch Flats' } }); a.init();
  a.load('Birch Flats');
  assert.strictEqual(a.shown(), 'Birch Flats');
  assert.strictEqual(a.$('prop').value, 'Birch Flats');
  assert.strictEqual(a.hist.log.length, 0);
});

test('opening another PM\'s property without a name ticks "show every property"', () => {
  const a = load({ address: { property: 'Cedar & Co' } }); a.init();
  a.load('Cedar & Co');
  assert.strictEqual(a.$('showAll').checked, true);
  assert.strictEqual(a.$('prop').value, 'Cedar & Co');
});

test('unknown property: start, plain note, address cleaned', () => {
  const a = load({ address: { property: 'Gone <Towers>' } }); a.init();
  assert.strictEqual(a.shown(), '');
  assert.strictEqual(a.pending('pmAppLoad').length, 0);
  assert(a.$('topMsg').innerHTML.includes('not in the list any more'));
  assert(a.$('topMsg').innerHTML.includes('&lt;Towers&gt;'));
  assert(!('property' in a.here));
});

test('picking pushes; Back and Forward follow', () => {
  const a = load(); a.init();
  a.open('Alder Court'); a.open('Birch Flats');
  assert.deepStrictEqual(a.hist.log, ['push', 'push']);
  a.back(); a.load('Alder Court');
  assert.strictEqual(a.shown(), 'Alder Court');
  a.back();
  assert.strictEqual(a.shown(), '');
  assert.strictEqual(a.$('prop').value, '');
  a.forward(); a.load('Alder Court');
  assert.strictEqual(a.shown(), 'Alder Court');
  assert.strictEqual(a.hist.log.length, 2);
});

test('change handler firing on push/replace does nothing extra', () => {
  const a = load({ fireOnPush: true }); a.init();
  a.$('who').value = 'Sam Sample'; a.$('who').onchange();
  a.$('who').value = 'Pat Example'; a.$('who').onchange();
  a.open('Alder Court');
  assert.strictEqual(a.calls.filter(c => c.fn === 'pmAppLoad').length, 1);
  a.type(); a.ctx.answer = false;
  a.back();
  assert.strictEqual(a.confirms.length, 1);
  assert.strictEqual(a.here.property, 'Alder Court');
});

test('unsaved edits, Back, Cancel: stays put and the address is restored', () => {
  const a = load(); a.init();
  a.open('Alder Court'); a.open('Birch Flats'); a.type();
  a.ctx.answer = false;
  a.back();
  assert.strictEqual(a.confirms[0], 'You have unsaved changes. Switch property and lose them?');
  assert.strictEqual(a.shown(), 'Birch Flats');
  assert.strictEqual(a.$('About').value, 'typed');
  assert.strictEqual(a.here.property, 'Birch Flats');
  assert.strictEqual(a.pending('pmAppLoad').length, 0);
});

test('unsaved edits, Back, OK: discards and loads', () => {
  const a = load(); a.init();
  a.open('Alder Court'); a.open('Birch Flats'); a.type();
  a.back(); a.load('Alder Court');
  assert.strictEqual(a.confirms.length, 1);
  assert.strictEqual(a.shown(), 'Alder Court');
  assert.strictEqual(a.S.dirty, false);
});

test('unsaved edits, dropdown, Cancel: nothing changes', () => {
  const a = load(); a.init();
  a.open('Alder Court'); a.type(); a.ctx.answer = false;
  a.pick('Birch Flats');
  assert.strictEqual(a.$('prop').value, 'Alder Court');
  assert.strictEqual(a.here.property, 'Alder Court');
  assert.strictEqual(a.hist.log.length, 1);
});

test('late answer for an earlier property is dropped', () => {
  const a = load(); a.init();
  a.pick('Alder Court'); a.pick('Birch Flats');
  const first = a.pending('pmAppLoad')[0];
  a.pending('pmAppLoad')[1].ok(view('Birch Flats'));
  first.ok(view('Alder Court'));
  assert.strictEqual(a.shown(), 'Birch Flats');
});

test('Back to the property still on screen cancels the load and keeps edits', () => {
  const a = load(); a.init();
  a.open('Alder Court'); a.pick('Birch Flats'); a.type();
  a.back();
  assert.strictEqual(a.confirms.length, 0);
  a.load('Birch Flats');
  assert.strictEqual(a.shown(), 'Alder Court');
  assert.strictEqual(a.$('About').value, 'typed');
});

test('changing name while loading still shows the property that was asked for', () => {
  const a = load(); a.init();
  a.pick('Alder Court');
  a.$('showAll').checked = true; a.$('showAll').onchange();
  a.load('Alder Court');
  assert.strictEqual(a.shown(), 'Alder Court');
  assert.strictEqual(a.$('prop').value, 'Alder Court');
});

test('failed load goes back to what is on screen and can be retried', () => {
  const a = load(); a.init();
  a.open('Alder Court'); a.pick('Birch Flats');
  a.answer('pmAppLoad', new Error('boom'), true);
  assert.strictEqual(a.$('prop').value, 'Alder Court');
  assert.strictEqual(a.here.property, 'Alder Court');
  a.$('retryBtn').onclick(); a.load('Birch Flats');
  assert.strictEqual(a.shown(), 'Birch Flats');
  assert.strictEqual(a.here.property, 'Birch Flats');
});

test('a load that never answers times out; its late answer is ignored', () => {
  const a = load(); a.init();
  a.pick('Alder Court'); a.timeout();
  assert(a.$('topMsg').innerHTML.includes('Try again'));
  a.load('Alder Court');
  assert.strictEqual(a.shown(), '');
});

test('preview links open in a new tab', () => {
  const a = load(); a.init(); a.open('Alder Court');
  const links = a.$('mailBody').querySelectorAll('a');
  assert.strictEqual(links.length, 2);
  links.forEach(l => { assert.strictEqual(l.target, '_blank'); assert.strictEqual(l.rel, 'noopener noreferrer'); });
});

test('init failure shows Try again, and it works', () => {
  const a = load({ address: { property: 'Birch Flats' } });
  a.answer('pmAppInit', new Error('boom'), true);
  assert(a.$('topMsg').innerHTML.includes('did not load'));
  assert.strictEqual(a.$('who').value, '');
  a.$('retryBtn').onclick(); a.init(); a.load('Birch Flats');
  assert.strictEqual(a.shown(), 'Birch Flats');
});

test('init that never answers times out with Try again', () => {
  const a = load(); a.timeout();
  assert(a.$('topMsg').innerHTML.includes('Try again'));
});

test('a late preview never lands on another property', () => {
  const a = load(); a.init(); a.open('Alder Court');
  a.$('previewBtn').onclick(); a.open('Birch Flats');
  a.answer('pmAppPreview', view('Alder Court'));
  assert.strictEqual(a.S.view.name, 'Birch Flats');
  assert.strictEqual(a.$('saveBtn').disabled, false);
});

test('a late save updates the list but not the screen; a failure is still reported', () => {
  const a = load(); a.init(); a.open('Alder Court');
  a.$('saveBtn').onclick(); a.open('Birch Flats');
  const saved = view('Alder Court'); saved.row.Status = 'Test';
  a.answer('pmAppSave', { ok: true, changed: 1, view: saved });
  assert.strictEqual(a.S.view.name, 'Birch Flats');
  assert.strictEqual(a.S.init.properties[0].status, 'Test');
  a.$('saveBtn').onclick(); a.open('Alder Court');
  a.answer('pmAppSave', { ok: false, errors: ['Nope.'] });
  assert(a.alerts[0].includes('Birch Flats was not saved: Nope.'));
});

test('a save that never answers says to check before saving again', () => {
  const a = load(); a.init(); a.open('Alder Court');
  a.$('saveBtn').onclick(); a.timeout();
  assert(a.$('formMsg').innerHTML.includes('may or may not have gone through'));
  assert.strictEqual(a.$('saveBtn').disabled, false);
});

test('history API missing: app works as before', () => {
  const a = load({ noHistory: true }); a.init();
  a.open('Alder Court'); a.open('Birch Flats');
  assert.strictEqual(a.shown(), 'Birch Flats');
  a.pick('');
  assert.strictEqual(a.shown(), '');
});

let failed = 0;
tests.forEach(([name, fn]) => {
  try { fn(); console.log('ok   ' + name); }
  catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + e.message); }
});
console.log('\n' + (tests.length - failed) + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);

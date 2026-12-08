// RETIRED 2026-12 (Property rollout stage 3). The Wednesday proposal (email +
// ?review= page with Apply Add/Remove that wrote the Truth tab) is gone: new
// properties now come in through the Property Directory, and P22 reads the
// directory on every sync (Code.js readDirectory_). What is left here keeps old
// email links harmless and holds propertyAddress_ (used by Code.js).

const RETIRED_MESSAGE = 'Retired: new properties now come in through the Property Directory.';

// Called by doGet (Api.js) for ?review=<token>: just says it's retired.
function reviewPage_(token) {
  return HtmlService.createHtmlOutput(
    '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<body style="font:16px -apple-system,Segoe UI,Arial,sans-serif;padding:24px;max-width:600px">' +
    '<h2>Cunningham list update</h2><p>' + RETIRED_MESSAGE + '</p></body>')
    .setTitle('Cunningham list update');
}

// Old review pages may still be open in a browser; Apply must do nothing.
function applyProposal(token, decisions) {
  throw new Error(RETIRED_MESSAGE);
}

// "2159 Galewood - 2159 Galewood Ave SW Wyoming, MI 49509" -> full address.
function propertyAddress_(p) {
  const name = String(p.af_property_name || '');
  const tail = name.includes(' - ') ? name.slice(name.lastIndexOf(' - ') + 3) : name;
  return normalizeAddress_(tail) || normalizeAddress_(name) || p.canonical_address;
}

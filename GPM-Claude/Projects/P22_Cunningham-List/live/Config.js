// Cunningham property list (sheet + API), built from the Property Directory.
// Bound to the "Property Manager & Tech Assignments" sheet (Truth tab is now a
// protected mirror; P22 no longer reads or writes it).

const CONFIG = {
  TAB: 'Truth',   // only Sync.js onTruthEdit still names it

  // Leave blank until Blake confirms the address. While blank, the weekly
  // list goes to REPORT_TO only (dry run) and nothing reaches Cunningham.
  CUNNINGHAM_EMAIL: 'support@newtownanswering.com',

  REPORT_TO: 'matt@greenpropertymgt.com',

  // Named in the Cunningham email as the person to contact; replies go here too.
  CONTACT_NAME: 'Blake Roush',
  CONTACT_EMAIL: 'blake@greenpropertymgt.com',
  EXPORT_FOLDER_NAME: 'Cunningham Property Lists',

  // Properties we don't manage are archived in the GPM Property Directory
  // (Supabase public.property_archive); P22 reads that list (Matt, 2026-12-04).

  // Extra street addresses of a property now live in the Property Directory
  // (Supabase property_street, seeded from the old EXTRA_ADDRESSES list), and
  // each inherits its property's PM. Prairie Winds homes are not in the directory
  // as separate properties, so they stay off the list (Matt).
};

// Script Properties needed: SUPABASE_URL, SUPABASE_SERVICE_KEY

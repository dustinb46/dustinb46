// Search and Google Maps links for the home page map.
//
// searchMap() turns one search box entry into the list of plant codes the
// map should light up: plant name, city, state, operator or code (the same
// full-text index the /search page uses), any alias code, and brands, which
// are followed through their plant mappings to the plants that make them.
//
// googleMapsLink() builds the "see it from above" link for a plant. No API
// key: it is a plain Google Maps address.

const MAX_RESULTS = 200;

function ftsQuery(raw) {
  // Quote each token so dashes and quotes in user input can't break FTS5.
  return String(raw || '')
    .split(/\s+/)
    .filter(Boolean)
    .map(t => `"${t.replace(/"/g, '""')}"*`)
    .join(' ');
}

function round6(n) { return Math.round(n * 1e6) / 1e6; }

// Google Maps finds a plant by its name and address far better than our own
// pins do: many pins only know the town, and even street-address pins from
// the free geocoder can land a few blocks off. So the link hands Google the
// name and address and asks for the satellite layer (t=k). Google drops the
// pin on the plant itself. With no name to search, fall back to the pin.
function googleMapsLink({ lat, lon, hasAddress, name, address, city, state }) {
  const query = [name, address, city, state].filter(Boolean).join(' ');
  if (name && query) {
    return {
      precise: !!hasAddress,
      url: 'https://www.google.com/maps?q=' + encodeURIComponent(query) + '&t=k',
    };
  }
  if (Number.isFinite(lat) && Number.isFinite(lon)) {
    const center = `${round6(lat)},${round6(lon)}`;
    return {
      precise: false,
      url: 'https://www.google.com/maps/@?api=1&map_action=map&center='
        + encodeURIComponent(center) + '&zoom=18&basemap=satellite',
    };
  }
  return null;
}

// ---- Word matching ---------------------------------------------------
//
// Every plant gets one bag of words: its name, operator, code, street,
// mailing town, state, the Wisconsin license holder's county and town (kept
// on the license alias: "Saputo Alto" is a Waupun mailing address in the
// Town of Alto), any other code, and the brands made there. A search
// matches a plant when every word in it starts a word in that bag, in any
// order, any case. When no plant has every word, the plants with the most
// words come back as close matches.

const STATE_NAMES = {
  AL: 'alabama', AK: 'alaska', AZ: 'arizona', AR: 'arkansas', CA: 'california',
  CO: 'colorado', CT: 'connecticut', DE: 'delaware', FL: 'florida', GA: 'georgia',
  HI: 'hawaii', ID: 'idaho', IL: 'illinois', IN: 'indiana', IA: 'iowa', KS: 'kansas',
  KY: 'kentucky', LA: 'louisiana', ME: 'maine', MD: 'maryland', MA: 'massachusetts',
  MI: 'michigan', MN: 'minnesota', MS: 'mississippi', MO: 'missouri', MT: 'montana',
  NE: 'nebraska', NV: 'nevada', NH: 'new hampshire', NJ: 'new jersey',
  NM: 'new mexico', NY: 'new york', NC: 'north carolina', ND: 'north dakota',
  OH: 'ohio', OK: 'oklahoma', OR: 'oregon', PA: 'pennsylvania', RI: 'rhode island',
  SC: 'south carolina', SD: 'south dakota', TN: 'tennessee', TX: 'texas', UT: 'utah',
  VT: 'vermont', VA: 'virginia', WA: 'washington', WV: 'west virginia',
  WI: 'wisconsin', WY: 'wyoming', PR: 'puerto rico',
};

// Words that mean the same thing get one spelling on both sides.
const SAME = {
  saint: 'st', ste: 'st', mount: 'mt', fort: 'ft', cooperative: 'coop',
  cooperatives: 'coop', coops: 'coop', company: 'co', corporation: 'corp',
  incorporated: 'inc', and: '&',
};
// Words a person adds that say nothing about which plant they mean.
const FILLER = new Set(['in', 'at', 'the', 'of', 'near', 'plant', 'plants', 'by', '&']);

function words(text) {
  return String(text || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/co-op/g, 'coop')
    .replace(/[’']/g, '')
    .split(/[^a-z0-9&]+/)
    .filter(Boolean)
    .map(w => SAME[w] || w);
}

function queryWords(raw) {
  const all = words(raw);
  const kept = all.filter(w => !FILLER.has(w));
  return kept.length ? kept : all;
}

const INDEX_TTL_MS = 10 * 60 * 1000;
const indexCache = new WeakMap();

function buildIndex(db) {
  const plants = db.prepare(`
    SELECT id, plant_code, name, address, city, state, parent_company,
           lat IS NOT NULL AND lon IS NOT NULL AS has_pin
    FROM plants`).all();
  const extra = new Map();
  const push = (id, text) => {
    if (!text) return;
    if (!extra.has(id)) extra.set(id, []);
    extra.get(id).push(text);
  };
  for (const a of db.prepare('SELECT plant_id, code, notes FROM plant_code_aliases').all()) {
    push(a.plant_id, a.code);
    push(a.plant_id, a.notes);
  }
  for (const b of db.prepare(`SELECT pb.plant_id, b.brand_name FROM plant_brands pb
      JOIN brands b ON b.id = pb.brand_id`).all()) {
    push(b.plant_id, b.brand_name);
  }
  return plants.map(p => {
    const strong = new Set(words([p.name, p.parent_company].join(' ')));
    const place = new Set(words([p.city, STATE_NAMES[(p.state || '').toUpperCase()] || ''].join(' ')));
    const all = new Set([
      ...strong, ...place,
      ...words([p.plant_code, p.address, p.state].join(' ')),
      ...words((extra.get(p.id) || []).join(' ')),
    ]);
    return { code: p.plant_code, strong: [...strong], place: [...place], all: [...all],
             hasPin: !!p.has_pin };
  });
}

function getIndex(db) {
  const hit = indexCache.get(db);
  if (hit && Date.now() - hit.at < INDEX_TTL_MS) return hit.rows;
  const rows = buildIndex(db);
  indexCache.set(db, { at: Date.now(), rows });
  return rows;
}

function resetIndex(db) { indexCache.delete(db); }

const starts = (list, w) => list.some(x => x.startsWith(w));

function scorePlant(row, qw) {
  let hits = 0;
  let score = 0;
  for (const w of qw) {
    if (!starts(row.all, w)) continue;
    hits++;
    score += 1;
    if (starts(row.strong, w)) score += 2;
    if (starts(row.place, w)) score += 1.5;
    if (row.strong.includes(w) || row.place.includes(w)) score += 0.5;
  }
  if (row.hasPin) score += 0.25;
  return { hits, score };
}

function searchMap(db, raw, { limit = MAX_RESULTS } = {}) {
  const q = String(raw || '').trim().slice(0, 120);
  const out = { q, codes: [], brands: [], truncated: false, partial: false };
  if (!q) return out;

  const seen = new Set();
  const add = code => {
    if (!code || seen.has(code)) return;
    if (out.codes.length >= limit) { out.truncated = true; return; }
    seen.add(code);
    out.codes.push(code);
  };

  // An exact plant code (or a state/USDA alias of one) goes first.
  const direct = db.prepare('SELECT plant_code FROM plants WHERE plant_code = ? COLLATE NOCASE').get(q);
  if (direct) add(direct.plant_code);
  const alias = db.prepare(`
    SELECT p.plant_code FROM plant_code_aliases a
    JOIN plants p ON p.id = a.plant_id WHERE a.code = ? COLLATE NOCASE`).all(q);
  alias.forEach(r => add(r.plant_code));

  const qw = queryWords(q);
  if (qw.length) {
    const scored = [];
    for (const row of getIndex(db)) {
      const s = scorePlant(row, qw);
      if (s.hits) scored.push({ code: row.code, ...s });
    }
    const full = scored.filter(s => s.hits === qw.length);
    let pick = full;
    if (!full.length && qw.length > 1) {
      // Nothing has every word: offer the plants with the most of them.
      const best = Math.max(0, ...scored.map(s => s.hits));
      pick = best ? scored.filter(s => s.hits === best) : [];
      out.partial = pick.length > 0;
    }
    pick.sort((a, b) => b.score - a.score || a.code.localeCompare(b.code, 'en', { numeric: true }));
    pick.forEach(s => add(s.code));

    // Brands whose name fits the search, for the "includes plants that
    // make ..." line. Their plants are already in the word bags above.
    if (!out.partial) {
      try {
        const brands = db.prepare(`
          SELECT b.id, b.brand_name FROM brands_fts
          JOIN brands b ON b.id = brands_fts.rowid
          WHERE brands_fts MATCH ? ORDER BY rank LIMIT 20`).all(ftsQuery(q));
        const byBrand = db.prepare(`
          SELECT DISTINCT p.plant_code FROM plant_brands pb
          JOIN plants p ON p.id = pb.plant_id WHERE pb.brand_id = ?`);
        for (const b of brands) {
          const codes = byBrand.all(b.id).map(r => r.plant_code);
          if (!codes.length) continue;
          out.brands.push({ name: b.brand_name, codes });
          codes.forEach(add);
        }
      } catch (e) {
        // A query FTS5 can't parse adds no brands.
      }
    }
  }
  return out;
}

module.exports = { searchMap, googleMapsLink, ftsQuery, queryWords, words, resetIndex, MAX_RESULTS };

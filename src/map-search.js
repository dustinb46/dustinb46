// Search and Google Maps links for the home page map.
//
// searchMap() turns one search box entry into the list of plant codes the
// map should light up: plant name, city, state, operator or code (the same
// full-text index the /search page uses), any alias code, and brands, which
// are followed through their plant mappings to the plants that make them.
//
// googleMapsLink() builds the "see it from above" link for a pin. No API key:
// these are plain Google Maps URLs (developers.google.com/maps/documentation/urls).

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

// A pin placed from a street address sits on or near the building, so the
// link opens Google's satellite view right on it. A pin that only knows the
// town would show the middle of town from above, which is no use, so that
// link asks Google to find the plant by name instead; the satellite button
// is one tap away in Google Maps.
function googleMapsLink({ lat, lon, hasAddress, name, address, city, state }) {
  if (hasAddress && Number.isFinite(lat) && Number.isFinite(lon)) {
    const center = `${round6(lat)},${round6(lon)}`;
    return {
      precise: true,
      url: 'https://www.google.com/maps/@?api=1&map_action=map&center='
        + encodeURIComponent(center) + '&zoom=18&basemap=satellite',
    };
  }
  const query = [name, address, city, state].filter(Boolean).join(' ');
  if (!query) return null;
  return {
    precise: false,
    url: 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(query),
  };
}

function searchMap(db, raw, { limit = MAX_RESULTS } = {}) {
  const q = String(raw || '').trim().slice(0, 120);
  const out = { q, codes: [], brands: [], truncated: false };
  if (!q) return out;

  const seen = new Set();
  const add = code => {
    if (!code || seen.has(code)) return;
    if (out.codes.length >= limit) { out.truncated = true; return; }
    seen.add(code);
    out.codes.push(code);
  };

  // An exact plant code (or a state/USDA alias of one) goes first.
  const direct = db.prepare('SELECT plant_code FROM plants WHERE plant_code = ?').get(q);
  if (direct) add(direct.plant_code);
  const alias = db.prepare(`
    SELECT p.plant_code FROM plant_code_aliases a
    JOIN plants p ON p.id = a.plant_id WHERE a.code = ?`).all(q);
  alias.forEach(r => add(r.plant_code));

  const fts = ftsQuery(q);
  if (fts) {
    let plants = [];
    let brands = [];
    try {
      plants = db.prepare(`
        SELECT p.plant_code FROM plants_fts
        JOIN plants p ON p.id = plants_fts.rowid
        WHERE plants_fts MATCH ? ORDER BY rank LIMIT ?`).all(fts, limit + 1);
      brands = db.prepare(`
        SELECT b.id, b.brand_name FROM brands_fts
        JOIN brands b ON b.id = brands_fts.rowid
        WHERE brands_fts MATCH ? ORDER BY rank LIMIT 20`).all(fts);
    } catch (e) {
      // A query FTS5 still can't parse finds nothing rather than erroring.
    }
    plants.forEach(r => add(r.plant_code));

    const byBrand = db.prepare(`
      SELECT DISTINCT p.plant_code FROM plant_brands pb
      JOIN plants p ON p.id = pb.plant_id WHERE pb.brand_id = ?`);
    for (const b of brands) {
      const codes = byBrand.all(b.id).map(r => r.plant_code);
      if (!codes.length) continue;
      out.brands.push({ name: b.brand_name, codes });
      codes.forEach(add);
    }
  }
  return out;
}

module.exports = { searchMap, googleMapsLink, ftsQuery, MAX_RESULTS };

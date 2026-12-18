// Builds the federal milk marketing order layer from the order
// definitions in data/fmmo/marketing-areas.json and Census county shapes.
//
//   NODE_PATH=<dir with topojson-client> node scripts/build-fmmo-areas.js <us-atlas counties-10m.json>
//
// Writes:
//   src/public/fmmo-areas.json   one feature per order (merged counties) plus
//                                one feature per split county, for the map
//                                and for tagging plants (src/fmmo.js)
// and prints a check: every listed county must exist, and no county may sit
// in two orders.
'use strict';
const fs = require('fs');
const path = require('path');
const topo = require('topojson-client');

const FIPS_STATE = {
  '01': 'AL', '02': 'AK', '04': 'AZ', '05': 'AR', '06': 'CA', '08': 'CO', '09': 'CT', '10': 'DE',
  '11': 'DC', '12': 'FL', '13': 'GA', '15': 'HI', '16': 'ID', '17': 'IL', '18': 'IN', '19': 'IA',
  '20': 'KS', '21': 'KY', '22': 'LA', '23': 'ME', '24': 'MD', '25': 'MA', '26': 'MI', '27': 'MN',
  '28': 'MS', '29': 'MO', '30': 'MT', '31': 'NE', '32': 'NV', '33': 'NH', '34': 'NJ', '35': 'NM',
  '36': 'NY', '37': 'NC', '38': 'ND', '39': 'OH', '40': 'OK', '41': 'OR', '42': 'PA', '44': 'RI',
  '45': 'SC', '46': 'SD', '47': 'TN', '48': 'TX', '49': 'UT', '50': 'VT', '51': 'VA', '53': 'WA',
  '54': 'WV', '55': 'WI', '56': 'WY', '72': 'PR',
};

const norm = s => String(s).toLowerCase().replace(/\bsaint\b/g, 'st').replace(/[^a-z]/g, '');

// Independent cities are county-equivalents with FIPS 510-999 in Virginia
// and 510 in Missouri (St. Louis city) and Maryland (Baltimore city).
const isCity = id => /^(51|29|24)/.test(id) && +id.slice(2) >= 510;

function main() {
  const src = process.argv[2];
  if (!src) throw new Error('usage: build-fmmo-areas.js <counties-10m.json>');
  const root = path.join(__dirname, '..');
  const defs = JSON.parse(fs.readFileSync(path.join(root, 'data/fmmo/marketing-areas.json'), 'utf8'));
  const us = JSON.parse(fs.readFileSync(src, 'utf8'));
  const geoms = us.objects.counties.geometries;

  const byState = new Map();
  for (const g of geoms) {
    const st = FIPS_STATE[g.id.slice(0, 2)];
    if (!st) continue;
    if (!byState.has(st)) byState.set(st, []);
    byState.get(st).push(g);
  }
  const find = (st, name, city) => {
    const hits = (byState.get(st) || []).filter(g => norm(g.properties.name) === norm(name) && isCity(g.id) === !!city);
    return hits;
  };

  const assigned = new Map();   // fips -> { order, partial }
  const problems = [];
  const claim = (g, order, partial) => {
    const prev = assigned.get(g.id);
    if (prev) problems.push(`${g.id} ${g.properties.name} is in order ${prev.order} and order ${order}`);
    assigned.set(g.id, { order, partial: partial || null });
  };
  const lookup = (st, names, city, missingOk) => {
    const out = [];
    for (const n of names || []) {
      const hits = find(st, n, city);
      if (hits.length === 1) out.push(hits[0]);
      else if (!missingOk) problems.push(`${st}: ${city ? 'city' : 'county'} "${n}" matched ${hits.length}`);
      else if (!hits.length) console.log(`note: ${st} city "${n}" no longer a separate county-equivalent`);
    }
    return out;
  };

  for (const o of defs.orders) {
    for (const [st, rule] of Object.entries(o.states)) {
      const all = (byState.get(st) || []);
      if (!all.length) { problems.push(`no counties for ${st}`); continue; }
      if (rule === 'all') { all.forEach(g => claim(g, o.id)); continue; }
      if (rule.except) {
        const ex = new Set(lookup(st, rule.except).map(g => g.id));
        all.filter(g => !ex.has(g.id)).forEach(g => claim(g, o.id));
      }
      if (rule.only) lookup(st, rule.only).forEach(g => claim(g, o.id));
      if (rule.cities) lookup(st, rule.cities, true, true).forEach(g => claim(g, o.id));
      for (const [name, text] of Object.entries(rule.partial || {})) {
        lookup(st, [name]).forEach(g => claim(g, o.id, text));
      }
    }
  }

  // Per-state summary for the states any order names.
  const named = new Set(defs.orders.flatMap(o => Object.keys(o.states)));
  for (const st of [...named].sort()) {
    const all = byState.get(st) || [];
    const counts = {};
    let none = [];
    for (const g of all) {
      const a = assigned.get(g.id);
      if (!a) none.push(g.properties.name + (isCity(g.id) ? ' (city)' : ''));
      else counts[a.order + (a.partial ? 'p' : '')] = (counts[a.order + (a.partial ? 'p' : '')] || 0) + 1;
    }
    console.log(`${st} ${all.length}: ${JSON.stringify(counts)}${none.length ? ' outside: ' + none.join(', ') : ''}`);
  }

  // Merge whole counties per order; keep split counties as their own features.
  const round = c => Array.isArray(c[0]) ? c.map(round) : [Math.round(c[0] * 1e4) / 1e4, Math.round(c[1] * 1e4) / 1e4];
  const features = [];
  for (const o of defs.orders) {
    const whole = geoms.filter(g => { const a = assigned.get(g.id); return a && a.order === o.id && !a.partial; });
    const merged = topo.merge(us, whole);
    features.push({ type: 'Feature',
      properties: { order: o.id, name: o.name, color: o.color, kind: 'order' },
      geometry: { type: merged.type, coordinates: round(merged.coordinates) } });
    for (const g of geoms) {
      const a = assigned.get(g.id);
      if (!a || a.order !== o.id || !a.partial) continue;
      const f = topo.feature(us, g);
      features.push({ type: 'Feature',
        properties: { order: o.id, name: o.name, color: o.color, kind: 'split',
                      county: `${f.properties.name} County, ${FIPS_STATE[g.id.slice(0, 2)]}`, part: a.partial },
        geometry: { type: f.geometry.type, coordinates: round(f.geometry.coordinates) } });
    }
  }
  const out = { type: 'FeatureCollection',
    source: defs.source, counties: defs.counties, note: defs.note, features };
  fs.writeFileSync(path.join(root, 'src/public/fmmo-areas.json'), JSON.stringify(out));
  if (problems.length) { console.error(problems.join('\n')); process.exitCode = 1; }
  else console.log(`ok: ${assigned.size} counties in an order, ${features.length} features`);
}

main();

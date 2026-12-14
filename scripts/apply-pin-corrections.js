#!/usr/bin/env node
// Applies data/pins/*.csv pin corrections to the plants table. Safe to run
// on every start: it only writes the listed coordinates. See
// data/pins/README.md for where the coordinates come from.

const fs = require('fs');
const path = require('path');
const { parse } = require('csv-parse/sync');

const PIN_DIR = path.join(__dirname, '..', 'data', 'pins');
const SOURCE = 'census-address';

function readPins(dir = PIN_DIR) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const f of fs.readdirSync(dir).filter(n => n.endsWith('.csv')).sort()) {
    const rows = parse(fs.readFileSync(path.join(dir, f), 'utf8'),
      { columns: true, skip_empty_lines: true, trim: true });
    for (const r of rows) {
      const lat = parseFloat(r.lat);
      const lon = parseFloat(r.lon);
      if (!r.plant_code || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      if (Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
      out.push({ plant_code: r.plant_code, lat, lon });
    }
  }
  return out;
}

function applyPins(db, pins) {
  const cols = db.prepare('PRAGMA table_info(plants)').all().map(c => c.name);
  if (!cols.includes('pin_source')) db.exec('ALTER TABLE plants ADD COLUMN pin_source TEXT');
  const upd = db.prepare(`
    UPDATE plants SET lat = @lat, lon = @lon, pin_source = '${SOURCE}',
                      geocoded_at = datetime('now')
     WHERE plant_code IN (@plant_code, 'USDA-' || @plant_code)
       AND (lat IS NOT @lat OR lon IS NOT @lon OR pin_source IS NOT '${SOURCE}')`);
  let changed = 0;
  db.transaction(() => { for (const p of pins) changed += upd.run(p).changes; })();
  return changed;
}

module.exports = { readPins, applyPins, SOURCE };

if (require.main === module) {
  const { db } = require('../src/db');
  const pins = readPins();
  const changed = applyPins(db, pins);
  console.log(`[apply-pin-corrections] ${pins.length} pins listed, ${changed} rows updated`);
}

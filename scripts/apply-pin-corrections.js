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
    // A file named like "mn-census-pins.csv" only moves plants in that state,
    // so a code shared with a plant in another state can't drag it along.
    const m = f.match(/^([a-z]{2})-/);
    const state = m ? m[1].toUpperCase() : null;
    const rows = parse(fs.readFileSync(path.join(dir, f), 'utf8'),
      { columns: true, skip_empty_lines: true, trim: true });
    for (const r of rows) {
      const lat = parseFloat(r.lat);
      const lon = parseFloat(r.lon);
      if (!r.plant_code || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      if (Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
      out.push({ plant_code: r.plant_code, lat, lon, state });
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
       AND (@state IS NULL OR state IS NULL OR upper(state) = @state)
       AND (lat IS NOT @lat OR lon IS NOT @lon OR pin_source IS NOT '${SOURCE}')`);
  // Every move is logged with the pin it replaced, so any change can be
  // put back (see data/pins/README.md).
  db.exec(`CREATE TABLE IF NOT EXISTS pin_history (
    id INTEGER PRIMARY KEY, plant_code TEXT NOT NULL,
    old_lat REAL, old_lon REAL, old_source TEXT,
    new_lat REAL, new_lon REAL, new_source TEXT,
    changed_at TEXT DEFAULT (datetime('now')))`);
  const before = db.prepare(`
    SELECT plant_code, lat, lon, pin_source FROM plants
     WHERE plant_code IN (@plant_code, 'USDA-' || @plant_code)
       AND (@state IS NULL OR state IS NULL OR upper(state) = @state)
       AND (lat IS NOT @lat OR lon IS NOT @lon OR pin_source IS NOT '${SOURCE}')`);
  const log = db.prepare(`
    INSERT INTO pin_history (plant_code, old_lat, old_lon, old_source, new_lat, new_lon, new_source)
    VALUES (?, ?, ?, ?, ?, ?, '${SOURCE}')`);
  let changed = 0;
  db.transaction(() => {
    for (const p0 of pins) {
      const p = { state: null, ...p0 };
      for (const r of before.all(p)) log.run(r.plant_code, r.lat, r.lon, r.pin_source || null, p.lat, p.lon);
      changed += upd.run(p).changes;
    }
  })();
  return changed;
}

module.exports = { readPins, applyPins, SOURCE };

if (require.main === module) {
  const { db } = require('../src/db');
  const pins = readPins();
  const changed = applyPins(db, pins);
  console.log(`[apply-pin-corrections] ${pins.length} pins listed, ${changed} rows updated`);
}

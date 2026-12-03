#!/usr/bin/env node
// Re-run the recall-to-plant name match over every stored recall.
//
// The daily openFDA sync only re-matches the records it fetches that day,
// so when the matching rules change, older records keep their old match.
// This applies the current rules (matchPlant in sync-recalls.js) to all of
// them, using only what is already in the database. No network.
//
// Matches from a plant code printed in the recall (plt_code) or set by a
// person (manual) are never touched.
//
// Runs on every start (see "prestart" in package.json). Safe to repeat.
// DRY_RUN=1 prints what would change and writes nothing.
//
// Before it writes anything, it copies the whole database to
// backups/plant_track-<time>.db next to the live file (on Railway that is
// the /data volume) and keeps the newest KEEP_BACKUPS copies (default 5).
// If the copy fails, nothing is written.

const fs = require('fs');
const path = require('path');
const { db, DB_PATH } = require('../src/db');
const { matchPlant, MATCH_THRESHOLD } = require('./sync-recalls');

const DRY = process.env.DRY_RUN === '1';

const hasRecalls = db.prepare(
  `SELECT name FROM sqlite_master WHERE type='table' AND name='recalls'`
).get();
if (!hasRecalls) {
  console.log('[rematch] no recalls table yet; nothing to do');
  process.exit(0);
}

const plants = db.prepare(`SELECT id, name, city, state, parent_company FROM plants`).all();
const byId = new Map(plants.map(p => [p.id, p]));
const rows = db.prepare(`
  SELECT recall_number, firm_name, firm_city, firm_state, plant_id, match_method
  FROM recalls
  WHERE match_method IS NULL OR match_method NOT IN ('plt_code', 'manual')
`).all();

const update = db.prepare(`
  UPDATE recalls SET plant_id = ?, match_confidence = ?, match_method = ?
  WHERE recall_number = ?
`);

const cache = new Map();
let kept = 0, dropped = 0, moved = 0, added = 0;
const examples = [];

const planned = [];
for (const r of rows) {
    const key = [r.firm_name, r.firm_city, r.firm_state].join('|');
    if (!cache.has(key)) cache.set(key, matchPlant(r.firm_name, r.firm_city, r.firm_state, plants));
    const m = cache.get(key);
    let plant_id = null, conf = null, method = 'unmatched';
    if (m && m.score >= MATCH_THRESHOLD) {
      plant_id = m.plant.id;
      conf = Math.min(1, m.score);
      method = m.cityMatch || m.score >= 0.9 ? 'name+geo' : 'name';
    }
    if (plant_id === r.plant_id) { kept++; }
    else {
      if (r.plant_id && !plant_id) dropped++;
      else if (!r.plant_id && plant_id) added++;
      else moved++;
      if (examples.length < 40) {
        const was = r.plant_id ? (byId.get(r.plant_id) || {}).name : '(none)';
        const now = plant_id ? byId.get(plant_id).name : '(none)';
        examples.push(`  ${r.firm_name} [${r.firm_state || '?'}]: ${was} -> ${now}`);
      }
    }
    if (plant_id !== r.plant_id || method !== r.match_method) {
      planned.push([plant_id, conf, method, r.recall_number]);
    }
}

async function backup() {
  const dir = path.join(path.dirname(DB_PATH), 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = path.join(dir, `plant_track-${stamp}.db`);
  await db.backup(dest);
  const keep = Math.max(1, parseInt(process.env.KEEP_BACKUPS || '5', 10));
  const old = fs.readdirSync(dir).filter(f => /^plant_track-.*\.db$/.test(f)).sort();
  for (const f of old.slice(0, Math.max(0, old.length - keep))) fs.unlinkSync(path.join(dir, f));
  console.log(`[rematch] backed up database to ${dest}`);
}

async function main() {
  if (!DRY && planned.length) {
    try { await backup(); }
    catch (e) {
      console.error(`[rematch] backup failed, leaving matches unchanged: ${e.message}`);
      return;
    }
    db.transaction(() => { for (const args of planned) update.run(...args); })();
  }
  report();
}

function report() {
console.log(`[rematch] ${rows.length} recall rows checked against ${plants.length} plants: ` +
  `${kept} unchanged, ${dropped} unlinked, ${moved} moved, ${added} newly linked` +
  (DRY ? ' (dry run, nothing written)' : ''));
if (examples.length) console.log(examples.join('\n'));
}

main();

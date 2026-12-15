const test = require('node:test');
const assert = require('node:assert');
const Database = require('better-sqlite3');
const fs = require('fs');
const path = require('path');
const { parse } = require('csv-parse/sync');
const { readPins, applyPins } = require('../scripts/apply-pin-corrections');
const { isOutsideState } = require('../src/us-state-bounds');

function freshDb() {
  const db = new Database(':memory:');
  db.exec(fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8'));
  const add = db.prepare(`INSERT INTO plants (plant_code, name, city, state, lat, lon) VALUES (?, ?, ?, 'WI', ?, ?)`);
  add.run('55-112', 'SAPUTO CHEESE USA INC', 'WAUPUN', 43.633, -88.729);
  add.run('USDA-55-112', 'Saputo Cheese USA Inc.', 'Waupun', 43.633, -88.729);
  add.run('55-475', 'SAPUTO CHEESE USA INC', 'REEDSBURG', 43.53, -89.99);
  return db;
}

test('a pin correction moves the plant and its USDA twin, and nothing else', () => {
  const db = freshDb();
  const n = applyPins(db, [{ plant_code: '55-112', lat: 43.671134, lon: -88.795218 }]);
  assert.equal(n, 2);
  const row = code => db.prepare('SELECT lat, lon, pin_source FROM plants WHERE plant_code = ?').get(code);
  assert.deepEqual(row('55-112'), { lat: 43.671134, lon: -88.795218, pin_source: 'census-address' });
  assert.equal(row('USDA-55-112').lat, 43.671134);
  assert.equal(row('55-475').lat, 43.53);
  assert.equal(row('55-475').pin_source, null);
});

test('applying the same corrections again changes nothing', () => {
  const db = freshDb();
  const pins = [{ plant_code: '55-112', lat: 43.671134, lon: -88.795218 }];
  applyPins(db, pins);
  assert.equal(applyPins(db, pins), 0);
});

test('each move is logged with the pin it replaced, once', () => {
  const db = freshDb();
  const pins = [{ plant_code: '55-112', lat: 43.671134, lon: -88.795218 }];
  applyPins(db, pins);
  applyPins(db, pins);
  const log = db.prepare('SELECT plant_code, old_lat, old_lon, new_lat FROM pin_history ORDER BY plant_code').all();
  assert.equal(log.length, 2);
  const twin = log.find(r => r.plant_code === 'USDA-55-112');
  assert.equal(twin.old_lat, 43.633);
  assert.equal(twin.old_lon, -88.729);
  assert.equal(twin.new_lat, 43.671134);
});

test('the shipped Wisconsin pin file reads cleanly and stays inside Wisconsin', () => {
  const pins = readPins().filter(p => p.state === 'WI');
  assert.ok(pins.length > 200);
  for (const p of pins) assert.equal(isOutsideState(p.lat, p.lon, 'WI'), false, p.plant_code);
  const saputo = pins.find(p => p.plant_code === '55-112');
  assert.ok(Math.abs(saputo.lat - 43.6711) < 0.002 && Math.abs(saputo.lon + 88.7952) < 0.002);
});

test('every Census match in the pin file is in the plant\'s own town or zip', () => {
  const root = path.join(__dirname, '..', 'data');
  const lic = parse(fs.readFileSync(path.join(root, 'datcp', 'wi-licensed-plants.csv'), 'utf8'),
    { columns: true, bom: true, trim: true, skip_empty_lines: true });
  const byCode = new Map(lic.map(r => [String(r.WIPlantNo || '').trim(), r]));
  const pins = parse(fs.readFileSync(path.join(root, 'pins', 'wi-census-pins.csv'), 'utf8'),
    { columns: true, trim: true });
  for (const p of pins) {
    const r = byCode.get(p.plant_code);
    assert.ok(r, p.plant_code + ' is on the license list');
    const zip = (String(r.StateZip).match(/\d{5}/) || [''])[0];
    const [, town, , mzip] = p.matched_address.split(',').map(x => x.trim());
    assert.ok(mzip === zip || town === String(r.City).trim().toUpperCase(), p.plant_code);
  }
});

test('a state pin file only moves plants in that state', () => {
  const db = freshDb();
  db.prepare(`UPDATE plants SET plant_code = '55-7288' WHERE plant_code = '55-475'`).run();
  db.prepare(`INSERT INTO plants (plant_code, name, city, state, lat, lon) VALUES ('USDA-55-7288', 'FIRST DISTRICT', 'LITCHFIELD', 'MN', 45.127, -94.526)`).run();
  const before = db.prepare(`SELECT lat FROM plants WHERE plant_code = '55-7288'`).get().lat;
  applyPins(db, [{ plant_code: '55-7288', lat: 45.12488, lon: -94.532336, state: 'MN' }]);
  assert.equal(db.prepare(`SELECT lat FROM plants WHERE plant_code = '55-7288'`).get().lat, before);
  assert.equal(db.prepare(`SELECT lat FROM plants WHERE plant_code = 'USDA-55-7288'`).get().lat, 45.12488);
});

test('pins for other states read cleanly, sit inside their state, and match there', () => {
  const dir = path.join(__dirname, '..', 'data', 'pins');
  const files = fs.readdirSync(dir).filter(n => n.endsWith('-census-pins.csv') && !n.startsWith('wi-'));
  assert.ok(files.length >= 30);
  const seen = new Set();
  for (const f of files) {
    const st = f.slice(0, 2).toUpperCase();
    const rows = parse(fs.readFileSync(path.join(dir, f), 'utf8'), { columns: true, trim: true });
    for (const r of rows) {
      assert.equal(seen.has(r.plant_code), false, r.plant_code + ' listed once');
      seen.add(r.plant_code);
      assert.equal(isOutsideState(+r.lat, +r.lon, st), false, r.plant_code + ' inside ' + st);
      assert.ok(r.matched_address.includes(', ' + st + ', '), r.plant_code + ' Census match in ' + st);
      assert.ok(Number.isFinite(+r.old_lat) && Number.isFinite(+r.old_lon), r.plant_code + ' keeps its old pin');
    }
  }
  assert.ok(seen.size > 300);
});

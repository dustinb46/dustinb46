const test = require('node:test');
const assert = require('node:assert');
const Database = require('better-sqlite3');
const fs = require('fs');
const path = require('path');
const { searchMap, googleMapsLink } = require('../src/map-search');

function freshDb() {
  const db = new Database(':memory:');
  db.exec(fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8'));
  const addPlant = db.prepare(`INSERT INTO plants (plant_code, name, address, city, state, parent_company, lat, lon)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  addPlant.run('55-23', 'GRASSLAND DAIRY PRODUCTS INC', 'N8790 Fairground Ave', 'GREENWOOD', 'WI', 'Grassland', 44.77, -90.6);
  addPlant.run('55-372', 'FOREMOST FARMS USA', null, 'RICHLAND CENTER', 'WI', 'Foremost Farms', 43.33, -90.38);
  addPlant.run('36-100', 'NORTHEAST CREAMERY', null, 'SYRACUSE', 'NY', null, null, null);
  const plantId = code => db.prepare('SELECT id FROM plants WHERE plant_code = ?').get(code).id;
  db.prepare(`INSERT INTO plant_code_aliases (plant_id, code, code_system) VALUES (?, ?, ?)`)
    .run(plantId('55-372'), 'WI-1234', 'state');
  // Saputo's Alto plant: mailing town Waupun, sits in the Town of Alto. The
  // Wisconsin license alias carries the county and town.
  addPlant.run('55-112', 'SAPUTO CHEESE USA INC (PLT)', 'N3545 County Road EE', 'WAUPUN', 'WI', 'Saputo Inc', 43.63, -88.73);
  addPlant.run('USDA-55-112', 'Saputo Cheese USA Inc.', null, 'Waupun', 'WI', 'Saputo Inc', 43.63, -88.73);
  addPlant.run('55-475', 'SAPUTO CHEESE USA INC', '1120 Commercial Ave', 'REEDSBURG', 'WI', 'Saputo Inc', 43.53, -89.99);
  addPlant.run('55-126', 'WI CHEESE PARTNERS- A WISCONSIN PARTNERSHIP', 'W4481 County Road GG', 'CAMBRIA', 'WI', null, 43.54, -89.1);
  addPlant.run('55-822', 'WESTBY COOPERATIVE CREAMERY', null, 'WESTBY', 'WI', null, 43.65, -90.85);
  const lic = db.prepare(`INSERT INTO plant_code_aliases (plant_id, code, code_system, notes) VALUES (?, ?, 'wi-datcp', ?)`);
  lic.run(plantId('55-112'), '221960', 'Saputo Cheese USA Inc. / Fond du Lac / Town of Alto');
  lic.run(plantId('55-126'), '999001', 'Columbia / Town of Manchester');
  const b = db.prepare(`INSERT INTO brands (brand_name, parent_company) VALUES (?, ?)`)
    .run('Pasture Gold', 'Grassland').lastInsertRowid;
  db.prepare(`INSERT INTO plant_brands (plant_id, brand_id, product_category, source, confidence, last_verified)
    VALUES (?, ?, 'butter', 'manual', 'high', '2026-12-01')`).run(plantId('55-23'), b);
  return db;
}

test('an empty search finds nothing', () => {
  const r = searchMap(freshDb(), '   ');
  assert.deepEqual(r.codes, []);
});

test('a plant code search puts that plant first', () => {
  const r = searchMap(freshDb(), '55-372');
  assert.equal(r.codes[0], '55-372');
});

test('an alias code finds its plant', () => {
  assert.deepEqual(searchMap(freshDb(), 'WI-1234').codes.slice(0, 1), ['55-372']);
});

test('a town or name search matches plants by prefix', () => {
  assert.ok(searchMap(freshDb(), 'greenw').codes.includes('55-23'));
  assert.ok(searchMap(freshDb(), 'foremost').codes.includes('55-372'));
});

test('a brand search follows the brand to the plant that makes it', () => {
  const r = searchMap(freshDb(), 'pasture gold');
  assert.deepEqual(r.codes, ['55-23']);
  assert.equal(r.brands[0].name, 'Pasture Gold');
});

test('plants with no pin are still returned', () => {
  assert.ok(searchMap(freshDb(), 'syracuse').codes.includes('36-100'));
});

test('odd characters never throw', () => {
  assert.doesNotThrow(() => searchMap(freshDb(), '"( OR * -'));
});

test('results stop at the limit and say so', () => {
  const r = searchMap(freshDb(), 'WI', { limit: 1 });
  assert.equal(r.codes.length, 1);
  assert.equal(r.truncated, true);
});

test('a plant links to a Google search for it, on the satellite layer', () => {
  const l = googleMapsLink({ lat: 44.77, lon: -90.6, hasAddress: true,
    name: 'Grassland Dairy Products', address: 'N8790 Fairground Ave', city: 'Greenwood', state: 'WI' });
  assert.equal(l.precise, true);
  assert.equal(l.url, 'https://www.google.com/maps?q=Grassland%20Dairy%20Products%20N8790%20Fairground%20Ave%20Greenwood%20WI&t=k');
});

test('a town-only plant still gets the satellite search link', () => {
  const l = googleMapsLink({ lat: 43.3, lon: -90.4, hasAddress: false,
    name: 'Foremost Farms USA', city: 'Richland Center', state: 'WI' });
  assert.equal(l.precise, false);
  assert.equal(l.url, 'https://www.google.com/maps?q=Foremost%20Farms%20USA%20Richland%20Center%20WI&t=k');
});

test('with no name the link opens satellite view at the pin', () => {
  const l = googleMapsLink({ lat: 44.7712345678, lon: -90.6 });
  assert.equal(l.url,
    'https://www.google.com/maps/@?api=1&map_action=map&center=44.771235%2C-90.6&zoom=18&basemap=satellite');
});

test('no coordinates and no name gives no link', () => {
  assert.equal(googleMapsLink({ hasAddress: false }), null);
});

test('"Saputo Alto" finds the Saputo plant in the Town of Alto, and only it', () => {
  const r = searchMap(freshDb(), 'Saputo Alto');
  assert.deepEqual(r.codes, ['55-112']);
  assert.equal(r.partial, false);
});

test('a town name alone finds plants filed under another mailing town', () => {
  const r = searchMap(freshDb(), 'Alto');
  assert.deepEqual(r.codes, ['55-112']);
  assert.ok(!r.codes.includes('55-126'), 'Cambria is not in Alto');
});

test('an operator name finds all its plants, in any case', () => {
  const codes = searchMap(freshDb(), 'saputo').codes;
  for (const c of ['55-112', 'USDA-55-112', '55-475']) assert.ok(codes.includes(c), c);
  assert.deepEqual(searchMap(freshDb(), 'SAPUTO').codes.sort(), codes.slice().sort());
});

test('word order, filler words, the state name and partial words do not matter', () => {
  for (const q of ['alto saputo', 'Saputo in Alto, Wisconsin', 'sap alt', 'saputo fond du lac']) {
    assert.equal(searchMap(freshDb(), q).codes[0], '55-112', q);
  }
});

test('co-op and cooperative match each other', () => {
  assert.deepEqual(searchMap(freshDb(), 'westby co-op').codes, ['55-822']);
  assert.deepEqual(searchMap(freshDb(), 'westby coop').codes, ['55-822']);
});

test('a plant code still goes straight to its plant', () => {
  assert.equal(searchMap(freshDb(), '55-112').codes[0], '55-112');
});

test('when no plant has every word, the closest plants come back marked partial', () => {
  const r = searchMap(freshDb(), 'saputo syracuse');
  assert.equal(r.partial, true);
  assert.ok(r.codes.includes('55-112') && r.codes.includes('36-100'));
});

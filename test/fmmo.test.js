const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const fmmo = require('../src/fmmo');

test('the layer has all 11 federal orders', () => {
  const fc = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'public', 'fmmo-areas.json'), 'utf8'));
  const orders = new Set(fc.features.filter(f => f.properties.kind === 'order').map(f => f.properties.order));
  assert.deepEqual([...orders].sort((a, b) => a - b), [1, 5, 6, 7, 30, 32, 33, 51, 124, 126, 131]);
});

test('points land in the right marketing area', () => {
  const at = (lat, lon) => (fmmo.areaAt(lat, lon) || { order: 0 }).order;
  assert.equal(at(43.457, -88.837), 30);   // Beaver Dam, WI
  assert.equal(at(42.848, -90.71), 32);    // Lancaster, WI (Grant County is in Central)
  assert.equal(at(36.21, -119.35), 51);    // Tulare, CA
  assert.equal(at(33.45, -112.07), 131);   // Phoenix, AZ
  assert.equal(at(42.56, -114.46), 0);     // Twin Falls, ID: no order
  assert.equal(at(43.66, -70.26), 0);      // Portland, ME: no order
  assert.equal(at(40.71, -74.0), 1);       // New York City
  assert.equal(at(27.95, -82.46), 6);      // Tampa, FL
  assert.equal(at(30.42, -87.22), 7);      // Pensacola, FL (Escambia is Southeast)
});

test('a split county is reported as split', () => {
  const a = fmmo.areaAt(42.32, -77.66);  // Hornell, Steuben County, NY
  assert.equal(a.order, 1);
  assert.match(a.split.county, /Steuben/);
  assert.match(fmmo.label(a), /^Partly Northeast/);
});

test('a point near an area line is flagged', () => {
  assert.equal(fmmo.nearBoundary(42.85, -90.48), true);   // Grant County side of the Grant / Iowa County line, WI
  assert.equal(fmmo.nearBoundary(44.5, -89.5), false);    // middle of Wisconsin
});

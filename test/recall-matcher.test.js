'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const { normState, jaccard, matchPlant, MATCH_THRESHOLD } = require('../scripts/sync-recalls');

test('normState handles full names and abbreviations', () => {
  assert.equal(normState('California'), 'CA');
  assert.equal(normState('WISCONSIN'), 'WI');
  assert.equal(normState('wi'), 'WI');
  assert.equal(normState('New York'), 'NY');
  assert.equal(normState(''), null);
  assert.equal(normState('Nowhere'), null);
});

test('jaccard is 1 for identical token sets and 0 for disjoint', () => {
  assert.equal(jaccard(new Set(['a', 'b']), new Set(['a', 'b'])), 1);
  assert.equal(jaccard(new Set(['a']), new Set(['b'])), 0);
});

const PLANTS = [
  { id: 1, name: 'WESTBY COOP CREAMERY', city: 'WESTBY', state: 'WI' },
  { id: 2, name: 'SAPUTO CHEESE USA', city: 'TULARE', state: 'CA', parent_company: 'Saputo Inc' },
  { id: 3, name: 'PRAIRIE FARMS DAIRY', city: 'CARLINVILLE', state: 'IL' },
];

test('matches a recalling firm to the right plant by name', () => {
  const m = matchPlant('Westby Cooperative Creamery', 'Westby', 'Wisconsin', PLANTS);
  assert.equal(m.plant.id, 1);
  assert.ok(m.score >= 0.7, `expected strong score, got ${m.score}`);
});

test('same-state geography boosts the score; another state rules the plant out', () => {
  const withGeo = matchPlant('Saputo Cheese', 'Tulare', 'California', PLANTS);
  const noCity = matchPlant('Saputo Cheese', 'Fresno', 'California', PLANTS);
  assert.equal(withGeo.plant.id, 2);
  assert.ok(withGeo.score > noCity.score, 'matching city should score higher');
  assert.equal(matchPlant('Saputo Cheese', 'Nowhere', 'Texas', PLANTS), null);
});

test('matches against parent_company as an alternate name in the same state', () => {
  const m = matchPlant('Saputo Inc', null, 'CA', PLANTS);
  assert.equal(m.plant.id, 2, 'should match via parent_company');
});

test('a parent-company match needs the firm state', () => {
  const plants = [{ id: 9, name: 'GOLDEN VALLEY CHEESE', city: 'X', state: 'WI', parent_company: 'Acme Holdings' }];
  assert.equal(matchPlant('Acme', null, null, plants), null);
  assert.equal(matchPlant('Acme', null, 'WI', plants).plant.id, 9);
});

test('returns null when nothing shares meaningful tokens', () => {
  const m = matchPlant('Totally Unrelated Bakery', 'Boston', 'MA', PLANTS);
  assert.ok(m === null || m.score < 0.35, 'no real match should fall below threshold');
});

// Real recall/plant pairs from the live atlas (Dec 2026). The first group
// were wrong matches under the old rules; the second were right and must
// stay right.
const LIVE = [
  { id: 10, name: 'DFA DAIRY BRANDS FLUID/TUSCAN DAIRY', city: 'BURLINGTON', state: 'NJ', parent_company: 'Dairy Farmers of America' },
  { id: 11, name: 'King Cone LLC', city: 'MILWAUKEE', state: 'WI' },
  { id: 12, name: 'FRESH DAIRY INC', city: 'SALINAS', state: 'CA' },
  { id: 13, name: 'FRESH MADE INC', city: 'PHILADELPHIA', state: 'PA' },
  { id: 14, name: 'SUNRISE ORGANIC DY LLC', city: 'WENDELL', state: 'ID' },
  { id: 15, name: 'KRAFT HEINZ FOOD CO', city: 'LOWVILLE', state: 'NY' },
  { id: 16, name: 'FOREMOST FARMS USA', city: 'GRAND RAPIDS', state: 'MI' },
  { id: 17, name: 'O-AT-KA MILK PRODUCTS COOP INC', city: 'BATAVIA', state: 'NY' },
  { id: 18, name: 'TWIN BROOK CRY FM', city: 'LYNDEN', state: 'WA' },
  { id: 19, name: 'THE LANDS AT HILLSIDE FARMS', city: 'SHAVERTOWN', state: 'PA' },
  { id: 20, name: 'SAFEWAY MILK PLANT', city: 'TEMPE', state: 'AZ', parent_company: 'Albertsons Companies' },
  { id: 21, name: 'DFA INC', city: 'BIRMINGHAM', state: 'AL', parent_company: 'Dairy Farmers of America' },
  { id: 30, name: 'FAMILY FARMSTEAD DY LLC', city: 'WORCESTER', state: 'NY' },
  { id: 31, name: 'CLOVER HILL DAIRY (BTU)', city: 'MECHANICSVILLE', state: 'MD' },
  { id: 32, name: 'GALLIKER DY CO', city: 'JOHNSTOWN', state: 'PA' },
  { id: 33, name: 'STRAUS FAMILY CREAMERY INC', city: 'PETALUMA', state: 'CA' },
  { id: 34, name: 'CALIFORNIA DAIRIES INC.', city: 'VISALIA', state: 'CA' },
  { id: 35, name: 'LONE STAR DY PRODUCTS LLC', city: 'CANYON', state: 'TX' },
  { id: 36, name: 'MIDDLEFIELD ORIGINAL CHEESE', city: 'MIDDLEFIELD', state: 'OH' },
  { id: 37, name: 'PUBLIX DAIRY', city: 'LAKELAND', state: 'FL' },
  { id: 38, name: 'WAWA BEVERAGE COMPANY', city: 'MEDIA', state: 'PA' },
  { id: 39, name: 'GREAT LAKES CHEESE COMPANY', city: 'HIRAM', state: 'OH' },
  { id: 40, name: 'KERRY', city: 'BELOIT', state: 'WI' },
  { id: 41, name: 'HERSHEY CREAMERY COMPANY', city: 'HARRISBURG', state: 'PA' },
];

const WRONG = [
  ['Unilever North America Supply Chain Company, LLC', 'Englewood Cliffs', 'NJ'],
  ['Mars Chocolate North America', 'Hackettstown', 'NJ'],
  ['Pork King Good, LLC', 'Cudahy', 'WI'],
  ['Taylor Fresh Foods Inc', 'Salinas', 'CA'],
  ['Made Fresh Salads Inc', 'Bay Shore', 'NY'],
  ['Prosperity Organic Foods Inc', 'Boise', 'ID'],
  ['Wegmans Food Markets, Inc.', 'Rochester', 'NY'],
  ['Boss Dairy Farms', 'Charlevoix', 'MI'],
  ['The New York Milk Bank, Inc.', 'Valhalla', 'NY'],
  ['Twin Sisters Creamery, LLC', 'Ferndale', 'WA'],
  ['Hillside Orchard Farms Inc.', 'Tiger', 'GA'],
  ['Albertsons Companies LLC', 'Boise', 'ID'],
  ['DFA Dairy Brands, LLC', 'Wilbraham', 'MA'],
];

for (const [firm, city, state] of WRONG) {
  test(`leaves "${firm}" unmatched`, () => {
    const m = matchPlant(firm, city, state, LIVE);
    assert.ok(m === null || m.score < MATCH_THRESHOLD,
      `matched ${m && m.plant.name} at ${m && m.score}`);
  });
}

const RIGHT = [
  ['Family Farmstead Dairy, LLC', 'Worcester', 'NY', 30],
  ['Clover Hill Dairy, LLC', 'Mechanicsville', 'MD', 31],
  ['Galliker Dairy Co, Inc.', 'Altoona', 'PA', 32],
  ['Straus Family Creamery', 'Petaluma', 'CA', 33],
  ['California Dairies Inc.', 'Visalia', 'CA', 34],
  ['Lone Star Dairy Products LLC', 'Canyon', 'TX', 35],
  ['Middlefield Original Cheese Cooperative', 'Middlefield', 'OH', 36],
  ['Publix Super Markets, Inc.', 'Lakeland', 'FL', 37],
  ['Wawa Beverage Company', 'Media', 'PA', 38],
  ['Great Lakes Cheese Co Inc', 'Hiram', 'OH', 39],
  ['Kerry, Inc', 'Beloit', 'WI', 40],
  ['HERSHEY CREAMERY CO.', 'Harrisburg', 'PA', 41],
];

for (const [firm, city, state, id] of RIGHT) {
  test(`still matches "${firm}"`, () => {
    const m = matchPlant(firm, city, state, LIVE);
    assert.ok(m, 'no match');
    assert.equal(m.plant.id, id);
    assert.ok(m.score >= MATCH_THRESHOLD, `score ${m.score}`);
  });
}

test('two same-named plants in the state, neither in the firm city: no match', () => {
  const twins = [
    { id: 50, name: 'LEPRINO FOODS', city: 'FORT MORGAN', state: 'CO' },
    { id: 51, name: 'LEPRINO FOODS', city: 'GREELEY', state: 'CO' },
  ];
  assert.equal(matchPlant('Leprino Foods Company', 'Denver', 'CO', twins), null);
  assert.equal(matchPlant('Leprino Foods Company', 'Greeley', 'CO', twins).plant.id, 51);
});

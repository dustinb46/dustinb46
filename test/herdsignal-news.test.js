'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { classify, findPlace } = require('../scripts/sync-herdsignal-news');

const item = (section, headline, body = '') => ({ section, headline, body });

test('keeps U.S. plant changes from the brief', () => {
  assert.strictEqual(classify(item('Processing',
    'A 60-year-old Gulf Coast fluid plant closes January 9, taking about 150 jobs',
    'the Borden milk plant in Lafayette, Louisiana will permanently close')), 'closure');
  assert.strictEqual(classify(item('Processing',
    'The largest mozzarella maker is quadrupling a specialty whey line',
    'Leprino is expanding the whey plant at its Lubbock, Texas site')), 'expansion');
  assert.strictEqual(classify(item('Processing',
    'A processor is putting $30 million into a region that has lost 62% of its milk',
    'invest $30 million in its Petaluma, California operations ... plant production')), 'investment');
});

test('skips rule notices, markets and foreign plants', () => {
  assert.strictEqual(classify(item('Policy',
    'USDA reopens the 150,000-pound exempt plant threshold, comments close Nov. 23')), null);
  assert.strictEqual(classify(item('Processing',
    'Mozzarella is short in the Central region while blocks get bought ahead',
    'cheese plants are running full')), null);
  assert.strictEqual(classify(item('Processing',
    'A European whey plant is being rebuilt to take whey out of animal feed',
    'The plant in the Netherlands will reopen')), null);
  assert.strictEqual(classify(item('Milk price',
    'Central cheese plants are paying up to $4 over class for spot milk')), null);
});

test('reads the city and state from the item', () => {
  assert.deepStrictEqual(findPlace('the Borden milk plant in Lafayette, Louisiana will close'),
    { city: 'Lafayette', state: 'LA' });
  assert.deepStrictEqual(findPlace('a plant somewhere in Wisconsin'), { city: null, state: 'WI' });
});

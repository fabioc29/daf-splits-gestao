import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stockAdjustments } from '../lib/nuvemshop-saldo.js';

test('different volumes share the same physical stock and reserved units are never added back', () => {
  const source = [{ id: '100', legacyIds: [99], availableMl: 12, apcMl: null }];
  const variants = [
    { id: 1, sku: 'DAF-100-D5', stock: 4 },
    { id: 2, sku: 'DAF-99-D7', stock: 3 },
    { id: 3, sku: 'DAF-100-D2', stock: 0 },
    { id: 4, sku: 'DAF-100-A30', stock: 1 },
    { id: 5, sku: 'OTHER-D2', stock: 9 },
  ];
  const adjusted = stockAdjustments(source, [{ id: 60, variants }]);
  const stocks = new Map(adjusted.map(({ variant }) => [
    variant.id, variant.inventory_levels[0].stock,
  ]));
  assert.equal(stocks.get(1), 1);
  assert.equal(stocks.get(2), 1);
  assert.equal(stocks.has(3), false);
  assert.equal(stocks.get(4), 0);
  assert.equal(stocks.has(5), false);
  assert.equal(stockAdjustments(source, [{ id: 60,
    variants: variants.map(variant => ({ ...variant, stock: stocks.get(variant.id) ?? variant.stock })),
  }]).length, 0);
});

test('a mapped product absent from the source is taken out of stock', () => {
  const changes = stockAdjustments([], [{ id: 60, variants: [
    { id: 1, sku: 'DAF-100-D5', stock: 2, inventory_levels: [{ location_id: 'loc-1' }] },
  ] }]);
  assert.deepEqual(changes, [{ productId: 60,
    variant: { id: 1, inventory_levels: [{ location_id: 'loc-1', stock: 0 }] },
  }]);
});

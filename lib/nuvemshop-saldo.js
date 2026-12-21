import { nuvemshopIdentifier, nuvemshopSku } from './nuvemshop-instalacao.js';

const sizePriority = ['D5', 'D7', 'D10', 'APC', 'D3', 'D2', 'D15', 'D20'];

function priority(size) {
  return sizePriority.indexOf(size.startsWith('A') ? 'APC' : size);
}

function allocate(entries, availableMl) {
  let remaining = Math.floor(availableMl);
  if (entries.reduce((total, entry) => total + entry.volume * entry.limit, 0) <= remaining) {
    return entries.map(entry => ({ ...entry, stock: entry.limit }));
  }

  const allocated = entries.map(entry => ({ ...entry, stock: 0 }))
    .sort((left, right) => priority(left.size) - priority(right.size));
  for (const entry of allocated) {
    if (entry.limit > 0 && entry.volume <= remaining) {
      entry.stock++;
      remaining -= entry.volume;
    }
  }
  for (const entry of allocated) {
    const additional = Math.min(entry.limit - entry.stock, Math.floor(remaining / entry.volume));
    entry.stock += additional;
    remaining -= additional * entry.volume;
  }
  return allocated;
}

export function stockAdjustments(source, products) {
  const byId = new Map();
  for (const item of source) {
    const id = String(item.id);
    if (!nuvemshopIdentifier.test(id) || !Number.isFinite(item.availableMl) ||
        item.availableMl < 0 || !Array.isArray(item.legacyIds)) throw new Error('source_payload');
    for (const alias of new Set([id, ...item.legacyIds.map(String)])) {
      if (!nuvemshopIdentifier.test(alias) || byId.has(alias)) throw new Error('ambiguous_source');
      byId.set(alias, item);
    }
  }
  const seen = new Set();
  const groups = new Map();
  for (const product of products) {
    for (const variant of product.variants ?? []) {
      const match = typeof variant.sku === 'string' && nuvemshopSku.exec(variant.sku);
      if (!match) continue;
      if (seen.has(variant.sku)) throw new Error('duplicate_shop_sku');
      seen.add(variant.sku);

      const [, id, size] = match;
      const central = byId.get(id);
      const budget = central?.availableMl ?? 0;
      const volume = Number(size.slice(1));
      const available = size.startsWith('A') ?
        Number(central?.apcMl === volume && budget >= volume) : Math.floor(budget / volume);
      const atStore = variant.stock;
      if (atStore !== null && (!Number.isSafeInteger(atStore) || atStore < 0)) {
        throw new Error('invalid_variant_stock');
      }
      const key = central?.id ?? id;
      const group = groups.get(key) ?? { budget, entries: [] };
      group.entries.push({ productId: product.id, variant, size, volume,
        limit: atStore === null ? available : Math.min(atStore, available) });
      groups.set(key, group);
    }
  }

  const adjustments = [];
  for (const { budget, entries } of groups.values()) {
    for (const { productId, variant, stock } of allocate(entries, budget)) {
      if (stock === variant.stock) continue;
      const levels = variant.inventory_levels ?? [];
      if (!Array.isArray(levels) || levels.length > 1) throw new Error('multiple_inventory_locations');
      const level = levels[0]?.location_id ? { location_id: levels[0].location_id, stock } : { stock };
      adjustments.push({ productId, variant: { id: variant.id, inventory_levels: [level] } });
    }
  }
  return adjustments;
}

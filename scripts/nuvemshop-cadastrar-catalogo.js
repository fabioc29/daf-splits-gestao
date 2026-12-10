import { setTimeout as wait } from 'node:timers/promises';

const volumes = [2, 3, 5, 7, 10, 15, 20];
const categoryNames = { 'Árabe': 'Árabes', Designer: 'Grife', Nicho: 'Nicho' };

function slug(value) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function priceIsSet(price) {
  return typeof price === 'number' && Number.isFinite(price) && price > 0;
}

export function catalogEntry(item, categories) {
  if (!Number.isSafeInteger(item.id) || item.id <= 0 || typeof item.brand !== 'string' ||
      !item.brand.trim() || typeof item.name !== 'string' || !item.name.trim() ||
      !Number.isFinite(item.stock) || item.stock < 0 || !categories.has(item.category)) {
    throw new Error('invalid_source_product');
  }
  const name = `Decant ${item.brand.trim()} ${item.name.trim()}`;
  const prices = item.bottlePrices?.[String(item.bottleNumber || 1)];
  const stock = item.stock;
  const variants = volumes.filter(volume => priceIsSet(prices?.decants?.[volume])).map(volume => ({
    sku: `DAF-${item.id}-D${volume}`,
    values: [{ pt: `${volume} ml` }],
    price: prices.decants[volume].toFixed(2),
    stock: Math.floor(stock / volume),
  }));
  const apcMl = prices?.apcMl;
  if (priceIsSet(prices?.apc) && Number.isInteger(apcMl) && apcMl > 0 && apcMl <= 9999) {
    variants.push({
      sku: `DAF-${item.id}-A${apcMl}`,
      values: [{ pt: `APC (${apcMl} ml)` }],
      price: prices.apc.toFixed(2),
      stock: item.apc > 0 && stock >= apcMl ? 1 : 0,
    });
  }
  if (stock > 0 && !variants.length) throw new Error('missing_current_price');
  return {
    name,
    handle: slug(name),
    id: String(item.id),
    ids: new Set([item.id, ...(item.legacyIds ?? [])].map(String)),
    variants,
    stock,
    payload: {
      name: { pt: name },
      handle: { pt: slug(name) },
      brand: item.brand.trim(),
      visibility: 'hidden',
      requires_shipping: true,
      categories: [categories.get(item.category)],
      attributes: variants.length ? [{ pt: 'Volume' }] : [],
      variants: variants.length ? variants : [{ stock: 0 }],
    },
  };
}

function skuId(variant) {
  return /^DAF-([1-9]\d{0,14})-[DA]\d+$/.exec(variant.sku ?? '')?.[1];
}

function matchExisting(entry, products, toName) {
  return products.filter(product => toName(product.handle) === entry.handle ||
    slug(toName(product.name)) === entry.handle ||
    (product.variants ?? []).some(variant => entry.ids.has(skuId(variant))));
}

function verifyHiddenProduct(response, entry) {
  if (!response?.id || response.visibility !== 'hidden' || response.published !== false ||
      !Array.isArray(response.variants)) throw new Error('product_not_verified');
  if (!entry.variants.length && !response.variants.some(variant => variant.stock === 0)) {
    throw new Error('unpriced_product_stock');
  }
  for (const desired of entry.variants) {
    const confirmed = response.variants.find(variant => variant.sku === desired.sku);
    if (!confirmed || confirmed.stock !== desired.stock) throw new Error('variant_not_verified');
  }
}

export async function importCatalog(source, products, visibleCategories, toName, update) {
  const categories = new Map(Object.entries(categoryNames).map(([sourceCategory, label]) => {
    const matches = visibleCategories.filter(category => toName(category.name) === label);
    if (matches.length !== 1 || !Number.isSafeInteger(matches[0].id)) {
      throw new Error('category_not_verified');
    }
    return [sourceCategory, matches[0].id];
  }));
  const entries = source.map(item => catalogEntry(item, categories));
  if (new Set(entries.map(item => item.id)).size !== entries.length) {
    throw new Error('duplicate_source_id');
  }

  const names = new Map();
  for (const entry of entries) {
    const group = names.get(entry.handle) ?? [];
    group.push(entry);
    names.set(entry.handle, group);
  }
  const stats = { total: entries.length, created: 0, verifiedExisting: 0, updatedVariants: 0,
    newVariants: 0, unpriced: 0,
    visibleUnchanged: [], sourceDuplicates: [], skippedDuplicates: [], conflicts: [], failures: [] };
  const selectedIds = new Set();
  for (const group of names.values()) {
    const inStock = group.filter(entry => entry.stock > 0);
    if (inStock.length > 1) {
      stats.sourceDuplicates.push(group.map(({ name, id, stock }) => ({ name, id, stock })));
      continue;
    }
    const chosen = inStock[0] ?? group.sort((a, b) =>
      Number(Boolean(b.variants.length)) - Number(Boolean(a.variants.length)) || Number(b.id) - Number(a.id))[0];
    selectedIds.add(chosen.id);
    stats.skippedDuplicates.push(...group.filter(entry => entry.id !== chosen.id)
      .map(entry => ({ name: entry.name, selected: chosen.id, skipped: entry.id })));
  }

  for (const entry of entries) {
    if (!selectedIds.has(entry.id)) continue;
    if (!entry.variants.length) stats.unpriced++;
    const matches = matchExisting(entry, products, toName);
    if (matches.length > 1 || matches.some(product => (product.variants ?? []).some(
      variant => skuId(variant) && !entry.ids.has(skuId(variant))))) {
      stats.conflicts.push(entry.name);
      console.info('DAF_CATALOG_CONFLICT', JSON.stringify({
        name: entry.name, expected: entry.id,
        matches: matches.map(product => ({ id: product.id, visibility: product.visibility,
          variants: (product.variants ?? []).map(variant => ({ id: variant.id, sku: variant.sku,
            volume: toName(variant.values?.[0]) })) })),
      }));
      continue;
    }
    const [matched] = matches;
    if (matched && (matched.published || matched.visibility !== 'hidden')) {
      stats.visibleUnchanged.push(entry.name);
      continue;
    }

    try {
      if (!matched) {
        const created = await update('/products', 'POST', entry.payload);
        verifyHiddenProduct(created, entry);
        stats.created++;
        if (stats.created === 1) console.info('DAF_CATALOG_FIRST_PRODUCT', created.id, created.variants.length);
        await wait(650);
        continue;
      }

      const existingVariants = matched.variants ?? [];
      // The original Glorious draft had the 5 ml and 10 ml SKUs on other volumes.
      const previouslyMisassigned = entry.id === '1795016224857' && matched.id === 386716419;
      const proposedUpdates = entry.variants.map(variant => ({
        variant,
        candidates: existingVariants.filter(candidate =>
          slug(toName(candidate.values?.[0])) === slug(variant.values[0].pt) ||
          (!previouslyMisassigned && candidate.sku === variant.sku)),
      }));
      if (proposedUpdates.some(({ candidates, variant }) =>
        candidates.length > 1 || candidates.some(candidate => candidate.sku &&
          candidate.sku !== variant.sku && !entry.ids.has(skuId(candidate))))) {
        stats.conflicts.push(entry.name);
        console.info('DAF_CATALOG_VARIANT_CONFLICT', JSON.stringify({
          name: entry.name, product: matched.id,
          candidates: proposedUpdates.map(({ variant, candidates }) => ({ desired: variant.sku,
            existing: candidates.map(candidate => ({ id: candidate.id, sku: candidate.sku })) })),
        }));
        continue;
      }
      for (const { variant, candidates: [existing] } of proposedUpdates) {
        const variantPath = `/products/${matched.id}/variants`;
        if (existing?.sku === variant.sku && existing.stock === variant.stock) continue;
        if (existing) {
          const updated = await update(`${variantPath}/${existing.id}`, 'PUT', {
            sku: variant.sku, stock: variant.stock,
          });
          if (updated.sku !== variant.sku || updated.stock !== variant.stock) throw new Error('variant_not_verified');
          stats.updatedVariants++;
        } else {
          const created = await update(variantPath, 'POST', variant);
          if (created.sku !== variant.sku || created.stock !== variant.stock) throw new Error('variant_not_verified');
          stats.newVariants++;
        }
        await wait(650);
      }
      stats.verifiedExisting++;
    } catch (error) {
      const reason = /^[a-z_]+(?:_\d{3})?$/.test(error.message) ? error.message : 'unavailable';
      stats.failures.push({ name: entry.name, reason });
      if (stats.created === 0 || stats.failures.length >= 4) break;
    }
  }
  return stats;
}

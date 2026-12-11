import { setTimeout as pause } from 'node:timers/promises';
import {
  getNuvemshopInstallation, nuvemshopApi, nuvemshopIdentifier, nuvemshopSku,
  nuvemshopUserAgent, openNuvemshopToken,
} from '../lib/nuvemshop-instalacao.js';

const domain = 'dafsplits2.lojavirtualnuvem.com.br';
const namespace = 'daf';
const genderLabels = new Map([
  ['Masculino', 'Masculinos'],
  ['Feminino', 'Femininos'],
  ['Unissex', 'Compartilháveis/Unissex'],
]);
const apcLabel = "APC's";
const definitions = [
  { slug: 'genero', name: 'Gênero', values: [...genderLabels.values()] },
  { slug: 'formato', name: 'Formato', values: [apcLabel] },
];

async function call(url, headers, label, options = {}) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const response = await fetch(url, { ...options, headers, redirect: 'error',
      signal: AbortSignal.timeout(10000) });
    if (response.ok) return await response.json();
    if ((response.status !== 429 && response.status < 500) || attempt === 4) {
      throw new Error(label + '_' + response.status);
    }
    const retry = Number(response.headers.get('retry-after')) * 1000;
    await pause(retry > 0 ? Math.min(retry, 10000) : 1000 * (attempt + 1));
  }
}

export function makePlan(items, products) {
  const catalog = new Map(items.map(item => [String(item.id), item]));
  const seen = new Set();
  const writes = [];
  let published = 0;
  for (const product of products) {
    if (product.visibility !== 'visible') continue;
    published++;
    if (!Array.isArray(product.variants) || !product.variants.length) throw new Error('invalid_visible_variants');
    const productIds = new Set();
    for (const variant of product.variants) {
      const sku = typeof variant.sku === 'string' && nuvemshopSku.exec(variant.sku);
      const id = String(variant.id);
      if (!sku || !nuvemshopIdentifier.test(id) || seen.has(id)) throw new Error('unmapped_visible_variant');
      seen.add(id);
      productIds.add(sku[1]);
      const gender = genderLabels.get(catalog.get(sku[1])?.gender?.trim());
      if (!gender) throw new Error('catalog_gender_unknown');
      const values = [{ key: namespace + '/genero', value: gender }];
      if (sku[2].startsWith('A')) values.push({ key: namespace + '/formato', value: apcLabel });
      writes.push({ id, values });
    }
    if (productIds.size !== 1) throw new Error('mixed_product_skus');
  }
  if (!published || !writes.some(write => write.values.length > 1)) throw new Error('empty_filter_plan');
  return { published, writes };
}

async function main() {
  if (process.env.VERCEL_ENV !== 'production' ||
      process.env.VERCEL_GIT_COMMIT_REF !== 'loja/configurar-filtros-daf') return;
  const { VITE_SUPABASE_URL: db, VITE_SUPABASE_PUBLISHABLE_KEY: publishableKey,
    DAF_NUVEMSHOP_APP_ID: appId, DAF_NUVEMSHOP_APP_SECRET: secret,
    DAF_NUVEMSHOP_RPC_KEY: rpcKey, DAF_NUVEMSHOP_STORE_DOMAIN: configuredDomain } = process.env;
  if (!db || new URL(db).origin !== 'https://wcsiyqhuofygyajbztjk.supabase.co' ||
      appId !== '57725' || configuredDomain !== domain || !secret || !rpcKey || !publishableKey) {
    throw new Error('production_scope_invalid');
  }

  const installation = await getNuvemshopInstallation(db, rpcKey, appId, domain);
  if (installation?.storeId !== '8601847') throw new Error('installation_mismatch');
  const storeId = installation.storeId;
  const token = openNuvemshopToken(installation.tokenCiphertext, secret, appId, storeId);
  const root = nuvemshopApi + '/' + storeId;
  const headers = { Authorization: 'Bearer ' + token, 'User-Agent': nuvemshopUserAgent,
    'Content-Type': 'application/json' };
  const api = (path, label, options) => call(root + path, headers, label, options);
  const store = await api('/store?fields=id,original_domain', 'store');
  if (String(store.id) !== storeId || store.original_domain !== domain) throw new Error('store_mismatch');

  const catalogURL = new URL('/rest/v1/public_catalogs', db);
  catalogURL.search = new URLSearchParams({ select: 'items', slug: 'eq.daf-splits', published: 'eq.true' });
  const catalog = await call(catalogURL, { apikey: publishableKey }, 'catalog');
  if (!Array.isArray(catalog) || catalog.length !== 1 || !Array.isArray(catalog[0].items)) {
    throw new Error('catalog_snapshot_invalid');
  }
  const products = [];
  for (let page = 1; page <= 10; page++) {
    const data = await api('/products?fields=id,visibility,variants&per_page=100&page=' + page, 'products');
    if (!Array.isArray(data)) throw new Error('shop_list_invalid');
    products.push(...data);
    if (data.length < 100) break;
    if (page === 10) throw new Error('shop_pagination');
  }
  const plan = makePlan(catalog[0].items, products);
  console.info('DAF_FILTER_PLAN', JSON.stringify({ products: plan.published, variants: plan.writes.length,
    apcs: plan.writes.filter(write => write.values.length > 1).length }));

  const definitionsPath = '/products/variants/custom-fields/' + namespace;
  const existing = await api(definitionsPath, 'definitions');
  if (!Array.isArray(existing)) throw new Error('definitions_shape');
  for (const definition of definitions) {
    const field = existing.find(item => item.slug === definition.slug) ??
      await api(definitionsPath, 'create_' + definition.slug, {
        method: 'POST', body: JSON.stringify({ ...definition, value_type: 'text_list',
          capabilities: [{ capability: 'STOREFRONT_FILTER' }, { capability: 'ADMIN_EDITABLE' }] }),
      });
    const actual = field.content ?? field.data ?? field;
    console.info('DAF_FILTER_DEFINITION', JSON.stringify({
      requested: definition.slug, namespace: actual.namespace, slug: actual.slug, key: actual.key,
      type: actual.value_type, values: actual.values, keys: Object.keys(actual).slice(0, 20),
    }));
    const fieldSlug = actual.slug ?? actual.id ?? actual.key;
    if ((fieldSlug !== definition.slug && fieldSlug !== namespace + '/' + definition.slug) ||
        (actual.namespace && actual.namespace !== namespace)) throw new Error('definition_mismatch');
  }

  for (const { id, values } of plan.writes) {
    const saved = await api('/products/variants/' + id + '/custom-fields/values', 'write_values', {
      method: 'PUT', body: JSON.stringify({ values }),
    });
    if (!Array.isArray(saved) ||
        !values.every(expected => saved.some(item => (item.key === expected.key || (item.namespace === namespace && item.key === expected.key.split('/')[1])) && item.value === expected.value))) {
      throw new Error('values_not_confirmed');
    }
    await pause(550);
  }
  console.info('DAF_FILTER_CONFIRMED', plan.published, plan.writes.length);
}

await main().catch(error => {
  const reason = /^[a-z_]+(?:_\d{3})?$/.test(error.message) ? error.message : 'unavailable';
  console.error('DAF_FILTER_FAILED', reason);
  process.exitCode = 1;
});

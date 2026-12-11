import { setTimeout as sleep } from 'node:timers/promises';
import {
  getNuvemshopInstallation, nuvemshopApi, nuvemshopIdentifier, nuvemshopSku,
  nuvemshopUserAgent, openNuvemshopToken,
} from '../lib/nuvemshop-instalacao.js';

const origin = 'https://wcsiyqhuofygyajbztjk.supabase.co';
const domain = 'dafsplits2.lojavirtualnuvem.com.br';

async function readJson(url, headers, operation, options = {}) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const response = await fetch(url, { ...options, headers, redirect: 'error',
      signal: AbortSignal.timeout(9000) });
    if (response.ok) return await response.json();
    if (attempt === 3 || (response.status !== 429 && response.status < 500)) {
      throw new Error(`${operation}_${response.status}`);
    }
    const retry = Number(response.headers.get('retry-after')) * 1000;
    await sleep(Number.isFinite(retry) && retry > 0 ? Math.min(retry, 10000) : 900 * (attempt + 1));
  }
}

function publicItems(records) {
  if (!Array.isArray(records) || records.length !== 1 || !Array.isArray(records[0]?.items)) {
    throw new Error('catalog_snapshot_invalid');
  }
  const available = new Map();
  for (const item of records[0].items) {
    if (!(Number(item.stock) > 0)) continue;
    const id = String(item.id);
    if (!nuvemshopIdentifier.test(id) || !item.name || available.has(id)) throw new Error('catalog_item_invalid');
    available.set(id, item);
  }
  if (available.size === 0) throw new Error('catalog_snapshot_empty');
  return available;
}

export function visibilityPlan(available, products) {
  const qualifying = new Set();
  const mapped = new Set();
  const pending = new Map();
  const hide = [];
  const publish = [];
  for (const product of products) {
    if (!nuvemshopIdentifier.test(String(product.id)) ||
        !['visible', 'unlisted', 'hidden'].includes(product.visibility) ||
        !Array.isArray(product.variants)) throw new Error('shop_product_invalid');
    const matches = product.variants.map(variant => {
      const sku = typeof variant.sku === 'string' && nuvemshopSku.exec(variant.sku);
      return sku ? { id: sku[1], size: sku[2], variant } : null;
    }).filter(Boolean);
    const ids = new Set(matches.map(match => match.id));
    if (ids.size > 1) throw new Error('mixed_product_skus');
    const [id] = ids;
    if (id && mapped.has(id)) throw new Error('duplicate_product_skus');
    if (id) mapped.add(id);

    const source = available.get(id);
    if (source) {
      const canSell = matches.some(({ size, variant }) => {
        const volume = Number(size.slice(1));
        const availableSize = size.startsWith('A')
          ? source.apc === true && source.prices?.apcMl === volume && Number(source.prices?.apc) > 0
          : Number(source.prices?.decants?.[volume]) > 0;
        return availableSize && volume <= Number(source.stock) && Number(variant.price) > 0 &&
          Number.isSafeInteger(variant.stock) && variant.stock > 0;
      });
      if (canSell) {
        qualifying.add(product.id);
        if (product.visibility !== 'visible') publish.push(product);
      } else {
        pending.set(id, 'sem_variante_com_saldo');
      }
    }
    if (product.visibility === 'visible' && !qualifying.has(product.id)) hide.push(product);
  }
  for (const id of available.keys()) {
    if (!mapped.has(id)) pending.set(id, 'sem_produto_vinculado');
  }
  return { qualifying, hide, publish, pending };
}

async function main() {
  if (process.env.VERCEL_ENV !== 'production' ||
      process.env.VERCEL_GIT_COMMIT_REF !== 'loja/exibir-perfumes-disponiveis') return;
  const { VITE_SUPABASE_URL: db, VITE_SUPABASE_PUBLISHABLE_KEY: pubKey,
    DAF_NUVEMSHOP_APP_ID: appId, DAF_NUVEMSHOP_APP_SECRET: secret, DAF_NUVEMSHOP_RPC_KEY: key,
    DAF_NUVEMSHOP_STORE_DOMAIN: configuredDomain } = process.env;
  if (!db || new URL(db).origin !== origin || appId !== '57725' ||
      configuredDomain !== domain || !secret || !key || !pubKey) {
    throw new Error('production_scope_invalid');
  }
  const installation = await getNuvemshopInstallation(db, key, appId, domain);
  if (installation?.storeId !== '8601847') throw new Error('installation_mismatch');
  const storeId = installation.storeId;
  const token = openNuvemshopToken(installation.tokenCiphertext, secret, appId, storeId);
  const headers = { Authorization: `Bearer ${token}`, 'User-Agent': nuvemshopUserAgent,
    'Content-Type': 'application/json' };
  const root = `${nuvemshopApi}/${storeId}`;
  const store = await readJson(`${root}/store?fields=id,original_domain`, headers, 'store');
  if (String(store.id) !== storeId || store.original_domain !== domain) throw new Error('store_mismatch');
  const catalogUrl = new URL('/rest/v1/public_catalogs', db);
  catalogUrl.search = new URLSearchParams({
    select: 'items', slug: 'eq.daf-splits', published: 'eq.true',
  });
  const listCatalog = async () => publicItems(await readJson(catalogUrl, { apikey: pubKey }, 'catalog'));
  const listShop = async () => {
    const products = [];
    for (let page = 1; page <= 20; page++) {
      const result = await readJson(`${root}/products?fields=id,name,visibility,variants&per_page=100&page=${page}`,
        headers, 'products');
      if (!Array.isArray(result)) throw new Error('shop_list_invalid');
      products.push(...result);
      if (result.length < 100) return products;
    }
    throw new Error('shop_pagination');
  };
  const changed = { published: 0, hidden: 0 };
  for (let pass = 0; pass < 3; pass++) {
    const [available, products] = await Promise.all([listCatalog(), listShop()]);
    const plan = visibilityPlan(available, products);
    if (plan.qualifying.size === 0) throw new Error('no_qualified_products');
    if (!plan.hide.length && !plan.publish.length) {
      const pending = [...plan.pending].map(([id, reason]) => ({ name: available.get(id).name, reason }));
      console.info('DAF_VISIBILITY_CONFIRMED', JSON.stringify({
        catalogAvailable: available.size, visible: plan.qualifying.size, ...changed, pending,
      }));
      return;
    }
    for (const product of [...plan.hide, ...plan.publish]) {
      const visibility = plan.qualifying.has(product.id) ? 'visible' : 'hidden';
      const result = await readJson(`${root}/products/${product.id}`, headers, 'visibility', {
        method: 'PUT', body: JSON.stringify({ visibility }),
      });
      if (String(result.id) !== String(product.id) || result.visibility !== visibility) {
        throw new Error('visibility_not_confirmed');
      }
      changed[visibility === 'visible' ? 'published' : 'hidden']++;
      await sleep(550);
    }
  }
  throw new Error('visibility_changed_during_verification');
}

await main().catch(error => {
  const reason = /^[a-z_]+(?:_\d{3})?$/.test(error.message) ? error.message : 'unavailable';
  console.error('DAF_VISIBILITY_FAILED', reason);
});

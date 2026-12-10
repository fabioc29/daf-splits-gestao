import {
  getNuvemshopInstallation, nuvemshopApi, nuvemshopIdentifier,
  nuvemshopUserAgent, openNuvemshopToken,
} from '../lib/nuvemshop-instalacao.js';
import { importCatalog } from './nuvemshop-cadastrar-catalogo.js';

const {
  DAF_NUVEMSHOP_APP_ID: appId, DAF_NUVEMSHOP_APP_SECRET: appSecret,
  DAF_NUVEMSHOP_STORE_DOMAIN: domain, VITE_SUPABASE_URL: supabaseUrl,
  DAF_NUVEMSHOP_RPC_KEY: rpcKey,
} = process.env;

async function readJson(url, headers, stage, options = {}) {
  const result = await fetch(url, { ...options, headers, redirect: 'error', signal: AbortSignal.timeout(7000) });
  if (!result.ok) throw new Error(`${stage}_${result.status}`);
  return await result.json();
}

async function listShop(resource, fields, headers, storeId) {
  const all = [];
  for (let page = 1; page <= 50; page++) {
    const url = new URL(`${nuvemshopApi}/${storeId}/${resource}`);
    url.search = new URLSearchParams({ fields, per_page: '100', page: String(page) });
    const items = await readJson(url, headers, resource);
    if (!Array.isArray(items)) throw new Error(`${resource}_payload`);
    all.push(...items);
    if (items.length < 100) return all;
  }
  throw new Error(`${resource}_pagination`);
}

async function main() {
  if (process.env.VERCEL_ENV !== 'production' ||
      process.env.VERCEL_GIT_COMMIT_REF !== 'integracao/cadastrar-carga-nuvemshop') return;
  if (appId !== '57725' || domain !== 'dafsplits2.lojavirtualnuvem.com.br' ||
      !appSecret || !rpcKey || !supabaseUrl) throw new Error('configuration');

  const installation = await getNuvemshopInstallation(supabaseUrl, rpcKey, appId, domain);
  if (!installation || !nuvemshopIdentifier.test(installation.storeId)) throw new Error('installation_missing');
  const { storeId } = installation;
  const accessToken = openNuvemshopToken(installation.tokenCiphertext, appSecret, appId, storeId);
  const shopHeaders = { Authorization: `Bearer ${accessToken}`, 'User-Agent': nuvemshopUserAgent };
  const store = await readJson(`${nuvemshopApi}/${storeId}/store?fields=id,original_domain`, shopHeaders, 'store');
  if (String(store.id) !== storeId || store.original_domain !== domain) throw new Error('store_mismatch');

  const sourceHeaders = { apikey: rpcKey };
  if (!rpcKey.startsWith('sb_secret_')) sourceHeaders.Authorization = `Bearer ${rpcKey}`;
  const sourceUrl = new URL('/rest/v1/management_state', supabaseUrl);
  sourceUrl.search = new URLSearchParams({ select: 'products:data->products', id: 'eq.1' });

  const [[source], products, categories] = await Promise.all([
    readJson(sourceUrl, sourceHeaders, 'source'),
    listShop('products', 'id,name,handle,visibility,published,variants', shopHeaders, storeId),
    listShop('categories', 'id,name,handle,parent', shopHeaders, storeId),
  ]);
  if (!Array.isArray(source?.products)) throw new Error('source_payload');
  const toName = (value) => (value?.pt ?? '').slice(0, 100);
  const shopBase = `${nuvemshopApi}/${storeId}`;
  const update = (path, method, payload) => readJson(
    shopBase + path, { ...shopHeaders, 'Content-Type': 'application/json' },
    'catalog_write', { method, body: JSON.stringify(payload) },
  );
  const stats = await importCatalog(source.products, products, categories, toName, update);
  console.info('DAF_CATALOG_IMPORT', JSON.stringify(stats));
}

await main().catch(error => {
  const reason = /^[a-z_]+(?:_\d{3})?$/.test(error.message) ? error.message : 'unavailable';
  console.error('DAF_CATALOG_AUDIT_FAILED', reason);
});

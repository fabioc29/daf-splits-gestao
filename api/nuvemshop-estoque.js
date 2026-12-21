import {
  getNuvemshopInstallation, nuvemshopApi, nuvemshopIdentifier, nuvemshopRpc,
  nuvemshopUserAgent, openNuvemshopToken,
} from '../lib/nuvemshop-instalacao.js';
import { stockAdjustments } from '../lib/nuvemshop-saldo.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

async function reconcileCatalog(api, signal, products) {
  const variants = [];
  let endOfList = false;
  for (let page = 1; page <= 20; page++) {
    const response = await api(`/products?fields=id,variants&per_page=100&page=${page}`, { signal });
    if (!Array.isArray(response)) throw new Error('shop_payload');
    variants.push(...response);
    if (response.length < 100) {
      endOfList = true;
      break;
    }
  }
  if (!endOfList) throw new Error('shop_pagination');

  const changes = stockAdjustments(products, variants);
  for (let offset = 0; offset < changes.length; offset += 50) {
    const grouped = new Map();
    const batch = changes.slice(offset, offset + 50);
    for (const { productId, variant } of batch) {
      const entry = grouped.get(productId) ?? { id: productId, variants: [] };
      entry.variants.push(variant);
      grouped.set(productId, entry);
    }
    const response = await api('/products/stock-price', {
      method: 'PATCH', body: JSON.stringify([...grouped.values()]), signal,
    });
    if (!Array.isArray(response)) throw new Error('stock_response');
    const updated = new Set(response.flatMap(item => (item.variants ?? [])
      .filter(variant => variant.success === true).map(variant => `${item.id}:${variant.id}`)));
    if (batch.some(({ productId, variant }) => !updated.has(`${productId}:${variant.id}`))) {
      throw new Error('stock_batch_incomplete');
    }
  }
  return changes.length;
}

export default {
  async fetch(request) {
    if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
    const { VITE_SUPABASE_URL: db, DAF_NUVEMSHOP_RPC_KEY: key, DAF_NUVEMSHOP_APP_ID: appId,
      DAF_NUVEMSHOP_STORE_DOMAIN: domain, DAF_NUVEMSHOP_APP_SECRET: secret,
      DAF_NUVEMSHOP_STOCK_ENABLED: enabled } = process.env;
    if (enabled !== 'true' || !db || !key || !nuvemshopIdentifier.test(appId || '') || !secret ||
        domain !== 'dafsplits2.lojavirtualnuvem.com.br') return new Response(null, { status: 503 });

    const raw = await request.text();
    if (raw.length > 128) return new Response(null, { status: 413 });
    let token;
    try {
      token = JSON.parse(raw)?.token;
    } catch {
      return new Response(null, { status: 400 });
    }
    if (typeof token !== 'string' || !uuid.test(token)) return new Response(null, { status: 400 });

    let lease;
    try {
      const job = await nuvemshopRpc(db, key, 'daf_claim_nuvemshop_sync', { p_token: token });
      if (!job) return new Response(null, { status: 204 });
      if (!uuid.test(job.lease) || !Array.isArray(job.products)) throw new Error('job_payload');
      lease = job.lease;

      const installation = await getNuvemshopInstallation(db, key, appId, domain);
      if (installation?.storeId !== '8601847') throw new Error('installation_missing');
      const storeId = installation.storeId;
      const accessToken = openNuvemshopToken(installation.tokenCiphertext, secret, appId, storeId);
      const headers = { Authorization: `Bearer ${accessToken}`, 'User-Agent': nuvemshopUserAgent,
        'Content-Type': 'application/json' };
      const api = async (path, options) => {
        const response = await fetch(`${nuvemshopApi}/${storeId}${path}`, { ...options, headers, redirect: 'error' });
        if (!response.ok) throw new Error(`shop_status_${response.status}`);
        return await response.json();
      };

      const adjusted = await reconcileCatalog(api, AbortSignal.timeout(30000), job.products);
      const saved = await nuvemshopRpc(db, key, 'daf_finish_nuvemshop_sync', { p_lease: lease, p_success: true });
      if (saved !== true) throw new Error('job_acknowledgement');
      console.info('DAF Nuvemshop stock reconciled', { adjusted });
      return new Response(null, { status: 204 });
    } catch (error) {
      const reason = /^[a-z_]+(?:_\d{3})?$/.test(error.message) ? error.message : 'unavailable';
      console.warn('DAF Nuvemshop stock reconciliation pending', { reason });
      if (lease) await nuvemshopRpc(db, key, 'daf_finish_nuvemshop_sync', { p_lease: lease, p_success: false })
        .catch(() => {});
      return new Response(null, { status: 503 });
    }
  },
};

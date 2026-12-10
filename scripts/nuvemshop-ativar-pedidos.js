import { createHmac } from 'node:crypto';
import orderWebhook from '../api/nuvemshop-pedido.js';
import {
  getNuvemshopInstallation, nuvemshopApi, nuvemshopUserAgent, openNuvemshopToken,
} from '../lib/nuvemshop-instalacao.js';

const url = 'https://daf-splits-gestao.vercel.app/api/nuvemshop-pedido';
const event = 'order/paid';

async function activate() {
  if (process.env.VERCEL_ENV !== 'production' ||
      process.env.VERCEL_GIT_COMMIT_REF !== 'integracao/ativar-pedidos-nuvemshop') return;
  const {
    DAF_NUVEMSHOP_APP_ID: appId, DAF_NUVEMSHOP_APP_SECRET: secret, DAF_NUVEMSHOP_RPC_KEY: rpcKey,
    DAF_NUVEMSHOP_STORE_DOMAIN: domain, VITE_SUPABASE_URL: db, DAF_NUVEMSHOP_STOCK_ENABLED: enabled,
  } = process.env;
  if (appId !== '57725' || domain !== 'dafsplits2.lojavirtualnuvem.com.br' ||
      !secret || !rpcKey || !db || enabled !== 'true') throw new Error('configuration');
  const installation = await getNuvemshopInstallation(db, rpcKey, appId, domain);
  if (installation?.storeId !== '8601847') throw new Error('installation_mismatch');
  const { storeId } = installation;
  const token = openNuvemshopToken(installation.tokenCiphertext, secret, appId, storeId);
  const endpoint = `${nuvemshopApi}/${storeId}`;
  const headers = { Authorization: `Bearer ${token}`, 'User-Agent': nuvemshopUserAgent,
    'Content-Type': 'application/json' };

  async function request(path, options = {}) {
    const response = await fetch(endpoint + path, { ...options, headers, redirect: 'error',
      signal: AbortSignal.timeout(7000) });
    if (!response.ok) throw new Error(`api_status_${response.status}`);
    return await response.json();
  }
  const store = await request('/store?fields=id,original_domain');
  if (String(store.id) !== storeId || store.original_domain !== domain) throw new Error('store_mismatch');

  const example = JSON.stringify({ store_id: Number(storeId), event: 'order/created', id: 1 });
  const signature = createHmac('sha256', secret).update(example).digest('hex');
  const signed = new Request(url, { method: 'POST', body: example,
    headers: { 'X-Linkedstore-Hmac-Sha256': signature } });
  const unsigned = new Request(url, { method: 'POST', body: example });
  if ((await orderWebhook.fetch(signed)).status !== 204 ||
      (await orderWebhook.fetch(unsigned)).status !== 401) throw new Error('webhook_preflight');

  const listPath = `/webhooks?event=${encodeURIComponent(event)}&fields=id,url,event&per_page=100`;
  let hooks = await request(listPath);
  if (!Array.isArray(hooks) || hooks.length >= 100) throw new Error('webhook_list');
  const matches = hooks.filter(item => item.event === event && item.url === url);
  if (matches.length > 1) throw new Error('webhook_duplicate');
  if (!matches.length) {
    const added = await request('/webhooks', { method: 'POST', body: JSON.stringify({ url, event }) });
    if (!added?.id || added.event !== event || added.url !== url) throw new Error('webhook_create_response');
    hooks = await request(listPath);
  }
  const confirmed = hooks.filter(item => item.event === event && item.url === url);
  if (confirmed.length !== 1) throw new Error('webhook_not_verified');
  console.info('DAF_ORDER_WEBHOOK_READY', JSON.stringify({ storeId, webhookId: confirmed[0].id, event }));
}

await activate().catch(error => {
  const reason = /^[a-z_]+(?:_\d{3})?$/.test(error.message) ? error.message : 'unavailable';
  console.error('DAF_ORDER_WEBHOOK_FAILED', reason);
});

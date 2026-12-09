import { createHmac, timingSafeEqual } from 'node:crypto';
import { getNuvemshopInstallation, nuvemshopApi, nuvemshopIdentifier as identifier, nuvemshopRpc,
  nuvemshopUserAgent, openNuvemshopToken } from '../lib/nuvemshop-instalacao.js';

const skuPattern = /^DAF-([1-9]\d{0,14})-(D(?:2|3|5|7|10|15|20)|A[1-9]\d{0,3})$/;

export default {
  async fetch(request) {
    if (request.method !== 'POST') {
      return new Response(null, { status: 405, headers: { Allow: 'POST' } });
    }

    const { DAF_NUVEMSHOP_APP_SECRET: appSecret, DAF_NUVEMSHOP_APP_ID: appId,
      DAF_NUVEMSHOP_STORE_DOMAIN: domain, VITE_SUPABASE_URL: supabaseUrl,
      DAF_NUVEMSHOP_RPC_KEY: rpcKey } = process.env;
    let { DAF_NUVEMSHOP_STORE_ID: storeId, DAF_NUVEMSHOP_ACCESS_TOKEN: accessToken } = process.env;
    const hasConfiguredToken = identifier.test(storeId || '') && Boolean(accessToken);
    if (process.env.DAF_NUVEMSHOP_STOCK_ENABLED !== 'true' || !appSecret || !supabaseUrl || !rpcKey ||
      (!hasConfiguredToken && (!identifier.test(appId || '') || !domain))) {
      return Response.json({ status: 'disabled' }, { status: 503 });
    }

    const signature = request.headers.get('x-linkedstore-hmac-sha256');
    if (!/^[a-f0-9]{64}$/i.test(signature || '')) {
      return new Response(null, { status: 401 });
    }
    const body = Buffer.from(await request.arrayBuffer());
    if (body.length > 8192) return new Response(null, { status: 413 });
    const expected = createHmac('sha256', appSecret).update(body).digest();
    if (!timingSafeEqual(expected, Buffer.from(signature, 'hex'))) {
      return new Response(null, { status: 401 });
    }

    let event;
    try {
      event = JSON.parse(body.toString('utf8'));
    } catch {
      return new Response(null, { status: 400 });
    }
    const eventStoreId = String(event?.store_id);
    if (!identifier.test(eventStoreId) || (hasConfiguredToken && eventStoreId !== storeId)) {
      return new Response(null, { status: 403 });
    }
    if (event?.event !== 'order/paid') return new Response(null, { status: 204 });
    const orderId = String(event.id);
    if (!identifier.test(orderId)) return new Response(null, { status: 400 });

    try {
      if (!hasConfiguredToken) {
        const installation = await getNuvemshopInstallation(supabaseUrl, rpcKey, appId, domain);
        if (!installation) return Response.json({ status: 'disabled' }, { status: 503 });
        storeId = String(installation.storeId);
        if (eventStoreId !== storeId) return new Response(null, { status: 403 });
        accessToken = openNuvemshopToken(installation.tokenCiphertext, appSecret, appId, storeId);
      }
      const fields = 'id,store_id,status,payment_status,storefront,products';
      const orderResponse = await fetch(`${nuvemshopApi}/${storeId}/orders/${orderId}?fields=${fields}`, {
        headers: { Authorization: `Bearer ${accessToken}`, 'User-Agent': nuvemshopUserAgent },
        redirect: 'error',
        signal: AbortSignal.timeout(4000),
      });
      if (!orderResponse.ok) throw new Error('order_lookup_failed');
      const order = await orderResponse.json();
      if (String(order.id) !== orderId || String(order.store_id) !== storeId || !order.status || !order.storefront) {
        throw new Error('unexpected_order');
      }
      if (order.status === 'cancelled' || order.storefront !== 'store' ||
        ['refunded', 'partially_refunded', 'voided'].includes(order.payment_status)) {
        return new Response(null, { status: 204 });
      }
      if (order.payment_status !== 'paid') throw new Error('payment_not_confirmed');

      if (!Array.isArray(order.products) || order.products.length === 0 || order.products.length > 250) {
        throw new Error('unexpected_order_lines');
      }
      const lines = order.products.map(({ sku, quantity }) => {
        const match = typeof sku === 'string' && skuPattern.exec(sku);
        if (!match || !/^[1-9]\d{0,2}$/.test(String(quantity))) return null;
        return { sku, quantity: Number(quantity) };
      });

      const status = await nuvemshopRpc(supabaseUrl, rpcKey, 'daf_apply_nuvemshop_stock', {
        p_store_id: storeId, p_order_id: orderId, p_lines: lines,
      });
      if (status === 'applied' || status === 'duplicate') return Response.json({ status });
      if (!['unmapped', 'insufficient_stock'].includes(status)) throw new Error('unexpected_stock_result');
      console.warn('DAF Nuvemshop stock pending', { storeId, orderId, status });
      return Response.json({ status }, { status: 503 });
    } catch (error) {
      console.warn('DAF Nuvemshop stock unavailable', { storeId, orderId, type: error.name });
      return Response.json({ status: 'retry' }, { status: 503 });
    }
  },
};

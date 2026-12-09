import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { test } from 'node:test';
import handler from '../api/nuvemshop-pedido.js';

const env = {
  DAF_NUVEMSHOP_STOCK_ENABLED: 'true',
  DAF_NUVEMSHOP_STORE_ID: '42',
  DAF_NUVEMSHOP_APP_SECRET: 'test-secret',
  DAF_NUVEMSHOP_ACCESS_TOKEN: 'test-token',
  VITE_SUPABASE_URL: 'https://test.supabase.co',
  DAF_NUVEMSHOP_RPC_KEY: 'test-rpc-key',
};

function webhook({ store = 42, order = 101, event = 'order/paid', invalid = false } = {}) {
  const body = JSON.stringify({ store_id: store, id: order, event }, null, 2);
  const signature = createHmac('sha256', env.DAF_NUVEMSHOP_APP_SECRET).update(body).digest('hex');
  return new Request('https://example.com/api/nuvemshop-pedido', {
    method: 'POST', body,
    headers: { 'x-linkedstore-hmac-sha256': invalid ? '0'.repeat(64) : signature },
  });
}

test('checks the signed event, verifies the paid order and sends only stock fields', async (t) => {
  const savedEnv = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  t.after(() => {
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  let paid = false;
  let rpcStatus = 'applied';
  const fetchMock = t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (String(url).startsWith('https://api.nuvemshop.com.br/2026-11/42/orders/101?')) {
      assert.equal(options.headers.Authorization, 'Bearer test-token');
      return Response.json({ id: 101, store_id: 42, status: 'open', storefront: 'store',
        payment_status: paid ? 'paid' : 'pending', products: [{ sku: 'DAF-345-D5', quantity: '2' }],
        contact_email: 'test@example.com' });
    }
    assert.equal(String(url), 'https://test.supabase.co/rest/v1/rpc/daf_apply_nuvemshop_stock');
    assert.deepEqual(JSON.parse(options.body), { p_store_id: '42', p_order_id: '101',
      p_lines: [{ sku: 'DAF-345-D5', quantity: 2 }] });
    return Response.json(rpcStatus);
  });

  assert.equal((await handler.fetch(webhook({ invalid: true }))).status, 401);
  assert.equal((await handler.fetch(webhook({ store: 43 }))).status, 403);
  assert.equal((await handler.fetch(webhook({ event: 'order/created' }))).status, 204);
  assert.equal(fetchMock.mock.callCount(), 0);

  assert.equal((await handler.fetch(webhook())).status, 503);
  assert.equal(fetchMock.mock.callCount(), 1);
  paid = true;
  assert.deepEqual(await (await handler.fetch(webhook())).json(), { status: 'applied' });
  rpcStatus = 'duplicate';
  assert.deepEqual(await (await handler.fetch(webhook())).json(), { status: 'duplicate' });
  rpcStatus = 'insufficient_stock';
  assert.equal((await handler.fetch(webhook())).status, 503);
});

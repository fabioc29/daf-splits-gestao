import assert from 'node:assert/strict';
import { test } from 'node:test';
import setup from '../api/nuvemshop-autorizar.js';
import { openNuvemshopToken } from '../lib/nuvemshop-instalacao.js';

const origin = 'https://gestao.test';
const route = `${origin}/api/nuvemshop-autorizar`;
const domain = 'dafsplits2.lojavirtualnuvem.com.br';
const env = {
  DAF_NUVEMSHOP_APP_ID: '57725',
  DAF_NUVEMSHOP_APP_SECRET: 'test-app-secret',
  DAF_NUVEMSHOP_SETUP_KEY: 'test-setup-key-123456789012345678901',
  DAF_NUVEMSHOP_STORE_DOMAIN: domain,
  DAF_NUVEMSHOP_RPC_KEY: 'sb_secret_test',
  VITE_SUPABASE_URL: 'https://supabase.test',
};

test('authorization binds the browser and exact store, before encrypting the installation token', async (t) => {
  const previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  let verifiedDomain = 'outra-loja.lojavirtualnuvem.com.br';
  let savedToken: string | null = null;
  let tokenResponse: Record<string, unknown> = {
    user_id: 123456, scope: 'read_orders,write_products', access_token: 'test-store-token',
  };
  const upstream = t.mock.method(globalThis, 'fetch', async (url: URL | string, options: RequestInit) => {
    const target = new URL(url);
    if (target.pathname === '/rest/v1/rpc/daf_get_nuvemshop_installation') {
      const headers = new Headers(options.headers);
      assert.equal(headers.get('apikey'), env.DAF_NUVEMSHOP_RPC_KEY);
      assert.equal(headers.has('authorization'), false);
      return Response.json(null);
    }
    if (target.pathname === '/apps/authorize/token') {
      assert.deepEqual(JSON.parse(String(options.body)), {
        client_id: '57725', client_secret: env.DAF_NUVEMSHOP_APP_SECRET, grant_type: 'authorization_code', code: 'code',
      });
      return Response.json(tokenResponse);
    }
    if (target.pathname === '/2026-11/123456/store') {
      assert.equal(new Headers(options.headers).get('authorization'), 'Bearer test-store-token');
      return Response.json({ id: 123456, original_domain: verifiedDomain });
    }
    assert.equal(target.pathname, '/rest/v1/rpc/daf_save_nuvemshop_installation');
    const installation = JSON.parse(String(options.body));
    assert.equal(installation.p_app_id, '57725');
    assert.equal(installation.p_domain, domain);
    assert.equal(installation.p_store_id, '123456');
    assert.deepEqual(installation.p_scopes, ['read_orders', 'write_products']);
    savedToken = installation.p_token_ciphertext;
    assert.notEqual(savedToken, 'test-store-token');
    return Response.json(true);
  });

  const form = await setup.fetch(new Request(route));
  assert.equal(form.status, 200);
  assert.equal(form.headers.get('referrer-policy'), 'same-origin');

  const crossOrigin = await setup.fetch(new Request(route, {
    method: 'POST', headers: { Origin: 'https://outra-loja.test' },
    body: new URLSearchParams({ setup_key: env.DAF_NUVEMSHOP_SETUP_KEY }),
  }));
  assert.equal(crossOrigin.status, 400);
  assert.equal(upstream.mock.callCount(), 0);

  const start = await setup.fetch(new Request(route, {
    method: 'POST', headers: { Origin: origin }, body: new URLSearchParams({ setup_key: env.DAF_NUVEMSHOP_SETUP_KEY }),
  }));
  assert.equal(start.status, 303);
  const cookie = start.headers.get('set-cookie') ?? '';
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Lax/);
  const location = new URL(start.headers.get('location') ?? '');
  assert.equal(location.hostname, domain);
  assert.equal(location.pathname, '/admin/apps/57725/authorize');
  const state = location.searchParams.get('state');
  const callback = `${route}?state=${state}&code=code`;

  const missingCookie = await setup.fetch(new Request(callback));
  assert.equal(missingCookie.status, 400);
  assert.equal(upstream.mock.callCount(), 1);

  const otherStore = await setup.fetch(new Request(callback, { headers: { Cookie: cookie.split(';')[0] } }));
  assert.equal(otherStore.status, 403);
  assert.equal(savedToken, null);

  verifiedDomain = domain;
  const callbackRequest = () => new Request(callback, { headers: { Cookie: cookie.split(';')[0] } });
  const tokenOriginal = tokenResponse;
  const warnings = t.mock.method(console, 'warn', () => {});
  tokenResponse = { error: 'invalid_client', error_description: 'test-store-token' };
  const deniedCredential = await setup.fetch(callbackRequest());
  assert.equal(deniedCredential.status, 502);
  assert.match(await deniedCredential.text(), /recusou a credencial/);
  assert.equal(savedToken, null);

  tokenResponse = { ...tokenOriginal, scope: 'read_orders,write_products,write_orders' };
  assert.equal((await setup.fetch(callbackRequest())).status, 403);
  assert.equal(savedToken, null);

  tokenResponse = { ...tokenOriginal, store_id: 654321 };
  assert.equal((await setup.fetch(callbackRequest())).status, 502);
  assert.equal(savedToken, null);
  assert.doesNotMatch(JSON.stringify(warnings.mock.calls.map(call => call.arguments)), /test-store-token/);

  tokenResponse = tokenOriginal;
  assert.equal((await setup.fetch(callbackRequest())).status, 200);
  tokenResponse = { store_id: '123456', scopes: ['read_orders', 'write_products'], access_token: 'test-store-token' };
  const success = await setup.fetch(callbackRequest());
  assert.equal(success.status, 200);
  assert.doesNotMatch(await success.text(), /test-store-token/);
  assert.match(success.headers.get('set-cookie') ?? '', /Max-Age=0/);
  assert.ok(savedToken);
  assert.equal(openNuvemshopToken(savedToken, env.DAF_NUVEMSHOP_APP_SECRET, '57725', '123456'), 'test-store-token');
  assert.throws(() => openNuvemshopToken(savedToken, env.DAF_NUVEMSHOP_APP_SECRET, '57725', '123457'));
});

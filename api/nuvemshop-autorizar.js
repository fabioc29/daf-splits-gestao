import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  getNuvemshopInstallation, nuvemshopApi, nuvemshopIdentifier, nuvemshopRpc,
  nuvemshopUserAgent, sealNuvemshopToken,
} from '../lib/nuvemshop-instalacao.js';

const cookieName = '__Host-daf-nuvemshop-state';
const cookieAttributes = 'Path=/; Secure; HttpOnly; SameSite=Lax';
const allowedScopes = new Set(['read_orders', 'read_products', 'write_products']);
const oauthErrors = new Set([
  'invalid_client', 'invalid_grant', 'invalid_request', 'invalid_code',
  'unauthorized_client', 'unsupported_grant_type', 'access_denied',
]);
const authorizeForm = `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Conectar Nuvemshop</title>
<h1>Conectar Nuvemshop à DAF Gestão</h1><form method="post" action="/api/nuvemshop-autorizar">
<label>Chave de configuração <input type="password" name="setup_key" autocomplete="off" required></label>
<button type="submit">Continuar para a Nuvemshop</button></form></html>`;

function equal(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') return false;
  return timingSafeEqual(createHash('sha256').update(left).digest(), createHash('sha256').update(right).digest());
}

function respond(body, status = 200, extraHeaders = {}) {
  return new Response(body, { status, headers: {
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'",
    ...extraHeaders,
  } });
}

export default {
  async fetch(request) {
    const { DAF_NUVEMSHOP_APP_ID: appId, DAF_NUVEMSHOP_APP_SECRET: appSecret,
      DAF_NUVEMSHOP_STORE_DOMAIN: domain, DAF_NUVEMSHOP_SETUP_KEY: setupKey,
      VITE_SUPABASE_URL: supabaseUrl, DAF_NUVEMSHOP_RPC_KEY: rpcKey } = process.env;
    if (!nuvemshopIdentifier.test(appId || '') || !appSecret || !supabaseUrl || !rpcKey ||
      !/^[a-z0-9-]+\.lojavirtualnuvem\.com\.br$/.test(domain || '') || (setupKey?.length ?? 0) < 32) {
      return respond('Configuração indisponível.', 503);
    }

    const url = new URL(request.url);
    if (request.method === 'POST') {
      if (request.headers.get('origin') !== url.origin ||
        !request.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded')) {
        return respond('Solicitação inválida.', 400);
      }
      const body = await request.text();
      if (body.length > 1024 || !equal(new URLSearchParams(body).get('setup_key'), setupKey)) {
        return respond('Chave inválida.', 403);
      }
      try {
        await getNuvemshopInstallation(supabaseUrl, rpcKey, appId, domain);
      } catch {
        return respond('O banco da DAF Gestão ainda não está pronto para conectar.', 503);
      }

      const state = randomBytes(32).toString('base64url');
      const authorization = new URL(`https://${domain}/admin/apps/${appId}/authorize`);
      authorization.searchParams.set('state', state);
      return respond(null, 303, {
        Location: authorization.toString(),
        'Set-Cookie': `${cookieName}=${state}; ${cookieAttributes}; Max-Age=600`,
      });
    }

    if (request.method !== 'GET') return respond(null, 405, { Allow: 'GET, POST' });
    const query = url.searchParams;
    if (!query.has('code') && !query.has('state') && !query.has('error')) {
      return respond(authorizeForm, 200, {
        'Content-Type': 'text/html; charset=utf-8',
        // Browsers send a null Origin for form POSTs served with no-referrer.
        'Referrer-Policy': 'same-origin',
        'Content-Security-Policy': `default-src 'none'; form-action 'self' https://${domain}; frame-ancestors 'none'; base-uri 'none'`,
      });
    }

    const cookie = request.headers.get('cookie')?.split(';').map(item => item.trim())
      .find(item => item.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
    const clearCookie = { 'Set-Cookie': `${cookieName}=; ${cookieAttributes}; Max-Age=0` };
    const state = query.get('state');
    const code = query.get('code');
    if (!state || !/^[\w-]{43}$/.test(state) || !equal(cookie, state) ||
      !code || code.length > 512 || query.has('error') || query.getAll('code').length !== 1 ||
      query.getAll('state').length !== 1) {
      return respond('Autorização inválida ou expirada. Inicie a conexão na DAF Gestão.', 400, clearCookie);
    }

    try {
      const tokenResponse = await fetch('https://www.nuvemshop.com.br/apps/authorize/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': nuvemshopUserAgent },
        body: JSON.stringify({ client_id: appId, client_secret: appSecret, grant_type: 'authorization_code', code }),
        redirect: 'error', signal: AbortSignal.timeout(4000),
      });
      const token = await tokenResponse.json().catch(() => null);
      // The token endpoint can report an OAuth failure with HTTP 200.
      if (!tokenResponse.ok || token?.error) {
        const error = oauthErrors.has(token?.error) ? token.error : 'unknown';
        console.warn('DAF Nuvemshop token exchange failed', { status: tokenResponse.status, error });
        if (error === 'invalid_client' || error === 'unauthorized_client') {
          return respond('A Nuvemshop recusou a credencial do aplicativo. A configuração precisa ser revisada.', 502, clearCookie);
        }
        return respond('A Nuvemshop recusou a autorização. Inicie a conexão novamente.', 502, clearCookie);
      }
      const storeId = String(token?.user_id ?? token?.store_id);
      const grant = token?.scope ?? token?.scopes;
      const scopes = typeof grant === 'string' ? grant.split(/[,\s]+/).filter(Boolean) :
        Array.isArray(grant) ? grant : [];
      const validStoreId = nuvemshopIdentifier.test(storeId) &&
        (token?.user_id == null || token?.store_id == null || String(token.store_id) === storeId);
      const validToken = typeof token?.access_token === 'string' && token.access_token.length <= 2048 &&
        /^[\x21-\x7e]+$/.test(token.access_token);
      if (!validStoreId || !validToken) {
        console.warn('DAF Nuvemshop installation payload invalid', { validStoreId, validToken });
        return respond('A Nuvemshop retornou dados de instalação em um formato inesperado.', 502, clearCookie);
      }
      if (!scopes.includes('read_orders') || !scopes.includes('write_products') ||
        scopes.some(scope => !allowedScopes.has(scope))) {
        const scopeNames = scopes.slice(0, 30).map(scope =>
          typeof scope === 'string' && /^(read|write)_[a-z_]{1,40}$/.test(scope) ? scope : '[formato desconhecido]');
        console.warn('DAF Nuvemshop scopes rejected', {
          scopeFormat: Array.isArray(grant) ? 'array' : typeof grant, scopeNames,
        });
        return respond('As permissões da instalação são diferentes das esperadas.', 403, clearCookie);
      }

      const storeResponse = await fetch(`${nuvemshopApi}/${storeId}/store?fields=id,original_domain`, {
        headers: { Authorization: `Bearer ${token.access_token}`, 'User-Agent': nuvemshopUserAgent },
        redirect: 'error', signal: AbortSignal.timeout(4000),
      });
      if (!storeResponse.ok) {
        console.warn('DAF Nuvemshop store verification failed', { status: storeResponse.status });
        return respond('Não foi possível conferir a loja autorizada.', 502, clearCookie);
      }
      const store = await storeResponse.json();
      if (String(store.id) !== storeId || store.original_domain !== domain) {
        return respond('A loja autorizada não corresponde à loja DAF configurada.', 403, clearCookie);
      }

      const saved = await nuvemshopRpc(supabaseUrl, rpcKey, 'daf_save_nuvemshop_installation', {
        p_app_id: appId, p_store_id: storeId, p_domain: domain, p_scopes: scopes,
        p_token_ciphertext: sealNuvemshopToken(token.access_token, appSecret, appId, storeId),
      });
      if (saved !== true) throw new Error('installation_not_saved');
      return respond('Instalação da DAF Splits registrada. Pode fechar esta aba.', 200, clearCookie);
    } catch {
      console.warn('DAF Nuvemshop installation could not be recorded');
      return respond('Não foi possível registrar a autorização. Inicie a conexão novamente.', 502, clearCookie);
    }
  },
};

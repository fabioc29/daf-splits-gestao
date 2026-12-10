import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

export const nuvemshopApi = 'https://api.nuvemshop.com.br/2026-11';
export const nuvemshopIdentifier = /^[1-9]\d{0,14}$/;
export const nuvemshopSku = /^DAF-([1-9]\d{0,14})-(D(?:2|3|5|7|10|15|20)|A[1-9]\d{0,3})$/;
export const nuvemshopUserAgent = 'DAF Splits (https://www.dafsplits.com.br)';

export async function nuvemshopRpc(supabaseUrl, rpcKey, name, parameters) {
  const headers = { apikey: rpcKey, 'Content-Type': 'application/json' };
  if (!rpcKey.startsWith('sb_secret_')) headers.Authorization = `Bearer ${rpcKey}`;
  const result = await fetch(new URL(`/rest/v1/rpc/${name}`, supabaseUrl), {
    method: 'POST',
    headers,
    body: JSON.stringify(parameters),
    redirect: 'error',
    signal: AbortSignal.timeout(4000),
  });
  if (!result.ok) throw new Error('nuvemshop_rpc_failed');
  return await result.json();
}

function keyFor(secret) {
  return hkdfSync('sha256', secret, 'daf-splits', 'nuvemshop-installation/v1', 32);
}

export function sealNuvemshopToken(token, secret, appId, storeId) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyFor(secret), iv);
  cipher.setAAD(Buffer.from(`${appId}:${storeId}`));
  const encrypted = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64url');
}

export function openNuvemshopToken(encoded, secret, appId, storeId) {
  const data = Buffer.from(encoded, 'base64url');
  if (data.length <= 28) throw new Error('invalid_nuvemshop_token');
  const decipher = createDecipheriv('aes-256-gcm', keyFor(secret), data.subarray(0, 12));
  decipher.setAAD(Buffer.from(`${appId}:${storeId}`));
  decipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8');
}

export async function getNuvemshopInstallation(supabaseUrl, rpcKey, appId, originalDomain) {
  return await nuvemshopRpc(supabaseUrl, rpcKey, 'daf_get_nuvemshop_installation', {
    p_app_id: appId,
    p_domain: originalDomain,
  });
}

import { randomBytes } from 'node:crypto';

const appId = process.env.DAF_NUVEMSHOP_APP_ID;
const appSecret = process.env.DAF_NUVEMSHOP_APP_SECRET;
const vendorErrors = new Set([
  'invalid_client', 'invalid_grant', 'invalid_request', 'invalid_code',
  'unauthorized_client', 'unsupported_grant_type', 'access_denied',
]);

async function checkCredentials() {
  if (process.env.VERCEL_ENV !== 'production' || appId !== '57725' || !appSecret) {
    console.info('DAF_CREDENTIAL_CHECK skipped');
    return;
  }

  const response = await fetch('https://www.nuvemshop.com.br/apps/authorize/token', {
    method: 'POST',
    redirect: 'error',
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json',
      'User-Agent': 'DAF Splits (https://www.dafsplits.com.br)',
    },
    body: JSON.stringify({
      client_id: appId,
      client_secret: appSecret,
      grant_type: 'authorization_code',
      code: randomBytes(16).toString('hex'),
    }),
    signal: AbortSignal.timeout(5000),
  });
  const payload = await response.json();
  const result = vendorErrors.has(payload?.error) ? payload.error : 'unknown_response';
  console.info('DAF_CREDENTIAL_CHECK', response.status, result);
}

await checkCredentials().catch(() => console.warn('DAF_CREDENTIAL_CHECK unavailable'));

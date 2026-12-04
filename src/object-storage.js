// Armazenamento de arquivos privado (Neon Object Storage, API S3): fotos de comprovantes das trocas.
// Variáveis no servidor: STORAGE_S3_ENDPOINT (https://br-....storage....neon.tech), STORAGE_S3_REGION (us-east-2),
// STORAGE_S3_ACCESS_KEY_ID, STORAGE_S3_SECRET_ACCESS_KEY e STORAGE_PRIVATE_BUCKET.
// Os arquivos só saem por link assinado que vence em minutos (o bucket é privado).
import crypto from 'node:crypto';

const enc = s => encodeURIComponent(s).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
const hmac = (k, s) => crypto.createHmac('sha256', k).update(s).digest();

export function storageConfig(env = process.env) {
  const c = { endpoint: env.STORAGE_S3_ENDPOINT, region: env.STORAGE_S3_REGION || 'us-east-2', key: env.STORAGE_S3_ACCESS_KEY_ID, secret: env.STORAGE_S3_SECRET_ACCESS_KEY, bucket: env.STORAGE_PRIVATE_BUCKET };
  return c.endpoint && c.key && c.secret && c.bucket ? c : null;
}
export const storageReady = () => !!storageConfig();

// Link assinado (SigV4 na query, caminho com o bucket) para GET ou PUT de um objeto.
export function presign(method, objectKey, { expires = 300, now = new Date(), cfg = storageConfig() } = {}) {
  if (!cfg) return null;
  const u = new URL(cfg.endpoint), host = u.host;
  const path = (u.pathname.replace(/\/$/, '')) + '/' + [cfg.bucket, ...objectKey.split('/')].map(enc).join('/');
  const amzDate = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, ''), date = amzDate.slice(0, 8);
  const scope = `${date}/${cfg.region}/s3/aws4_request`;
  const params = { 'X-Amz-Algorithm': 'AWS4-HMAC-SHA256', 'X-Amz-Credential': `${cfg.key}/${scope}`, 'X-Amz-Date': amzDate, 'X-Amz-Expires': String(expires), 'X-Amz-SignedHeaders': 'host' };
  const query = Object.keys(params).sort().map(k => enc(k) + '=' + enc(params[k])).join('&');
  const canonical = [method, path, query, `host:${host}\n`, 'host', 'UNSIGNED-PAYLOAD'].join('\n');
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, crypto.createHash('sha256').update(canonical).digest('hex')].join('\n');
  const kSign = hmac(hmac(hmac(hmac('AWS4' + cfg.secret, date), cfg.region), 's3'), 'aws4_request');
  return `${u.protocol}//${host}${path}?${query}&X-Amz-Signature=${hmac(kSign, toSign).toString('hex')}`;
}

export async function putObject(objectKey, body, contentType, { fetchFn = globalThis.fetch } = {}) {
  const url = presign('PUT', objectKey, { expires: 120 });
  if (!url) throw new Error('Armazenamento de arquivos não configurado no servidor');
  const r = await fetchFn(url, { method: 'PUT', headers: { 'Content-Type': contentType }, body, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error('Armazenamento respondeu ' + r.status);
}

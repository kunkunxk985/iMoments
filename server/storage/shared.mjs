// Shared HMAC-SHA256 transfer token signer and WeChat multipart upload payload reader.
import { createHmac, createSecretKey, timingSafeEqual } from 'node:crypto';

export const MAX_OBJECT_BYTES = 64 * 1024 * 1024;
export const IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable';

function b64urlEncode(str) {
  return Buffer.from(str, 'utf8').toString('base64url');
}

function b64urlDecode(str) {
  return Buffer.from(str, 'base64url').toString('utf8');
}

export function createTransferSigner({ signingSecret, publicOrigin = '' } = {}) {
  const secretKey = createSecretKey(
    Buffer.from(signingSecret || 'imoments-local-dev-secret-change-in-prod', 'utf8'),
  );
  const originPrefix = String(publicOrigin || '').replace(/\/+$/, '');

  function signToken(payloadObj) {
    const body = b64urlEncode(JSON.stringify(payloadObj));
    const sig = createHmac('sha256', secretKey).update(body).digest('base64url');
    return `${body}.${sig}`;
  }

  function verifyToken(token) {
    if (typeof token !== 'string' || !token.includes('.')) return null;
    const dotIdx = token.indexOf('.');
    const body = token.slice(0, dotIdx);
    const sig = token.slice(dotIdx + 1);
    const expected = createHmac('sha256', secretKey).update(body).digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    try {
      const parsed = JSON.parse(b64urlDecode(body));
      if (!parsed || typeof parsed.path !== 'string' || Number(parsed.exp) < Date.now()) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  function buildUrl(op, objectPath, ttlSeconds = 3600, contentType = '') {
    const token = signToken({ op, path: objectPath, exp: Date.now() + ttlSeconds * 1000, ct: contentType });
    const segment = op === 'upload' ? 'upload/sign' : 'sign';
    return `${originPrefix}/storage/v1/object/${segment}/${objectPath}?token=${encodeURIComponent(token)}`;
  }

  return { signToken, verifyToken, buildUrl };
}

// Extracts upload bytes from either raw PUT/POST or WeChat `wx.uploadFile` multipart/form-data.
export async function readUploadPayload(request, verifiedContentType = '') {
  const reqContentType = request.headers.get('content-type') || '';
  let contentType = verifiedContentType || reqContentType || 'application/octet-stream';
  let bytes;

  if (request.method === 'POST' && reqContentType.toLowerCase().includes('multipart/form-data')) {
    const form = await request.formData();
    let fileEntry = form.get('file');
    if (!fileEntry || typeof fileEntry === 'string') {
      for (const val of form.values()) {
        if (val && typeof val !== 'string') { fileEntry = val; break; }
      }
    }
    if (!fileEntry || typeof fileEntry === 'string') {
      return { errorResponse: Response.json({ error: 'invalid_upload' }, { status: 400 }) };
    }
    bytes = new Uint8Array(await fileEntry.arrayBuffer());
    contentType = verifiedContentType || fileEntry.type || 'image/jpeg';
  } else {
    bytes = new Uint8Array(await request.arrayBuffer());
  }

  if (bytes.byteLength === 0 || bytes.byteLength > MAX_OBJECT_BYTES) {
    return { errorResponse: Response.json({ error: 'payload_too_large' }, { status: 413 }) };
  }
  return { bytes, contentType };
}

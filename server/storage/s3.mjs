// S3 / Tencent COS compatible Object Storage driver with AWS SigV4 & conditional PUT.
import { createTransferSigner, IMMUTABLE_CACHE_CONTROL, readUploadPayload } from './shared.mjs';
import {
  amzTimestamp,
  buildAwsSigV4,
  cleanObjectKey,
  encodeObjectKey,
  encodeRfc3986,
  inferS3Region,
} from './sigv4.mjs';

export function createS3Storage({
  endpoint,
  bucket,
  region = '',
  accessKeyId,
  secretAccessKey,
  signingSecret,
  publicOrigin = '',
  publicBaseUrl = '',
  forcePathStyle = true,
  now = () => new Date(),
} = {}) {
  const rootUrl = new URL(String(endpoint || '').includes('://') ? endpoint : `https://${endpoint}`);
  const origin = rootUrl.origin;
  const endpointHost = rootUrl.host;
  const publicBase = String(publicBaseUrl || '').replace(/\/+$/, '');
  const pathStyle = forcePathStyle !== false;
  const signingRegion = inferS3Region(endpoint, region);
  const { verifyToken, buildUrl } = createTransferSigner({ signingSecret, publicOrigin });

  function targetFor(key) {
    const encodedKey = encodeObjectKey(key);
    if (pathStyle) {
      return {
        host: endpointHost,
        path: `/${encodeRfc3986(bucket)}/${encodedKey}`,
        href: `${origin}/${encodeRfc3986(bucket)}/${encodedKey}`,
      };
    }
    const host = `${bucket}.${endpointHost}`;
    return { host, path: `/${encodedKey}`, href: `${rootUrl.protocol}//${host}/${encodedKey}` };
  }

  async function signedFetch(method, key, { body = null, contentType = '' } = {}) {
    const payload = body == null ? Buffer.alloc(0) : Buffer.from(body);
    const target = targetFor(key);
    const amzDate = amzTimestamp(now());
    const extra = {};
    if (contentType) extra['content-type'] = contentType;
    if (method === 'PUT' || method === 'POST') {
      extra['content-length'] = String(payload.length);
      extra['if-none-match'] = '*';
    }
    const signed = buildAwsSigV4({
      method,
      path: target.path,
      host: target.host,
      headers: extra,
      payload,
      accessKeyId,
      secretAccessKey,
      region: signingRegion,
      amzDate,
    });
    const headers = {
      authorization: signed.authorization,
      'x-amz-date': amzDate,
      'x-amz-content-sha256': signed.payloadHash,
      ...extra,
    };
    return fetch(target.href, {
      method,
      headers,
      body: method === 'GET' || method === 'HEAD' || method === 'DELETE' ? undefined : payload,
    });
  }

  const storage = {
    mode: 's3',
    async createSignedUploadUrl(path, options = {}) {
      cleanObjectKey(path);
      return { signedUrl: buildUrl('upload', path, 3600, options?.contentType || '') };
    },
    async createSignedUrl(path, ttlSeconds = 3600) {
      const key = cleanObjectKey(path);
      if (publicBase) return { signedUrl: `${publicBase}/${encodeObjectKey(key)}` };
      return { signedUrl: buildUrl('download', key, ttlSeconds) };
    },
    async deleteObject(path) {
      if (!path) return false;
      let key;
      try { key = cleanObjectKey(path); } catch { return false; }
      const response = await signedFetch('DELETE', key);
      await response.arrayBuffer().catch(() => {});
      if (response.status === 404) return false;
      if (!response.ok) {
        throw Object.assign(new Error('storage_unavailable'), { code: 'storage_unavailable', status: 503 });
      }
      return true;
    },
    async deleteObjects(paths) {
      const unique = [...new Set((paths || []).filter(Boolean))];
      await Promise.all(unique.map(item => storage.deleteObject(item).catch(() => {})));
    },
    async download(path) {
      const key = cleanObjectKey(path);
      let response;
      try { response = await signedFetch('GET', key); }
      catch (err) {
        throw Object.assign(new Error('storage_unavailable'), { code: 'storage_unavailable', status: 503, cause: err });
      }
      if (response.status === 404) {
        await response.arrayBuffer().catch(() => {});
        throw Object.assign(new Error('storage_object_not_found'), { code: 'storage_object_not_found', status: 404 });
      }
      if (!response.ok) {
        await response.arrayBuffer().catch(() => {});
        throw Object.assign(new Error('storage_unavailable'), { code: 'storage_unavailable', status: 503 });
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      const contentType = response.headers.get('content-type') || 'application/octet-stream';
      return new Response(bytes, {
        headers: {
          'content-type': contentType,
          'content-length': String(bytes.length),
          'cache-control': IMMUTABLE_CACHE_CONTROL,
        },
      });
    },
    async handleHttpTransfer(request) {
      const url = new URL(request.url);
      const token = url.searchParams.get('token');
      const verified = verifyToken(token);
      if (!verified) return Response.json({ error: 'signature_expired' }, { status: 403 });

      if (verified.op === 'download' && (request.method === 'GET' || request.method === 'HEAD')) {
        try {
          const downloaded = await storage.download(verified.path);
          if (request.method === 'HEAD') {
            return new Response(null, { status: 200, headers: downloaded.headers });
          }
          return downloaded;
        } catch (err) {
          return Response.json({ error: err?.code || 'not_found' }, { status: err?.status || 404 });
        }
      }

      if (verified.op === 'upload' && (request.method === 'PUT' || request.method === 'POST')) {
        let key;
        try { key = cleanObjectKey(verified.path); }
        catch { return Response.json({ error: 'invalid_object_path' }, { status: 400 }); }

        const extracted = await readUploadPayload(request, verified.ct);
        if (extracted.errorResponse) return extracted.errorResponse;
        const { bytes, contentType } = extracted;

        try {
          const put = await signedFetch('PUT', key, { body: bytes, contentType });
          await put.arrayBuffer().catch(() => {});
          if (put.status === 409 || put.status === 412) return Response.json({ error: 'object_exists' }, { status: 409 });
          if (!put.ok) return Response.json({ error: 'storage_unavailable' }, { status: 503 });
        } catch {
          return Response.json({ error: 'storage_unavailable' }, { status: 503 });
        }
        return Response.json({ ok: true, size: bytes.byteLength });
      }

      return Response.json({ error: 'method_not_allowed' }, { status: 405 });
    },
  };

  return storage;
}

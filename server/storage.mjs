// Standalone Disk Object Storage with HMAC-SHA256 Signed URLs.
// Supports both standard PUT binary uploads AND POST multipart/form-data (for WeChat wx.uploadFile!).
import { createHash, createHmac, createSecretKey, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rmdir, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';

const MAX_OBJECT_BYTES = 64 * 1024 * 1024;

function b64urlEncode(str) {
  return Buffer.from(str, 'utf8').toString('base64url');
}

function b64urlDecode(str) {
  return Buffer.from(str, 'base64url').toString('utf8');
}

function safeObjectPath(rootDir, objectPath) {
  const clean = String(objectPath || '').replace(/^\/+/, '');
  if (!clean || clean.includes('..') || /[\u0000-\u001f]/.test(clean)) {
    throw Object.assign(new Error('invalid_object_path'), { code: 'invalid_input', status: 400 });
  }
  const full = resolve(rootDir, clean);
  if (!full.startsWith(rootDir + sep)) {
    throw Object.assign(new Error('invalid_object_path'), { code: 'invalid_input', status: 400 });
  }
  return full;
}

export function createDiskStorage({ dataDir, signingSecret, publicOrigin = '' }) {
  const rootDir = resolve(dataDir);
  const secretKey = createSecretKey(Buffer.from(signingSecret || 'imoments-local-dev-secret-change-in-prod', 'utf8'));
  const originPrefix = publicOrigin.replace(/\/+$/, '');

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

  const storage = {
    mode: 'disk',
    async createSignedUploadUrl(path, options = {}) {
      return { signedUrl: buildUrl('upload', path, 3600, options?.contentType || '') };
    },
    async createSignedUrl(path, ttlSeconds = 3600) {
      return { signedUrl: buildUrl('download', path, ttlSeconds) };
    },
    async deleteObject(path) {
      if (!path) return false;
      let filePath;
      try { filePath = safeObjectPath(rootDir, path); } catch { return false; }
      let removed = false;
      for (const target of [filePath, `${filePath}.meta.json`]) {
        try {
          await unlink(target);
          removed = true;
        } catch (err) {
          if (err?.code !== 'ENOENT') throw err;
        }
      }
      const parent = dirname(filePath);
      if (parent !== rootDir && parent.startsWith(rootDir + sep)) {
        await rmdir(parent).catch(() => {});
      }
      return removed;
    },
    async deleteObjects(paths) {
      const unique = [...new Set((paths || []).filter(Boolean))];
      await Promise.all(unique.map(p => storage.deleteObject(p).catch(() => {})));
    },
    async download(path) {
      const filePath = safeObjectPath(rootDir, path);
      try {
        const bytes = await readFile(filePath);
        let contentType = 'application/octet-stream';
        try {
          const meta = JSON.parse(await readFile(`${filePath}.meta.json`, 'utf8'));
          if (meta?.contentType) contentType = meta.contentType;
        } catch { /* fallback */ }
        return new Response(bytes, {
          headers: {
            'content-type': contentType,
            'content-length': String(bytes.length),
            'cache-control': 'public, max-age=31536000, immutable',
          },
        });
      } catch (err) {
        if (err?.code === 'ENOENT') {
          throw Object.assign(new Error('storage_object_not_found'), { code: 'storage_object_not_found', status: 404 });
        }
        throw err;
      }
    },
    async handleHttpTransfer(request) {
      const url = new URL(request.url);
      const token = url.searchParams.get('token');
      const verified = verifyToken(token);
      if (!verified) {
        return Response.json({ error: 'signature_expired' }, { status: 403 });
      }

      if (verified.op === 'download' && (request.method === 'GET' || request.method === 'HEAD')) {
        try {
          return await storage.download(verified.path);
        } catch (err) {
          return Response.json({ error: err?.code || 'not_found' }, { status: err?.status || 404 });
        }
      }

      if (verified.op === 'upload' && (request.method === 'PUT' || request.method === 'POST')) {
        const filePath = safeObjectPath(rootDir, verified.path);
        try {
          await stat(filePath);
          return Response.json({ error: 'object_exists' }, { status: 409 });
        } catch { /* file does not exist yet */ }

        let bytes;
        const reqContentType = request.headers.get('content-type') || '';
        let contentType = verified.ct || reqContentType || 'application/octet-stream';

        // Support WeChat Mini Program `wx.uploadFile` (POST multipart/form-data) seamlessly
        if (request.method === 'POST' && reqContentType.toLowerCase().includes('multipart/form-data')) {
          const form = await request.formData();
          let fileEntry = form.get('file');
          if (!fileEntry || typeof fileEntry === 'string') {
            for (const val of form.values()) {
              if (val && typeof val !== 'string') { fileEntry = val; break; }
            }
          }
          if (!fileEntry || typeof fileEntry === 'string') {
            return Response.json({ error: 'invalid_upload' }, { status: 400 });
          }
          bytes = new Uint8Array(await fileEntry.arrayBuffer());
          contentType = verified.ct || fileEntry.type || 'image/jpeg';
        } else {
          bytes = new Uint8Array(await request.arrayBuffer());
        }

        if (bytes.byteLength === 0 || bytes.byteLength > MAX_OBJECT_BYTES) {
          return Response.json({ error: 'payload_too_large' }, { status: 413 });
        }

        await mkdir(dirname(filePath), { recursive: true });
        await writeFile(filePath, bytes);
        await writeFile(`${filePath}.meta.json`, JSON.stringify({ contentType, size: bytes.byteLength }));
        return Response.json({ ok: true, size: bytes.byteLength });
      }

      return Response.json({ error: 'method_not_allowed' }, { status: 405 });
    },
  };

  return storage;
}

function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex');
}

function hmacRaw(key, data) {
  return createHmac('sha256', key).update(data, typeof data === 'string' ? 'utf8' : undefined).digest();
}

function awsSigningKey(secret, dateStamp, region, service) {
  const kDate = hmacRaw(`AWS4${secret}`, dateStamp);
  const kRegion = hmacRaw(kDate, region);
  const kService = hmacRaw(kRegion, service);
  return hmacRaw(kService, 'aws4_request');
}

function encodeRfc3986(value) {
  return encodeURIComponent(value).replace(/[!'()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}

function encodeObjectKey(key) {
  return String(key || '').split('/').map(part => encodeRfc3986(part)).join('/');
}

function cleanObjectKey(objectPath) {
  const clean = String(objectPath || '').replace(/^\/+/, '');
  if (!clean || clean.includes('..') || clean.includes('\\') || /[\u0000-\u001f]/.test(clean)) {
    throw Object.assign(new Error('invalid_object_path'), { code: 'invalid_input', status: 400 });
  }
  return clean;
}

function amzTimestamp(date) {
  const pad = value => String(value).padStart(2, '0');
  return `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`;
}

export function buildAwsSigV4({
  method,
  path,
  host,
  query = '',
  headers = {},
  payload,
  accessKeyId,
  secretAccessKey,
  region,
  service = 's3',
  amzDate,
}) {
  const body = payload == null ? Buffer.alloc(0) : Buffer.from(payload);
  const payloadHash = sha256Hex(body);
  const signed = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value == null || value === '') continue;
    signed[String(name).toLowerCase()] = String(value).trim().replace(/\s+/g, ' ');
  }
  signed.host = host;
  signed['x-amz-date'] = amzDate;
  signed['x-amz-content-sha256'] = payloadHash;
  const names = Object.keys(signed).sort();
  const canonicalHeaders = names.map(name => `${name}:${signed[name]}\n`).join('');
  const canonicalRequest = `${method.toUpperCase()}\n${path}\n${query}\n${canonicalHeaders}\n${names.join(';')}\n${payloadHash}`;
  const dateStamp = amzDate.slice(0, 8);
  const scope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${sha256Hex(canonicalRequest)}`;
  const signature = createHmac('sha256', awsSigningKey(secretAccessKey, dateStamp, region, service)).update(stringToSign).digest('hex');
  const authorization = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}`;
  return { authorization, signature, canonicalRequest, stringToSign, payloadHash, headers: signed };
}

export function inferS3Region(endpoint, explicit = '') {
  const given = String(explicit || '').trim();
  if (given) return given;
  let host = '';
  try {
    host = new URL(String(endpoint || '').includes('://') ? endpoint : `https://${endpoint}`).hostname.toLowerCase();
  } catch {
    return 'us-east-1';
  }
  const cos = host.match(/(?:^|\.)cos\.([a-z0-9-]+)\.myqcloud\.com$/);
  if (cos) return cos[1];
  const aws = host.match(/(?:^|\.)s3[.-]([a-z0-9-]+)\.amazonaws\.com$/);
  if (aws && aws[1] && aws[1] !== 'amazonaws') return aws[1];
  return 'us-east-1';
}

export function createConfiguredStorage(env, { dataDir, signingSecret, publicOrigin = '' } = {}) {
  const text = name => {
    const value = env?.[name];
    return typeof value === 'string' ? value.trim() : '';
  };
  const endpoint = text('S3_ENDPOINT');
  const bucket = text('S3_BUCKET');
  const accessKeyId = text('S3_ACCESS_KEY_ID');
  const secretAccessKey = text('S3_SECRET_ACCESS_KEY');
  if (endpoint && bucket && accessKeyId && secretAccessKey) {
    return createS3Storage({
      endpoint,
      bucket,
      region: inferS3Region(endpoint, text('S3_REGION')),
      accessKeyId,
      secretAccessKey,
      signingSecret,
      publicOrigin,
      publicBaseUrl: text('S3_PUBLIC_BASE_URL'),
      forcePathStyle: text('S3_FORCE_PATH_STYLE') !== '0',
    });
  }
  return createDiskStorage({ dataDir, signingSecret, publicOrigin });
}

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
  const secretKey = createSecretKey(Buffer.from(signingSecret || 'imoments-local-dev-secret-change-in-prod', 'utf8'));
  const originPrefix = String(publicOrigin || '').replace(/\/+$/, '');
  const publicBase = String(publicBaseUrl || '').replace(/\/+$/, '');
  const pathStyle = forcePathStyle !== false;
  const signingRegion = inferS3Region(endpoint, region);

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

  function buildProxyUrl(op, objectPath, ttlSeconds = 3600, contentType = '') {
    const token = signToken({ op, path: objectPath, exp: Date.now() + ttlSeconds * 1000, ct: contentType });
    const segment = op === 'upload' ? 'upload/sign' : 'sign';
    return `${originPrefix}/storage/v1/object/${segment}/${objectPath}?token=${encodeURIComponent(token)}`;
  }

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
    const response = await fetch(target.href, {
      method,
      headers,
      body: method === 'GET' || method === 'HEAD' || method === 'DELETE' ? undefined : payload,
    });
    return response;
  }

  const storage = {
    mode: 's3',
    async createSignedUploadUrl(path, options = {}) {
      cleanObjectKey(path);
      return { signedUrl: buildProxyUrl('upload', path, 3600, options?.contentType || '') };
    },
    async createSignedUrl(path, ttlSeconds = 3600) {
      const key = cleanObjectKey(path);
      if (publicBase) return { signedUrl: `${publicBase}/${encodeObjectKey(key)}` };
      return { signedUrl: buildProxyUrl('download', key, ttlSeconds) };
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
          'cache-control': 'public, max-age=31536000, immutable',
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
        let bytes;
        const reqContentType = request.headers.get('content-type') || '';
        let contentType = verified.ct || reqContentType || 'application/octet-stream';
        if (request.method === 'POST' && reqContentType.toLowerCase().includes('multipart/form-data')) {
          const form = await request.formData();
          let fileEntry = form.get('file');
          if (!fileEntry || typeof fileEntry === 'string') {
            for (const val of form.values()) {
              if (val && typeof val !== 'string') { fileEntry = val; break; }
            }
          }
          if (!fileEntry || typeof fileEntry === 'string') {
            return Response.json({ error: 'invalid_upload' }, { status: 400 });
          }
          bytes = new Uint8Array(await fileEntry.arrayBuffer());
          contentType = verified.ct || fileEntry.type || 'image/jpeg';
        } else {
          bytes = new Uint8Array(await request.arrayBuffer());
        }
        if (bytes.byteLength === 0 || bytes.byteLength > MAX_OBJECT_BYTES) {
          return Response.json({ error: 'payload_too_large' }, { status: 413 });
        }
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

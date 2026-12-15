// Standalone Disk Object Storage with HMAC-SHA256 Signed URLs.
// Supports both standard PUT binary uploads AND POST multipart/form-data (for WeChat wx.uploadFile!).
import { createHmac, createSecretKey, timingSafeEqual } from 'node:crypto';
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

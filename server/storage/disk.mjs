// Local Disk Object Storage driver with HMAC-SHA256 Signed URLs.
import { mkdir, readFile, rmdir, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { createTransferSigner, IMMUTABLE_CACHE_CONTROL, readUploadPayload } from './shared.mjs';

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
  const { verifyToken, buildUrl } = createTransferSigner({ signingSecret, publicOrigin });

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
            'cache-control': IMMUTABLE_CACHE_CONTROL,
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
      if (!verified) return Response.json({ error: 'signature_expired' }, { status: 403 });

      if (verified.op === 'download' && (request.method === 'GET' || request.method === 'HEAD')) {
        try {
          return await storage.download(verified.path);
        } catch (err) {
          return Response.json({ error: err?.code || 'not_found' }, { status: err?.status || 404 });
        }
      }

      if (verified.op === 'upload' && (request.method === 'PUT' || request.method === 'POST')) {
        let filePath;
        try { filePath = safeObjectPath(rootDir, verified.path); }
        catch { return Response.json({ error: 'invalid_object_path' }, { status: 400 }); }
        try {
          await stat(filePath);
          return Response.json({ error: 'object_exists' }, { status: 409 });
        } catch { /* file does not exist yet */ }

        const extracted = await readUploadPayload(request, verified.ct);
        if (extracted.errorResponse) return extracted.errorResponse;
        const { bytes, contentType } = extracted;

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

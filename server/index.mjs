// iMoments · 拾光相册 — Standalone Node.js Backend Server (WeChat Mini Program).
// Supports PostgreSQL (when DATABASE_URL is set) or zero-config in-memory DB for instant local DevTools testing.
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzip as gzipCallback } from 'node:zlib';
import { promisify } from 'node:util';
import { application } from './core/routes.mjs';
import { createMemoryDb } from './memory-db.mjs';
import { createPgDb } from './pg-adapter.mjs';
import { createConfiguredStorage } from './storage.mjs';

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const gzip = promisify(gzipCallback);
export const GZIP_MIN_BYTES = 1024;

export function acceptsGzip(header) {
  return String(header || '').split(',').some(part => {
    const [enc, ...params] = part.trim().toLowerCase().split(';').map(piece => piece.trim());
    if (enc !== 'gzip') return false;
    const q = params.find(piece => piece.startsWith('q='));
    return !q || Number(q.slice(2)) > 0;
  });
}

export function isCompressibleType(contentType) {
  const type = String(contentType || '').toLowerCase().split(';')[0].trim();
  if (!type || type.startsWith('image/') || type.startsWith('audio/') || type.startsWith('video/') || type === 'application/octet-stream') {
    return false;
  }
  return type === 'application/json'
    || type.endsWith('+json')
    || type.startsWith('text/')
    || type === 'application/javascript'
    || type === 'application/xml'
    || type === 'image/svg+xml';
}

export async function encodeOutgoing(acceptEncoding, headers, body) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
  const next = { ...headers };
  const type = next['content-type'] || next['Content-Type'] || '';
  const encoded = next['content-encoding'] || next['Content-Encoding'];
  if (encoded || buf.length <= GZIP_MIN_BYTES || !acceptsGzip(acceptEncoding) || !isCompressibleType(type)) {
    return { body: buf, headers: next };
  }
  const zipped = await gzip(buf);
  delete next['content-length'];
  delete next['Content-Length'];
  const vary = next.vary || next.Vary;
  next['content-encoding'] = 'gzip';
  next.vary = vary ? String(vary).includes('Accept-Encoding') ? vary : `${vary}, Accept-Encoding` : 'Accept-Encoding';
  next['content-length'] = String(zipped.length);
  return { body: zipped, headers: next };
}

function invokedAsEntry() {
  const entry = process.argv[1];
  if (!entry) return false;
  try { return import.meta.url === pathToFileURL(resolve(entry)).href; }
  catch { return false; }
}

class BackendError extends Error {
  constructor(code, status = 500) {
    super(code);
    this.name = 'BackendError';
    this.code = code;
    this.status = status;
  }
}

const PORT = Number(process.env.PORT || 8000);
const HOST = process.env.HOST || '127.0.0.1';
const PUBLIC_ORIGIN = process.env.PUBLIC_ORIGIN || '';
const DATA_DIR = resolve(ROOT_DIR, process.env.DATA_DIR || 'data/uploads');
const IS_PROD = process.env.NODE_ENV === 'production';
const ALLOW_DEV_AUTH = process.env.ALLOW_DEV_AUTH === '1';

if (IS_PROD) {
  if (!process.env.STORAGE_SIGNING_SECRET || process.env.STORAGE_SIGNING_SECRET.length < 16) {
    console.error('[server] FATAL: STORAGE_SIGNING_SECRET (>=16 chars) is required in production.');
    process.exit(1);
  }
  if (!ALLOW_DEV_AUTH && (!process.env.WECHAT_APPID || !process.env.WECHAT_SECRET)) {
    console.error('[server] FATAL: WECHAT_APPID and WECHAT_SECRET are required in production (or set ALLOW_DEV_AUTH=1 for staging).');
    process.exit(1);
  }
}

const SIGNING_SECRET = process.env.STORAGE_SIGNING_SECRET || randomBytes(24).toString('hex');
const MAX_BODY_BYTES = 64 * 1024 * 1024;
const CORS_ORIGIN = process.env.CORS_ORIGIN || '';

const db = process.env.DATABASE_URL
  ? await createPgDb(process.env.DATABASE_URL)
  : createMemoryDb();

const storage = createConfiguredStorage({
  S3_ENDPOINT: process.env.S3_ENDPOINT,
  S3_BUCKET: process.env.S3_BUCKET,
  S3_REGION: process.env.S3_REGION,
  S3_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY_ID,
  S3_SECRET_ACCESS_KEY: process.env.S3_SECRET_ACCESS_KEY,
  S3_PUBLIC_BASE_URL: process.env.S3_PUBLIC_BASE_URL,
  S3_FORCE_PATH_STYLE: process.env.S3_FORCE_PATH_STYLE,
}, {
  dataDir: DATA_DIR,
  signingSecret: SIGNING_SECRET,
  publicOrigin: PUBLIC_ORIGIN,
});

const handle = application({
  db,
  storage,
  BackendError,
});

const corsHeaders = () => (CORS_ORIGIN
  ? {
      'access-control-allow-origin': CORS_ORIGIN,
      'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
      'access-control-allow-headers': 'content-type, x-account-token, x-visitor-key, x-room-code, idempotency-key',
    }
  : {});

const server = createServer(async (incoming, outgoing) => {
  try {
    if (incoming.method === 'OPTIONS') {
      outgoing.writeHead(204, corsHeaders());
      outgoing.end();
      return;
    }

    const proto = incoming.headers['x-forwarded-proto'] || 'http';
    const host = incoming.headers.host || `${HOST}:${PORT}`;
    const url = new URL(incoming.url || '/', `${proto}://${host}`);

    const chunks = [];
    let size = 0;
    for await (const chunk of incoming) {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) throw new BackendError('payload_too_large', 413);
      chunks.push(chunk);
    }

    const request = new Request(url, {
      method: incoming.method,
      headers: incoming.headers,
      ...(['GET', 'HEAD'].includes(incoming.method) ? {} : { body: Buffer.concat(chunks) }),
    });

    let response;
    if (url.pathname.startsWith('/storage/v1/')) {
      response = await storage.handleHttpTransfer(request);
    } else if (url.pathname === '/' && incoming.method === 'GET') {
      response = Response.json({
        ok: true,
        service: 'imoments-standalone',
        mode: process.env.DATABASE_URL ? 'postgresql' : 'memory',
        endpoints: ['/api/health', '/api/auth/wechat', '/api/rooms'],
      });
    } else {
      response = await handle({ request });
    }

    const outHeaders = { ...corsHeaders(), ...Object.fromEntries(response.headers) };
    if (!outHeaders['cache-control']) outHeaders['cache-control'] = 'no-store';
    const payload = await encodeOutgoing(incoming.headers['accept-encoding'], outHeaders, Buffer.from(await response.arrayBuffer()));
    outgoing.writeHead(response.status, payload.headers);
    outgoing.end(payload.body);
  } catch (error) {
    const status = error instanceof BackendError ? error.status : 500;
    const code = error instanceof BackendError ? error.code : 'internal_error';
    if (status >= 500) console.error('[server]', error);
    outgoing.writeHead(status, { ...corsHeaders(), 'content-type': 'application/json', 'cache-control': 'no-store' });
    outgoing.end(JSON.stringify({ error: code }));
  }
});

if (invokedAsEntry()) {
  server.listen(PORT, HOST, () => {
    const dbMode = process.env.DATABASE_URL ? 'PostgreSQL' : '本地内存库（配置 DATABASE_URL 即可切换 PostgreSQL）';
    console.log(`\n  iMoments 独立后端已启动 -> http://${HOST}:${PORT}`);
    console.log(`  数据模式: ${dbMode}`);
    console.log(`  存储模式: ${storage.mode === 's3' ? 'S3/COS' : DATA_DIR}`);
    console.log(`  健康检查: http://${HOST}:${PORT}/api/health\n`);
  });

  const shutdown = async () => {
    server.close();
    await db.close?.();
    process.exit(0);
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

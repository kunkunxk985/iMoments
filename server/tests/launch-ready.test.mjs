import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { application } from '../core/routes.mjs';
import { createMemoryDb } from '../memory-db.mjs';
import {
  buildAwsSigV4,
  createConfiguredStorage,
  createDiskStorage,
  createS3Storage,
  inferS3Region,
} from '../storage.mjs';

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const MP_DIR = join(ROOT_DIR, 'miniprogram');
const readMp = rel => readFileSync(join(MP_DIR, rel), 'utf8');

class TestBackendError extends Error {
  constructor(code, status = 500) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

async function callApi(handle, path, { method = 'GET', body, headers = {} } = {}) {
  const reqHeaders = { ...headers };
  let reqBody;
  if (body !== undefined) {
    reqHeaders['content-type'] = 'application/json';
    reqBody = JSON.stringify(body);
  }
  const request = new Request(`http://127.0.0.1:8000${path}`, { method, headers: reqHeaders, body: reqBody });
  try {
    const res = await handle({ request });
    return { status: res.status, data: await res.json() };
  } catch (err) {
    if (err instanceof TestBackendError) return { status: err.status, data: { error: err.code } };
    throw err;
  }
}

async function withEnv(patch, fn) {
  const prev = {};
  for (const key of Object.keys(patch)) prev[key] = process.env[key];
  for (const [key, value] of Object.entries(patch)) {
    if (value == null) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return await fn();
  } finally {
    for (const [key, value] of Object.entries(prev)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

function installFetch(handler) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const entry = { url: String(url), method: init.method || 'GET', headers: init.headers || {}, body: init.body };
    calls.push(entry);
    return handler(entry, calls);
  };
  return { calls, restore() { globalThis.fetch = original; } };
}

test('AWS SigV4 matches the published single-chunk GET example', () => {
  const signed = buildAwsSigV4({
    method: 'GET',
    path: '/test.txt',
    host: 'examplebucket.s3.amazonaws.com',
    headers: { range: 'bytes=0-9' },
    accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
    secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    region: 'us-east-1',
    amzDate: '20130524T000000Z',
  });
  assert.equal(signed.signature, 'f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41');
  assert.match(signed.authorization, /SignedHeaders=host;range;x-amz-content-sha256;x-amz-date/);
});

test('S3 storage proxies WeChat upload, signs PUT/GET/DELETE, and can publish a CDN url', async () => {
  const objects = new Map();
  const fixedNow = () => new Date('2026-12-17T00:00:00Z');
  const fetchMock = installFetch(async entry => {
    const url = new URL(entry.url);
    const key = decodeURIComponent(url.pathname.replace(/^\/imoments\//, ''));
    if (entry.method === 'HEAD') return new Response(null, { status: objects.has(key) ? 200 : 404 });
    if (entry.method === 'PUT') {
      if (objects.has(key)) return new Response(null, { status: 412 });
      const bytes = Buffer.from(entry.body);
      objects.set(key, { bytes, type: entry.headers['content-type'] || 'application/octet-stream' });
      return new Response(null, { status: 200 });
    }
    if (entry.method === 'GET') {
      const hit = objects.get(key);
      if (!hit) return new Response('missing', { status: 404 });
      return new Response(hit.bytes, { status: 200, headers: { 'content-type': hit.type } });
    }
    if (entry.method === 'DELETE') {
      return new Response(null, { status: objects.delete(key) ? 204 : 404 });
    }
    return new Response('nope', { status: 405 });
  });
  try {
    const storage = createS3Storage({
      endpoint: 'https://cos.example.com',
      bucket: 'imoments',
      region: 'ap-guangzhou',
      accessKeyId: 'AKIAexample',
      secretAccessKey: 'secret-example',
      signingSecret: 'secret-12345678901234',
      publicOrigin: 'https://api.example.com',
      forcePathStyle: true,
      now: fixedNow,
    });
    assert.equal(storage.mode, 's3');
    const up = await storage.createSignedUploadUrl('moments/m1/full', { contentType: 'image/jpeg' });
    assert.match(up.signedUrl, /^https:\/\/api\.example\.com\/storage\/v1\/object\/upload\/sign\/moments\/m1\/full\?token=/);

    const form = new FormData();
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    form.set('file', new Blob([jpeg], { type: 'image/jpeg' }), 'photo.jpg');
    const upRes = await storage.handleHttpTransfer(new Request(`http://localhost${up.signedUrl.replace('https://api.example.com', '')}`, {
      method: 'POST',
      body: form,
    }));
    assert.equal(upRes.status, 200);
    const put = fetchMock.calls.find(call => call.method === 'PUT');
    assert.ok(put, 'upload must PUT the object with SigV4');
    assert.match(put.headers.authorization, /^AWS4-HMAC-SHA256 /);
    assert.equal(put.headers['if-none-match'], '*');
    assert.match(put.headers.authorization, /if-none-match/);
    assert.equal(put.headers['x-amz-content-sha256'], createHash('sha256').update(Buffer.from(jpeg)).digest('hex'));
    assert.match(put.url, /\/imoments\/moments\/m1\/full$/);

    const dup = await storage.handleHttpTransfer(new Request(`http://localhost${up.signedUrl.replace('https://api.example.com', '')}`, {
      method: 'PUT',
      headers: { 'content-type': 'image/jpeg' },
      body: jpeg,
    }));
    assert.equal(dup.status, 409);

    const proxied = await storage.createSignedUrl('moments/m1/full', 60);
    assert.match(proxied.signedUrl, /\/storage\/v1\/object\/sign\/moments\/m1\/full\?token=/);
    const dl = await storage.handleHttpTransfer(new Request(`http://localhost${proxied.signedUrl.replace('https://api.example.com', '')}`));
    assert.equal(dl.status, 200);
    assert.equal(dl.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    assert.equal((await dl.arrayBuffer()).byteLength, 4);

    const direct = createS3Storage({
      endpoint: 'https://cos.example.com',
      bucket: 'imoments',
      region: 'ap-guangzhou',
      accessKeyId: 'AKIAexample',
      secretAccessKey: 'secret-example',
      signingSecret: 'secret-12345678901234',
      publicBaseUrl: 'https://cdn.example.com/photos',
      now: fixedNow,
    });
    const cdn = await direct.createSignedUrl('moments/m1/full');
    assert.equal(cdn.signedUrl, 'https://cdn.example.com/photos/moments/m1/full');

    await storage.deleteObjects(['moments/m1/full']);
    assert.equal(objects.has('moments/m1/full'), false);
    const gone = await storage.download('moments/m1/full').then(() => null, err => err);
    assert.equal(gone.code, 'storage_object_not_found');

    const virtual = createS3Storage({
      endpoint: 'https://s3.amazonaws.com',
      bucket: 'demo',
      region: 'us-east-1',
      accessKeyId: 'AKIAexample',
      secretAccessKey: 'secret-example',
      signingSecret: 'secret-12345678901234',
      forcePathStyle: false,
      now: fixedNow,
    });
    await virtual.deleteObject('moments/a');
    const virtualCall = fetchMock.calls.find(call => call.url.includes('demo.s3.amazonaws.com'));
    assert.ok(virtualCall, 'virtual-hosted style uses the bucket host');

    const inferred = createS3Storage({
      endpoint: 'https://cos.ap-guangzhou.myqcloud.com',
      bucket: 'imoments',
      accessKeyId: 'AKIAexample',
      secretAccessKey: 'secret-example',
      signingSecret: 'secret-12345678901234',
      now: fixedNow,
    });
    await inferred.deleteObject('moments/region-probe');
    const probe = fetchMock.calls.find(call => call.url.includes('cos.ap-guangzhou.myqcloud.com'));
    assert.match(probe.headers.authorization, /\/ap-guangzhou\/s3\//);
    assert.equal(inferS3Region('https://cos.ap-guangzhou.myqcloud.com', 'ap-beijing'), 'ap-beijing');
    assert.equal(inferS3Region('https://s3.amazonaws.com'), 'us-east-1');
  } finally {
    fetchMock.restore();
  }
});

test('storage falls back to disk unless endpoint, bucket and both keys are set', () => {
  const disk = createConfiguredStorage({
    S3_ENDPOINT: 'https://cos.example.com',
    S3_BUCKET: 'imoments',
    S3_ACCESS_KEY_ID: 'key',
  }, { dataDir: '/tmp/imoments-unused', signingSecret: 'secret-12345678901234' });
  assert.equal(disk.mode, 'disk');
  const s3 = createConfiguredStorage({
    S3_ENDPOINT: 'https://cos.example.com',
    S3_BUCKET: 'imoments',
    S3_ACCESS_KEY_ID: 'key',
    S3_SECRET_ACCESS_KEY: 'secret',
    S3_REGION: 'ap-guangzhou',
    S3_FORCE_PATH_STYLE: '1',
  }, { dataDir: '/tmp/imoments-unused', signingSecret: 'secret-12345678901234' });
  assert.equal(s3.mode, 's3');
});

test('health reports storage mode and content-check readiness without secrets', async () => {
  await withEnv({
    WECHAT_CONTENT_CHECK: '1',
    WECHAT_APPID: 'wx-health-app',
    WECHAT_SECRET: 'wx-health-secret',
    OPENAI_API_KEY: null,
  }, async () => {
    const handle = application({
      db: createMemoryDb(),
      storage: { mode: 's3' },
      BackendError: TestBackendError,
    });
    const res = await callApi(handle, '/api/health');
    assert.equal(res.status, 200);
    assert.equal(res.data.storage_mode, 's3');
    assert.equal(res.data.content_check_ready, true);
    const serialized = JSON.stringify(res.data);
    assert.equal(serialized.includes('wx-health-secret'), false);
    assert.equal(serialized.includes('wx-health-app'), false);
  });
  await withEnv({ WECHAT_CONTENT_CHECK: '0', WECHAT_APPID: 'wx-health-app', WECHAT_SECRET: 'wx-health-secret' }, async () => {
    const handle = application({
      db: createMemoryDb(),
      storage: createDiskStorage({ dataDir: tmpdir(), signingSecret: 'secret-12345678901234' }),
      BackendError: TestBackendError,
    });
    const res = await callApi(handle, '/api/health');
    assert.equal(res.data.storage_mode, 'disk');
    assert.equal(res.data.content_check_ready, false);
  });
});

function wechatFetch({ msg, img, tokenBurst = 0 } = {}) {
  let msgHits = 0;
  let tokenHits = 0;
  return installFetch(async entry => {
    if (entry.url.includes('/sns/jscode2session')) return Response.json({ openid: 'openid-alice' });
    if (entry.url.includes('/cgi-bin/token')) {
      tokenHits += 1;
      return Response.json({ access_token: `token-${tokenHits}`, expires_in: 7200 });
    }
    if (entry.url.includes('/wxa/msg_sec_check')) {
      msgHits += 1;
      if (tokenBurst && msgHits === 1) return Response.json({ errcode: 40001, errmsg: 'invalid credential' });
      if (typeof msg === 'function') return msg(entry, msgHits);
      return Response.json({ errcode: 0, result: { suggest: 'pass' } });
    }
    if (entry.url.includes('/wxa/img_sec_check')) {
      if (typeof img === 'function') return img(entry);
      return Response.json({ errcode: 0 });
    }
    throw new Error(`unexpected_fetch:${entry.url}`);
  });
}

const ROOM_BODY = {
  title: '周末外拍',
  tagline: '记录秋日暖阳',
  visibility: 'public',
  mode: 'gentle',
  tags: ['人像', '风景', '花絮'],
};

async function login(handle) {
  const auth = await callApi(handle, '/api/auth/wechat', {
    method: 'POST',
    body: { code: 'alice-code', dev_id: 'alice', display_name: '摄影师' },
  });
  assert.equal(auth.status, 200);
  return auth.data.token;
}

test('msgSecCheck blocks risky text, retries a stale token once, and fails closed on upstream errors', async () => {
  await withEnv({ WECHAT_CONTENT_CHECK: '1', WECHAT_APPID: 'wx-check', WECHAT_SECRET: 'wx-secret' }, async () => {
    const risky = wechatFetch({
      msg: () => Response.json({ errcode: 0, result: { suggest: 'risky', label: 20001 } }),
    });
    try {
      const db = createMemoryDb();
      const handle = application({ db, storage: { mode: 'disk' }, BackendError: TestBackendError });
      const token = await login(handle);
      const blocked = await callApi(handle, '/api/rooms', {
        method: 'POST',
        headers: { 'x-account-token': token, 'idempotency-key': crypto.randomUUID() },
        body: ROOM_BODY,
      });
      assert.equal(blocked.status, 422);
      assert.equal(blocked.data.error, 'content_unsafe');
      assert.equal((await db.from('rooms').select('id')).data.length, 0);
      const payload = JSON.parse(risky.calls.find(call => call.url.includes('msg_sec_check')).body);
      assert.equal(payload.version, 2);
      assert.equal(payload.scene, 3);
      assert.equal(payload.openid, 'openid-alice');
      assert.match(payload.content, /周末外拍/);
      assert.match(payload.content, /人像/);
    } finally {
      risky.restore();
    }

    const review = wechatFetch({
      msg: () => Response.json({ errcode: 0, result: { suggest: 'review', label: 20001 } }),
    });
    try {
      const handle = application({ db: createMemoryDb(), storage: { mode: 'disk' }, BackendError: TestBackendError });
      const token = await login(handle);
      const created = await callApi(handle, '/api/rooms', {
        method: 'POST',
        headers: { 'x-account-token': token, 'idempotency-key': crypto.randomUUID() },
        body: ROOM_BODY,
      });
      assert.equal(created.status, 422);
      assert.equal(created.data.error, 'content_unsafe');
    } finally {
      review.restore();
    }

    const legacy = wechatFetch({ msg: () => Response.json({ errcode: 87014, errmsg: 'risky content' }) });
    try {
      const handle = application({ db: createMemoryDb(), storage: { mode: 'disk' }, BackendError: TestBackendError });
      const token = await login(handle);
      const profile = await callApi(handle, '/api/auth/profile', {
        method: 'POST',
        headers: { 'x-account-token': token },
        body: { display_name: '敏感昵称', bio: '敏感简介' },
      });
      assert.equal(profile.status, 422);
      assert.equal(profile.data.error, 'content_unsafe');
      const payload = JSON.parse(legacy.calls.find(call => call.url.includes('msg_sec_check')).body);
      assert.equal(payload.scene, 1);
      assert.match(payload.content, /敏感昵称/);
      assert.match(payload.content, /敏感简介/);
    } finally {
      legacy.restore();
    }

    const retry = wechatFetch({ tokenBurst: 1 });
    try {
      const handle = application({ db: createMemoryDb(), storage: { mode: 'disk' }, BackendError: TestBackendError });
      const token = await login(handle);
      const created = await callApi(handle, '/api/rooms', {
        method: 'POST',
        headers: { 'x-account-token': token, 'idempotency-key': crypto.randomUUID() },
        body: ROOM_BODY,
      });
      assert.equal(created.status, 201);
      const tokenCalls = retry.calls.filter(call => call.url.includes('/cgi-bin/token'));
      const msgCalls = retry.calls.filter(call => call.url.includes('msg_sec_check'));
      assert.equal(tokenCalls.length, 2);
      assert.equal(msgCalls.length, 2);
      assert.equal(new URL(msgCalls[1].url).searchParams.get('access_token'), 'token-2');
    } finally {
      retry.restore();
    }

    const down = wechatFetch({ msg: () => { throw new Error('timeout'); } });
    try {
      const db = createMemoryDb();
      const handle = application({ db, storage: { mode: 'disk' }, BackendError: TestBackendError });
      const token = await login(handle);
      const created = await callApi(handle, '/api/rooms', {
        method: 'POST',
        headers: { 'x-account-token': token, 'idempotency-key': crypto.randomUUID() },
        body: ROOM_BODY,
      });
      assert.equal(created.status, 503);
      assert.equal(created.data.error, 'content_check_unavailable');
      assert.equal((await db.from('rooms').select('id')).data.length, 0);
    } finally {
      down.restore();
    }
  });
});

test('a new server process reloads the stored WeChat openid for content check', async () => {
  await withEnv({ WECHAT_CONTENT_CHECK: '1', WECHAT_APPID: 'wx-check', WECHAT_SECRET: 'wx-secret' }, async () => {
    const db = createMemoryDb();
    const first = wechatFetch();
    let token;
    try {
      const handle = application({ db, storage: { mode: 'disk' }, BackendError: TestBackendError });
      token = await login(handle);
    } finally {
      first.restore();
    }
    const second = wechatFetch();
    try {
      const handle = application({ db, storage: { mode: 'disk' }, BackendError: TestBackendError });
      const profile = await callApi(handle, '/api/auth/profile', {
        method: 'POST',
        headers: { 'x-account-token': token },
        body: { display_name: '新的名字' },
      });
      assert.equal(profile.status, 200);
      assert.equal(profile.data.account.wx_openid, undefined);
      const payload = JSON.parse(second.calls.find(call => call.url.includes('msg_sec_check')).body);
      assert.equal(payload.openid, 'openid-alice');
      assert.equal(payload.scene, 1);
    } finally {
      second.restore();
    }
  });
});

test('content check stays off for existing WeChat credentials unless WECHAT_CONTENT_CHECK=1', async () => {
  await withEnv({ WECHAT_CONTENT_CHECK: '0', WECHAT_APPID: null, WECHAT_SECRET: null }, async () => {
    const handle = application({
      db: createMemoryDb(),
      storage: { mode: 'disk' },
      BackendError: TestBackendError,
    });
    const token = await login(handle);
    const fetchMock = installFetch(() => { throw new Error('content check must stay off'); });
    try {
      process.env.WECHAT_APPID = 'wx-check';
      process.env.WECHAT_SECRET = 'wx-secret';
      const created = await callApi(handle, '/api/rooms', {
        method: 'POST',
        headers: { 'x-account-token': token, 'idempotency-key': crypto.randomUUID() },
        body: ROOM_BODY,
      });
      assert.equal(created.status, 201);
      assert.equal(fetchMock.calls.length, 0);
    } finally {
      fetchMock.restore();
    }
  });
});

async function seedReadyUpload(handle, storage, token) {
  const created = await callApi(handle, '/api/rooms', {
    method: 'POST',
    headers: { 'x-account-token': token, 'idempotency-key': crypto.randomUUID() },
    body: ROOM_BODY,
  });
  assert.equal(created.status, 201);
  const slug = created.data.room.slug;
  const ticket = await callApi(handle, `/api/rooms/${slug}/uploads`, {
    method: 'POST',
    headers: { 'x-account-token': token },
    body: {
      tag: '人像', place: '西湖', story: '夕阳余晖',
      content_type: 'image/jpeg', size: 4, thumb_size: 3, width: 800, height: 600,
    },
  });
  assert.equal(ticket.status, 201);
  for (const [signedUrl, bytes] of [
    [ticket.data.full.signedUrl, new Uint8Array([1, 2, 3, 4])],
    [ticket.data.thumb.signedUrl, new Uint8Array([1, 2, 3])],
  ]) {
    const put = await storage.handleHttpTransfer(new Request(`http://127.0.0.1:8000${signedUrl}`, {
      method: 'PUT',
      headers: { 'content-type': 'image/jpeg' },
      body: bytes,
    }));
    assert.equal(put.status, 200);
  }
  return { slug, id: ticket.data.id, roomId: created.data.room.id };
}

test('imgSecCheck publishes a clean thumb and deletes a risky upload without counting it', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'imoments-sec-'));
  await withEnv({ WECHAT_CONTENT_CHECK: '1', WECHAT_APPID: 'wx-check', WECHAT_SECRET: 'wx-secret' }, async () => {
    const pass = wechatFetch();
    try {
      const db = createMemoryDb();
      const storage = createDiskStorage({ dataDir: dir, signingSecret: 'secret-12345678901234' });
      const handle = application({ db, storage, BackendError: TestBackendError });
      const token = await login(handle);
      const seeded = await seedReadyUpload(handle, storage, token);
      const done = await callApi(handle, `/api/moments/${seeded.id}/complete`, {
        method: 'POST',
        headers: { 'x-account-token': token },
      });
      assert.equal(done.status, 200);
      assert.equal(done.data.status, 'ready');
      const imgCalls = pass.calls.filter(call => call.url.includes('/wxa/img_sec_check') && call.body instanceof FormData);
      assert.equal(imgCalls.length, 2);
      const comment = await callApi(handle, `/api/moments/${seeded.id}/comments`, {
        method: 'POST',
        headers: { 'x-account-token': token },
        body: { body: '晚霞很好看' },
      });
      assert.equal(comment.status, 201);
      const commentCheck = JSON.parse(pass.calls.filter(call => call.url.includes('msg_sec_check')).at(-1).body);
      assert.equal(commentCheck.scene, 2);
      assert.equal(commentCheck.content, '晚霞很好看');
    } finally {
      pass.restore();
    }

    const blocked = wechatFetch({ img: () => Response.json({ errcode: 87014, errmsg: 'risky content' }) });
    try {
      const db = createMemoryDb();
      const storage = createDiskStorage({ dataDir: dir, signingSecret: 'secret-12345678901234' });
      const handle = application({ db, storage, BackendError: TestBackendError });
      const token = await login(handle);
      const seeded = await seedReadyUpload(handle, storage, token);
      const done = await callApi(handle, `/api/moments/${seeded.id}/complete`, {
        method: 'POST',
        headers: { 'x-account-token': token },
      });
      assert.equal(done.status, 422);
      assert.equal(done.data.error, 'content_unsafe');
      const moment = (await db.from('moments').select('status').eq('id', seeded.id)).data[0];
      assert.equal(moment.status, 'deleted');
      const room = (await db.from('rooms').select('moment_count').eq('id', seeded.roomId)).data[0];
      assert.equal(Number(room.moment_count), 0);
      await assert.rejects(() => stat(join(dir, 'moments', seeded.id, 'thumb')), { code: 'ENOENT' });
      await assert.rejects(() => stat(join(dir, 'moments', seeded.id, 'full')), { code: 'ENOENT' });
    } finally {
      blocked.restore();
    }

    const oversized = wechatFetch({ img: () => { throw new Error('oversized thumb must not be scanned'); } });
    try {
      const db = createMemoryDb();
      const storage = createDiskStorage({ dataDir: dir, signingSecret: 'secret-12345678901234' });
      const handle = application({ db, storage, BackendError: TestBackendError });
      const token = await login(handle);
      const created = await callApi(handle, '/api/rooms', {
        method: 'POST',
        headers: { 'x-account-token': token, 'idempotency-key': crypto.randomUUID() },
        body: ROOM_BODY,
      });
      const ticket = await callApi(handle, `/api/rooms/${created.data.room.slug}/uploads`, {
        method: 'POST',
        headers: { 'x-account-token': token },
        body: {
          tag: '人像', place: '西湖', story: '太大',
          content_type: 'image/jpeg', size: 4, thumb_size: 1024 * 1024, width: 800, height: 600,
        },
      });
      assert.equal(ticket.status, 201);
      const big = new Uint8Array(1024 * 1024);
      big[0] = 0xff;
      for (const [signedUrl, bytes] of [
        [ticket.data.full.signedUrl, new Uint8Array([1, 2, 3, 4])],
        [ticket.data.thumb.signedUrl, big],
      ]) {
        const put = await storage.handleHttpTransfer(new Request(`http://127.0.0.1:8000${signedUrl}`, {
          method: 'PUT', headers: { 'content-type': 'image/jpeg' }, body: bytes,
        }));
        assert.equal(put.status, 200);
      }
      const done = await callApi(handle, `/api/moments/${ticket.data.id}/complete`, {
        method: 'POST',
        headers: { 'x-account-token': token },
      });
      assert.equal(done.status, 422);
      assert.equal(done.data.error, 'thumb_too_large');
      assert.equal((await db.from('moments').select('status').eq('id', ticket.data.id)).data[0].status, 'deleted');
      assert.equal(oversized.calls.some(call => call.url.includes('/wxa/img_sec_check')), false);
      await assert.rejects(() => stat(join(dir, 'moments', ticket.data.id, 'thumb')), { code: 'ENOENT' });
    } finally {
      oversized.restore();
    }

    const down = wechatFetch({ img: () => { throw new Error('timeout'); } });
    try {
      const db = createMemoryDb();
      const storage = createDiskStorage({ dataDir: dir, signingSecret: 'secret-12345678901234' });
      const handle = application({ db, storage, BackendError: TestBackendError });
      const token = await login(handle);
      const seeded = await seedReadyUpload(handle, storage, token);
      const done = await callApi(handle, `/api/moments/${seeded.id}/complete`, {
        method: 'POST',
        headers: { 'x-account-token': token },
      });
      assert.equal(done.status, 503);
      assert.equal(done.data.error, 'content_check_unavailable');
      const moment = (await db.from('moments').select('status').eq('id', seeded.id)).data[0];
      assert.equal(moment.status, 'pending');
      await stat(join(dir, 'moments', seeded.id, 'thumb'));
    } finally {
      down.restore();
    }
  });
  await rm(dir, { recursive: true, force: true });
});

function loadPage(name, { api, config, wx, app }) {
  let definition;
  const filename = join(MP_DIR, `pages/${name}/index.js`);
  vm.runInNewContext(readFileSync(filename, 'utf8'), {
    console,
    Date,
    Page: def => { definition = def; },
    require: spec => {
      if (spec.includes('utils/api')) return api;
      if (spec.includes('utils/config')) return config;
      if (spec.includes('utils/icons')) return {};
      if (spec.includes('utils/haptics')) return { vibrateLight() {} };
      throw new Error(`Unexpected require: ${spec}`);
    },
    getApp: () => app,
    wx,
    setTimeout,
    clearTimeout,
  }, { filename });
  const page = { ...definition, data: JSON.parse(JSON.stringify(definition.data)) };
  page.setData = function setData(patch) { Object.assign(this.data, patch); };
  return page;
}

function loadConfig(wx) {
  const filename = join(MP_DIR, 'utils/config.js');
  const mod = { exports: {} };
  const fn = vm.runInNewContext(
    `(function(exports, module, wx) { ${readFileSync(filename, 'utf8')}\n })`,
    { console, wx },
    { filename },
  );
  fn(mod.exports, mod, wx);
  return mod.exports;
}

test('release hides developer settings until five taps, and other environments keep them visible', () => {
  const storage = new Map();
  const wx = {
    getStorageSync: key => storage.get(key),
    setStorageSync: (key, value) => storage.set(key, value),
    removeStorageSync: key => storage.delete(key),
    showToast() {},
  };
  const app = { globalData: { account: null, stats: { rooms: 0, moments: 0 } } };
  const api = { peekMe: () => null, me: async () => ({ account: null, stats: { rooms: 0, moments: 0 } }) };
  const page = loadPage('mine', { api, config: loadConfig(wx), wx, app });
  assert.equal(page.data.showDevSettings, false);
  page.onShow();
  assert.equal(page.data.showDevSettings, true);

  wx.getAccountInfoSync = () => ({ miniProgram: { envVersion: 'develop' } });
  page.onShow();
  assert.equal(page.data.showDevSettings, true);
  wx.getAccountInfoSync = () => ({ miniProgram: { envVersion: 'trial' } });
  page.onShow();
  assert.equal(page.data.showDevSettings, true);
  wx.getAccountInfoSync = () => { throw new Error('simulator'); };
  page.onShow();
  assert.equal(page.data.showDevSettings, true);

  wx.getAccountInfoSync = () => ({ miniProgram: { envVersion: 'release' } });
  page.onShow();
  assert.equal(page.data.showDevSettings, false);
  assert.equal(page.data.brandVersionLabel, '拾光相册 · v1.0.0');

  const realNow = Date.now;
  let clock = 1_700_000_000_000;
  Date.now = () => clock;
  try {
    page.onBrandTap();
    clock += 4000;
    for (let i = 0; i < 4; i += 1) page.onBrandTap();
    assert.equal(page.data.showDevSettings, false);
    page.onBrandTap();
    assert.equal(page.data.showDevSettings, true);
    assert.equal(page.data.devUnlocked, true);
    page.onShow();
    assert.equal(page.data.showDevSettings, true);
  } finally {
    Date.now = realNow;
  }

  const wxml = readMp('pages/mine/index.wxml');
  const wxss = readMp('pages/mine/index.wxss');
  assert.match(wxml, /wx:if="\{\{showDevSettings\}\}"/);
  assert.match(wxml, /bindtap="onBrandTap"/);
  assert.match(wxml, /brandVersionLabel/);
  assert.match(wxss, /\.brand-version-text\s*\{[^}]*var\(--ink-3\)/);
  assert.match(readMp('app.wxss'), /padding:\s*24rpx 28rpx calc\(212rpx \+ env\(safe-area-inset-bottom\)\)/);
});

test('create, room and mine surface content_unsafe with the review message', async () => {
  const phrase = '内容包含敏感信息，请修改后重试';
  const toasts = [];
  const app = {
    globalData: { account: { display_name: '测试用户' }, activeRoomSlug: 'a', stats: { rooms: 0, moments: 0 } },
    setActiveRoom() {},
  };
  const createPage = loadPage('create', {
    api: {
      wechatLogin: async () => ({ account: app.globalData.account }),
      createRoom: async () => { throw Object.assign(new Error('unsafe'), { code: 'content_unsafe', status: 422 }); },
    },
    wx: { showToast: options => toasts.push(options.title), switchTab() {} },
    app,
  });
  createPage.setData({ title: '敏感活动', tagsText: '一 二 三' });
  await createPage.handleSubmit();
  assert.equal(toasts.at(-1), phrase);

  const roomLog = [];
  const roomApi = {
    postComment: async () => { throw Object.assign(new Error('unsafe'), { code: 'content_unsafe', status: 422 }); },
    uploadPhoto: async () => { throw Object.assign(new Error('unsafe'), { code: 'content_unsafe', status: 422 }); },
  };
  const roomWx = {
    showToast: ({ title }) => roomLog.push(title),
    showModal: ({ content }) => roomLog.push(content),
    showLoading() {},
    hideLoading() {},
    getImageInfo: ({ success }) => success({ width: 10, height: 10, type: 'jpeg' }),
  };
  let roomDef;
  vm.runInNewContext(readMp('pages/room/index.js'), {
    console,
    Page: def => { roomDef = def; },
    require: spec => (spec.includes('utils/api') ? roomApi : spec.includes('utils/icons') ? {} : { vibrateLight() {} }),
    getApp: () => app,
    wx: roomWx,
    setTimeout,
    clearTimeout,
  }, { filename: join(MP_DIR, 'pages/room/index.js') });
  const room = { ...roomDef, data: JSON.parse(JSON.stringify(roomDef.data)) };
  room.setData = patch => Object.assign(room.data, patch);
  room._session = { slug: 'a', sheet: { id: 'sheet' } };
  room.setData({
    room: { slug: 'a' },
    detailMoment: { id: 'm1' },
    commentDraft: '不妥的短评',
    sendingComment: false,
    uploading: false,
  });
  await room.sendComment();
  assert.equal(roomLog.at(-1), phrase);
  await room.uploadBatch(room._session, [{ tempFilePath: 'a.jpg', size: 10 }], { place: '地点', story: '故事' });
  assert.match(roomLog.at(-1), new RegExp(phrase));

  const mineToasts = [];
  const mineWx = {
    getStorageSync: () => undefined,
    setStorageSync() {},
    removeStorageSync() {},
    showToast: ({ title }) => mineToasts.push(title),
  };
  const mine = loadPage('mine', {
    api: {
      peekMe: () => null,
      me: async () => ({ account: app.globalData.account, stats: { rooms: 0, moments: 0 } }),
      updateProfile: async () => { throw Object.assign(new Error('unsafe'), { code: 'content_unsafe', status: 422 }); },
    },
    config: loadConfig(mineWx),
    wx: mineWx,
    app,
  });
  mine.setData({ nickDraft: '新昵称', account: app.globalData.account });
  await mine.saveNickname();
  assert.equal(mineToasts.at(-1), phrase);
});

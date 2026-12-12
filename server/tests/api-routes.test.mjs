import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { application } from '../core/routes.mjs';
import { createMemoryDb } from '../memory-db.mjs';
import { createDiskStorage } from '../storage.mjs';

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
    if (err instanceof TestBackendError) {
      return { status: err.status, data: { error: err.code } };
    }
    throw err;
  }
}

test('removed web/Qoder legacy endpoints return 404', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'imoments-routes-legacy-'));
  try {
    const handle = application({
      db: createMemoryDb(),
      storage: createDiskStorage({ dataDir: dir, signingSecret: 'secret-12345678901234' }),
      BackendError: TestBackendError,
    });

    const health = await callApi(handle, '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.data.version, 4);

    for (const [method, path] of [
      ['POST', '/api/auth/register'],
      ['POST', '/api/auth/login'],
      ['GET', '/api/rooms/r-demo/feed'],
      ['GET', '/api/moments/11111111-1111-4111-8111-111111111111/original-parts'],
      ['GET', '/functions/v1/app/api/health'],
    ]) {
      const res = await callApi(handle, path, { method, body: method === 'POST' ? {} : undefined });
      assert.equal(res.status, 404, `Expected 404 for ${method} ${path}, got ${res.status}`);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('wechat auth enforces fail-closed in production without WECHAT_* env and supports real jscode2session', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'imoments-routes-auth-'));
  const prevEnv = {
    NODE_ENV: process.env.NODE_ENV,
    ALLOW_DEV_AUTH: process.env.ALLOW_DEV_AUTH,
    WECHAT_APPID: process.env.WECHAT_APPID,
    WECHAT_SECRET: process.env.WECHAT_SECRET,
  };
  const origFetch = globalThis.fetch;
  try {
    const handle = application({
      db: createMemoryDb(),
      storage: createDiskStorage({ dataDir: dir, signingSecret: 'secret-12345678901234' }),
      BackendError: TestBackendError,
    });

    process.env.NODE_ENV = 'production';
    delete process.env.ALLOW_DEV_AUTH;
    delete process.env.WECHAT_APPID;
    delete process.env.WECHAT_SECRET;

    const blocked = await callApi(handle, '/api/auth/wechat', {
      method: 'POST',
      body: { code: 'dev-code-1', dev_id: 'attacker' },
    });
    assert.equal(blocked.status, 503);
    assert.equal(blocked.data.error, 'wechat_auth_not_configured');

    process.env.WECHAT_APPID = 'wx_appid_test';
    process.env.WECHAT_SECRET = 'wx_secret_test';
    globalThis.fetch = async (url) => {
      assert.ok(String(url).includes('api.weixin.qq.com/sns/jscode2session'));
      return Response.json({ openid: 'oUpF8uMuAJO_M2pxb1Q9zNjWeS6o' });
    };

    const ok = await callApi(handle, '/api/auth/wechat', {
      method: 'POST',
      body: { code: 'real-wx-code', display_name: '林画' },
    });
    assert.equal(ok.status, 200);
    assert.equal(ok.data.mode, 'wechat');
    assert.equal(ok.data.account.display_name, '林画');
    assert.ok(ok.data.token);
  } finally {
    globalThis.fetch = origFetch;
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await rm(dir, { recursive: true, force: true });
  }
});

test('full mini-program room -> upload -> complete -> vote -> comment -> delete moment cleans disk storage', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'imoments-routes-flow-'));
  const prevNodeEnv = process.env.NODE_ENV;
  delete process.env.NODE_ENV;
  try {
    const storage = createDiskStorage({ dataDir: dir, signingSecret: 'secret-12345678901234' });
    const handle = application({
      db: createMemoryDb(),
      storage,
      BackendError: TestBackendError,
    });

    // 1. WeChat dev login
    const authRes = await callApi(handle, '/api/auth/wechat', {
      method: 'POST',
      body: { code: 'local-1', dev_id: 'local-user-1', display_name: '摄影师' },
    });
    assert.equal(authRes.status, 200);
    const token = authRes.data.token;

    // 2. Create private room
    const roomRes = await callApi(handle, '/api/rooms', {
      method: 'POST',
      headers: { 'x-account-token': token, 'idempotency-key': '11111111-1111-4111-8111-111111111111' },
      body: {
        title: '周末外拍活动',
        tagline: '记录秋日暖阳',
        visibility: 'private',
        mode: 'ballot',
        tags: ['人像', '风景', '花絮'],
      },
    });
    assert.equal(roomRes.status, 201);
    const { slug, code } = roomRes.data.room;
    assert.match(code, /^\d{4}$/);

    // 3. Reserve upload ticket + transfer compressed full/thumb + original
    const upTicket = await callApi(handle, `/api/rooms/${slug}/uploads`, {
      method: 'POST',
      headers: { 'x-account-token': token, 'x-room-code': code },
      body: {
        tag: '人像',
        place: '西湖',
        story: '夕阳余晖',
        content_type: 'image/jpeg',
        size: 4,
        thumb_size: 3,
        width: 1200,
        height: 1600,
        keep_original: true,
        original_size: 6,
      },
    });
    assert.equal(upTicket.status, 201);
    const momentId = upTicket.data.id;

    for (const [signedUrl, bytes] of [
      [upTicket.data.full.signedUrl, new Uint8Array([1, 2, 3, 4])],
      [upTicket.data.thumb.signedUrl, new Uint8Array([1, 2, 3])],
      [upTicket.data.original.signedUrl, new Uint8Array([1, 2, 3, 4, 5, 6])],
    ]) {
      const putRes = await storage.handleHttpTransfer(
        new Request(`http://127.0.0.1:8000${signedUrl}`, {
          method: 'PUT',
          headers: { 'content-type': 'image/jpeg' },
          body: bytes,
        })
      );
      assert.equal(putRes.status, 200);
    }

    // 4. Complete moment upload
    const done = await callApi(handle, `/api/moments/${momentId}/complete`, {
      method: 'POST',
      headers: { 'x-account-token': token, 'x-room-code': code },
      body: {},
    });
    assert.equal(done.status, 200);
    assert.equal(done.data.status, 'ready');

    // 5. Vote & comment (plus unified unsafe comment rejection)
    const vote = await callApi(handle, `/api/moments/${momentId}/vote`, {
      method: 'POST',
      headers: { 'x-account-token': token, 'x-room-code': code },
      body: {},
    });
    assert.equal(vote.status, 200);
    assert.equal(vote.data.votes, 1);
    assert.equal(vote.data.remaining, 4);

    const badCmt = await callApi(handle, `/api/moments/${momentId}/comments`, {
      method: 'POST',
      headers: { 'x-account-token': token, 'x-room-code': code },
      body: { body: '免费代开发票欢迎联系' },
    });
    assert.equal(badCmt.status, 422);

    const goodCmt = await callApi(handle, `/api/moments/${momentId}/comments`, {
      method: 'POST',
      headers: { 'x-account-token': token, 'x-room-code': code },
      body: { body: '光线绝美！' },
    });
    assert.equal(goodCmt.status, 201);
    assert.equal(goodCmt.data.comment.floor, 1);

    // 6. Delete moment and verify disk objects are removed
    const del = await callApi(handle, `/api/moments/${momentId}/delete`, {
      method: 'POST',
      headers: { 'x-account-token': token, 'x-room-code': code },
      body: {},
    });
    assert.equal(del.status, 200);
    assert.equal(del.data.deleted, true);

    await assert.rejects(() => stat(join(dir, `moments/${momentId}/full`)), { code: 'ENOENT' });
    await assert.rejects(() => stat(join(dir, `moments/${momentId}/thumb`)), { code: 'ENOENT' });
    await assert.rejects(() => stat(join(dir, `moments/${momentId}/orig`)), { code: 'ENOENT' });
  } finally {
    if (prevNodeEnv !== undefined) process.env.NODE_ENV = prevNodeEnv;
    await rm(dir, { recursive: true, force: true });
  }
});

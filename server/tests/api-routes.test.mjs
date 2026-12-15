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

test('200 ready moments: full room stats, signed images and voting agree with individual ranks', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'imoments-cap-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const db = createMemoryDb();
  const storage = createDiskStorage({ dataDir: dir, signingSecret: 'secret-12345678901234' });
  const handle = application({ db, storage, BackendError: TestBackendError });
  const prev = process.env.NODE_ENV;
  delete process.env.NODE_ENV;
  t.after(() => {
    if (prev === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prev;
  });
  const auth = await callApi(handle, '/api/auth/wechat', {
    method: 'POST', body: { code: 'local-cap', dev_id: 'local-cap-user', display_name: '摄影师' },
  });
  assert.equal(auth.status, 200);
  const headers = { 'x-account-token': auth.data.token };
  const post = (path, body = {}) => callApi(handle, path, { method: 'POST', headers, body });
  const roomId = crypto.randomUUID();
  const roomPath = '/api/rooms/r-cap';
  await db.from('rooms').insert({
    id: roomId, slug: 'r-cap', visibility: 'public', mode: 'ballot', tags: ['风景'], moment_count: 199,
  });
  const seed = Array.from({ length: 199 }, (_, i) => {
    const id = crypto.randomUUID();
    return {
      id, room_id: roomId, status: 'ready', created_at: new Date(1700000000000 + i).toISOString(),
      author_id: i ? 'regular' : 'early', likes: i ? 0 : 3,
      object_path: `moments/${id}/full`, thumb_path: `moments/${id}/thumb`, original_path: `moments/${id}/orig`,
    };
  });
  assert.equal((await db.from('moments').insert(seed).select('id')).data.length, 199);
  const reserve = () => post(`${roomPath}/uploads`, {
    tag: '风景', content_type: 'image/jpeg', size: 1, thumb_size: 1, width: 10, height: 10,
  });
  async function upload() {
    const ticket = await reserve();
    assert.equal(ticket.status, 201);
    for (const file of [ticket.data.full, ticket.data.thumb]) {
      const put = await storage.handleHttpTransfer(new Request(`http://localhost${file.signedUrl}`, {
        method: 'PUT', headers: { 'content-type': 'image/jpeg' }, body: new Uint8Array([1]),
      }));
      assert.equal(put.status, 200);
    }
    return `/api/moments/${ticket.data.id}/complete`;
  }
  const last = await upload();
  const extra = await upload();
  assert.equal((await post(last)).status, 200);
  const full = { status: 409, data: { error: 'room_full' } };
  assert.deepEqual(await reserve(), full);
  assert.equal((await post(last)).status, 200);

  const oldest = `/api/moments/${seed[0].id}`;
  assert.equal((await post(`${oldest}/vote`)).data.remaining, 4);
  await t.test('includes the oldest winner beyond the first 120', async () => {
    const view = await callApi(handle, roomPath, { headers });
    assert.equal(view.status, 200);
    const { room, moments, stats, me } = view.data;
    assert.equal(moments.length, 200);
    assert.equal(room.moment_count, 200);
    assert.deepEqual(stats, { moments: 200, participants: 3, likes: 3, votes: 1 });
    assert.deepEqual(me.voted, [seed[0].id]);
    assert.equal(me.remaining, 4);
    const winner = moments.at(-1);
    assert.equal(winner.id, seed[0].id);
    assert.equal(winner.rank, 1);
    assert.equal(winner.voted, true);
    for (const url of [winner.image_url, winner.thumb_url, winner.original_url]) assert.match(url, /[?]token=.+/);
    const detail = await callApi(handle, oldest, { headers });
    assert.equal(detail.data.moment.rank, winner.rank);
    assert.equal(detail.data.moment.votes, 1);
    assert.equal(moments[0].rank, 200);
    assert.equal((await post(`${oldest}/unvote`)).data.remaining, 5);
    assert.equal((await callApi(handle, roomPath, { headers })).data.stats.votes, 0);
  });
  await t.test('a second pending upload cannot become number 201', async () => {
    assert.deepEqual(await post(extra), full);
    assert.equal((await db.from('moments').select('id').eq('status', 'ready')).data.length, 200);
  });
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

test('POST /api/rooms/:slug/delete enforces method/auth, marks moments deleted, cleans disk, and blocks /complete', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'imoments-routes-delroom-'));
  const prevNodeEnv = process.env.NODE_ENV;
  delete process.env.NODE_ENV;
  try {
    const db = createMemoryDb();
    const storage = createDiskStorage({ dataDir: dir, signingSecret: 'secret-12345678901234' });
    const handle = application({ db, storage, BackendError: TestBackendError });

    const ownerAuth = await callApi(handle, '/api/auth/wechat', { method: 'POST', body: { code: 'owner-1', dev_id: 'owner-1' } });
    const guestAuth = await callApi(handle, '/api/auth/wechat', { method: 'POST', body: { code: 'guest-1', dev_id: 'guest-1' } });
    const ownerToken = ownerAuth.data.token;
    const guestToken = guestAuth.data.token;

    const roomRes = await callApi(handle, '/api/rooms', {
      method: 'POST',
      headers: { 'x-account-token': ownerToken, 'idempotency-key': '22222222-2222-4222-8222-222222222222' },
      body: { title: '待删活动', tagline: '测试级联清理', visibility: 'private', mode: 'ballot', tags: ['A', 'B', 'C'] },
    });
    const { slug, code } = roomRes.data.room;

    // Create 1 ready moment + 1 pending moment
    const readyUp = await callApi(handle, `/api/rooms/${slug}/uploads`, {
      method: 'POST',
      headers: { 'x-account-token': ownerToken, 'x-room-code': code },
      body: { tag: 'A', content_type: 'image/jpeg', size: 4, thumb_size: 3, width: 800, height: 600 },
    });
    for (const [signedUrl, bytes] of [
      [readyUp.data.full.signedUrl, new Uint8Array([1, 2, 3, 4])],
      [readyUp.data.thumb.signedUrl, new Uint8Array([1, 2, 3])],
    ]) {
      const putRes = await storage.handleHttpTransfer(new Request(`http://127.0.0.1:8000${signedUrl}`, {
        method: 'PUT', headers: { 'content-type': 'image/jpeg' }, body: bytes,
      }));
      assert.equal(putRes.status, 200);
    }
    const readyDone = await callApi(handle, `/api/moments/${readyUp.data.id}/complete`, {
      method: 'POST', headers: { 'x-account-token': ownerToken, 'x-room-code': code }, body: {},
    });
    assert.equal(readyDone.status, 200);

    const pendingUp = await callApi(handle, `/api/rooms/${slug}/uploads`, {
      method: 'POST',
      headers: { 'x-account-token': ownerToken, 'x-room-code': code },
      body: { tag: 'B', content_type: 'image/jpeg', size: 4, thumb_size: 3, width: 800, height: 600 },
    });
    assert.equal(pendingUp.status, 201);

    // GET /delete must return 405, non-creator POST /delete must return 403
    const badGet = await callApi(handle, `/api/rooms/${slug}/delete`, {
      method: 'GET', headers: { 'x-account-token': ownerToken, 'x-room-code': code },
    });
    assert.equal(badGet.status, 405);

    const nonCreator = await callApi(handle, `/api/rooms/${slug}/delete`, {
      method: 'POST', headers: { 'x-account-token': guestToken, 'x-room-code': code }, body: {},
    });
    assert.equal(nonCreator.status, 403);

    const delRoom = await callApi(handle, `/api/rooms/${slug}/delete`, {
      method: 'POST', headers: { 'x-account-token': ownerToken, 'x-room-code': code }, body: {},
    });
    assert.equal(delRoom.status, 200);
    assert.equal(delRoom.data.deleted, true);

    const dbMoments = await db.from('moments').select('id,status');
    assert.ok(dbMoments.data.every(m => m.status === 'deleted'));
    await assert.rejects(() => stat(join(dir, `moments/${readyUp.data.id}/full`)), { code: 'ENOENT' });
    await assert.rejects(() => stat(join(dir, `moments/${readyUp.data.id}/thumb`)), { code: 'ENOENT' });

    const blockedComplete = await callApi(handle, `/api/moments/${pendingUp.data.id}/complete`, {
      method: 'POST', headers: { 'x-account-token': ownerToken, 'x-room-code': code }, body: {},
    });
    assert.equal(blockedComplete.status, 404);

    const meAfter = await callApi(handle, '/api/me', { headers: { 'x-account-token': ownerToken } });
    assert.equal(meAfter.data.stats.rooms, 0);
    assert.equal(meAfter.data.stats.moments, 0);
  } finally {
    if (prevNodeEnv !== undefined) process.env.NODE_ENV = prevNodeEnv;
    await rm(dir, { recursive: true, force: true });
  }
});

test('POST /api/rooms/:slug/uploads allows multiline story newlines while rejecting control chars', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'imoments-routes-multiline-'));
  const prevNodeEnv = process.env.NODE_ENV;
  delete process.env.NODE_ENV;
  try {
    const db = createMemoryDb();
    const storage = createDiskStorage({ dataDir: dir, signingSecret: 'secret-12345678901234' });
    const handle = application({ db, storage, BackendError: TestBackendError });

    const auth = await callApi(handle, '/api/auth/wechat', { method: 'POST', body: { code: 'u1', dev_id: 'u1' } });
    const token = auth.data.token;
    const roomRes = await callApi(handle, '/api/rooms', {
      method: 'POST',
      headers: { 'x-account-token': token, 'idempotency-key': '33333333-3333-4333-8333-333333333333' },
      body: { title: '多行故事测试', tagline: '支持换行', visibility: 'public', mode: 'gentle', tags: ['生活', '人像', '风景'] },
    });
    const slug = roomRes.data.room.slug;

    const okRes = await callApi(handle, `/api/rooms/${slug}/uploads`, {
      method: 'POST',
      headers: { 'x-account-token': token },
      body: { tag: '生活', place: '西湖', story: '第一行\r\n第二行', content_type: 'image/jpeg', size: 4, thumb_size: 3, width: 800, height: 600 },
    });
    assert.equal(okRes.status, 201);
    const saved = await db.from('moments').select('story').eq('id', okRes.data.id);
    assert.equal(saved.data[0].story, '第一行\n第二行');

    const badRes = await callApi(handle, `/api/rooms/${slug}/uploads`, {
      method: 'POST',
      headers: { 'x-account-token': token },
      body: { tag: '生活', place: '西湖', story: 'bad\u0007', content_type: 'image/jpeg', size: 4, thumb_size: 3, width: 800, height: 600 },
    });
    assert.equal(badRes.status, 400);
  } finally {
    if (prevNodeEnv !== undefined) process.env.NODE_ENV = prevNodeEnv;
    await rm(dir, { recursive: true, force: true });
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { mkdtemp, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { application } from '../core/routes.mjs';
import { createMemoryDb } from '../memory-db.mjs';
import { createDiskStorage } from '../storage.mjs';
import { encodeOutgoing, GZIP_MIN_BYTES } from '../index.mjs';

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

function spyDb() {
  const db = createMemoryDb();
  const calls = [];
  const orig = db.from.bind(db);
  db.from = table => {
    const query = orig(table);
    const rec = { table, eqs: [], ins: [] };
    calls.push(rec);
    const eq = query.eq.bind(query);
    const inn = query.in.bind(query);
    query.eq = (key, value) => { rec.eqs.push([key, value]); return eq(key, value); };
    query.in = (key, value) => { rec.ins.push([key, value]); return inn(key, value); };
    return query;
  };
  return { db, calls };
}

const roomBase = (extra) => ({
  title: '相册', tagline: '一起', visibility: 'public', mode: 'gentle', theme: 'amber',
  tags: ['春', '夏', '秋'], creator_id: 'guest', creator_name: '客人', moment_count: 0, ...extra,
});

test('GET /api/rooms batches private codes with in() and sums moment_count without scanning moments', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'imoments-scale-rooms-'));
  try {
    const { db, calls } = spyDb();
    await db.from('rooms').insert(roomBase({
      slug: 'pub-a', moment_count: 4,
      idempotency_key: '11111111-1111-4111-8111-111111111111',
    })).select('id');
    await db.from('rooms').insert(roomBase({
      slug: 'pub-b', moment_count: 6,
      idempotency_key: '22222222-2222-4222-8222-222222222222',
    })).select('id');
    const priv = await db.from('rooms').insert(roomBase({
      slug: 'priv-a', visibility: 'private', code: '2468', moment_count: 9,
      idempotency_key: '33333333-3333-4333-8333-333333333333',
    })).select('id');
    await db.from('rooms').insert(roomBase({
      slug: 'priv-b', visibility: 'private', code: '1357', moment_count: 1,
      idempotency_key: '44444444-4444-4444-8444-444444444444',
    })).select('id');
    await db.from('moments').insert({
      room_id: priv.data[0].id, author_id: 'guest', author_name: '客人', status: 'ready', tag: '春',
    }).select('id');
    const handle = application({
      db,
      storage: createDiskStorage({ dataDir: dir, signingSecret: 'secret-12345678901234' }),
      BackendError: TestBackendError,
    });
    calls.length = 0;
    const res = await callApi(handle, '/api/rooms?codes=1357,2468,0000');
    assert.equal(res.status, 200);
    assert.equal(res.data.stats.rooms, 2);
    assert.equal(res.data.stats.moments, 10);
    assert.deepEqual(res.data.unlocked.map(room => room.slug), ['priv-b', 'priv-a']);
    const momentReads = calls.filter(call => call.table === 'moments');
    assert.equal(momentReads.length, 0);
    const codeLoops = calls.filter(call => call.eqs.some(([key]) => key === 'code'));
    assert.equal(codeLoops.length, 0);
    const batched = calls.filter(call => call.table === 'rooms' && call.ins.some(([key]) => key === 'code'));
    assert.equal(batched.length, 1);
    assert.deepEqual(batched[0].ins[0][1], ['1357', '2468', '0000']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('gzip compresses large json and leaves images and small bodies untouched', async () => {
  const json = Buffer.from(JSON.stringify({ ok: true, pad: '拾'.repeat(800) }));
  assert.ok(json.length > GZIP_MIN_BYTES);
  const zipped = await encodeOutgoing('gzip, deflate', { 'content-type': 'application/json; charset=utf-8' }, json);
  assert.equal(zipped.headers['content-encoding'], 'gzip');
  assert.equal(zipped.headers.vary, 'Accept-Encoding');
  assert.deepEqual(gunzipSync(zipped.body), json);

  const small = await encodeOutgoing('gzip', { 'content-type': 'application/json' }, Buffer.from('{"ok":true}'));
  assert.equal(small.headers['content-encoding'], undefined);
  assert.equal(small.body.length, Buffer.from('{"ok":true}').length);

  const jpeg = Buffer.alloc(4096, 1);
  const image = await encodeOutgoing('gzip', { 'content-type': 'image/jpeg' }, jpeg);
  assert.equal(image.headers['content-encoding'], undefined);
  assert.equal(image.body.length, jpeg.length);
  const png = await encodeOutgoing('gzip', { 'content-type': 'image/png' }, jpeg);
  assert.equal(png.body.equals(jpeg), true);

  const refused = await encodeOutgoing('gzip;q=0', { 'content-type': 'application/json' }, json);
  assert.equal(refused.headers['content-encoding'], undefined);
});

test('sliding-window rate limit returns 429 rate_limited per client without blocking a different client', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'imoments-scale-rate-'));
  const prevFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => { throw new Error('offline'); };
    const handle = application({
      db: createMemoryDb(),
      storage: createDiskStorage({ dataDir: dir, signingSecret: 'secret-12345678901234' }),
      BackendError: TestBackendError,
      rateLimit: { max: 2, windowMs: 60_000 },
    });
    const alice = { 'x-visitor-key': '11111111-1111-4111-8111-111111111111' };
    const bob = { 'x-visitor-key': '22222222-2222-4222-8222-222222222222' };
    const body = { code: 'dev-alice', dev_id: 'dev-alice' };
    assert.equal((await callApi(handle, '/api/auth/wechat', { method: 'POST', body, headers: alice })).status, 200);
    assert.equal((await callApi(handle, '/api/auth/wechat', { method: 'POST', body, headers: alice })).status, 200);
    const limited = await callApi(handle, '/api/auth/wechat', { method: 'POST', body, headers: alice });
    assert.equal(limited.status, 429);
    assert.equal(limited.data.error, 'rate_limited');
    assert.equal((await callApi(handle, '/api/auth/wechat', { method: 'POST', body: { code: 'dev-bob', dev_id: 'dev-bob' }, headers: bob })).status, 200);

    const auth = await callApi(handle, '/api/auth/wechat', { method: 'POST', body: { code: 'vibe-user', dev_id: 'vibe-user' }, headers: bob });
    const token = auth.data.token;
    const vibeHeaders = { ...bob, 'x-account-token': token };
    const vibeBody = { prompt: '春日野餐' };
    assert.notEqual((await callApi(handle, '/api/ai/vibe', { method: 'POST', body: vibeBody, headers: vibeHeaders })).status, 429);
    assert.notEqual((await callApi(handle, '/api/ai/vibe', { method: 'POST', body: vibeBody, headers: vibeHeaders })).status, 429);
    const vibeLimited = await callApi(handle, '/api/ai/vibe', { method: 'POST', body: vibeBody, headers: vibeHeaders });
    assert.equal(vibeLimited.status, 429);
    assert.equal(vibeLimited.data.error, 'rate_limited');

    const room = await callApi(handle, '/api/rooms', {
      method: 'POST',
      headers: { ...vibeHeaders, 'idempotency-key': '55555555-5555-4555-8555-555555555555' },
      body: { title: '限流相册', tagline: '测试', visibility: 'public', mode: 'gentle', tags: ['春', '夏', '秋'] },
    });
    assert.equal(room.status, 201);
    const award = `/api/rooms/${room.data.room.slug}/ai-award`;
    assert.notEqual((await callApi(handle, award, { method: 'POST', body: {}, headers: vibeHeaders })).status, 429);
    assert.notEqual((await callApi(handle, award, { method: 'POST', body: {}, headers: vibeHeaders })).status, 429);
    const awardLimited = await callApi(handle, award, { method: 'POST', body: {}, headers: vibeHeaders });
    assert.equal(awardLimited.status, 429);
    assert.equal(awardLimited.data.error, 'rate_limited');

    const qr = `/api/rooms/${room.data.room.slug}/qrcode`;
    assert.equal((await callApi(handle, qr, { headers: alice })).status, 200);
    assert.equal((await callApi(handle, qr, { headers: alice })).status, 200);
    const qrLimited = await callApi(handle, qr, { headers: alice });
    assert.equal(qrLimited.status, 429);
    assert.equal(qrLimited.data.error, 'rate_limited');
    assert.equal((await callApi(handle, qr, { headers: bob })).status, 200);
  } finally {
    globalThis.fetch = prevFetch;
    await rm(dir, { recursive: true, force: true });
  }
});

test('batch delete removes only permitted photos and refreshes a hit cover', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'imoments-scale-delete-'));
  try {
    const db = createMemoryDb();
    const storage = createDiskStorage({ dataDir: dir, signingSecret: 'secret-12345678901234' });
    const handle = application({ db, storage, BackendError: TestBackendError });
    const auth = await callApi(handle, '/api/auth/wechat', { method: 'POST', body: { code: 'owner', dev_id: 'owner' } });
    const headers = { 'x-account-token': auth.data.token };
    const guest = await callApi(handle, '/api/auth/wechat', { method: 'POST', body: { code: 'guest', dev_id: 'guest' } });
    const created = await callApi(handle, '/api/rooms', {
      method: 'POST',
      headers: { ...headers, 'idempotency-key': '66666666-6666-4666-8666-666666666666' },
      body: { title: '批量删除', tagline: '测试', visibility: 'public', mode: 'gentle', tags: ['春', '夏', '秋'] },
    });
    const room = created.data.room;
    const ownerId = `u:${auth.data.account.id}`;
    const guestId = `u:${guest.data.account.id}`;
    const cover = await db.from('moments').insert({
      room_id: room.id, author_id: ownerId, author_name: '主人', status: 'ready', tag: '春',
      thumb_path: 'moments/cover/thumb', object_path: 'moments/cover/full',
    }).select('id,thumb_path');
    const other = await db.from('moments').insert({
      room_id: room.id, author_id: guestId, author_name: '客人', status: 'ready', tag: '夏',
      thumb_path: 'moments/other/thumb', object_path: 'moments/other/full',
    }).select('id');
    await db.from('rooms').update({ cover_thumb_path: cover.data[0].thumb_path, moment_count: 2 }).eq('id', room.id).select('id');
    const missing = '77777777-7777-4777-8777-777777777777';
    const res = await callApi(handle, `/api/rooms/${room.slug}/moments/batch-delete`, {
      method: 'POST',
      headers,
      body: { ids: [cover.data[0].id, other.data[0].id, missing] },
    });
    assert.equal(res.status, 200);
    assert.deepEqual(res.data.deleted, [cover.data[0].id, other.data[0].id]);
    assert.deepEqual(res.data.skipped, [missing]);
    const left = await db.from('moments').select('id,status').eq('room_id', room.id).limit(10);
    assert.equal(left.data.every(row => row.status === 'deleted'), true);
    const saved = await db.from('rooms').select('moment_count,cover_thumb_path').eq('id', room.id).limit(1);
    assert.equal(Number(saved.data[0].moment_count), 0);
    assert.equal(saved.data[0].cover_thumb_path, null);

    const stranger = await callApi(handle, '/api/auth/wechat', { method: 'POST', body: { code: 'stranger', dev_id: 'stranger' } });
    const kept = await db.from('moments').insert({
      room_id: room.id, author_id: ownerId, author_name: '主人', status: 'ready', tag: '秋',
      thumb_path: 'moments/kept/thumb', object_path: 'moments/kept/full',
    }).select('id');
    await db.from('rooms').update({ moment_count: 1 }).eq('id', room.id).select('id');
    const denied = await callApi(handle, `/api/rooms/${room.slug}/moments/batch-delete`, {
      method: 'POST',
      headers: { 'x-account-token': stranger.data.token },
      body: { ids: [kept.data[0].id] },
    });
    assert.equal(denied.status, 200);
    assert.deepEqual(denied.data.deleted, []);
    assert.deepEqual(denied.data.skipped, [kept.data[0].id]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('app.json enables requiredComponents lazy code loading', () => {
  const appJson = JSON.parse(readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../miniprogram/app.json'), 'utf8'));
  assert.equal(appJson.lazyCodeLoading, 'requiredComponents');
});

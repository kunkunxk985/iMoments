import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMemoryDb } from '../memory-db.mjs';
import { inSql } from '../pg-adapter.mjs';
import { createDiskStorage } from '../storage.mjs';

test('memory-db supports select(*), empty update({}), null-safe ordering, and unique conflicts', async () => {
  const db = createMemoryDb();
  const r1 = await db.from('rooms').insert({
    slug: 'room-a',
    code: '1234',
    title: 'A',
    tagline: 'T',
    visibility: 'private',
    mode: 'ballot',
    theme: 'amber',
    tags: ['t1', 't2', 't3'],
    creator_id: 'u:1',
    creator_name: 'Alice',
    idempotency_key: '11111111-1111-4111-8111-111111111111',
  }).select('*');
  assert.equal(r1.error, null);
  assert.equal(r1.data.length, 1);
  assert.equal(r1.data[0].slug, 'room-a');

  const r2 = await db.from('rooms').insert({
    slug: 'room-b',
    code: null,
    title: 'B',
    tagline: 'T',
    visibility: 'public',
    mode: 'gentle',
    theme: 'amber',
    tags: ['t1', 't2', 't3'],
    creator_id: 'u:1',
    creator_name: 'Alice',
    idempotency_key: '22222222-2222-4222-8222-222222222222',
  }).select('*');
  assert.equal(r2.error, null);

  // Empty update({}) matches pg-adapter no-op semantics
  const emptyUpd = await db.from('rooms').update({}).eq('slug', 'room-a').select('id');
  assert.deepEqual(emptyUpd, { data: [], error: null });

  // Ascending null-last ordering
  const sorted = await db.from('rooms').select('*').order('code', { ascending: true }).limit(10);
  assert.deepEqual(sorted.data.map(r => r.slug), ['room-a', 'room-b']);

  // Duplicate slug returns 409 duplicate_key
  const dup = await db.from('rooms').insert({
    slug: 'room-a',
    title: 'Dup',
    tagline: 'T',
    visibility: 'public',
    mode: 'gentle',
    theme: 'amber',
    tags: ['t1', 't2', 't3'],
    creator_id: 'u:2',
    creator_name: 'Bob',
    idempotency_key: '33333333-3333-4333-8333-333333333333',
  }).select('id');
  assert.equal(dup.error?.code, 'duplicate_key');
  assert.equal(dup.error?.status, 409);

  const codes = await db.from('rooms').select('slug,code').in('code', ['1234', '9999']).limit(10);
  assert.deepEqual(codes.data.map(row => row.slug), ['room-a']);
  const none = await db.from('rooms').select('slug').in('code', []).limit(10);
  assert.deepEqual(none.data, []);
  const scoped = await db.from('rooms').select('slug').in('slug', ['room-a', 'room-b']).eq('visibility', 'public').limit(10);
  assert.deepEqual(scoped.data.map(row => row.slug), ['room-b']);
  const updated = await db.from('rooms').update({ tagline: 'batched' }).in('slug', ['room-b']).select('slug,tagline');
  assert.equal(updated.data.length, 1);
  assert.equal(updated.data[0].tagline, 'batched');
  assert.equal((await db.from('rooms').select('tagline').eq('slug', 'room-a').limit(1)).data[0].tagline, 'T');
  assert.throws(() => db.from('rooms').in('code;drop', ['1']), /invalid_identifier/);
  assert.throws(() => db.from('rooms').in('code', new Array(201).fill('1')), /in_list_too_large/);

  const params = [];
  assert.equal(inSql('code', ['1234', '5678'], params), '"code" IN ($1, $2)');
  assert.deepEqual(params, ['1234', '5678']);
  assert.equal(inSql('slug', [], []), 'FALSE');
  assert.throws(() => inSql('bad-col', ['x'], []), /invalid_identifier/);
  const jsonParams = [];
  assert.equal(inSql('tags', [['春', '夏']], jsonParams), '"tags" IN ($1)');
  assert.equal(jsonParams[0], JSON.stringify(['春', '夏']));
});

test('disk storage supports WeChat multipart upload, signed download, tamper rejection, and deleteObjects cleanup', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'imoments-storage-'));
  try {
    const storage = createDiskStorage({ dataDir: dir, signingSecret: 'test-signing-secret-123456' });
    const up = await storage.createSignedUploadUrl('moments/m1/full', { contentType: 'image/jpeg' });
    const form = new FormData();
    form.set('file', new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' }), 'photo.jpg');

    const upRes = await storage.handleHttpTransfer(new Request(`http://localhost${up.signedUrl}`, { method: 'POST', body: form }));
    assert.equal(upRes.status, 200);
    const upBody = await upRes.json();
    assert.equal(upBody.ok, true);
    assert.equal(upBody.size, 4);

    // Duplicate upload blocked with 409
    const dupRes = await storage.handleHttpTransfer(new Request(`http://localhost${up.signedUrl}`, { method: 'PUT', body: new Uint8Array([1, 2]) }));
    assert.equal(dupRes.status, 409);

    // Tampered token rejected with 403
    const badRes = await storage.handleHttpTransfer(new Request(`http://localhost${up.signedUrl}tamper`, { method: 'GET' }));
    assert.equal(badRes.status, 403);

    // Signed download works
    const dl = await storage.createSignedUrl('moments/m1/full', 60);
    const dlRes = await storage.handleHttpTransfer(new Request(`http://localhost${dl.signedUrl}`, { method: 'GET' }));
    assert.equal(dlRes.status, 200);
    assert.equal((await dlRes.arrayBuffer()).byteLength, 4);

    // deleteObjects removes binary, .meta.json, and empty parent directory
    await storage.deleteObjects(['moments/m1/full']);
    await assert.rejects(() => stat(join(dir, 'moments/m1/full')), { code: 'ENOENT' });
    await assert.rejects(() => stat(join(dir, 'moments/m1/full.meta.json')), { code: 'ENOENT' });
    await assert.rejects(() => stat(join(dir, 'moments/m1')), { code: 'ENOENT' });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

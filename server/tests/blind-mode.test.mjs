import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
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
    if (err instanceof TestBackendError) return { status: err.status, data: { error: err.code } };
    throw err;
  }
}

test('blind room keeps votes secret until reveal, enforces login/reveal boundaries, then publishes ranks', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'imoments-blind-'));
  const prevNodeEnv = process.env.NODE_ENV;
  delete process.env.NODE_ENV;
  try {
    const db = createMemoryDb();
    const storage = createDiskStorage({ dataDir: dir, signingSecret: 'secret-12345678901234' });
    const handle = application({ db, storage, BackendError: TestBackendError });

    const auth = await callApi(handle, '/api/auth/wechat', {
      method: 'POST', body: { code: 'dev-blind', dev_id: 'dev-blind-user', display_name: '盲盒主理人' },
    });
    const token = auth.data.token;
    const headers = { 'x-account-token': token };
    const created = await callApi(handle, '/api/rooms', {
      method: 'POST',
      headers: { ...headers, 'idempotency-key': crypto.randomUUID() },
      body: { title: '盲盒婚礼', tagline: '开奖前谁也不知道', visibility: 'public', mode: 'blind', tags: ['仪式现场', '亲友合照', '餐桌花絮'], creator_name: '盲盒主理人' },
    });
    assert.equal(created.status, 201);
    const room = created.data.room;
    assert.equal(room.mode, 'blind');
    assert.equal(room.revealed, false);

    const m1 = crypto.randomUUID();
    const m2 = crypto.randomUUID();
    await db.from('moments').insert([
      {
        id: m1, room_id: room.id, author_id: 'u-a', author_name: '甲', status: 'ready', tag: '仪式现场',
        likes: 2, votes: 2, comment_count: 0, width: 100, height: 100, created_at: new Date(1700000001000).toISOString(),
        object_path: `moments/${m1}/full`, thumb_path: `moments/${m1}/thumb`,
      },
      {
        id: m2, room_id: room.id, author_id: 'u-b', author_name: '乙', status: 'ready', tag: '亲友合照',
        likes: 1, votes: 1, comment_count: 0, width: 100, height: 100, created_at: new Date(1700000002000).toISOString(),
        object_path: `moments/${m2}/full`, thumb_path: `moments/${m2}/thumb`,
      },
    ]);

    const sealed = await callApi(handle, `/api/rooms/${room.slug}`);
    assert.equal(sealed.status, 200);
    assert.equal(sealed.data.room.mode, 'blind');
    assert.equal(sealed.data.room.revealed, false);
    for (const m of sealed.data.moments) {
      assert.equal(m.votes, null, 'sealed blind room must not leak vote counts');
      assert.equal(m.rank, null, 'sealed blind room must not leak ranks');
    }
    assert.equal(sealed.data.stats.votes, null, 'sealed blind stats must not aggregate votes');

    // 匿名投票必须登录；登录后盲投成功但仍不回传票数
    assert.equal((await callApi(handle, `/api/moments/${m1}/vote`, { method: 'POST', body: {} })).status, 401);
    const vote = await callApi(handle, `/api/moments/${m1}/vote`, { method: 'POST', headers, body: {} });
    assert.equal(vote.status, 200);
    assert.deepEqual(vote.data, { id: m1, voted: true, votes: null, used: 1, remaining: 4 });
    const unvote = await callApi(handle, `/api/moments/${m1}/unvote`, { method: 'POST', headers, body: {} });
    assert.deepEqual(unvote.data, { id: m1, voted: false, votes: null, used: 0, remaining: 5 });
    assert.equal((await callApi(handle, `/api/moments/${m1}/unvote`, { method: 'POST', headers, body: {} })).status, 409);
    assert.equal((await callApi(handle, `/api/moments/${m1}/vote`, { method: 'POST', headers, body: {} })).status, 200);

    const during = await callApi(handle, `/api/rooms/${room.slug}`, { headers });
    assert.equal(during.data.me.remaining, 4);
    assert.deepEqual(during.data.me.voted, [m1]);
    assert.equal(during.data.stats.votes, null);
    assert.ok(during.data.moments.every(m => m.votes === null && m.rank === null));

    // 揭晓开奖：匿名 401；发起人成功；重复揭晓幂等；揭晓后票数与榜单公开
    assert.equal((await callApi(handle, `/api/rooms/${room.slug}/reveal`, { method: 'POST', body: {} })).status, 401);
    const revealed = await callApi(handle, `/api/rooms/${room.slug}/reveal`, { method: 'POST', headers, body: {} });
    assert.equal(revealed.status, 200);
    assert.equal(revealed.data.revealed, true);
    assert.equal((await callApi(handle, `/api/rooms/${room.slug}/reveal`, { method: 'POST', headers, body: {} })).data.revealed, true);

    const open = await callApi(handle, `/api/rooms/${room.slug}`, { headers });
    assert.equal(open.data.room.revealed, true);
    assert.equal(open.data.stats.votes, 4, 'revealed stats aggregate m1=3 + m2=1');
    const winner = open.data.moments.find(m => m.id === m1);
    assert.equal(winner.votes, 3);
    assert.equal(winner.rank, 1);
    assert.equal(open.data.moments.find(m => m.id === m2).rank, 2);

    // 非盲盒房不能揭晓
    const ballot = await callApi(handle, '/api/rooms', {
      method: 'POST',
      headers: { ...headers, 'idempotency-key': crypto.randomUUID() },
      body: { title: '普通投票房', tagline: '实时投票', visibility: 'public', mode: 'ballot', tags: ['A', 'B', 'C'], creator_name: '盲盒主理人' },
    });
    const invalid = await callApi(handle, `/api/rooms/${ballot.data.room.slug}/reveal`, { method: 'POST', headers, body: {} });
    assert.equal(invalid.status, 409);
    assert.equal(invalid.data.error, 'invalid_mode');
  } finally {
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    await rm(dir, { recursive: true, force: true });
  }
});

function createBlindPageHarness({ revealed = false } = {}) {
  const log = [], updates = [], toasts = [], bar = {};
  const app = {
    globalData: { activeRoomSlug: 'r-blind12345', activeRoomTab: 'wall' },
    setActiveRoom(slug, tab = 'wall') { this.globalData.activeRoomSlug = slug; this.globalData.activeRoomTab = tab; },
  };
  const room = {
    slug: 'r-blind12345', title: '盲盒婚礼', tags: ['仪式现场'], mode: 'blind', revealed,
    is_creator: true, moment_count: 1, created_at: '2026-12-15T00:00:00Z',
  };
  const api = {
    roomDetail: async slug => ({
      room: { ...room },
      moments: [{ id: 'm1', tag: '仪式现场', author_name: '甲', likes: 0, liked: false, voted: false, votes: null }],
      me: { remaining: 5, used: 0 },
      stats: { moments: 1, participants: 1, likes: 0, votes: null },
    }),
    wechatLogin: async () => ({ account: { display_name: '甲' } }),
    toggleVote: async (slug, id, voting) => ({ id, voted: voting, votes: null, used: voting ? 1 : 0, remaining: voting ? 4 : 5 }),
    revealRoom: async slug => { log.push(`reveal:${slug}`); room.revealed = true; return { revealed: true }; },
  };
  const wx = {
    showToast: opts => toasts.push(opts),
    showModal: opts => toasts.push(opts),
    showLoading() {}, hideLoading() {},
    getWindowInfo: () => ({ windowWidth: 402, windowHeight: 776 }),
    getSystemInfoSync: () => ({ windowWidth: 402, windowHeight: 776, theme: 'light' }),
    getAppBaseInfo: () => ({ theme: 'light' }),
    switchTab: opts => log.push(`switchTab:${opts.url}`),
  };
  const icons = { pick: () => ({}), modalDangerColor: () => '#c8454f' };
  let page;
  vm.runInNewContext(readFileSync(new URL('../../miniprogram/pages/room/index.js', import.meta.url), 'utf8'), {
    wx, getApp: () => app, Page: def => { page = def; }, setTimeout, clearTimeout,
    require: path => path.endsWith('/api') ? api
      : path.endsWith('/icons') ? icons
      : path.endsWith('/room-entry') ? { parseRoomEntry: () => null }
      : { vibrateLight() {} },
  });
  page.data = { ...page.data };
  page.setData = patch => {
    updates.push(patch);
    for (const [key, value] of Object.entries(patch)) {
      const m = key.match(/^(\w+)\[(\d+)\]\.(\w+)$/);
      if (m) { page.data[m[1]][Number(m[2])][m[3]] = value; continue; }
      if (key.includes('.')) {
        const parts = key.split('.');
        let obj = page.data;
        for (let i = 0; i < parts.length - 1; i++) obj = obj[parts[i]];
        obj[parts[parts.length - 1]] = value;
        continue;
      }
      page.data[key] = value;
    }
  };
  page.getTabBar = () => ({ setData: patch => Object.assign(bar, patch) });
  return { page, app, api, wx, log, updates, toasts, bar, room };
}

test('blind room page votes optimistically without exposing counts and reveal refreshes the room', async () => {
  const h = createBlindPageHarness();
  await h.page.loadRoom();
  assert.equal(h.page.data.room.mode, 'blind');
  assert.equal(h.page.data.room.revealed, false);
  assert.equal(h.page.data.stats.votes, null);
  assert.equal(h.page.data.leftCol.length + h.page.data.rightCol.length, 1);
  const card = [...h.page.data.leftCol, ...h.page.data.rightCol][0];
  assert.equal(card.votes, null);
  assert.equal(card.voted, false);

  await h.page.handleInteract({ currentTarget: { dataset: { id: 'm1', active: false } } });
  const afterVote = [...h.page.data.leftCol, ...h.page.data.rightCol][0];
  assert.equal(afterVote.voted, true);
  assert.equal(afterVote.votes, null, 'optimistic blind vote must not invent a visible count');
  assert.equal(h.page.data.me.remaining, 4);
  assert.equal(h.page.data.stats.votes, null, 'blind stats stay hidden before reveal');

  await h.page.handleInteract({ currentTarget: { dataset: { id: 'm1', active: true } } });
  const afterUnvote = [...h.page.data.leftCol, ...h.page.data.rightCol][0];
  assert.equal(afterUnvote.voted, false);
  assert.equal(h.page.data.me.remaining, 5);

  await h.page.handleReveal();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.ok(h.log.includes('reveal:r-blind12345'));
  assert.equal(h.toasts.at(-1).title, '已揭晓开奖');
  assert.equal(h.page.data.room.revealed, true);
  assert.equal(h.page.data.top1?.id ?? null, null, 'wall tab keeps podium empty; rank tab computes after switching');
  h.page.switchViewTab({ currentTarget: { dataset: { tab: 'rank' } } });
  assert.equal(h.page.data.top1.id, 'm1');
  h.page.onUnload();
});

test('blind template hides podium and vote counts until reveal, and shows the reveal entry points', () => {
  const wxml = readFileSync(new URL('../../miniprogram/pages/room/index.wxml', import.meta.url), 'utf8');
  assert.ok(wxml.includes("wx:if=\"{{room.mode === 'blind' && !room.revealed}}\""));
  assert.ok(wxml.includes('盲盒封存中'));
  assert.ok(wxml.includes('立即揭晓开奖'));
  assert.ok(wxml.includes("item.voted ? '已投' : '盲投'"));
  assert.ok(wxml.includes("detailMoment.voted ? '已投盲票' : '投一票'"));
  assert.ok(wxml.includes('handleReveal'));
});

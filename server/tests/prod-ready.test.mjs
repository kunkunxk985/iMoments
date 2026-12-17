import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { mkdtemp, mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { application } from '../core/routes.mjs';
import { createMemoryDb } from '../memory-db.mjs';
import { createDiskStorage } from '../storage.mjs';

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const MP_DIR = join(ROOT_DIR, 'miniprogram');
const readMp = rel => readFileSync(join(MP_DIR, rel), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));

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

function loadSimpleCjs(relativePath, wxMock) {
  const filename = join(MP_DIR, relativePath);
  const mod = { exports: {} };
  const fn = vm.runInNewContext(
    `(function(exports, module, wx) { ${readFileSync(filename, 'utf8')}\n })`,
    { console, wx: wxMock },
    { filename },
  );
  fn(mod.exports, mod, wxMock);
  return mod.exports;
}

function createRoomHarness({ apiOverrides = {}, windowInfo } = {}) {
  const updates = [];
  const bar = {};
  let page;
  const app = {
    globalData: { activeRoomSlug: 'r-kb', activeRoomTab: 'wall' },
    setActiveRoom(slug, tab = 'wall') {
      this.globalData.activeRoomSlug = slug;
      this.globalData.activeRoomTab = tab;
    },
  };
  const api = {
    roomDetail: async slug => ({
      room: { slug, title: '键盘测试', tags: ['春'], mode: 'gentle', is_creator: true },
      moments: [
        { id: 'a', tag: '春', author_name: '甲', thumb_url: 'ta' },
        { id: 'b', tag: '春', author_name: '乙', thumb_url: 'tb' },
        { id: 'c', tag: '春', author_name: '丙', thumb_url: 'tc' },
      ],
    }),
    momentDetail: async (_slug, id) => ({ moment: { id, thumb_url: `t-${id}`, image_url: `i-${id}` }, comments: [] }),
    peekMomentDetail: () => null,
    wechatLogin: async () => ({ account: { display_name: '我' } }),
    forgetRoom() {},
    ...apiOverrides,
  };
  const info = windowInfo || {
    windowWidth: 390,
    windowHeight: 844,
    screenHeight: 844,
    safeArea: { bottom: 810 },
  };
  const wx = {
    getWindowInfo: () => info,
    getSystemInfoSync: () => info,
    showToast() {},
    showModal() {},
    showLoading() {},
    hideLoading() {},
    switchTab() {},
  };
  const icons = { pick: () => ({}), modalDangerColor: () => '#000000' };
  const roomEntry = { parseRoomEntry: () => null };
  vm.runInNewContext(readMp('pages/room/index.js'), {
    wx,
    getApp: () => app,
    Page: def => { page = def; },
    setTimeout,
    clearTimeout,
    require: path => path.endsWith('/api') ? api
      : path.endsWith('/icons') ? icons
      : path.endsWith('/room-entry') ? roomEntry
      : { vibrateLight() {} },
  });
  page.setData = patch => { updates.push(patch); Object.assign(page.data, patch); };
  page.getTabBar = () => ({ setData: patch => Object.assign(bar, patch) });
  return { page, app, api, wx, updates, bar };
}

test('soft keyboard converts px to rpx with safe-area deduction, caps offset, and resets on blur/hide/close', async () => {
  const { page, updates } = createRoomHarness();
  await page.loadRoom();
  page.setData({ uploadCount: 2 });

  // 0 / 负数 / 小于安全区高度 → 0；正常键盘按 rpxRatio 换算并扣除底部安全区
  assert.equal(page.computeKeyboardOffset(0), 0);
  assert.equal(page.computeKeyboardOffset(-40), 0);
  assert.equal(page.computeKeyboardOffset(20), 0);
  // ratio = 390 / 750 = 0.52；safeBottom = 844 - 810 = 34；usable = 300 - 34 = 266
  assert.equal(page.computeKeyboardOffset(300), Math.round(266 / 0.52));
  // 超大键盘高度做上限保护
  assert.equal(page.computeKeyboardOffset(5000), 600);

  page.onKeyboardHeightChange({ detail: { height: 300 } });
  assert.equal(page.data.keyboardOffset, Math.round(266 / 0.52));
  assert.ok(updates.at(-1).keyboardOffset > 0);

  // 失焦归零
  page.onKeyboardBlur();
  assert.equal(page.data.keyboardOffset, 0);

  // 上传抽屉键盘抬起后取消上传归零
  page.onKeyboardHeightChange({ detail: { height: 280 } });
  assert.ok(page.data.keyboardOffset > 0);
  page.cancelUpload();
  assert.equal(page.data.keyboardOffset, 0);
  assert.equal(page.data.uploadCount, 0);

  // 详情评论输入键盘抬起后，onHide 归零
  await page.openDetail({ currentTarget: { dataset: { id: 'a' } } });
  page.onKeyboardHeightChange({ detail: { height: 300 } });
  assert.ok(page.data.keyboardOffset > 0);
  page.onHide();
  assert.equal(page.data.keyboardOffset, 0);

  // 详情评论输入键盘抬起后，关闭详情抽屉归零
  page.onKeyboardHeightChange({ detail: { height: 300 } });
  assert.ok(page.data.keyboardOffset > 0);
  page.closeDetail();
  assert.equal(page.data.keyboardOffset, 0);
  page.onUnload();

  const markup = readMp('pages/room/index.wxml');
  assert.equal((markup.match(/adjust-position="\{\{false\}\}"/g) || []).length, 3, 'upload input/textarea and comment input must disable auto adjust-position');
  assert.equal((markup.match(/bindkeyboardheightchange="onKeyboardHeightChange"/g) || []).length, 3);
  assert.equal((markup.match(/bindblur="onKeyboardBlur"/g) || []).length, 3);
  assert.match(markup, /class="detail-sheet upload-sheet[^"]*"[^>]*keyboardOffset/);
  assert.match(markup, /class="cmt-input-bar[^"]*"[^>]*keyboardOffset/);

  const wxss = readMp('pages/room/index.wxss');
  assert.match(wxss, /\.cmt-input-bar\s*\{[^}]*transition:\s*transform[^;]*cubic-bezier\(0\.22, 1, 0\.36, 1\)/);
  assert.match(wxss, /@media \(prefers-reduced-motion: reduce\)\s*\{[^}]*\.cmt-input-bar[^}]*transition:\s*none !important/);
});

function withEnv(env, fn) {
  return async () => {
    const keys = ['NODE_ENV', 'ALLOW_DEV_AUTH', 'WECHAT_APPID', 'WECHAT_SECRET', 'WECHAT_ENV_VERSION', 'OPENAI_API_KEY', 'DASHSCOPE_API_KEY'];
    const prev = Object.fromEntries(keys.map(key => [key, process.env[key]]));
    const origFetch = globalThis.fetch;
    try {
      for (const key of keys) delete process.env[key];
      for (const [key, value] of Object.entries(env)) process.env[key] = value;
      await fn();
    } finally {
      globalThis.fetch = origFetch;
      for (const key of keys) {
        if (prev[key] === undefined) delete process.env[key];
        else process.env[key] = prev[key];
      }
    }
  };
}

test('WECHAT_ENV_VERSION accepts release/trial/develop, falls back to release, and isolates qrcode cache per env', withEnv({}, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'imoments-env-version-'));
  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 9, 8, 7, 6]);
  const codeBodies = [];
  const origFetch = globalThis.fetch;
  try {
    process.env.WECHAT_APPID = 'wx_appid_env';
    process.env.WECHAT_SECRET = 'wx_secret_env';
    globalThis.fetch = async (url, options = {}) => {
      const target = String(url);
      if (target.includes('/sns/jscode2session')) return Response.json({ openid: 'o-env-openid' });
      if (target.includes('/cgi-bin/token')) return Response.json({ access_token: 'token-env', expires_in: 7200 });
      if (target.includes('/wxa/getwxacodeunlimit')) {
        codeBodies.push(JSON.parse(options.body));
        return new Response(pngBytes, { status: 200, headers: { 'content-type': 'image/png' } });
      }
      throw new Error('unexpected fetch ' + target);
    };
    const db = createMemoryDb();
    const storage = createDiskStorage({ dataDir: dir, signingSecret: 'secret-12345678901234' });
    const handle = application({ db, storage, BackendError: TestBackendError });

    const healthFor = async value => {
      if (value === undefined) delete process.env.WECHAT_ENV_VERSION;
      else process.env.WECHAT_ENV_VERSION = value;
      const res = await callApi(handle, '/api/health');
      assert.equal(res.status, 200);
      return res.data.wxacode_env;
    };
    assert.equal(await healthFor(undefined), 'release');
    assert.equal(await healthFor(''), 'release');
    assert.equal(await healthFor('staging'), 'release');
    assert.equal(await healthFor('release'), 'release');
    assert.equal(await healthFor('trial'), 'trial');
    assert.equal(await healthFor('develop'), 'develop');
    delete process.env.WECHAT_ENV_VERSION;

    const auth = await callApi(handle, '/api/auth/wechat', {
      method: 'POST', body: { code: 'dev-env', dev_id: 'dev-env-user', display_name: '环境主理人' },
    });
    const headers = { 'x-account-token': auth.data.token };
    const created = await callApi(handle, '/api/rooms', {
      method: 'POST',
      headers: { ...headers, 'idempotency-key': crypto.randomUUID() },
      body: { title: '环境隔离', tagline: '测试体验版', visibility: 'public', mode: 'gentle', tags: ['春', '夏', '秋'] },
    });
    assert.equal(created.status, 201);
    const slug = created.data.room.slug;

    // 默认 release：请求体 env_version=release 并写入缓存
    const first = await callApi(handle, `/api/rooms/${slug}/qrcode`, { headers });
    assert.equal(first.status, 200);
    assert.equal(first.data.cached, false);
    assert.equal(codeBodies.length, 1);
    assert.equal(codeBodies[0].env_version, 'release');
    const second = await callApi(handle, `/api/rooms/${slug}/qrcode`, { headers });
    assert.equal(second.data.cached, true);
    assert.equal(codeBodies.length, 1);

    // 切到 trial 必须绕过 release 缓存并发出 trial 请求
    process.env.WECHAT_ENV_VERSION = 'trial';
    const trial = await callApi(handle, `/api/rooms/${slug}/qrcode`, { headers });
    assert.equal(trial.status, 200);
    assert.equal(trial.data.cached, false);
    assert.equal(codeBodies.length, 2);
    assert.equal(codeBodies[1].env_version, 'trial');
    const trialCached = await callApi(handle, `/api/rooms/${slug}/qrcode`, { headers });
    assert.equal(trialCached.data.cached, true);
    assert.equal(codeBodies.length, 2);

    // develop 独立缓存
    process.env.WECHAT_ENV_VERSION = 'develop';
    const develop = await callApi(handle, `/api/rooms/${slug}/qrcode`, { headers });
    assert.equal(develop.data.cached, false);
    assert.equal(codeBodies.length, 3);
    assert.equal(codeBodies[2].env_version, 'develop');

    // 非法值回退 release：命中最早那份 release 缓存，不新增请求
    process.env.WECHAT_ENV_VERSION = 'staging';
    const fallback = await callApi(handle, `/api/rooms/${slug}/qrcode`, { headers });
    assert.equal(fallback.data.cached, true);
    assert.equal(codeBodies.length, 3);

    const envExample = readFileSync(join(ROOT_DIR, '.env.example'), 'utf8');
    assert.match(envExample, /^WECHAT_ENV_VERSION=release$/m);
  } finally {
    globalThis.fetch = origFetch;
    await rm(dir, { recursive: true, force: true });
  }
}));

test('/api/health keeps legacy fields and exposes redacted readiness flags only', withEnv({}, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'imoments-health-'));
  try {
    const handle = application({
      db: createMemoryDb(),
      storage: createDiskStorage({ dataDir: dir, signingSecret: 'secret-12345678901234' }),
      BackendError: TestBackendError,
    });
    const bare = await callApi(handle, '/api/health');
    assert.equal(bare.status, 200);
    assert.equal(bare.data.ok, true);
    assert.equal(bare.data.service, 'imoments');
    assert.equal(bare.data.version, 4);
    assert.equal(bare.data.wxacode_env, 'release');
    assert.equal(bare.data.wechat_ready, false);
    assert.equal(bare.data.ai_ready, false);

    const secretAppId = 'wx_appid_secret_value_123';
    const secretWechat = 'wechat_secret_value_abcdef';
    const secretAi = 'sk-ai-secret-value-xyz';
    process.env.WECHAT_APPID = secretAppId;
    process.env.WECHAT_SECRET = secretWechat;
    process.env.OPENAI_API_KEY = secretAi;
    process.env.WECHAT_ENV_VERSION = 'trial';

    const res = await callApi(handle, '/api/health');
    assert.equal(res.status, 200);
    assert.equal(res.data.ok, true);
    assert.equal(res.data.service, 'imoments');
    assert.equal(res.data.version, 4);
    assert.equal(res.data.wxacode_env, 'trial');
    assert.equal(res.data.wechat_ready, true);
    assert.equal(res.data.ai_ready, true);
    const serialized = JSON.stringify(res.data);
    assert.equal(serialized.includes(secretAppId), false, 'health must not leak WECHAT_APPID');
    assert.equal(serialized.includes(secretWechat), false, 'health must not leak WECHAT_SECRET');
    assert.equal(serialized.includes(secretAi), false, 'health must not leak OPENAI_API_KEY');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}));

function createMineHarness(healthResult) {
  const storage = new Map();
  let impl = async () => healthResult;
  const app = { globalData: { account: null, stats: { rooms: 0, moments: 0 } } };
  const wx = {
    getStorageSync: key => storage.get(key),
    setStorageSync: (key, value) => storage.set(key, value),
    removeStorageSync: key => storage.delete(key),
    showToast() {},
  };
  const config = loadSimpleCjs('utils/config.js', wx);
  const api = {
    peekMe: () => null,
    me: async () => ({ account: null, stats: { rooms: 0, moments: 0 } }),
    health: () => impl(),
  };
  let definition;
  const filename = join(MP_DIR, 'pages/mine/index.js');
  vm.runInNewContext(readFileSync(filename, 'utf8'), {
    console,
    Page: def => { definition = def; },
    require: spec => spec.includes('utils/api') ? api : spec.includes('utils/config') ? config : {},
    getApp: () => app,
    wx,
  }, { filename });
  const page = { ...definition, data: plain(definition.data) };
  page.setData = patch => Object.assign(page.data, patch);
  return { page, setHealth: fn => { impl = fn; } };
}

test('mine health check renders compact readiness tags and resets them on error/clear', async () => {
  const { page, setHealth } = createMineHarness({
    ok: true, service: 'imoments', version: 4,
    wxacode_env: 'trial', wechat_ready: true, ai_ready: false,
  });
  await page.testConnection();
  assert.equal(page.data.healthStatus, 'success');
  assert.match(page.data.healthMessage, /HTTP 连接正常 · \d+ ms · v4/);
  assert.deepEqual(plain(page.data.healthReady), {
    wechat: true, ai: false, wxacodeEnv: 'trial', wxacodeLabel: '体验版',
    storageMode: 'disk', storageLabel: '本地磁盘', contentCheck: false,
  });

  // 非法/缺失环境值回退为正式版，缺省布尔按未就绪处理
  setHealth(async () => ({ ok: true, service: 'imoments', version: 4, wxacode_env: 'staging' }));
  await page.testConnection();
  assert.deepEqual(plain(page.data.healthReady), {
    wechat: false, ai: false, wxacodeEnv: 'release', wxacodeLabel: '正式版',
    storageMode: 'disk', storageLabel: '本地磁盘', contentCheck: false,
  });

  setHealth(async () => { throw Object.assign(new Error('offline'), { code: 'network_error' }); });
  await page.testConnection();
  assert.equal(page.data.healthStatus, 'error');
  assert.equal(page.data.healthReady, null);

  await page.testConnection();
  page.clearHealthState();
  assert.equal(page.data.healthReady, null);

  const wxml = readMp('pages/mine/index.wxml');
  assert.match(wxml, /healthStatus === 'success' && healthReady/);
  assert.match(wxml, /healthReady\.wechat/);
  assert.match(wxml, /healthReady\.ai/);
  assert.match(wxml, /healthReady\.wxacodeLabel/);
  assert.match(wxml, /healthReady\.storageLabel/);
  assert.match(wxml, /healthReady\.contentCheck/);
  const wxss = readMp('pages/mine/index.wxss');
  assert.match(wxss, /\.health-tags\s*\{[^}]*flex-wrap:\s*wrap/);
  assert.match(wxss, /\.health-tag\.on\s*\{[^}]*var\(--gold-deep\)/);
});

test('presentDetail silently prefetches the next photo once, skips cached, swallows errors and ignores stale results', async () => {
  const calls = [];
  const cache = new Map();
  let failFor = null;
  const { page, app, api } = createRoomHarness({
    apiOverrides: {
      peekMomentDetail: (slug, id) => cache.get(`${slug}:${id}`) || null,
      momentDetail: (slug, id) => {
        const key = `${slug}:${id}`;
        calls.push(key);
        if (failFor === id) return Promise.reject(new Error('boom'));
        const result = { moment: { id, thumb_url: `t-${id}`, image_url: `i-${id}` }, comments: [] };
        cache.set(key, result);
        return Promise.resolve(result);
      },
    },
  });
  await page.loadRoom();

  // 打开 a：当前详情 + 静默预取下一张 b（只发一次）
  await page.openDetail({ currentTarget: { dataset: { id: 'a' } } });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(calls, ['r-kb:a', 'r-kb:b']);
  assert.equal(page.data.detailMoment.id, 'a');

  // 再次触发预取：b 已命中缓存，不发重复请求
  page.prefetchNextDetail({ immediate: true });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(calls.filter(key => key === 'r-kb:b').length, 1);

  // 预取失败静默吞错，不污染当前详情状态
  failFor = 'b';
  cache.delete('r-kb:b');
  page.prefetchNextDetail({ immediate: true });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(page.data.detailMoment.id, 'a');
  assert.equal(page.data.detailComments.length, 0);
  assert.equal(page.data.detailFullReady, false);

  // 关闭抽屉后，迟到的预取结果不影响页面状态
  failFor = null;
  cache.delete('r-kb:b');
  const slow = Promise.withResolvers();
  const originalDetail = api.momentDetail;
  let slowKey = '';
  api.momentDetail = (slug, id) => {
    const key = `${slug}:${id}`;
    calls.push(key);
    if (id === 'b') { slowKey = key; return slow.promise; }
    return originalDetail(slug, id);
  };
  await page.openDetail({ currentTarget: { dataset: { id: 'a' } } });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(slowKey, 'r-kb:b');
  page.closeDetail();
  slow.resolve({ moment: { id: 'b', thumb_url: 'tb', image_url: 'ib' }, comments: [{ id: 'late', body: '迟到' }] });
  await new Promise(resolve => setTimeout(resolve, 170));
  assert.equal(page.data.detailMoment, null);
  assert.equal(page.data.detailComments.length, 0);

  // 切换房间后，预取任务不再触碰新房间状态
  api.momentDetail = originalDetail;
  cache.clear();
  calls.length = 0;
  api.roomDetail = async slug => ({
    room: { slug, title: slug, tags: ['春'], mode: 'gentle', is_creator: true },
    moments: [{ id: 'a', tag: '春', author_name: '甲', thumb_url: 'ta' }, { id: 'b', tag: '春', author_name: '乙', thumb_url: 'tb' }],
  });
  await page.loadRoom();
  await page.openDetail({ currentTarget: { dataset: { id: 'a' } } });
  await new Promise(resolve => setTimeout(resolve, 0));
  app.setActiveRoom('r-other');
  await page.onShow();
  assert.equal(page.data.room.slug, 'r-other');
  assert.equal(page.data.detailMoment, null);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(page.data.room.slug, 'r-other');
  page.onUnload();
});

test('expired pending uploads are swept on upload with storage cleanup without touching fresh pending or ready photos', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'imoments-pending-sweep-'));
  try {
    const db = createMemoryDb();
    const storage = createDiskStorage({ dataDir: dir, signingSecret: 'secret-12345678901234' });
    const deletedPaths = [];
    const origDeleteObjects = storage.deleteObjects.bind(storage);
    storage.deleteObjects = async paths => {
      deletedPaths.push(...paths.filter(Boolean));
      return origDeleteObjects(paths);
    };
    const handle = application({ db, storage, BackendError: TestBackendError });
    const auth = await callApi(handle, '/api/auth/wechat', { method: 'POST', body: { code: 'owner-sweep', dev_id: 'owner-sweep' } });
    const token = auth.data.token;
    const headers = { 'x-account-token': token };
    const created = await callApi(handle, '/api/rooms', {
      method: 'POST',
      headers: { ...headers, 'idempotency-key': crypto.randomUUID() },
      body: { title: '回收测试', tagline: '过期 pending', visibility: 'public', mode: 'gentle', tags: ['春', '夏', '秋'] },
    });
    const room = created.data.room;
    const ownerId = `u:${auth.data.account.id}`;

    const writeObject = async rel => {
      const full = join(dir, rel);
      await mkdir(dirname(full), { recursive: true });
      await writeFile(full, 'x');
      return rel;
    };
    const oldIso = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
    const insertMoment = async ({ status, createdAt, prefix }) => {
      const objectPath = await writeObject(`moments/${prefix}/full`);
      const thumbPath = await writeObject(`moments/${prefix}/thumb`);
      const originalPath = await writeObject(`moments/${prefix}/orig`);
      const row = await db.from('moments').insert({
        room_id: room.id, author_id: ownerId, author_name: '主人', status, tag: '春',
        object_path: objectPath, thumb_path: thumbPath, original_path: originalPath,
        created_at: createdAt,
      }).select('id');
      return { id: row.data[0].id, objectPath, thumbPath, originalPath };
    };

    const stale = await insertMoment({ status: 'pending', createdAt: oldIso, prefix: 'stale' });
    const fresh = await insertMoment({ status: 'pending', createdAt: new Date().toISOString(), prefix: 'fresh' });
    const ready = await insertMoment({ status: 'ready', createdAt: oldIso, prefix: 'ready' });

    const upload = await callApi(handle, `/api/rooms/${room.slug}/uploads`, {
      method: 'POST',
      headers,
      body: { tag: '春', content_type: 'image/jpeg', size: 4, thumb_size: 3, width: 800, height: 600 },
    });
    assert.equal(upload.status, 201);
    const newPendingId = upload.data.id;

    const rows = await db.from('moments').select('id,status').eq('room_id', room.id).limit(20);
    const statusOf = id => rows.data.find(row => row.id === id)?.status;
    assert.equal(statusOf(stale.id), 'deleted');
    assert.equal(statusOf(fresh.id), 'pending');
    assert.equal(statusOf(ready.id), 'ready');
    assert.equal(statusOf(newPendingId), 'pending');

    // 过期 pending 的三个对象都被回收；新上传与 ready 图完好
    for (const rel of [stale.objectPath, stale.thumbPath, stale.originalPath]) {
      await assert.rejects(() => stat(join(dir, rel)), { code: 'ENOENT' });
    }
    for (const rel of [fresh.objectPath, fresh.thumbPath, fresh.originalPath, ready.objectPath, ready.thumbPath, ready.originalPath]) {
      assert.ok((await stat(join(dir, rel))).isFile(), `${rel} must be kept`);
    }
    assert.ok(deletedPaths.includes(stale.objectPath));
    assert.equal(deletedPaths.includes(fresh.objectPath), false);
    assert.equal(deletedPaths.includes(ready.objectPath), false);

    // 节流冷却：默认 10 分钟内第二次上传不会再次清理
    const staleTwo = await insertMoment({ status: 'pending', createdAt: oldIso, prefix: 'stale2' });
    const uploadAgain = await callApi(handle, `/api/rooms/${room.slug}/uploads`, {
      method: 'POST',
      headers,
      body: { tag: '夏', content_type: 'image/jpeg', size: 4, thumb_size: 3, width: 800, height: 600 },
    });
    assert.equal(uploadAgain.status, 201);
    const afterThrottle = await db.from('moments').select('id,status').eq('id', staleTwo.id).limit(1);
    assert.equal(afterThrottle.data[0].status, 'pending', 'cooldown must skip a second sweep within 10 minutes');

    // 可配置阈值与冷却：自定义 pendingTtlMs/冷却 0 的实例立即回收，但刚创建的 pending 仍安全
    const fastHandle = application({
      db, storage, BackendError: TestBackendError,
      pendingTtlMs: 60_000,
      pendingSweepIntervalMs: 0,
    });
    const twoMinutesAgo = new Date(Date.now() - 2 * 60 * 1000).toISOString();
    const staleThree = await insertMoment({ status: 'pending', createdAt: twoMinutesAgo, prefix: 'stale3' });
    const justNow = await insertMoment({ status: 'pending', createdAt: new Date().toISOString(), prefix: 'justnow' });
    const fastUpload = await callApi(fastHandle, `/api/rooms/${room.slug}/uploads`, {
      method: 'POST',
      headers,
      body: { tag: '秋', content_type: 'image/jpeg', size: 4, thumb_size: 3, width: 800, height: 600 },
    });
    assert.equal(fastUpload.status, 201);
    const finalRows = await db.from('moments').select('id,status').eq('room_id', room.id).limit(20);
    const finalStatus = id => finalRows.data.find(row => row.id === id)?.status;
    assert.equal(finalStatus(staleTwo.id), 'deleted');
    assert.equal(finalStatus(staleThree.id), 'deleted');
    assert.equal(finalStatus(justNow.id), 'pending');
    assert.equal(finalStatus(fresh.id), 'pending');
    assert.equal(finalStatus(ready.id), 'ready');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { mkdtemp, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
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
    const type = res.headers.get('content-type') || '';
    return { status: res.status, data: type.includes('json') ? await res.json() : await res.text() };
  } catch (err) {
    if (err instanceof TestBackendError) return { status: err.status, data: { error: err.code } };
    throw err;
  }
}

function readMp(rel) {
  return readFileSync(new URL(`../../miniprogram/${rel}`, import.meta.url), 'utf8');
}

const plain = value => JSON.parse(JSON.stringify(value));

function loadCjsModule(rel, wx, extraGlobals = {}) {
  const code = readMp(rel);
  const mod = { exports: {} };
  const fn = vm.runInNewContext(
    `(function(module, exports, wx){ ${code}\n })`,
    { module: mod, exports: mod.exports, wx, encodeURIComponent, decodeURIComponent, ...extraGlobals }
  );
  fn(mod, mod.exports, wx);
  return mod.exports;
}

async function withApp(fn, { env = {}, fetchImpl } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'imoments-invite-'));
  const prevEnv = {};
  const keys = ['NODE_ENV', 'WECHAT_APPID', 'WECHAT_SECRET'];
  for (const key of keys) prevEnv[key] = process.env[key];
  const origFetch = globalThis.fetch;
  try {
    delete process.env.NODE_ENV;
    delete process.env.WECHAT_APPID;
    delete process.env.WECHAT_SECRET;
    for (const [key, value] of Object.entries(env)) process.env[key] = value;
    if (fetchImpl) globalThis.fetch = fetchImpl;
    const db = createMemoryDb();
    const storage = createDiskStorage({ dataDir: dir, signingSecret: 'secret-12345678901234' });
    const handle = application({ db, storage, BackendError: TestBackendError });
    return await fn({ handle, db, storage });
  } finally {
    globalThis.fetch = origFetch;
    for (const key of keys) {
      if (prevEnv[key] === undefined) delete process.env[key];
      else process.env[key] = prevEnv[key];
    }
    await rm(dir, { recursive: true, force: true });
  }
}

async function loginAndCreateRoom(handle, { visibility = 'public', mode = 'ballot' } = {}) {
  const auth = await callApi(handle, '/api/auth/wechat', {
    method: 'POST', body: { code: 'dev-invite', dev_id: 'dev-invite-user', display_name: '主理人' },
  });
  const token = auth.data.token;
  const headers = { 'x-account-token': token };
  const created = await callApi(handle, '/api/rooms', {
    method: 'POST',
    headers: { ...headers, 'idempotency-key': crypto.randomUUID() },
    body: { title: '初夏草坪婚礼', tagline: '把阳光收进相册', visibility, mode, tags: ['仪式现场', '亲友合照', '餐桌花絮'], creator_name: '主理人' },
  });
  assert.equal(created.status, 201);
  return { token, headers, room: created.data.room };
}

test('GET /api/rooms/:slug/qrcode returns explicit fallback JSON without WeChat keys and enforces room access', async () => {
  await withApp(async ({ handle }) => {
    const { room } = await loginAndCreateRoom(handle);
    const res = await callApi(handle, `/api/rooms/${room.slug}/qrcode`);
    assert.equal(res.status, 200);
    assert.equal(res.data.mode, 'fallback');
    assert.equal(res.data.available, false);
    assert.equal(res.data.reason, 'wechat_not_configured');
    assert.equal(res.data.scene, room.slug);
    assert.equal(res.data.page, 'pages/room/index');
    assert.equal(res.data.code, null);
    assert.equal(res.data.slug, room.slug);

    // 私密房：无口令 403；带口令可拿到带 code 的 scene
    const priv = await loginAndCreateRoom(handle, { visibility: 'private' });
    assert.match(priv.room.code, /^\d{4}$/);
    const locked = await callApi(handle, `/api/rooms/${priv.room.slug}/qrcode`);
    assert.equal(locked.status, 403);
    assert.equal(locked.data.error, 'room_locked');
    const unlocked = await callApi(handle, `/api/rooms/${priv.room.slug}/qrcode`, { headers: { 'x-room-code': priv.room.code } });
    assert.equal(unlocked.status, 200);
    assert.equal(unlocked.data.code, priv.room.code);
    assert.equal(unlocked.data.scene, `${priv.room.slug}_${priv.room.code}`);

    assert.equal((await callApi(handle, `/api/rooms/${room.slug}/qrcode`, { method: 'POST', body: {} })).status, 405);
    assert.equal((await callApi(handle, '/api/rooms/r-missing-xx/qrcode')).status, 404);
  });
});

test('GET /api/rooms/:slug/qrcode calls getwxacodeunlimit, caches PNG, and degrades cleanly on WeChat errors', async () => {
  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
  let tokenCalls = 0;
  const codeBodies = [];
  await withApp(async ({ handle }) => {
    const { room } = await loginAndCreateRoom(handle, { visibility: 'private' });
    const headers = { 'x-room-code': room.code };
    const first = await callApi(handle, `/api/rooms/${room.slug}/qrcode`, { headers });
    assert.equal(first.status, 200);
    assert.equal(first.data.mode, 'wxacode');
    assert.equal(first.data.available, true);
    assert.equal(first.data.cached, false);
    assert.equal(first.data.scene, `${room.slug}_${room.code}`);
    assert.equal(first.data.page, 'pages/room/index');
    assert.equal(first.data.image, `data:image/png;base64,${Buffer.from(pngBytes).toString('base64')}`);

    const second = await callApi(handle, `/api/rooms/${room.slug}/qrcode`, { headers });
    assert.equal(second.status, 200);
    assert.equal(second.data.cached, true);
    assert.equal(second.data.image, first.data.image);
    assert.equal(tokenCalls, 1, 'access_token should be cached across qrcode requests');
    assert.equal(codeBodies.length, 1, 'second request must hit the PNG cache');
    assert.deepEqual(codeBodies[0], {
      scene: `${room.slug}_${room.code}`,
      page: 'pages/room/index',
      width: 430,
      check_path: false,
      env_version: 'release',
    });
  }, {
    env: { WECHAT_APPID: 'wx_appid_test', WECHAT_SECRET: 'wx_secret_test' },
    fetchImpl: async (url, options = {}) => {
      const target = String(url);
      if (target.includes('/sns/jscode2session')) return Response.json({ openid: 'o-invite-openid' });
      if (target.includes('/cgi-bin/token')) {
        tokenCalls++;
        assert.ok(target.includes('appid=wx_appid_test') && target.includes('secret=wx_secret_test'));
        return Response.json({ access_token: 'token-1', expires_in: 7200 });
      }
      if (target.includes('/wxa/getwxacodeunlimit')) {
        assert.ok(target.includes('access_token=token-1'));
        codeBodies.push(JSON.parse(options.body));
        return new Response(pngBytes, { status: 200, headers: { 'content-type': 'image/png' } });
      }
      throw new Error('unexpected fetch ' + target);
    },
  });
});

test('qrcode refreshes stale access_token once on errcode 40001 and surfaces 502 on hard failure', async () => {
  let tokenCalls = 0;
  let codeCalls = 0;
  await withApp(async ({ handle }) => {
    const { room } = await loginAndCreateRoom(handle);
    const res = await callApi(handle, `/api/rooms/${room.slug}/qrcode`);
    assert.equal(res.status, 200);
    assert.equal(res.data.available, true);
    assert.equal(tokenCalls, 2, '40001 should clear token cache and retry once');
    assert.equal(codeCalls, 2);
  }, {
    env: { WECHAT_APPID: 'wx_appid_test', WECHAT_SECRET: 'wx_secret_test' },
    fetchImpl: async (url) => {
      const target = String(url);
      if (target.includes('/sns/jscode2session')) return Response.json({ openid: 'o-invite-openid' });
      if (target.includes('/cgi-bin/token')) {
        tokenCalls++;
        return Response.json({ access_token: `token-${tokenCalls}`, expires_in: 7200 });
      }
      codeCalls++;
      if (codeCalls === 1) return Response.json({ errcode: 40001, errmsg: 'invalid credential' });
      return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-type': 'image/png' } });
    },
  });

  await withApp(async ({ handle }) => {
    const { room } = await loginAndCreateRoom(handle);
    const res = await callApi(handle, `/api/rooms/${room.slug}/qrcode`);
    assert.equal(res.status, 502);
    assert.equal(res.data.error, 'qrcode_unavailable');
  }, {
    env: { WECHAT_APPID: 'wx_appid_test', WECHAT_SECRET: 'wx_secret_test' },
    fetchImpl: async (url) => {
      const target = String(url);
      if (target.includes('/sns/jscode2session')) return Response.json({ openid: 'o-invite-openid' });
      if (target.includes('/cgi-bin/token')) return Response.json({ access_token: 'token-x', expires_in: 7200 });
      return Response.json({ errcode: 45009, errmsg: 'reach max api daily quota limit' });
    },
  });
});

test('room entry parser accepts scene/query variants and rejects malformed input', () => {
  const { parseRoomScene, parseRoomEntry } = loadCjsModule('utils/room-entry.js', {});
  assert.deepEqual(plain(parseRoomScene('r-abc1234567')), { slug: 'r-abc1234567', code: '' });
  assert.deepEqual(plain(parseRoomScene(encodeURIComponent('r-abc1234567_1234'))), { slug: 'r-abc1234567', code: '1234' });
  assert.deepEqual(plain(parseRoomScene('r-abc1234567_sg-abc234')), { slug: 'r-abc1234567', code: 'SG-ABC234' });
  assert.equal(parseRoomScene(''), null);
  assert.equal(parseRoomScene('Bad Slug!'), null);
  assert.equal(parseRoomScene('r-abc1234567_12'), null, 'partial code suffix is rejected');
  assert.equal(parseRoomScene('%E0%A4%A'), null);

  assert.deepEqual(plain(parseRoomEntry({ scene: 'r-abc1234567_1234' })), { slug: 'r-abc1234567', code: '1234' });
  assert.deepEqual(plain(parseRoomEntry({ scene: 'Bad Scene!', slug: 'r-share12345', code: '8888' })), { slug: 'r-share12345', code: '8888' });
  assert.equal(parseRoomEntry({ scene: 'Bad Scene!' }), null);
  assert.equal(parseRoomEntry(null), null);
});

function createPageHarness({ theme = 'light', apiOverrides = {}, roomOverrides = {}, saveFail = null } = {}) {
  const log = [], toasts = [], modals = [], saved = [], drawCalls = [], textCalls = [];
  const bar = {};
  const storage = {};
  const ctx = new Proxy({}, {
    get(target, prop) {
      if (prop === 'measureText') return text => ({ width: String(text).length * 22 });
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient') return () => ({ addColorStop() {} });
      if (prop in target) return target[prop];
      return (...args) => {
        drawCalls.push(String(prop));
        if (prop === 'fillText') textCalls.push({ text: args[0], x: args[1], y: args[2], align: target.textAlign || 'left', font: target.font || '' });
      };
    },
    set(target, prop, value) { target[prop] = value; return true; },
  });
  const canvasNode = {
    width: 0,
    height: 0,
    getContext: () => ctx,
    createImage: () => {
      const img = { onload: null, onerror: null };
      Object.defineProperty(img, 'src', {
        get() { return img._src; },
        set(v) { img._src = v; setTimeout(() => { if (typeof img.onload === 'function') img.onload(); }, 0); },
      });
      return img;
    },
  };
  const app = {
    globalData: { activeRoomSlug: 'r-abc1234567', activeRoomTab: 'wall' },
    setActiveRoom(slug, tab = 'wall') {
      this.globalData.activeRoomSlug = slug;
      this.globalData.activeRoomTab = tab;
      log.push(`active:${slug}:${tab}`);
    },
  };
  const api = {
    saveRoomCode(slug, code) { log.push(`code:${slug}:${code}`); },
    roomDetail: async slug => ({
      room: {
        slug, title: '初夏草坪婚礼', tagline: '把阳光、笑声和眼泪都收进相册', tags: ['仪式现场', '亲友合照'],
        mode: 'ballot', is_creator: true, code: '1234', moment_count: 1, created_at: '2026-12-15T00:00:00Z', ...roomOverrides,
      },
      moments: [{ id: 'm1', tag: '仪式现场', author_name: '林小满', likes: 0, voted: false, votes: 0 }],
      me: { remaining: 5, used: 0 },
      stats: { moments: 1, participants: 1, likes: 0, votes: 0 },
    }),
    wechatLogin: async () => ({ account: { display_name: '林小满' } }),
    roomQrcode: async () => ({ mode: 'fallback', available: false, reason: 'wechat_not_configured', scene: 'r-abc1234567_1234', page: 'pages/room/index' }),
    forgetRoom() {},
    ...apiOverrides,
  };
  const wx = {
    env: { USER_DATA_PATH: '/tmp/ut' },
    getWindowInfo: () => ({ windowWidth: 402, windowHeight: 776 }),
    getSystemInfoSync: () => ({ windowWidth: 402, windowHeight: 776, theme }),
    getAppBaseInfo: () => ({ theme }),
    getStorageSync: key => storage[key],
    setStorageSync: (key, value) => { storage[key] = value; },
    removeStorageSync: key => { delete storage[key]; },
    showToast: opts => toasts.push(opts),
    showModal: opts => { modals.push(opts); if (typeof opts.success === 'function') opts.success({ confirm: true }); },
    showLoading() {}, hideLoading() {},
    switchTab: opts => log.push(`switchTab:${opts.url}`),
    setClipboardData: opts => log.push(`clipboard:${opts.data}`),
    createSelectorQuery: () => ({
      in() { return this; },
      select() { return this; },
      fields() { return this; },
      exec(cb) { cb([{ node: canvasNode }]); },
    }),
    canvasToTempFilePath: opts => { log.push('canvasToTempFilePath'); opts.success({ tempFilePath: '/tmp/ut/poster.png' }); },
    getFileSystemManager: () => ({
      writeFile: opts => { log.push(`writeFile:${opts.filePath}`); opts.success(); },
    }),
    saveImageToPhotosAlbum: opts => {
      if (saveFail) opts.fail(saveFail);
      else { saved.push(opts.filePath); opts.success(); }
    },
    openSetting: () => log.push('openSetting'),
  };
  const icons = loadCjsModule('utils/icons.js', wx);
  const entry = loadCjsModule('utils/room-entry.js', wx);
  const poster = loadCjsModule('utils/poster.js', wx);
  const code = readMp('pages/room/index.js');
  let page;
  vm.runInNewContext(code, {
    wx, getApp: () => app, Page: def => { page = def; }, setTimeout, clearTimeout,
    require: path => path.endsWith('/api') ? api
      : path.endsWith('/icons') ? icons
      : path.endsWith('/room-entry') ? entry
      : path.endsWith('/poster') ? poster
      : { vibrateLight() { log.push('vibrate'); } },
  });
  page.data = { ...page.data };
  page.setData = patch => { Object.assign(page.data, patch); };
  page.getTabBar = () => ({ setData: patch => Object.assign(bar, patch) });
  return { page, app, api, wx, log, toasts, modals, saved, bar, drawCalls, textCalls, canvasNode, icons };
}

test('room onLoad decodes scene into active room + saved code and keeps slug/query compatibility', async () => {
  const h = createPageHarness();
  h.page.onLoad({ scene: encodeURIComponent('r-abc1234567_1234') });
  assert.ok(h.log.includes('code:r-abc1234567:1234'));
  assert.ok(h.log.includes('active:r-abc1234567:wall'));
  assert.equal(h.app.globalData.activeRoomSlug, 'r-abc1234567');

  const h2 = createPageHarness();
  h2.page.onLoad({ scene: 'r-abc1234567' });
  assert.ok(h2.log.includes('active:r-abc1234567:wall'));
  assert.ok(!h2.log.some(x => x.startsWith('code:')));

  const h3 = createPageHarness();
  h3.page.onLoad({ slug: 'r-share12345', code: '8888', tab: 'rank' });
  assert.ok(h3.log.includes('code:r-share12345:8888'));
  assert.ok(h3.log.includes('active:r-share12345:rank'));

  const h4 = createPageHarness();
  h4.page.onLoad({ scene: 'Bad Scene!' });
  assert.deepEqual(h4.log, []);
  const h5 = createPageHarness();
  h5.page.onLoad({ scene: 'r-abc1234567_12' });
  assert.deepEqual(h5.log, []);
});

test('invite sheet opens with liquid glass options, hides tabbar, blocks other overlays, and restores on close', async () => {
  const h = createPageHarness();
  await h.page.loadRoom();
  h.log.length = 0;
  h.page.openInvite();
  assert.equal(h.page.data.inviteOpen, true);
  assert.equal(h.bar.visible, false);
  await h.page.openDetail({ currentTarget: { dataset: { id: 'm1' } } });
  assert.equal(h.page.data.detailMoment, null, 'detail sheet must not open under invite sheet');
  assert.equal(h.page.syncTabBar(), false);
  h.page.closeInvite();
  assert.equal(h.page.data.inviteOpen, false);
  assert.equal(h.bar.visible, true);
  h.page.onUnload();
});

test('poster renders fallback placeholder via 2D canvas and restores tabbar only after closing invite sheet', async () => {
  const h = createPageHarness();
  await h.page.loadRoom();
  h.page.openInvite();
  await h.page.openPoster();
  assert.equal(h.page.data.posterOpen, true);
  assert.equal(h.page.data.posterLoading, false);
  assert.equal(h.page.data.posterPath, '/tmp/ut/poster.png');
  assert.equal(h.page.data.inviteOpen, true);
  assert.equal(h.bar.visible, false);
  assert.equal(h.canvasNode.width, 750);
  assert.equal(h.canvasNode.height, 1200);
  assert.ok(h.drawCalls.includes('fillRect'));
  assert.ok(h.drawCalls.includes('fillText'));
  assert.ok(h.drawCalls.includes('quadraticCurveTo'), 'poster uses rounded glass cards');
  h.page.closePoster();
  assert.equal(h.page.data.posterOpen, false);
  assert.equal(h.bar.visible, false, 'closing poster returns to invite sheet with tabbar still hidden');
  h.page.closeInvite();
  assert.equal(h.bar.visible, true);
  h.page.onUnload();

  // Long SG-XXXXXX code uses compact font and right-aligned helper copy without overlap
  const longCode = createPageHarness({ roomOverrides: { code: 'SG-A1B2C3' } });
  await longCode.page.loadRoom();
  longCode.page.openInvite();
  await longCode.page.openPoster();
  const codeDraw = longCode.textCalls.find(t => t.text === 'SG-A1B2C3');
  const helperDraw = longCode.textCalls.find(t => t.text === '扫码或输入口令');
  assert.ok(codeDraw && codeDraw.font.includes('46px'));
  assert.ok(helperDraw && helperDraw.align === 'right' && helperDraw.x > 600);
});

test('poster uses backend wxacode PNG when available and saves to album with privacy/permission fallbacks', async () => {
  const h = createPageHarness({
    apiOverrides: {
      roomQrcode: async () => ({ mode: 'wxacode', available: true, image: 'data:image/png;base64,AAAA', scene: 'r-abc1234567_1234' }),
    },
  });
  await h.page.loadRoom();
  h.page.openInvite();
  await h.page.openPoster();
  assert.ok(h.log.includes('writeFile:/tmp/ut/invite-qr-r-abc1234567.png'));
  assert.ok(h.drawCalls.includes('drawImage'), 'wxacode PNG is drawn on the poster');
  assert.equal(h.page.data.posterOpen, true);

  h.page.savePoster();
  assert.deepEqual(h.saved, ['/tmp/ut/poster.png']);
  assert.equal(h.toasts.at(-1).title, '海报已存入相册');

  const privacy = createPageHarness({ saveFail: { errMsg: 'saveImageToPhotosAlbum:fail privacy permission is not authorized' } });
  await privacy.page.loadRoom();
  privacy.page.openInvite();
  await privacy.page.openPoster();
  privacy.page.savePoster();
  assert.match(privacy.toasts.at(-1).title, /隐私/);
  assert.equal(privacy.modals.length, 0);

  const denied = createPageHarness({ saveFail: { errMsg: 'saveImageToPhotosAlbum:fail auth deny' } });
  await denied.page.loadRoom();
  denied.page.openInvite();
  await denied.page.openPoster();
  denied.page.savePoster();
  assert.match(denied.modals.at(-1).title, /相册权限/);
  assert.ok(denied.log.includes('openSetting'));

  const silent = createPageHarness();
  silent.page.savePoster();
  assert.equal(silent.toasts.length, 0, 'no poster path should not trigger a save attempt');
});

test('app.onShow warm-start scene syncs active room and saves code from query', () => {
  const log = [];
  const storage = {};
  const appDef = {};
  const wx = {
    getStorageSync: key => storage[key],
    setStorageSync: (key, value) => { storage[key] = value; },
    removeStorageSync: key => { delete storage[key]; },
  };
  const entry = loadCjsModule('utils/room-entry.js', wx);
  const api = { saveRoomCode: (slug, code) => log.push(`code:${slug}:${code}`) };
  const config = { getCloudConfig: () => ({ useCloud: false }) };
  const appFn = vm.runInNewContext(
    `(function(module, exports, wx, require){ ${readMp('app.js')}\n })`,
    { module: { exports: {} }, exports: {}, wx, App: def => { Object.assign(appDef, def); }, console, setTimeout, clearTimeout }
  );
  appFn({ exports: {} }, {}, wx, path => path.endsWith('/api') ? api : path.endsWith('/config') ? config : entry);
  appDef.globalData = { ...appDef.globalData };
  appDef.onShow({ query: { scene: encodeURIComponent('r-abc1234567_1234') } });
  assert.deepEqual(log, ['code:r-abc1234567:1234']);
  assert.equal(appDef.globalData.activeRoomSlug, 'r-abc1234567');
  assert.equal(storage.im_active_slug, 'r-abc1234567');

  log.length = 0;
  appDef.onShow({ query: { scene: '1001' } });
  assert.deepEqual(log, [], 'numeric launch scenes must not be treated as room codes');
});

test('poster palettes are theme-aware and keep AA contrast for title/body/gold text', () => {
  const icons = loadCjsModule('utils/icons.js', { getAppBaseInfo: () => ({ theme: 'light' }) });
  const light = icons.posterPalette('light');
  const dark = icons.posterPalette('dark');
  assert.notEqual(light.bgStart, dark.bgStart);
  assert.notEqual(light.card, dark.card);
  for (const key of ['bgStart', 'bgEnd', 'card', 'ink', 'inkSoft', 'gold', 'qrBg', 'qrInk', 'qrSoft', 'clear']) {
    assert.ok(light[key] && dark[key], `missing poster palette key ${key}`);
  }
  const hex = h => h.replace('#', '').match(/../g).map(x => parseInt(x, 16));
  const lum = h => {
    const [r, g, b] = hex(h).map(v => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a, b) => { const la = lum(a), lb = lum(b); return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05); };
  for (const [name, p] of [['light', light], ['dark', dark]]) {
    assert.ok(ratio(p.ink, p.card) >= 7, `${name} poster title contrast`);
    assert.ok(ratio(p.inkSoft, p.card) >= 4.5, `${name} poster body contrast`);
    assert.ok(ratio(p.gold, p.card) >= 4.5, `${name} poster gold contrast`);
    assert.ok(ratio(p.qrInk, p.qrBg) >= 7, `${name} poster QR ink contrast`);
    assert.ok(ratio(p.qrSoft, p.qrBg) >= 4.5, `${name} poster QR caption contrast`);
    assert.ok(ratio(p.onTag, p.tagBg) >= 7, `${name} poster tag contrast`);
  }
  const pageJs = readMp('pages/room/index.js');
  assert.equal(/(?:#[0-9a-fA-F]{3,8}\b|rgba?\([^)]+\))/.test(pageJs), false, 'room page JS must stay free of literal colors');
});

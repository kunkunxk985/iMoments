import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MP_DIR = resolve(__dirname, '../../miniprogram');

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

function loadSimpleCjs(relativePath, wxMock) {
  const filename = resolve(MP_DIR, relativePath);
  const mod = { exports: {} };
  const fn = vm.runInNewContext(
    `(function(exports, module, wx) { ${readFileSync(filename, 'utf8')}\n })`,
    { console, wx: wxMock },
    { filename },
  );
  fn(mod.exports, mod, wxMock);
  return mod.exports;
}

function loadRoomEntry() {
  return loadSimpleCjs('utils/room-entry.js');
}

function createApp() {
  return {
    globalData: {
      activeRoomSlug: '',
      activeTab: '',
      account: { display_name: '测试用户' },
      stats: { rooms: 0, moments: 0 },
    },
    setActiveRoom(slug, tab) {
      this.globalData.activeRoomSlug = slug;
      this.globalData.activeTab = tab;
    },
  };
}

function loadPage(name, { api, config, roomEntry, app, wx, vibrateLight = () => {} }) {
  let definition;
  const filename = resolve(MP_DIR, `pages/${name}/index.js`);
  const requireMock = spec => {
    if (spec.includes('utils/api')) return api;
    if (spec.includes('utils/config')) return config;
    if (spec.includes('utils/room-entry')) return roomEntry;
    if (spec.includes('utils/icons')) return {};
    if (spec.includes('utils/haptics')) return { vibrateLight };
    throw new Error(`Unexpected require: ${spec}`);
  };
  vm.runInNewContext(readFileSync(filename, 'utf8'), {
    console,
    Page: def => { definition = def; },
    require: requireMock,
    getApp: () => app,
    wx,
  }, { filename });
  const page = { ...definition, data: plain(definition.data) };
  page.setData = function setData(patch) { Object.assign(this.data, patch); };
  return page;
}

function dataEvent(dataset) {
  return { currentTarget: { dataset } };
}

function inputEvent(value) {
  return { detail: { value } };
}

test('room-entry parses scan path/result, scene/query, slug and traditional codes', () => {
  const { parseScanEntry } = loadRoomEntry();
  const cases = [
    [{ result: 'r-abc1234567' }, { type: 'room', slug: 'r-abc1234567', code: '' }],
    [{ path: 'pages/room/index?scene=r-abc1234567_6742' }, { type: 'room', slug: 'r-abc1234567', code: '6742' }],
    [{ result: `https://example.com/join?scene=${encodeURIComponent('r-abc1234567_sg-abc234')}` }, { type: 'room', slug: 'r-abc1234567', code: 'SG-ABC234' }],
    [{ result: 'https://example.com/join?slug=r-share12345&code=8888' }, { type: 'room', slug: 'r-share12345', code: '8888' }],
    [{ result: '6742' }, { type: 'code', code: '6742' }],
    [{ result: 'sg-abc234' }, { type: 'code', code: 'SG-ABC234' }],
    [{ result: 'https://example.com/join?code=SG-ABC234' }, { type: 'code', code: 'SG-ABC234' }],
    [{ path: 'pages/room/index', result: 'r-fallback123' }, { type: 'room', slug: 'r-fallback123', code: '' }],
  ];
  for (const [input, expected] of cases) assert.deepEqual(plain(parseScanEntry(input)), expected);
  assert.equal(parseScanEntry({ result: 'not a room or code' }), null);
  assert.equal(parseScanEntry({ result: 'https://example.com/?scene=Bad%20Scene' }), null);
});

function createHomeHarness() {
  const calls = { saved: [], unlocked: [], switched: [], toasts: [], scanOptions: null };
  const app = createApp();
  const api = {
    saveRoomCode: (slug, code) => calls.saved.push({ slug, code }),
    unlockRoom: async code => {
      calls.unlocked.push(code);
      return { room: { slug: 'r-unlocked123', code } };
    },
  };
  const wx = {
    showToast: options => calls.toasts.push(options),
    switchTab: options => calls.switched.push(options.url),
    scanCode: options => { calls.scanOptions = options; },
  };
  const page = loadPage('home', { api, roomEntry: loadRoomEntry(), app, wx });
  return { page, app, calls };
}

test('home scan opens public/private room slugs directly and saves embedded codes', async () => {
  const { page, app, calls } = createHomeHarness();
  assert.equal(await page.handleScanResult({ path: '/pages/room/index?scene=r-abc1234567_6742' }), true);
  assert.deepEqual(calls.saved, [{ slug: 'r-abc1234567', code: '6742' }]);
  assert.equal(app.globalData.activeRoomSlug, 'r-abc1234567');
  assert.equal(app.globalData.activeTab, 'wall');
  assert.deepEqual(calls.switched, ['/pages/room/index']);
  assert.equal(calls.unlocked.length, 0);

  page.handleScanJoin();
  assert.equal(calls.scanOptions.onlyFromCamera, false);
  await calls.scanOptions.success({ result: 'r-public12345' });
  assert.equal(app.globalData.activeRoomSlug, 'r-public12345');
  assert.equal(calls.saved.length, 1, 'public slug has no code to save');
  assert.equal(calls.unlocked.length, 0, 'slug entry never calls unlockRoom');
});

test('home scan keeps pure/query codes on unlockRoom flow and rejects unknown content', async () => {
  const { page, app, calls } = createHomeHarness();
  await page.handleScanResult({ result: 'sg-abc234' });
  await page.handleScanResult({ result: 'https://example.com/join?code=6742' });
  assert.deepEqual(calls.unlocked, ['SG-ABC234', '6742']);
  assert.equal(app.globalData.activeRoomSlug, 'r-unlocked123');
  assert.equal(calls.switched.length, 2);
  assert.equal(page.data.joinCode, '');

  assert.equal(await page.handleScanResult({ result: 'unrelated QR content' }), false);
  assert.equal(calls.toasts.at(-1).title, '未识别到活动或口令');
});

function createMineHarness() {
  const storage = new Map();
  const toasts = [];
  const healthCalls = [];
  let healthImpl = async () => ({ ok: true, service: 'imoments', version: 4 });
  const wx = {
    getStorageSync: key => storage.get(key),
    setStorageSync: (key, value) => storage.set(key, value),
    removeStorageSync: key => storage.delete(key),
    showToast: options => toasts.push(options),
  };
  const config = loadSimpleCjs('utils/config.js', wx);
  const app = createApp();
  app.globalData.account = null;
  const api = {
    peekMe: () => null,
    me: async () => ({ account: null, stats: { rooms: 0, moments: 0 } }),
    health: () => {
      healthCalls.push(config.getCloudConfig());
      return healthImpl();
    },
  };
  const page = loadPage('mine', { api, config, app, wx });
  page.onShow();
  return {
    page,
    config,
    storage,
    toasts,
    healthCalls,
    setHealth(impl) { healthImpl = impl; },
  };
}

test('mine switches and persists HTTP/cloud config, then clears every override on reset', () => {
  const { page, config, storage } = createMineHarness();
  page.setTransport(dataEvent({ mode: 'cloud' }));
  assert.equal(config.isUseCloud(), true);
  page.onCloudEnvInput(inputEvent(' prod-env-2 '));
  page.onCloudServiceInput(inputEvent(' gallery-service '));
  page.saveCloudConfig();
  assert.deepEqual(plain(config.getCloudConfig()), { useCloud: true, env: 'prod-env-2', service: 'gallery-service' });

  page.setTransport(dataEvent({ mode: 'http' }));
  page.onApiInput(inputEvent('https://api.example.com/'));
  page.saveApiBase();
  assert.equal(config.getApiBase(), 'https://api.example.com');
  assert.equal(config.isUseCloud(), false);

  page.resetDevConfig();
  for (const key of ['im_api_base', 'im_use_cloud', 'im_cloud_env', 'im_cloud_service']) {
    assert.equal(storage.has(key), false, `${key} override should be removed`);
  }
  assert.equal(page.data.apiBase, config.DEFAULT_API_BASE);
  assert.equal(page.data.useCloud, config.DEFAULT_USE_CLOUD);
  assert.equal(page.data.cloudService, config.DEFAULT_CLOUD_SERVICE);
  assert.equal(page.data.healthMessage, '');
});

test('mine health check reports latency/status and transport-specific failures', async () => {
  const { page, healthCalls, setHealth } = createMineHarness();
  await page.testConnection();
  assert.equal(healthCalls.length, 1);
  assert.equal(page.data.healthStatus, 'success');
  assert.match(page.data.healthMessage, /HTTP 连接正常 · \d+ ms · v4/);
  assert.equal(page.data.healthChecking, false);

  page.setTransport(dataEvent({ mode: 'cloud' }));
  page.onCloudEnvInput(inputEvent('prod-env'));
  page.onCloudServiceInput(inputEvent('imoments'));
  setHealth(async () => { throw Object.assign(new Error('cloud offline'), { code: 'cloud_network_error' }); });
  await page.testConnection();
  assert.equal(healthCalls.at(-1).env, 'prod-env');
  assert.equal(page.data.healthStatus, 'error');
  assert.match(page.data.healthMessage, /云托管连接失败/);
  assert.match(page.data.healthMessage, /环境 ID/);

  page.setTransport(dataEvent({ mode: 'http' }));
  setHealth(async () => { throw Object.assign(new Error('request:fail timeout'), { code: 'network_error' }); });
  await page.testConnection();
  assert.equal(page.data.healthMessage, '连接超时，请检查服务状态与网络');
});

function createCreateHarness() {
  const calls = { ai: [], created: [], switched: [], toasts: [], vibrations: 0 };
  let aiImpl = async () => { throw Object.assign(new Error('missing'), { code: 'ai_not_configured', status: 503 }); };
  let createImpl = async payload => ({ room: { slug: 'r-created123', code: '6742', ...payload } });
  const app = createApp();
  const api = {
    wechatLogin: async () => ({ account: { display_name: '测试用户' } }),
    aiVibe: (prompt, options) => {
      calls.ai.push({ prompt, options });
      return aiImpl(prompt, options);
    },
    createRoom: payload => {
      calls.created.push(payload);
      return createImpl(payload);
    },
  };
  const wx = {
    showToast: options => calls.toasts.push(options),
    switchTab: options => calls.switched.push(options.url),
  };
  const page = loadPage('create', {
    api,
    app,
    wx,
    vibrateLight: () => { calls.vibrations += 1; },
  });
  return {
    page,
    app,
    calls,
    setAi(impl) { aiImpl = impl; },
    setCreate(impl) { createImpl = impl; },
  };
}

test('create validates title/tag count and creates then jumps to the room', async () => {
  const { page, app, calls } = createCreateHarness();
  await page.handleSubmit();
  assert.equal(calls.toasts.at(-1).title, '请填写活动标题');

  page.setData({ title: '测试活动', tagsText: '风景 朋友' });
  await page.handleSubmit();
  assert.equal(calls.toasts.at(-1).title, '照片分栏请填写 3–4 个');

  page.setData({ tagsText: '一 二 三 四 五' });
  await page.handleSubmit();
  assert.equal(calls.toasts.at(-1).title, '照片分栏请填写 3–4 个');
  assert.equal(calls.created.length, 0);

  page.setData({
    title: '周末露营',
    tagline: '',
    visibility: 'private',
    mode: 'gentle',
    tagsText: '山野风景 伙伴合照 围炉夜话',
  });
  await page.handleSubmit();
  assert.equal(calls.created.length, 1);
  assert.equal(calls.created[0].title, '周末露营');
  assert.ok(calls.created[0].tagline.length > 0, 'empty tagline uses the default');
  assert.deepEqual(plain(calls.created[0].tags), ['山野风景', '伙伴合照', '围炉夜话']);
  assert.equal(app.globalData.activeRoomSlug, 'r-created123');
  assert.equal(app.globalData.activeTab, 'wall');
  assert.deepEqual(calls.switched, ['/pages/room/index']);
  assert.equal(calls.vibrations, 1);
  assert.equal(page.data.submitting, false);
});

test('create maps server and transport errors to distinct actionable messages', async () => {
  const { page, calls, setCreate } = createCreateHarness();
  page.setData({ title: '错误分级', tagsText: '一 二 三' });
  const cases = [
    [Object.assign(new Error('limit'), { code: 'room_limit_reached', status: 409 }), '创建活动已达 30 个上限'],
    [Object.assign(new Error('invalid'), { code: 'invalid_input', status: 400 }), '活动信息未通过校验'],
    [Object.assign(new Error('offline'), { code: 'network_error' }), '无法连接后端服务'],
    [Object.assign(new Error('busy'), { code: 'request_failed', status: 503 }), '后端服务暂时不可用'],
  ];
  for (const [error, expected] of cases) {
    setCreate(async () => { throw error; });
    await page.handleSubmit();
    assert.match(calls.toasts.at(-1).title, new RegExp(expected));
  }
  assert.equal(calls.switched.length, 0);
});

test('create AI missing key falls back to prompt-matched local templates and surprise', async () => {
  const { page, calls } = createCreateHarness();
  page.setData({ aiPrompt: '草坪婚礼抓拍' });
  await page.runAi(false);
  assert.equal(page.data.title, '草坪婚礼·光影见证');
  assert.equal(page.data.visibility, 'private');
  assert.equal(page.data.mode, 'ballot');
  assert.match(page.data.aiNotice, /未配置 AI 密钥/);
  assert.equal(page.data.aiUsingFallback, true);

  page.handleLocalTemplate(dataEvent({ key: 'camping' }));
  assert.equal(page.data.title, '山野露营·晚风收藏');
  assert.equal(calls.ai.length, 1, 'local template buttons do not call AI');

  page.setData({ aiPrompt: '' });
  await page.runAi(true);
  assert.ok(page.data.title.length > 0);
  assert.match(page.data.aiNotice, /未配置 AI 密钥/);
  assert.equal(calls.ai.at(-1).options.surprise, true);
});

test('create AI distinguishes rate limit, timeout and unreachable service, and accepts success', async () => {
  const { page, setAi } = createCreateHarness();
  page.setData({ aiPrompt: '生日派对' });
  setAi(async () => { throw Object.assign(new Error('busy'), { code: 'rate_limited', status: 429 }); });
  await page.runAi(false);
  assert.match(page.data.aiNotice, /限流/);
  assert.equal(page.data.title, '生日派对·愿望闪光');

  setAi(async () => { throw Object.assign(new Error('request:fail timeout'), { code: 'network_error' }); });
  await page.runAi(false);
  assert.match(page.data.aiNotice, /超时/);

  setAi(async () => { throw Object.assign(new Error('offline'), { code: 'ai_unavailable', status: 503 }); });
  await page.runAi(false);
  assert.match(page.data.aiNotice, /服务暂不可达/);
  assert.doesNotMatch(page.data.aiNotice, /密钥/);

  setAi(async () => ({
    vibe: {
      title: 'AI 定制活动',
      tagline: '由云端生成的活动导语',
      visibility: 'public',
      mode: 'gentle',
      tags: ['现场', '人物', '花絮'],
    },
  }));
  await page.runAi(false);
  assert.equal(page.data.title, 'AI 定制活动');
  assert.equal(page.data.visibility, 'public');
  assert.equal(page.data.aiUsingFallback, false);
  assert.equal(page.data.aiNotice, '');
});

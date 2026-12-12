import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MP_UTILS_DIR = resolve(__dirname, '../../miniprogram/utils');

function loadMiniprogramApi(wxMock) {
  const cache = new Map();
  const loadCjs = (filePath) => {
    const abs = resolve(filePath);
    if (cache.has(abs)) return cache.get(abs).exports;
    const mod = { exports: {} };
    cache.set(abs, mod);
    const code = readFileSync(abs, 'utf8');
    const localRequire = (spec) => loadCjs(resolve(dirname(abs), spec.endsWith('.js') ? spec : `${spec}.js`));
    const fn = vm.runInNewContext(
      `(function(exports, require, module, wx) { ${code}\n })`,
      { console, setTimeout, clearTimeout, URLSearchParams, encodeURIComponent, Math, Date, Number, String, Boolean, Array, Object, Error, Promise },
      { filename: abs }
    );
    fn(mod.exports, localRequire, mod, wxMock);
    return mod.exports;
  };
  const config = loadCjs(resolve(MP_UTILS_DIR, 'config.js'));
  const api = loadCjs(resolve(MP_UTILS_DIR, 'api.js'));
  return { config, api };
}

function createWxMock({ useCloud = false, compressFails = false } = {}) {
  const storage = new Map([
    ['im_use_cloud', useCloud],
    ['im_cloud_env', 'prod-env'],
    ['im_cloud_service', 'imoments'],
    ['im_visitor_key', '11111111-1111-4111-8111-111111111111'],
  ]);
  const calls = { requests: [], uploads: [], compress: [], cloud: [] };

  const wxMock = {
    getStorageSync: k => storage.get(k),
    setStorageSync: (k, v) => storage.set(k, v),
    removeStorageSync: k => storage.delete(k),
    compressImage({ src, quality, compressedWidth, success, fail }) {
      calls.compress.push({ src, quality, compressedWidth });
      if (compressFails) {
        fail?.(new Error('compress failed'));
        return;
      }
      const suffix = compressedWidth ? `thumb-${compressedWidth}` : `full-${quality}`;
      success?.({ tempFilePath: `${src}.${suffix}.jpg` });
    },
    getFileSystemManager() {
      return {
        getFileInfo({ filePath, success }) {
          if (filePath.includes('thumb-')) success?.({ size: 80000 });
          else if (filePath.includes('full-')) success?.({ size: 420000 });
          else success?.({ size: 5000000 });
        },
      };
    },
    request({ url, method, data, header, success }) {
      calls.requests.push({ url, method, data, header });
      if (url.endsWith('/uploads')) {
        success?.({
          statusCode: 201,
          data: {
            id: 'm1',
            full: { signedUrl: '/storage/v1/object/upload/sign/moments/m1/full?token=a' },
            thumb: { signedUrl: '/storage/v1/object/upload/sign/moments/m1/thumb?token=b' },
            original: { signedUrl: '/storage/v1/object/upload/sign/moments/m1/orig?token=c' },
          },
        });
        return;
      }
      if (url.endsWith('/complete')) {
        success?.({ statusCode: 200, data: { id: 'm1', status: 'ready' } });
        return;
      }
      success?.({ statusCode: 200, data: { ok: true } });
    },
    uploadFile({ url, filePath, success }) {
      calls.uploads.push({ url, filePath });
      success?.({ statusCode: 200, data: '{"ok":true}' });
    },
    cloud: {
      init() {},
      callContainer({ path, method, data, header, success }) {
        calls.cloud.push({ path, method, data, header });
        success?.({ statusCode: 200, data: { account: { id: 'a1' } } });
      },
    },
  };
  return { wxMock, calls };
}

test('miniprogram api removes login/register and uploads distinct compressed full/thumb + original', async () => {
  const { wxMock, calls } = createWxMock();
  const { api } = loadMiniprogramApi(wxMock);

  assert.equal(api.login, undefined);
  assert.equal(api.register, undefined);

  const done = await api.uploadPhoto({
    slug: 'r-test',
    filePath: '/tmp/original.jpg',
    size: 5000000,
    width: 4000,
    height: 3000,
    tag: '人像',
  });
  assert.equal(done.status, 'ready');
  assert.equal(calls.compress.length, 2);
  assert.deepEqual(calls.uploads.map(u => u.filePath), [
    '/tmp/original.jpg.full-80.jpg',
    '/tmp/original.jpg.thumb-720.jpg',
    '/tmp/original.jpg',
  ]);
  const ticketReq = calls.requests.find(r => r.url.endsWith('/uploads'));
  assert.equal(ticketReq.data.size, 420000);
  assert.equal(ticketReq.data.thumb_size, 80000);
  assert.equal(ticketReq.data.original_size, 5000000);
});

test('miniprogram api falls back safely on compressImage failure and maps PATCH->POST in cloud mode', async () => {
  const { wxMock, calls } = createWxMock({ useCloud: true, compressFails: true });
  const { api } = loadMiniprogramApi(wxMock);

  await api.updateProfile({ display_name: '林画' });
  assert.equal(calls.cloud.length, 1);
  assert.equal(calls.cloud[0].method, 'POST');
  assert.equal(calls.cloud[0].header['X-WX-SERVICE'], 'imoments');

  const resolved = await api.compressImageVariant('/tmp/raw.jpg', { quality: 80 });
  assert.equal(resolved, '/tmp/raw.jpg');
});

test('app.js setActiveRoom clears im_active_slug on empty slug and ICONS.modalDangerColor tracks theme', () => {
  const storage = new Map([['im_active_slug', 'r-old'], ['im_saved_count', 3]]);
  let capturedApp = null;
  const wxMock = {
    getStorageSync: k => storage.get(k),
    setStorageSync: (k, v) => storage.set(k, v),
    removeStorageSync: k => storage.delete(k),
    getSystemInfoSync: () => ({ theme: 'dark' }),
    request: ({ success }) => success?.({ statusCode: 200, data: { account: null } }),
  };
  const { api } = loadMiniprogramApi(wxMock);
  assert.ok(api);

  const cache = new Map();
  const loadCjs = (filePath) => {
    const abs = resolve(filePath);
    if (cache.has(abs)) return cache.get(abs).exports;
    const mod = { exports: {} };
    cache.set(abs, mod);
    const code = readFileSync(abs, 'utf8');
    const localRequire = (spec) => loadCjs(resolve(dirname(abs), spec.endsWith('.js') ? spec : `${spec}.js`));
    const fn = vm.runInNewContext(
      `(function(exports, require, module, wx, App) { ${code}\n })`,
      { console, setTimeout, clearTimeout, URLSearchParams, encodeURIComponent, Math, Date, Number, String, Boolean, Array, Object, Error, Promise },
      { filename: abs }
    );
    fn(mod.exports, localRequire, mod, wxMock, def => { capturedApp = def; });
    return mod.exports;
  };
  const icons = loadCjs(resolve(MP_UTILS_DIR, 'icons.js'));
  assert.equal(icons.modalDangerColor(), '#f27c85');

  loadCjs(resolve(MP_UTILS_DIR, '../app.js'));
  capturedApp.setActiveRoom('r-new', 'rank');
  assert.equal(storage.get('im_active_slug'), 'r-new');
  capturedApp.setActiveRoom('', 'wall');
  assert.equal(capturedApp.globalData.activeRoomSlug, '');
  assert.equal(storage.has('im_active_slug'), false);
});

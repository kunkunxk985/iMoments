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

function createWxMock({ useCloud = false, compressFails = false, fileSize } = {}) {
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
          if (typeof fileSize === 'function') {
            success?.({ size: fileSize(filePath) });
            return;
          }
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

test('uploadPhoto keeps shrinking the thumb until it is under 1MB', async () => {
  const { wxMock, calls } = createWxMock({
    fileSize: filePath => (filePath.includes('thumb-720') ? 1500000 : filePath.includes('thumb-540') ? 900000 : filePath.includes('full-') ? 420000 : 5000000),
  });
  const { api } = loadMiniprogramApi(wxMock);
  await api.uploadPhoto({ slug: 'r-test', filePath: '/tmp/original.jpg', size: 5000000, width: 4000, height: 3000, tag: '人像' });
  assert.deepEqual(calls.compress.map(call => call.compressedWidth), [undefined, 720, 540]);
  const ticketReq = calls.requests.find(req => req.url.endsWith('/uploads'));
  assert.equal(ticketReq.data.thumb_size, 900000);
  assert.equal(calls.uploads[1].filePath, '/tmp/original.jpg.thumb-540.jpg');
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

test('api.health probes /api/health through the active HTTP/cloud transport', async () => {
  const http = createWxMock();
  const { api: httpApi } = loadMiniprogramApi(http.wxMock);
  const httpResult = await httpApi.health();
  assert.equal(httpResult.ok, true);
  assert.equal(http.calls.requests[0].url, 'http://localhost:8000/api/health');
  assert.equal(http.calls.requests[0].method, 'GET');

  const cloud = createWxMock({ useCloud: true });
  const { api: cloudApi } = loadMiniprogramApi(cloud.wxMock);
  await cloudApi.health();
  assert.equal(cloud.calls.cloud[0].path, '/api/health');
  assert.equal(cloud.calls.cloud[0].method, 'GET');
  assert.equal(cloud.calls.cloud[0].header['X-WX-SERVICE'], 'imoments');
});

test('deleteRoom keeps codes on denial and forgets only the deleted album on success', async () => {
  const { wxMock } = createWxMock();
  const { api } = loadMiniprogramApi(wxMock);
  api.saveRoomCode('keep', '1234');
  api.saveRoomCode('mine', '5678');
  let statusCode = 403;
  wxMock.request = ({ url, method, header, success }) => {
    assert.ok(url.endsWith('/api/rooms/mine/delete'));
    assert.equal(method, 'POST');
    assert.equal(header['x-room-code'], '5678');
    success({ statusCode, data: statusCode === 200 ? { deleted: true } : { error: 'forbidden' } });
  };
  await assert.rejects(api.deleteRoom('mine'), { status: 403 });
  assert.equal(api.getRoomCode('mine'), '5678');
  statusCode = 200;
  await api.deleteRoom('mine');
  assert.equal(api.getRoomCode('mine'), '');
  assert.deepEqual([...api.getUnlockedCodes()], ['1234']);
  assert.equal(api.getRoomCode('keep'), '1234');
});

test('uploadPhoto rejects oversize originals and unsupported formats before requesting a ticket', async () => {
  const { wxMock, calls } = createWxMock();
  const { api } = loadMiniprogramApi(wxMock);
  const file = { slug: 'mine', filePath: 'a.jpg', tag: '人像', size: 32 * 1024 * 1024 + 1 };
  await assert.rejects(api.uploadPhoto(file), { code: 'file_too_large' });
  await assert.rejects(api.uploadPhoto({ ...file, size: 1000, imageType: 'heic' }), { code: 'unsupported_image' });
  assert.equal(calls.requests.length, 0);
});

test('PNG originals preserve type, byte count, place and story independently of compressed JPEGs', async () => {
  const { wxMock, calls } = createWxMock();
  const { api } = loadMiniprogramApi(wxMock);
  await api.uploadPhoto({ slug: 'mine', filePath: 'temp', size: 5000000, imageType: 'PNG', place: '海边', story: '落日' });
  const { data } = calls.requests[0];
  assert.equal(data.original_type, 'image/png');
  assert.equal(data.original_size, 5000000);
  assert.equal(data.content_type, 'image/jpeg');
  assert.equal(data.place, '海边');
  assert.equal(data.story, '落日');
  assert.equal(calls.uploads.at(-1).filePath, 'temp');
});

test('home reconciles missing selections, keeps valid deep links and ignores stale lists', async () => {
  let page;
  const app = { globalData: { activeRoomSlug: 'old' }, setActiveRoom(slug) { this.globalData.activeRoomSlug = slug; } };
  const api = { rooms: async () => ({ rooms: [{ slug: 'next' }] }),
    roomDetail: async () => { throw Object.assign(new Error(), { status: 404 }); }, forgetRoom() {} };
  vm.runInNewContext(readFileSync(resolve(MP_UTILS_DIR, '../pages/home/index.js'), 'utf8'), {
    Page: def => { page = def; }, require: () => api, getApp: () => app, wx: { showToast() {} },
  });
  page.setData = patch => Object.assign(page.data, patch);
  await page.loadRooms();
  assert.equal(app.globalData.activeRoomSlug, 'next');
  app.setActiveRoom('shared');
  api.roomDetail = async slug => ({ room: { slug } });
  await page.loadRooms();
  assert.equal(page.data.currentRoom.slug, 'shared');
  const slow = Promise.withResolvers();
  api.rooms = () => slow.promise;
  const old = page.loadRooms();
  api.rooms = async () => ({});
  api.roomDetail = async () => { throw Object.assign(new Error(), { status: 404 }); };
  await page.loadRooms();
  slow.resolve({ rooms: [{ slug: 'wrong' }] });
  await old;
  assert.equal(page.data.currentRoom, null);
  assert.equal(app.globalData.activeRoomSlug, '');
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

test('api SWR cache hydrates immediately via peek* and deduplicates concurrent identical GETs', async () => {
  const { wxMock, calls } = createWxMock();
  wxMock.request = ({ url, method, data, header, success }) => {
    calls.requests.push({ url, method, data, header });
    setTimeout(() => {
      if (url.includes('/api/rooms/r-fast')) {
        success?.({ statusCode: 200, data: { room: { slug: 'r-fast', title: '快取', cover_url: '/a.jpg' }, moments: [] } });
      } else {
        success?.({ statusCode: 200, data: { rooms: [{ slug: 'r-fast', title: '快取' }], unlocked: [] } });
      }
    }, 5);
  };
  const { api } = loadMiniprogramApi(wxMock);
  assert.equal(api.peekRoomDetail('r-fast'), null);

  const [d1, d2] = await Promise.all([api.roomDetail('r-fast'), api.roomDetail('r-fast')]);
  assert.equal(calls.requests.length, 1);
  assert.equal(d1.room.slug, 'r-fast');
  assert.equal(d2.room.slug, 'r-fast');
  assert.equal(api.peekRoomDetail('r-fast').room.title, '快取');

  await api.rooms();
  assert.equal(api.peekRooms().rooms[0].slug, 'r-fast');
});

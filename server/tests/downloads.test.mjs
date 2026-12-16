import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const source = ext => readFileSync(new URL(`../../miniprogram/pages/downloads/index.${ext}`, import.meta.url), 'utf8');
const room = slug => ({ slug, title: slug });
const detail = (slug, ids = [1, 2]) => ({ room: room(slug), moments: ids.map(id => ({ id, image_url: String(id) })) });
const tap = dataset => ({ currentTarget: { dataset } });
const selected = page => Array.from(page.data.moments.filter(m => m.selected), m => m.id);

function setup(activeRoomSlug = '') {
  let page;
  const forgotten = [], notices = [], saved = [];
  const app = {
    globalData: { activeRoomSlug },
    setActiveRoom(slug) { this.globalData.activeRoomSlug = slug; },
    bumpSavedCount(n) { saved.push(n); },
  };
  const api = {
    rooms: async () => ({ unlocked: [room('a')], rooms: [room('a'), room('b')] }),
    roomDetail: async slug => detail(slug),
    forgetRoom: slug => forgotten.push(slug),
  };
  const wx = {
    showToast: o => notices.push(o), showModal: o => notices.push(o),
    showLoading() {}, hideLoading() {},
    downloadFile: o => o.success({ statusCode: 200, tempFilePath: o.url }),
    saveImageToPhotosAlbum: o => o.success(),
  };
  vm.runInNewContext(source('js'), {
    getApp: () => app, wx, require: path => path.endsWith('/api') ? api
      : path.endsWith('/icons') ? { modalDangerColor: () => '#c8454f' }
      : { vibrateLight() {} },
    Page: config => { page = { ...config, setData(data) { Object.assign(this.data, data); } }; },
  });
  return { page, app, api, wx, forgotten, notices, saved };
}

test('shared active room remains reachable alongside deduplicated albums', async () => {
  const { page, app } = setup('shared');
  await page.loadData();
  assert.equal(page.data.room.slug, 'shared');
  assert.deepEqual(Array.from(page.data.rooms, r => r.slug).sort(), ['a', 'b', 'shared']);
  await page.switchRoom(tap({ slug: 'b' }));
  assert.equal(app.globalData.activeRoomSlug, 'b');
  assert.equal(page.data.scrollTarget, `album-${page.data.rooms.findIndex(r => r.slug === 'b')}`);
  await page.loadData();
  assert.ok(page.data.rooms.some(r => r.slug === 'shared'));
  assert.match(source('wxml'), /scroll-x[^>]*scroll-into-view="{{scrollTarget}}"/);
  assert.match(source('wxml'), /id="album-{{index}}"/);
});

test('404 falls through once per slug and clears exhausted albums', async () => {
  const { page, api, app, forgotten } = setup('gone');
  api.roomDetail = async slug => {
    if (slug === 'b') return detail(slug);
    throw { status: 404 };
  };
  await page.loadData();
  assert.deepEqual(forgotten, ['gone', 'a']);
  assert.equal(app.globalData.activeRoomSlug, 'b');
  api.rooms = async () => ({});
  api.roomDetail = async () => { throw { status: 404 }; };
  await page.loadData();
  assert.equal(page.data.room, null);
  assert.equal(page.data.allSelected, false);
  assert.equal(page.data.selectedCount, 0);
  assert.equal(page.data.rooms.length, 0);
  assert.equal(app.globalData.activeRoomSlug, '');
});

test('stale detail and list cannot replace a newer choice or forget it', async () => {
  const { page, api, app, forgotten } = setup('a');
  await page.loadData();
  const slow = Promise.withResolvers();
  api.roomDetail = slug => slug === 'b' ? slow.promise : detail(slug);
  const pending = page.switchRoom(tap({ slug: 'b' }));
  await page.switchRoom(tap({ slug: 'a' }));
  slow.reject({ status: 404 });
  await pending;
  assert.deepEqual(forgotten, []);
  const list = Promise.withResolvers();
  api.rooms = () => list.promise;
  const refresh = page.loadData();
  api.roomDetail = async slug => detail(slug);
  await page.switchRoom(tap({ slug: 'b' }));
  list.resolve({});
  await refresh;
  assert.equal(page.data.room.slug, 'b');
  assert.equal(app.globalData.activeRoomSlug, 'b');
});

test('transient detail failure never forgets or displays another album under that slug', async () => {
  const { page, api, app, forgotten } = setup('a');
  await page.loadData();
  app.setActiveRoom('b');
  api.roomDetail = async () => { throw { status: 500 }; };
  await page.loadData();
  assert.deepEqual(forgotten, []);
  assert.equal(app.globalData.activeRoomSlug, 'b');
  assert.equal(page.data.moments.length, 0);
  assert.ok(page.data.loadError);
});

test('refresh keeps explicit selection by id, new album selects all 200', async () => {
  const { page, api } = setup();
  await page.loadData();
  page.toggleSelect(tap({ id: '1' }));
  api.roomDetail = async slug => detail(slug, [2, 1, 3]);
  await page.loadData();
  assert.deepEqual(selected(page), [2]);
  api.roomDetail = async slug => detail(slug, Array.from({ length: 200 }, (_, i) => i));
  await page.switchRoom(tap({ slug: 'b' }));
  assert.equal(page.data.selectedCount, 200);
});

test('partial save retries only failures, counts real writes and locks selection', async () => {
  const { page, wx, saved, notices } = setup();
  await page.loadData();
  const files = [];
  wx.saveImageToPhotosAlbum = o => {
    files.push(o.filePath);
    if (files.length === 2) o.fail({ errMsg: 'disk full' });
    else o.success();
  };
  const saving = page.handleBatchSave();
  page.toggleSelectAll();
  assert.equal(page.data.selectedCount, 2);
  await saving;
  assert.deepEqual(selected(page), [2]);
  assert.equal(notices.at(-1).icon, 'none');
  await page.handleBatchSave();
  assert.deepEqual(files, ['1', '2', '2']);
  assert.deepEqual(saved, [1, 1]);
  assert.equal(page.data.selectedCount, 0);
});

test('missing URL and HTTP failures never report success', async () => {
  const { page, wx, saved, notices } = setup();
  await page.loadData();
  page.data.moments[0].image_url = '';
  wx.downloadFile = o => o.success({ statusCode: 403 });
  await page.handleBatchSave();
  assert.deepEqual(saved, []);
  assert.equal(notices.at(-1).icon, 'none');
  assert.match(notices.at(-1).title, /失败/);
  assert.deepEqual(selected(page), [1, 2]);
});

for (const [errMsg, prompt] of [['authorize:fail auth denied', /权限/], ['privacy permission is not authorized', /隐私/]]) {
  test(`stop on ${errMsg}, retain unattempted photos`, async () => {
    const { page, wx, api, saved, notices } = setup();
    api.roomDetail = async slug => detail(slug, [1, 2, 3]);
    await page.loadData();
    let writes = 0;
    wx.saveImageToPhotosAlbum = o => ++writes === 2 ? o.fail({ errMsg }) : o.success();
    await page.handleBatchSave();
    assert.equal(writes, 2);
    assert.deepEqual(saved, [1]);
    assert.deepEqual(selected(page), [2, 3]);
    assert.equal(page.data.saving, false);
    assert.match(notices.at(-1).title, prompt);
  });
}

test('404 clears invalid global even when fallback is offline', async () => {
  const { page, api, app } = setup('gone');
  api.roomDetail = async slug => { throw { status: slug === 'gone' ? 404 : 503 }; };
  await page.loadData();
  assert.notEqual(app.globalData.activeRoomSlug, 'gone');
  assert.ok(page.data.loadError);
});

test('403 forgets locked album and falls back to accessible album', async () => {
  const { page, api, app, forgotten } = setup('a');
  api.roomDetail = async slug => {
    if (slug === 'a') throw { status: 403, code: 'room_locked' };
    return detail(slug);
  };
  await page.loadData();
  assert.deepEqual(forgotten, ['a']);
  assert.equal(page.data.room.slug, 'b');
  assert.equal(app.globalData.activeRoomSlug, 'b');
});

test('SWR switchRoom paints cached album immediately without loading flash and prefetches downloads concurrently', async () => {
  const { page, api, wx } = setup('a');
  await page.loadData();
  await page.switchRoom(tap({ slug: 'b' }));
  let resolveSlow;
  api.roomDetail = () => new Promise(r => { resolveSlow = r; });
  const switching = page.switchRoom(tap({ slug: 'a' }));
  // Cached 'a' renders synchronously without flipping loading=true
  assert.equal(page.data.loading, false);
  assert.equal(page.data.room.slug, 'a');
  resolveSlow(detail('a', [10, 11, 12, 13, 14]));
  await switching;
  assert.equal(page.data.moments.length, 5);

  let maxConcurrentDownloads = 0;
  let activeDownloads = 0;
  wx.downloadFile = o => {
    activeDownloads++;
    maxConcurrentDownloads = Math.max(maxConcurrentDownloads, activeDownloads);
    setTimeout(() => {
      activeDownloads--;
      o.success({ statusCode: 200, tempFilePath: o.url });
    }, 10);
  };
  await page.handleBatchSave();
  assert.ok(maxConcurrentDownloads >= 2, `expected concurrent download prefetch, got ${maxConcurrentDownloads}`);
  assert.equal(page.data.selectedCount, 0);
});

test('batch delete appears only for deletable selection, confirms in theme color, then clears cache and refreshes the cover', async () => {
  const { page, api, wx, notices } = setup('a');
  api.roomDetail = async () => ({
    room: { slug: 'a', title: 'a', cover_url: 'cover-old' },
    moments: [
      { id: 1, can_delete: true, image_url: '1' },
      { id: 2, can_delete: false, image_url: '2' },
    ],
  });
  await page.loadData();
  page._albumCache.a = { stale: true };
  if (page.data.allSelected) page.toggleSelectAll();
  page.toggleSelect(tap({ id: 2 }));
  assert.equal(page.data.deletableCount, 0);
  page.toggleSelect(tap({ id: 1 }));
  assert.equal(page.data.deletableCount, 1);
  assert.match(source('wxml'), /showBatchDelete/);
  assert.match(source('wxml'), /handleBatchDelete/);
  let deleted;
  api.deleteMoments = async (slug, ids) => { deleted = { slug, ids }; };
  api.roomDetail = async () => ({
    room: { slug: 'a', title: 'a', cover_url: 'cover-new' },
    moments: [{ id: 2, can_delete: false, image_url: '2' }],
  });
  let modalOpts;
  wx.showModal = opts => { modalOpts = opts; };
  page.handleBatchDelete();
  assert.equal(modalOpts.confirmColor, '#c8454f');
  await modalOpts.success({ confirm: false });
  assert.equal(deleted, undefined);
  page.handleBatchDelete();
  await modalOpts.success({ confirm: true });
  assert.deepEqual(deleted, { slug: 'a', ids: [1] });
  assert.equal(page._albumCache.a.stale, undefined);
  assert.equal(page._albumCache.a.room.cover_url, 'cover-new');
  assert.equal(page.data.room.cover_url, 'cover-new');
  assert.equal(page.data.selectedCount, 0);
  assert.equal(page.data.deletableCount, 0);
  assert.equal(page.data.moments.some(m => m.id === 1), false);
  assert.ok(notices.some(item => item.title === '已删除'));
});

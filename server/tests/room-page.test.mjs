import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const pageFile = ext => readFileSync(new URL(`../../miniprogram/pages/room/index.${ext}`, import.meta.url), 'utf8');
const event = dataset => ({ currentTarget: { dataset } });
const detail = slug => ({ room: { slug, title: slug, tags: ['春'], is_creator: true }, moments: [{ id: 1, tag: '春' }] });

async function setup() {
  const log = [], updates = [], bar = {};
  const app = {
    globalData: { activeRoomSlug: 'a' },
    setActiveRoom(slug, tab = 'wall') { Object.assign(this.globalData, { activeRoomSlug: slug, activeRoomTab: tab }); },
  };
  const api = {
    roomDetail: detail,
    wechatLogin() { log.push('login'); return { account: { display_name: '我' } }; },
    deleteRoom(slug) { log.push('delete:' + slug); },
    forgetRoom(slug) { log.push('forget:' + slug); },
  };
  const wx = {
    showToast({ title }) { log.push(title); },
    showModal({ success, title, content }) { log.push(title + content); success({ confirm: true }); },
    switchTab({ url }) { log.push(url); },
    showLoading() {}, hideLoading() {},
  };
  let page;
  vm.runInNewContext(pageFile('js'), {
    wx, getApp: () => app, Page: def => { page = def; }, setTimeout, clearTimeout,
    require: path => path.endsWith('/api') ? api
      : path.endsWith('/icons') ? { modalDangerColor: () => '#c8454f' }
      : { vibrateLight() {} },
  });
  page.setData = patch => { updates.push(JSON.stringify(patch)); Object.assign(page.data, patch); };
  page.getTabBar = () => ({ setData: patch => Object.assign(bar, patch) });
  await page.loadRoom();
  return { page, app, wx, api, log, updates, bar };
}

test('switch clears columns and filter immediately; late responses cannot restore old state', async () => {
  const { page, app, api } = await setup();
  page.selectTag(event({ tag: '春' }));
  const old = Promise.withResolvers();
  api.roomDetail = slug => slug === 'a' ? old.promise : detail(slug);
  const slow = page.loadRoom();
  app.setActiveRoom('b');
  const next = page.loadRoom();
  assert.equal(page.data.leftCol.length + page.data.rightCol.length, 0);
  assert.equal(page.data.activeTag, 'all');
  await next;
  old.resolve(detail('a'));
  await slow;
  assert.equal(page.data.room.slug, 'b');
});

test('200 photos: only one visible projection crosses setData; full originals stay available', async () => {
  const { api, page, updates, wx } = await setup();
  const moments = Array.from({ length: 200 }, (_, id) => ({ id, likes: id, thumb_url: `thumb-${id}`, original_url: 'original' + id, story: '字'.repeat(140) }));
  api.roomDetail = slug => ({ ...detail(slug), moments });
  updates.length = 0;
  await page.loadRoom();
  assert.equal(updates.join('').match(/thumb-/g)?.length, 200);
  assert.ok(!updates.join('').includes('original'));
  page.switchViewTab(event({ tab: 'rank' }));
  assert.equal(page.data.top1.id, 199);
  assert.equal(page.data.restRanked.length, 197);
  await page.openDetail(event({ id: 199 }));
  let preview;
  wx.previewImage = value => { preview = value; };
  page.previewDetailFull();
  assert.equal(preview.urls.length, 200);
  page.onUnload();
});

for (const status of [403, 404, 500]) {
  test(`detail ${status}: only inaccessible activities invalidate cache`, async () => {
    const { page, api, app, log } = await setup();
    api.roomDetail = () => { throw { status }; };
    await page.loadRoom();
    assert.equal(app.globalData.activeRoomSlug, status === 500 ? 'a' : '');
    assert.equal(page.data.room?.slug, status === 500 ? 'a' : undefined);
    assert.equal(log.includes('forget:a'), status !== 500);
    assert.match(log.join(), status === 500 ? /重试/ : status === 403 ? /口令/ : /不存在|删除/);
  });
}

test('delete requires creator, login and explicit confirmation; double taps delete once', async () => {
  const { page, log, wx, app } = await setup();
  page.data.room.is_creator = false;
  await page.handleDeleteRoom();
  assert.equal(log.length, 0);
  page.data.room.is_creator = true;
  const modal = wx.showModal;
  wx.showModal = opts => opts.success({ cancel: true });
  await page.handleDeleteRoom();
  assert.ok(!log.includes('delete:a'));
  wx.showModal = modal;
  await Promise.all([page.handleDeleteRoom(), page.handleDeleteRoom()]);
  assert.equal(log[0], 'login');
  assert.match(log.join(), /删除.*照片.*delete:a/);
  assert.equal(log.filter(x => x === 'delete:a').length, 1);
  assert.ok(!log.includes('forget:a'));
  assert.equal(app.globalData.activeRoomSlug, '');
  assert.equal(page.data.room, null);
  assert.ok(log.includes('/pages/home/index'));
});

for (const status of ['login', 403, 404, 500]) {
  test(`delete ${status}: retain accessible room on failure`, async () => {
    const { page, api, log } = await setup();
    api[status === 'login' ? 'wechatLogin' : 'deleteRoom'] = () => { throw { status }; };
    await page.handleDeleteRoom();
    assert.equal(page.data.deleting, false);
    assert.equal(log.includes('forget:a'), status === 404);
    assert.equal(page.data.room?.slug, status === 404 ? undefined : 'a');
    assert.match(log.at(-1), ({ login: /登录/, 403: /发起人/, 404: /不存在/, 500: /失败/ })[status]);
  });
}

test('stale confirmation and detail cannot affect the next activity', async () => {
  const { page, api, wx, app, log, bar } = await setup();
  const modal = Promise.withResolvers(), photo = Promise.withResolvers();
  wx.showModal = modal.resolve;
  const deleting = page.handleDeleteRoom();
  const confirm = await modal.promise;
  app.setActiveRoom('b');
  confirm.success({ confirm: true });
  await deleting;
  assert.ok(!log.includes('delete:a'));
  await page.onShow();
  api.momentDetail = () => photo.promise;
  const opening = page.openDetail(event({ id: 1 }));
  app.setActiveRoom('c');
  await page.onShow();
  photo.resolve({ moment: { id: 1, story: 'old' } });
  await opening;
  assert.equal(page.data.detailMoment, null);
  assert.equal(bar.visible, true);
});

async function picker() {
  const context = await setup();
  const { wx, api } = context;
  const calls = [];
  wx.chooseMedia = ({ success }) => success({ tempFiles: ['x', 'y', 'z'].map(tempFilePath => ({ tempFilePath, size: 20 })) });
  wx.getImageInfo = ({ success }) => success({ width: 20, height: 30, type: 'png' });
  api.uploadPhoto = options => calls.push(options);
  return { ...context, calls };
}

test('upload drawer is optional, exclusive and survives onShow; cancel discards files', async () => {
  const { page, bar, calls } = await picker();
  await page.handleUploadPhoto();
  await page.onShow();
  assert.equal(bar.visible, false);
  await page.openDetail(event({ id: 1 }));
  assert.equal(page.data.detailMoment, null);
  page.cancelUpload();
  assert.equal(bar.visible, true);
  assert.equal(calls.length, 0);
  await page.handleUploadPhoto();
  page.onStoryInput({ detail: { value: '忽略' } });
  await page.skipUpload();
  assert.equal(calls.length, 3);
  assert.equal(calls[0].story, '');
  assert.equal(bar.visible, true);
});

test('retry only failed photos, keeping tag, type, place and story', async () => {
  const { page, api, calls, log, wx } = await picker();
  api.uploadPhoto = options => {
    calls.push(options);
    if (calls.length === 2) throw { code: 'file_too_large' };
    if (calls.length === 3) throw { code: 'unsupported_image' };
  };
  let retry;
  wx.showModal = opts => { log.push(opts.content); retry = opts; };
  await page.handleUploadPhoto();
  page.onPlaceInput({ detail: { value: ' 湖边 ' } });
  page.onStoryInput({ detail: { value: ' 春游 ' } });
  await page.confirmUpload();
  assert.match(log.at(-1), /过大/);
  assert.match(log.at(-1), /格式/);
  await retry.success({ confirm: true });
  assert.deepEqual(calls.map(x => x.filePath), ['x', 'y', 'z', 'y', 'z']);
  assert.ok(calls.every(x => x.imageType === 'png' && x.place === '湖边' && x.story === '春游' && x.tag === '春'));
});

test('picker cancel silent, denied permission offers settings', async () => {
  const { wx, page, log } = await picker();
  wx.chooseMedia = ({ fail }) => fail({ errMsg: 'chooseMedia:fail cancel' });
  await page.handleUploadPhoto();
  assert.deepEqual(log, ['login']);
  wx.chooseMedia = ({ fail }) => fail({ errMsg: 'chooseMedia:fail auth deny' });
  wx.openSetting = () => log.push('settings');
  await page.handleUploadPhoto();
  assert.match(log.join(), /权限.*settings/);
});

test('switch mid-upload stops batch, avoids stale refresh and restores bar', async () => {
  const { page, api, app, calls, bar } = await picker();
  const started = Promise.withResolvers(), done = Promise.withResolvers();
  api.uploadPhoto = opts => { calls.push(opts); started.resolve(); return done.promise; };
  await page.handleUploadPhoto();
  const pending = page.skipUpload();
  await started.promise;
  app.setActiveRoom('b');
  await page.onShow();
  done.resolve();
  await pending;
  assert.equal(calls.length, 1);
  assert.equal(page.data.room.slug, 'b');
  assert.equal(bar.visible, true);
  assert.equal(page.data.uploading, false);
});

test('late comment cannot land in another sheet', async () => {
  const { page, api } = await setup();
  const pending = Promise.withResolvers(), started = Promise.withResolvers();
  api.postComment = () => { started.resolve(); return pending.promise; };
  await page.openDetail(event({ id: 1 }));
  page.onCommentInput({ detail: { value: 'old' } });
  const send = page.sendComment();
  await started.promise;
  page.closeDetail();
  await page.openDetail(event({ id: 1 }));
  pending.resolve({ comment: { body: 'old' } });
  await send;
  assert.equal(page.data.detailComments.length, 0);
  page.onUnload();
});

test('template binds creator action, metadata inputs, skip and detail fields', () => {
  const markup = pageFile('wxml');
  for (const token of ['room.is_creator', 'handleDeleteRoom', 'onPlaceInput', 'onStoryInput', 'skipUpload', 'detailMoment.place', 'detailMoment.story']) {
    assert.ok(markup.includes(token), token);
  }
});

test('detail response still populates metadata when setData clones objects', async () => {
  const { page, api } = await setup();
  page.setData = patch => Object.assign(page.data, structuredClone(patch));
  api.momentDetail = () => ({ moment: { id: 1, place: '湖边', story: '春游' } });
  await page.openDetail(event({ id: 1 }));
  assert.equal(page.data.detailMoment.place, '湖边');
  page.onUnload();
});

test('confirmUpload preserves safe newlines in story, strips control chars in place, and delete modal uses theme color', async () => {
  const { page, calls, wx } = await picker();
  await page.handleUploadPhoto();
  page.onPlaceInput({ detail: { value: ' 西湖\n断桥\u0007 ' } });
  page.onStoryInput({ detail: { value: ' 第一行\r\n第二行\u0000 ' } });
  await page.confirmUpload();
  assert.equal(calls[0].place, '西湖 断桥');
  assert.equal(calls[0].story, '第一行\n第二行');

  let modalOpts = null;
  wx.showModal = opts => { modalOpts = opts; opts.success({ confirm: false }); };
  await page.handleDeleteRoom();
  assert.match(modalOpts.confirmColor, /^#[0-9a-f]{6}$/i);
});

test('optimistic handleInteract patches only the tapped card path without reloading 200 photos and rolls back on error', async () => {
  const { page, api, updates } = await setup();
  const moments = Array.from({ length: 200 }, (_, id) => ({
    id: `m-${id}`, author_name: '友', tag: '春', likes: 1, liked: false, votes: 0, voted: false,
  }));
  let detailFetches = 0;
  api.roomDetail = slug => {
    detailFetches++;
    return {
      room: { slug, title: slug, tags: ['春'], mode: 'ballot', is_creator: true },
      moments: moments.map(m => ({ ...m })),
      me: { remaining: 5, used: 0 },
      stats: { moments: 200, participants: 1, likes: 200, votes: 0 },
    };
  };
  await page.loadRoom();
  detailFetches = 0;
  updates.length = 0;

  let voteResolve;
  api.toggleVote = () => new Promise(resolve => { voteResolve = resolve; });
  const tapping = page.handleInteract(event({ id: 'm-0', active: false }));
  await Promise.resolve();
  await Promise.resolve();

  // Immediate optimistic update happened BEFORE network response, patching minimal keys only
  assert.equal(updates.length, 1);
  const patchObj = JSON.parse(updates[0]);
  const patchKeys = Object.keys(patchObj);
  assert.ok(patchKeys.every(k => k.startsWith('leftCol[0].') || k === 'me.remaining' || k === 'stats.votes'), patchKeys.join(','));
  assert.equal(patchObj['leftCol[0].voted'], true);
  assert.equal(patchObj['me.remaining'], 4);
  assert.equal(detailFetches, 0);

  voteResolve({ voted: true, votes: 1, remaining: 4, used: 1 });
  await tapping;
  assert.equal(detailFetches, 0);

  // Error rollback restores pre-tap state cleanly
  api.toggleVote = async () => { throw { code: 'no_ballots_left' }; };
  updates.length = 0;
  await page.handleInteract(event({ id: 'm-1', active: false }));
  const lastPatch = JSON.parse(updates.at(-1));
  assert.equal(lastPatch['rightCol[0].voted'], false);
  assert.equal(lastPatch['me.remaining'], 4);
});

test('delete label stays idle while the confirmation modal is open and flips to busy only after confirm', async () => {
  const { page, wx, api } = await setup();
  const modal = Promise.withResolvers();
  const gate = Promise.withResolvers();
  wx.showModal = opts => modal.resolve(opts);
  api.deleteRoom = slug => {
    assert.equal(page.data.deleteBusy, true, 'busy state must be set before the delete request');
    return gate.promise;
  };
  const deleting = page.handleDeleteRoom();
  const opts = await modal.promise;
  assert.equal(page.data.deleting, true);
  assert.equal(page.data.deleteBusy, false, 'modal open must not look like deletion is already running');
  opts.success({ confirm: true });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(page.data.deleteBusy, true);
  gate.resolve({});
  await deleting;
  assert.equal(page.data.deleteBusy, false);
  assert.ok(pageFile('wxml').includes("deleteBusy ? '删除中…' : '删除活动'"));
});

test('WXS gesture snap handler transitions detents and dual-layer detail marks full image ready', async () => {
  const { page, bar } = await setup();
  await page.openDetail(event({ id: 1 }));
  assert.equal(page.data.sheetDetent, 'medium');
  page.onWxsSheetEnd({ dy: -120, moved: true, detent: 'medium' });
  assert.equal(page.data.sheetDetent, 'large');
  page.onWxsSheetEnd({ dy: 120, moved: true, detent: 'large' });
  assert.equal(page.data.sheetDetent, 'medium');
  page.onDetailImgLoad();
  assert.equal(page.data.detailFullReady, true);
  assert.match(pageFile('wxml'), /sheet\.touchStart/);
  assert.match(pageFile('wxml'), /onDetailSwipeStart/);
  page.onWxsSheetEnd({ dy: 150, moved: true, detent: 'medium' });
  await new Promise(r => setTimeout(r, 170));
  assert.equal(page.data.detailMoment, null);
  assert.equal(bar.visible, true);
  page.onUnload();
});

test('detail pager follows the active tag and rank order, fades from thumb to full image, and hides sealed blind tallies', async () => {
  const { page, api, app } = await setup();
  const moments = [
    { id: 'a', tag: '春', likes: 1, votes: 1, rank: 3, thumb_url: 'ta', image_url: 'ia' },
    { id: 'b', tag: '夏', likes: 5, votes: 9, rank: 1, thumb_url: 'tb', image_url: 'ib' },
    { id: 'c', tag: '春', likes: 3, votes: 4, rank: 2, thumb_url: 'tc', image_url: 'ic' },
  ];
  api.roomDetail = () => ({
    room: { slug: 'a', title: 'a', tags: ['春', '夏'], mode: 'ballot', revealed: false, is_creator: true },
    moments,
  });
  api.peekMomentDetail = (_slug, id) => (id === 'a'
    ? { moment: { id: 'a', thumb_url: 'ta', image_url: 'ia' }, comments: [{ id: 'cached', body: '先看到缓存短评' }] }
    : null);
  const seen = [];
  let releaseDetail;
  const firstDetail = new Promise(resolve => { releaseDetail = resolve; });
  api.momentDetail = async (_slug, id) => {
    seen.push(id);
    if (seen.length === 1) await firstDetail;
    return {
      moment: { id, thumb_url: `t${id}`, image_url: `i${id}`, votes: 99, rank: 1 },
      comments: [{ id: `live-${id}`, body: 'live' }],
    };
  };
  await page.loadRoom();
  page.selectTag(event({ tag: '春' }));
  const opening = page.openDetail(event({ id: 'a' }));
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(page.data.detailCursor, '1 / 2');
  assert.equal(page.data.detailFullReady, false);
  assert.equal(page.data.detailComments[0].body, '先看到缓存短评');
  releaseDetail();
  await opening;
  assert.equal(seen.at(-1), 'a');
  assert.equal(page.data.detailComments.some(item => item.id === 'live-a'), true);
  page.onDetailImgLoad({ currentTarget: { dataset: { epoch: page.data.detailEpoch } } });
  assert.equal(page.data.detailFullReady, true);
  const staleEpoch = page.data.detailEpoch;
  await page.showNextDetail();
  assert.equal(page.data.detailMoment.id, 'c');
  assert.equal(page.data.detailCursor, '2 / 2');
  assert.equal(page.data.detailFullReady, false);
  page.onDetailImgLoad({ currentTarget: { dataset: { epoch: staleEpoch } } });
  assert.equal(page.data.detailFullReady, false);
  page.onDetailSwipeStart({ touches: [{ clientX: 20, clientY: 30 }] });
  await page.onDetailSwipeEnd({ changedTouches: [{ clientX: 28, clientY: 160 }] });
  assert.equal(page.data.detailMoment.id, 'c');
  page.onDetailSwipeStart({ touches: [{ clientX: 30, clientY: 40 }] });
  await page.onDetailSwipeEnd({ changedTouches: [{ clientX: 180, clientY: 46 }] });
  assert.equal(page.data.detailMoment.id, 'a');
  assert.equal(page.data.detailCursor, '1 / 2');
  page.switchViewTab(event({ tab: 'rank' }));
  assert.equal(page.data.detailCursor, '3 / 3');
  await page.showPrevDetail();
  assert.equal(page.data.detailMoment.id, 'c');
  assert.equal(page.data.detailCursor, '2 / 3');

  app.globalData.activeRoomTab = 'wall';
  api.roomDetail = () => ({
    room: { slug: 'a', title: 'a', tags: ['春'], mode: 'blind', revealed: false, is_creator: true },
    moments,
  });
  await page.loadRoom();
  page.setData({ activeTab: 'wall', activeTag: 'all' });
  await page.openDetail(event({ id: 'a' }));
  assert.equal(page.data.detailMoment.votes, null);
  assert.equal(page.data.detailMoment.rank, null);
  await page.showNextDetail();
  assert.equal(page.data.detailMoment.id, 'b');
  assert.equal(page.data.detailMoment.votes, null);
  assert.equal(page.data.detailMoment.rank, null);
  assert.match(pageFile('wxml'), /room\.mode === 'blind' && !room\.revealed/);
  assert.match(pageFile('wxml'), /detailCursor/);
  assert.match(pageFile('wxml'), /chevronLeft/);
});

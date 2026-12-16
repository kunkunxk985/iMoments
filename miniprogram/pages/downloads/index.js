const api = require('../../utils/api');
const ICONS = require('../../utils/icons');
const { vibrateLight } = require('../../utils/haptics');

const emptyAlbum = {
  room: null, moments: [], stats: { moments: 0, participants: 0 },
  selectedCount: 0, deletableCount: 0, showBatchDelete: false, allSelected: false,
};

function selection(moments) {
  const selected = moments.filter(m => m.selected);
  const selectedCount = selected.length;
  return {
    moments,
    selectedCount,
    deletableCount: selected.filter(m => m.can_delete).length,
    showBatchDelete: selected.some(m => m.can_delete),
    allSelected: selectedCount > 0 && selectedCount === moments.length,
  };
}

function albumTabs(rooms, activeSlug) {
  const index = rooms.findIndex(r => r.slug === activeSlug);
  return { rooms, activeSlug, scrollTarget: index < 0 ? '' : `album-${index}` };
}

Page({
  data: {
    icons: ICONS,
    ...emptyAlbum,
    ...albumTabs([], ''),
    loading: true,
    loadError: false,
    saving: false,
    purging: false,
  },

  onShow() {
    if (typeof ICONS.pick === 'function') this.setData({ icons: ICONS.pick() });
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ selected: 2 });
    }
    return this.loadData();
  },

  onHide() {
    this.requestToken = null;
  },

  onUnload() {
    this.requestToken = null;
  },

  onPullDownRefresh() {
    return this.loadData().finally(() => wx.stopPullDownRefresh());
  },

  switchRoom(e) {
    const { slug } = e.currentTarget.dataset;
    if (!this.data.saving && this.data.rooms.some(r => r.slug === slug)) {
      if (this.data.activeSlug !== slug) vibrateLight?.();
      return this.loadData(slug);
    }
  },

  retryLoad() {
    return this.loadData(this.data.activeSlug);
  },

  applyAlbumDetail(slug, res, rooms, initial, app) {
    const previous = this.data;
    const keep = previous.room?.slug === slug && previous.moments.length && !previous.allSelected;
    const ids = new Set(previous.moments.filter(m => m.selected).map(m => String(m.id)));
    const moments = (res.moments || []).map(m => ({ ...m, selected: !keep || ids.has(String(m.id)) }));
    this._albumCache = this._albumCache || {};
    this._albumCache[slug] = res;
    if (slug !== initial) app.setActiveRoom(slug, 'wall');
    this.setData({
      ...albumTabs(rooms, slug), ...selection(moments),
      room: res.room, loading: false, loadError: false,
      stats: res.stats || { moments: moments.length, participants: 0 },
    });
  },

  async loadData(requestedSlug) {
    if (this.data.saving) return;
    const app = getApp();
    let initial = app.globalData.activeRoomSlug;
    const token = this.requestToken = {};
    const current = () => this.requestToken === token && app.globalData.activeRoomSlug === initial;
    let slug = requestedSlug || initial;
    let rooms = this.data.rooms;

    if (!rooms.length && typeof api.peekRooms === 'function') {
      const peekList = api.peekRooms();
      if (peekList) {
        const unique = new Map();
        for (const r of [...(peekList.unlocked || []), ...(peekList.rooms || []), ...(this.shared || [])]) {
          if (r?.slug && !unique.has(r.slug)) unique.set(r.slug, r);
        }
        rooms = Array.from(unique.values());
        slug = slug || rooms[0]?.slug || '';
      }
    }

    const warmDetail = slug
      ? (this._albumCache?.[slug] || (typeof api.peekRoomDetail === 'function' ? api.peekRoomDetail(slug) : null))
      : null;
    if (warmDetail && (!this.data.room || this.data.room.slug !== slug)) {
      this.applyAlbumDetail(slug, warmDetail, rooms, initial, app);
      initial = app.globalData.activeRoomSlug;
    } else if (!this.data.room || this.data.room.slug !== slug) {
      this.setData({ loading: true, loadError: false, ...albumTabs(rooms, slug) });
    } else {
      this.setData({ loadError: false, ...albumTabs(rooms, slug) });
    }

    if (!requestedSlug) {
      try {
        const list = await api.rooms();
        if (!current()) return;
        const unique = new Map();
        for (const r of [...(list.unlocked || []), ...(list.rooms || []), ...(this.shared || [])]) {
          if (r?.slug && !unique.has(r.slug)) unique.set(r.slug, r);
        }
        rooms = Array.from(unique.values());
      } catch {
        if (!current()) return;
        if (!slug && !rooms.length) {
          this.setData({ ...emptyAlbum, loading: false, loadError: true });
          return;
        }
      }
    }

    // A share can be readable even if it is absent from both lists.
    slug = slug || rooms[0]?.slug;
    while (slug) {
      this.setData(albumTabs(rooms, slug));
      let res;
      try {
        res = await api.roomDetail(slug);
      } catch (err) {
        if (!current()) return;
        if (err?.status !== 404 && err?.status !== 403) {
          this.setData({ ...emptyAlbum, loading: false, loadError: true });
          wx.showToast({ title: '加载相册失败', icon: 'none' });
          return;
        }
        api.forgetRoom(slug);
        if (this._albumCache) delete this._albumCache[slug];
        if (slug === initial) {
          initial = '';
          app.setActiveRoom('', 'wall');
        }
        rooms = rooms.filter(r => r.slug !== slug);
        this.shared = (this.shared || []).filter(r => r.slug !== slug);
        slug = rooms[0]?.slug;
        continue;
      }
      if (!current()) return;
      if (!rooms.some(r => r.slug === slug)) {
        this.shared = [...(this.shared || []), res.room];
        rooms = [...rooms, res.room];
      }
      this.applyAlbumDetail(slug, res, rooms, initial, app);
      return;
    }
    if (initial) app.setActiveRoom('', 'wall');
    this.setData({ ...emptyAlbum, ...albumTabs([], ''), loading: false });
  },

  toggleSelect(e) {
    if (this.data.saving || this.data.loading || this.data.purging) return;
    const id = e.currentTarget.dataset.id;
    this.setData(selection(this.data.moments.map(m =>
      String(m.id) === String(id) ? { ...m, selected: !m.selected } : m)));
  },

  toggleSelectAll() {
    if (this.data.saving || this.data.loading || this.data.purging) return;
    const next = !this.data.allSelected;
    this.setData(selection(this.data.moments.map(m => ({ ...m, selected: next }))));
  },

  handleDelete(e) {
    const id = e.currentTarget.dataset.id;
    const { room } = this.data;
    if (!room || this.data.loading || this.data.saving || this.data.purging) return;
    const token = this.requestToken;
    wx.showModal({
      title: '删除这张照片？',
      content: '删除后将从本场活动相册中移除。',
      confirmColor: ICONS.modalDangerColor(),
      success: async res => {
        if (!res.confirm || token !== this.requestToken || this.data.saving) return;
        try {
          await api.deleteMoment(room.slug, id);
          if (token !== this.requestToken) return;
          wx.showToast({ title: '已删除', icon: 'success' });
          this.loadData();
        } catch {
          wx.showToast({ title: '删除失败', icon: 'none' });
        }
      },
    });
  },

  handleBatchDelete() {
    const { room, moments, loading, saving, purging } = this.data;
    const targets = moments.filter(m => m.selected && m.can_delete);
    if (!room || loading || saving || purging || !targets.length) return;
    const token = this.requestToken;
    const slug = room.slug;
    const ids = targets.map(m => m.id);
    wx.showModal({
      title: '删除选中的照片？',
      content: `将从本场活动移除 ${targets.length} 张可删除的照片。`,
      confirmColor: ICONS.modalDangerColor(),
      success: async res => {
        if (!res.confirm || token !== this.requestToken || this.data.saving || this.data.purging) return;
        this.setData({ purging: true });
        try {
          await api.deleteMoments(slug, ids);
          if (token !== this.requestToken) return;
          if (this._albumCache) delete this._albumCache[slug];
          this.setData(selection(this.data.moments.map(m => ({ ...m, selected: false }))));
          wx.showToast({ title: '已删除', icon: 'success' });
          await this.loadData(slug);
        } catch {
          if (token === this.requestToken) wx.showToast({ title: '删除失败', icon: 'none' });
        } finally {
          if (token === this.requestToken) this.setData({ purging: false });
        }
      },
    });
  },

  async handleBatchSave() {
    const { moments, saving, loading } = this.data;
    const targets = moments.filter(m => m.selected);
    if (!targets.length || saving || loading || this.data.purging) return;

    this.setData({ saving: true });
    const saved = new Set();
    let blocked = '';
    const PREFETCH = 4;
    const downloadJobs = new Array(targets.length);
    const startDownload = idx => {
      if (idx >= targets.length || downloadJobs[idx]) return;
      const url = targets[idx].original_url || targets[idx].image_url;
      downloadJobs[idx] = url
        ? new Promise((success, fail) => wx.downloadFile({ url, success, fail })).catch(() => null)
        : Promise.resolve(null);
    };

    try {
      for (let w = 0; w < Math.min(PREFETCH, targets.length); w++) startDownload(w);
      for (const [index, photo] of targets.entries()) {
        startDownload(index + PREFETCH);
        wx.showLoading({ title: `正在保存 ${index + 1}/${targets.length}`, mask: true });
        const url = photo.original_url || photo.image_url;
        if (!url) continue;
        try {
          const dl = await downloadJobs[index];
          if (!dl || dl.statusCode !== 200 || !dl.tempFilePath) continue;
          await new Promise((success, fail) => wx.saveImageToPhotosAlbum({
            filePath: dl.tempFilePath, success, fail,
          }));
          saved.add(photo.id);
        } catch (err) {
          const message = String(err?.errMsg || err?.message || err);
          if (/privacy|隐私/i.test(message)) blocked = 'privacy';
          else if (/auth.*(?:den|fail)|permission|not authorized|权限/i.test(message)) blocked = 'album';
          if (blocked) break;
        }
      }
    } finally {
      wx.hideLoading();
      const remaining = moments.map(m => saved.has(m.id) ? { ...m, selected: false } : m);
      this.setData({ saving: false, ...selection(remaining) });
      if (saved.size) {
        getApp().bumpSavedCount(saved.size);
        vibrateLight?.();
      }
    }

    const failed = targets.length - saved.size;
    if (blocked) {
      const privacy = blocked === 'privacy';
      wx.showModal({
        title: privacy ? '需要隐私授权' : '需要相册写入权限',
        content: `已保存 ${saved.size} 张，剩余 ${failed} 张仍已勾选。` + (privacy
          ? '请阅读并同意小程序隐私保护指引后重试。'
          : '请在设置中允许「保存到相册」后重试。'),
        showCancel: !privacy,
        confirmText: privacy ? '知道了' : '去设置',
        success: r => { if (!privacy && r.confirm) wx.openSetting(); },
      });
    } else if (failed) {
      wx.showToast({ title: `${failed} 张保存失败，可重试`, icon: 'none' });
    } else {
      wx.showToast({ title: `已保存 ${saved.size} 张原图到相册`, icon: 'success' });
    }
  },
});

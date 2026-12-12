const api = require('../../utils/api');
const ICONS = require('../../utils/icons');

Page({
  data: {
    icons: ICONS,
    room: null,
    moments: [],
    stats: { moments: 0, participants: 0 },
    selectedCount: 0,
    allSelected: false,
    saving: false,
  },

  onShow() {
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ selected: 2 });
    }
    this.loadData();
  },

  onPullDownRefresh() {
    this.loadData().finally(() => wx.stopPullDownRefresh());
  },

  async loadData() {
    const app = getApp();
    let slug = app.globalData.activeRoomSlug;
    try {
      if (!slug) {
        const list = await api.rooms();
        const first = (list.unlocked || [])[0] || (list.rooms || [])[0];
        if (!first) {
          this.setData({ room: null, moments: [], stats: { moments: 0, participants: 0 }, selectedCount: 0 });
          return;
        }
        slug = first.slug;
        app.setActiveRoom(slug, 'wall');
      }
      const res = await api.roomDetail(slug);
      const moments = (res.moments || []).map(m => ({ ...m, selected: true }));
      this.setData({
        room: res.room,
        moments,
        stats: res.stats || { moments: moments.length, participants: 0 },
        selectedCount: moments.length,
        allSelected: moments.length > 0,
      });
    } catch {
      wx.showToast({ title: '加载相册失败', icon: 'none' });
    }
  },

  toggleSelect(e) {
    const id = e.currentTarget.dataset.id;
    const moments = this.data.moments.map(m => (m.id === id ? { ...m, selected: !m.selected } : m));
    const selectedCount = moments.filter(m => m.selected).length;
    this.setData({
      moments,
      selectedCount,
      allSelected: moments.length > 0 && selectedCount === moments.length,
    });
  },

  toggleSelectAll() {
    const next = !this.data.allSelected;
    const moments = this.data.moments.map(m => ({ ...m, selected: next }));
    this.setData({
      moments,
      selectedCount: next ? moments.length : 0,
      allSelected: next,
    });
  },

  handleDelete(e) {
    const id = e.currentTarget.dataset.id;
    const { room } = this.data;
    if (!room) return;
    wx.showModal({
      title: '删除这张照片？',
      content: '删除后将从本场活动相册中移除。',
      confirmColor: ICONS.modalDangerColor(),
      success: async res => {
        if (!res.confirm) return;
        try {
          await api.deleteMoment(room.slug, id);
          wx.showToast({ title: '已删除', icon: 'success' });
          this.loadData();
        } catch {
          wx.showToast({ title: '删除失败', icon: 'none' });
        }
      },
    });
  },

  async handleBatchSave() {
    const targets = this.data.moments.filter(m => m.selected);
    if (!targets.length || this.data.saving) return;

    this.setData({ saving: true });
    wx.showLoading({ title: `正在保存 0/${targets.length}`, mask: true });
    let saved = 0;

    for (let i = 0; i < targets.length; i++) {
      wx.showLoading({ title: `正在保存 ${i + 1}/${targets.length}`, mask: true });
      const url = targets[i].original_url || targets[i].image_url;
      if (!url) continue;
      try {
        const dl = await new Promise((resolve, reject) => {
          wx.downloadFile({ url, success: resolve, fail: reject });
        });
        if (dl.statusCode === 200 && dl.tempFilePath) {
          await new Promise((resolve, reject) => {
            wx.saveImageToPhotosAlbum({
              filePath: dl.tempFilePath,
              success: resolve,
              fail: reject,
            });
          });
          saved++;
        }
      } catch (err) {
        if (String(err?.errMsg || '').includes('auth deny')) {
          wx.hideLoading();
          this.setData({ saving: false });
          wx.showModal({
            title: '需要相册写入权限',
            content: '请在设置中允许「保存到相册」后再试。',
            success: r => { if (r.confirm) wx.openSetting(); },
          });
          return;
        }
      }
    }

    wx.hideLoading();
    this.setData({ saving: false });
    if (saved > 0) getApp().bumpSavedCount(saved);
    wx.showToast({ title: `已保存 ${saved} 张原图到相册`, icon: 'success' });
  },
});

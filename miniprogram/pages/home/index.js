const api = require('../../utils/api');
const ICONS = require('../../utils/icons');
const { parseScanEntry } = require('../../utils/room-entry');

const MODE_LABELS = {
  gentle: '温柔共赏',
  ballot: '稀缺选票冲榜',
  blind: '盲盒开奖',
};

Page({
  data: {
    icons: ICONS,
    account: null,
    rooms: [],
    currentRoom: null,
    savedCount: 0,
    joinCode: '',
    loading: false,
    loggingIn: false,
  },

  onShow() {
    if (typeof ICONS.pick === 'function') this.setData({ icons: ICONS.pick() });
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ selected: 0 });
    }
    const app = getApp();
    const cached = typeof api.peekRooms === 'function' ? api.peekRooms() : null;
    if (cached && !this.data.rooms.length) {
      const merged = [...(cached.unlocked || []), ...(cached.rooms || [])];
      const seen = new Set();
      const rooms = [];
      for (const r of merged) {
        if (!r?.slug || seen.has(r.slug)) continue;
        seen.add(r.slug);
        rooms.push({ ...r, modeLabel: MODE_LABELS[r.mode] || r.mode });
      }
      const activeSlug = app.globalData.activeRoomSlug;
      const currentRoom = rooms.find(r => r.slug === activeSlug) || rooms[0] || null;
      this.setData({
        rooms,
        currentRoom,
        account: app.globalData.account || cached.me?.account || null,
        savedCount: app.globalData.savedCount || 0,
      });
    } else {
      this.setData({
        account: app.globalData.account,
        savedCount: app.globalData.savedCount || 0,
      });
    }
    this.loadRooms();
  },

  onPullDownRefresh() {
    this.loadRooms().finally(() => wx.stopPullDownRefresh());
  },

  onHide() {
    this._load = null;
  },

  async loadRooms() {
    const app = getApp();
    const activeSlug = app.globalData.activeRoomSlug;
    const request = this._load = {};
    const current = () => this._load === request && activeSlug === app.globalData.activeRoomSlug;
    if (!this.data.rooms.length) this.setData({ loading: true });
    try {
      const res = await api.rooms();
      if (!current()) return;
      const merged = [...(res.unlocked || []), ...(res.rooms || [])];
      const seen = new Set();
      const rooms = [];
      for (const r of merged) {
        if (seen.has(r.slug)) continue;
        seen.add(r.slug);
        rooms.push({ ...r, modeLabel: MODE_LABELS[r.mode] || r.mode });
      }
      // The list is bounded. A shared album outside it can still be available.
      if (activeSlug && !seen.has(activeSlug)) {
        try {
          const { room } = await api.roomDetail(activeSlug);
          if (!current()) return;
          rooms.unshift({ ...room, modeLabel: MODE_LABELS[room.mode] || room.mode });
        } catch (err) {
          if (!current()) return;
          if (err.status !== 404 && err.status !== 403) throw err;
          api.forgetRoom(activeSlug);
        }
      }
      const currentRoom = rooms.find(r => r.slug === activeSlug) || rooms[0] || null;
      const nextSlug = currentRoom?.slug || '';
      if (nextSlug !== activeSlug) app.setActiveRoom(nextSlug, 'wall');
      if (res.me?.account) {
        app.globalData.account = res.me.account;
      }
      this.setData({
        rooms,
        currentRoom,
        account: app.globalData.account,
      });
      if (nextSlug && typeof api.prefetchRoom === 'function') api.prefetchRoom(nextSlug);
    } catch {
      if (current()) wx.showToast({ title: '加载失败，请下拉重试', icon: 'none' });
    } finally {
      if (this._load === request) this.setData({ loading: false });
    }
  },

  async handleWechatLogin() {
    if (this.data.loggingIn) return;
    this.setData({ loggingIn: true });
    try {
      const res = await api.wechatLogin();
      const app = getApp();
      app.globalData.account = res.account;
      this.setData({ account: res.account });
      wx.showToast({ title: `欢迎，${res.account.display_name}`, icon: 'none' });
      this.loadRooms();
    } catch {
      wx.showToast({ title: '登录失败，请检查后端服务', icon: 'none' });
    } finally {
      this.setData({ loggingIn: false });
    }
  },

  openCurrentWall() {
    if (!this.data.currentRoom) {
      wx.navigateTo({ url: '/pages/create/index' });
      return;
    }
    getApp().setActiveRoom(this.data.currentRoom.slug, 'wall');
    wx.switchTab({ url: '/pages/room/index' });
  },

  openCurrentRank() {
    if (!this.data.currentRoom) {
      wx.showToast({ title: '暂无进行中的活动', icon: 'none' });
      return;
    }
    getApp().setActiveRoom(this.data.currentRoom.slug, 'rank');
    wx.switchTab({ url: '/pages/room/index' });
  },

  openRoom(e) {
    const slug = e.currentTarget.dataset.slug;
    getApp().setActiveRoom(slug, 'wall');
    wx.switchTab({ url: '/pages/room/index' });
  },

  goCreate() {
    wx.navigateTo({ url: '/pages/create/index' });
  },

  goDownloads() {
    wx.switchTab({ url: '/pages/downloads/index' });
  },

  goMine() {
    wx.switchTab({ url: '/pages/mine/index' });
  },

  onCodeInput(e) {
    this.setData({ joinCode: e.detail.value });
  },

  async handleJoinCode() {
    const code = (this.data.joinCode || '').trim().toUpperCase();
    if (!code) {
      wx.showToast({ title: '请输入口令或邀请码', icon: 'none' });
      return;
    }
    try {
      const res = await api.unlockRoom(code);
      this.setData({ joinCode: '' });
      getApp().setActiveRoom(res.room.slug, 'wall');
      wx.showToast({ title: '已加入活动', icon: 'success' });
      wx.switchTab({ url: '/pages/room/index' });
    } catch (err) {
      wx.showToast({ title: err.code === 'code_not_found' ? '口令不正确' : '加入失败', icon: 'none' });
    }
  },

  async handleScanResult(scanRes) {
    const entry = parseScanEntry(scanRes);
    if (!entry) {
      wx.showToast({ title: '未识别到活动或口令', icon: 'none' });
      return false;
    }
    if (entry.type === 'code') {
      this.setData({ joinCode: entry.code });
      await this.handleJoinCode();
      return true;
    }

    if (entry.code) api.saveRoomCode(entry.slug, entry.code);
    getApp().setActiveRoom(entry.slug, 'wall');
    wx.switchTab({ url: '/pages/room/index' });
    return true;
  },

  handleScanJoin() {
    wx.scanCode({
      onlyFromCamera: false,
      success: scanRes => this.handleScanResult(scanRes),
    });
  },
});

const api = require('../../utils/api');
const ICONS = require('../../utils/icons');
const { getApiBase, setApiBase } = require('../../utils/config');

Page({
  data: {
    icons: ICONS,
    account: null,
    stats: { rooms: 0, moments: 0 },
    savedCount: 0,
    apiBase: '',
    nickDraft: '',
    savingNick: false,
    loading: false,
    devExpanded: false,
  },

  onShow() {
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ selected: 3 });
    }
    const app = getApp();
    const cachedMe = !app.globalData.account && typeof api.peekMe === 'function' ? api.peekMe() : null;
    const account = app.globalData.account || cachedMe?.account || null;
    const stats = app.globalData.stats?.rooms || app.globalData.stats?.moments
      ? app.globalData.stats
      : (cachedMe?.stats || app.globalData.stats || { rooms: 0, moments: 0 });
    this.setData({
      icons: typeof ICONS.pick === 'function' ? ICONS.pick() : this.data.icons,
      account,
      nickDraft: account?.display_name || '',
      stats,
      savedCount: app.globalData.savedCount || 0,
      apiBase: getApiBase(),
    });
    this.refreshMe();
  },

  async refreshMe() {
    try {
      const res = await api.me();
      const app = getApp();
      app.globalData.account = res.account || null;
      app.globalData.stats = res.stats || { rooms: 0, moments: 0 };
      this.setData({
        account: app.globalData.account,
        nickDraft: app.globalData.account?.display_name || '',
        stats: app.globalData.stats,
      });
    } catch { /* ignore */ }
  },

  async handleWechatLogin() {
    if (this.data.loading) return;
    this.setData({ loading: true });
    try {
      const res = await api.wechatLogin();
      getApp().globalData.account = res.account;
      this.setData({ account: res.account, nickDraft: res.account.display_name || '' });
      wx.showToast({ title: '微信登录成功', icon: 'success' });
      this.refreshMe();
    } catch {
      wx.showToast({ title: '登录失败，请检查后端地址', icon: 'none' });
    } finally {
      this.setData({ loading: false });
    }
  },

  onNickInput(e) {
    this.setData({ nickDraft: e.detail.value });
  },

  async saveNickname() {
    const name = (this.data.nickDraft || '').trim();
    if (!name || this.data.savingNick) return;
    this.setData({ savingNick: true });
    try {
      const res = await api.updateProfile({ display_name: name });
      getApp().globalData.account = res.account;
      this.setData({ account: res.account, nickDraft: res.account.display_name });
      wx.showToast({ title: '昵称已更新', icon: 'success' });
    } catch {
      wx.showToast({ title: '保存失败', icon: 'none' });
    } finally {
      this.setData({ savingNick: false });
    }
  },

  async handleLogout() {
    await api.logout();
    const app = getApp();
    app.globalData.account = null;
    app.globalData.stats = { rooms: 0, moments: 0 };
    this.setData({ account: null, nickDraft: '', stats: { rooms: 0, moments: 0 } });
    wx.showToast({ title: '已退出登录', icon: 'none' });
  },

  onApiInput(e) {
    this.setData({ apiBase: e.detail.value });
  },

  saveApiBase() {
    const next = setApiBase(this.data.apiBase);
    this.setData({ apiBase: next });
    wx.showToast({ title: '接口地址已保存', icon: 'success' });
  },

  toggleDevCard() {
    this.setData({ devExpanded: !this.data.devExpanded });
  },
});

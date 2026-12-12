const api = require('./utils/api');
const { getCloudConfig } = require('./utils/config');

App({
  globalData: {
    account: null,
    stats: { rooms: 0, moments: 0 },
    activeRoomSlug: '',
    activeRoomTab: 'wall', // 'wall' | 'rank'
    savedCount: 0,
  },

  onLaunch() {
    this.globalData.savedCount = Number(wx.getStorageSync('im_saved_count') || 0);
    this.globalData.activeRoomSlug = wx.getStorageSync('im_active_slug') || '';
    const cloud = getCloudConfig();
    if (cloud.useCloud && wx.cloud && typeof wx.cloud.init === 'function') {
      try {
        wx.cloud.init({
          ...(cloud.env ? { env: cloud.env } : {}),
          traceUser: true,
        });
      } catch {
        // Ignore init error when running outside cloud-enabled DevTools
      }
    }
    this.syncSession();
  },

  async syncSession() {
    try {
      const res = await api.me();
      this.globalData.account = res.account || null;
      this.globalData.stats = res.stats || { rooms: 0, moments: 0 };
      if (!res.account && wx.getStorageSync('im_account_token')) {
        wx.removeStorageSync('im_account_token');
      }
    } catch {
      // Offline or backend not started yet
    }
  },

  setActiveRoom(slug, tab = 'wall') {
    this.globalData.activeRoomSlug = slug || '';
    this.globalData.activeRoomTab = tab;
    if (slug) wx.setStorageSync('im_active_slug', slug);
    else wx.removeStorageSync('im_active_slug');
  },

  bumpSavedCount(delta = 1) {
    const next = (this.globalData.savedCount || 0) + delta;
    this.globalData.savedCount = next;
    wx.setStorageSync('im_saved_count', next);
    return next;
  },
});

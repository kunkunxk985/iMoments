const api = require('../../utils/api');

Page({
  data: {
    room: null,
    roomDate: '',
    moments: [],
    rankedMoments: [],
    top3: [],
    me: { remaining: 5, used: 0 },
    stats: { moments: 0, participants: 0, likes: 0, votes: 0 },
    activeTab: 'wall',
    loading: false,
    uploading: false,
    awardLoading: false,
  },

  onLoad(options) {
    if (options?.slug) {
      if (options.code) api.saveRoomCode(options.slug, options.code);
      getApp().setActiveRoom(options.slug, options.tab || 'wall');
    }
  },

  onShow() {
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ selected: 1 });
    }
    const app = getApp();
    this.setData({ activeTab: app.globalData.activeRoomTab || 'wall' });
    this.loadRoom();
  },

  onPullDownRefresh() {
    this.loadRoom().finally(() => wx.stopPullDownRefresh());
  },

  onShareAppMessage() {
    const { room } = this.data;
    if (!room) return { title: '拾光相册 · 一起收集高光瞬间', path: '/pages/home/index' };
    const codePart = room.code ? `&code=${room.code}` : '';
    return {
      title: `邀请你加入「${room.title}」实时相册`,
      path: `/pages/room/index?slug=${room.slug}${codePart}`,
      imageUrl: room.cover_url || undefined,
    };
  },

  async loadRoom() {
    const app = getApp();
    let slug = app.globalData.activeRoomSlug;
    this.setData({ loading: true });
    try {
      if (!slug) {
        const list = await api.rooms();
        const first = (list.unlocked || [])[0] || (list.rooms || [])[0];
        if (!first) {
          this.setData({ room: null, moments: [] });
          return;
        }
        slug = first.slug;
        app.setActiveRoom(slug, this.data.activeTab);
      }
      const res = await api.roomDetail(slug);
      const moments = res.moments || [];
      const ranked = [...moments].sort((a, b) =>
        res.room.mode === 'gentle'
          ? (b.likes - a.likes)
          : ((b.votes || 0) - (a.votes || 0)) || (b.likes - a.likes)
      );
      const roomDate = (res.room.created_at || '').slice(0, 10).replace(/-/g, '.');
      this.setData({
        room: res.room,
        roomDate,
        moments,
        rankedMoments: ranked,
        top3: ranked.slice(0, 3),
        me: res.me || { remaining: 5, used: 0 },
        stats: res.stats || { moments: moments.length, participants: 0, likes: 0, votes: 0 },
      });
    } catch {
      wx.showToast({ title: '加载活动失败', icon: 'none' });
    } finally {
      this.setData({ loading: false });
    }
  },

  switchViewTab(e) {
    const tab = e.currentTarget.dataset.tab;
    getApp().globalData.activeRoomTab = tab;
    this.setData({ activeTab: tab });
  },

  copyRoomCode() {
    const code = this.data.room?.code;
    if (!code) return;
    wx.setClipboardData({ data: code });
  },

  previewPhoto(e) {
    const current = e.currentTarget.dataset.url;
    const urls = this.data.moments.map(m => m.original_url || m.image_url).filter(Boolean);
    if (!current || !urls.length) return;
    wx.previewImage({ current, urls });
  },

  async ensureLoggedIn() {
    const app = getApp();
    if (app.globalData.account) return app.globalData.account;
    const res = await api.wechatLogin();
    app.globalData.account = res.account;
    return res.account;
  },

  async handleInteract(e) {
    const { id, active } = e.currentTarget.dataset;
    const { room } = this.data;
    if (!room) return;
    try {
      await this.ensureLoggedIn();
      wx.vibrateShort({ type: 'light' });
      if (room.mode === 'gentle') {
        await api.toggleLike(room.slug, id);
      } else {
        await api.toggleVote(room.slug, id, !active);
      }
      await this.loadRoom();
    } catch (err) {
      wx.showToast({
        title: err.code === 'no_ballots_left' ? '5 票已投完，可取消后再改投' : '操作失败',
        icon: 'none',
      });
    }
  },

  async handleUploadPhoto() {
    const { room, uploading } = this.data;
    if (!room || uploading) return;
    try {
      const account = await this.ensureLoggedIn();
      wx.chooseMedia({
        count: 9,
        mediaType: ['image'],
        sourceType: ['album', 'camera'],
        sizeType: ['original'],
        success: async mediaRes => {
          const files = mediaRes.tempFiles || [];
          if (!files.length) return;
          this.setData({ uploading: true });
          wx.showLoading({ title: `正在上传 0/${files.length}`, mask: true });
          const defaultTag = (room.tags && room.tags[0]) || '精彩瞬间';
          let okCount = 0;
          for (let i = 0; i < files.length; i++) {
            wx.showLoading({ title: `正在上传 ${i + 1}/${files.length}`, mask: true });
            const f = files[i];
            try {
              const info = await new Promise(resolve => {
                wx.getImageInfo({
                  src: f.tempFilePath,
                  success: resolve,
                  fail: () => resolve({ width: 1200, height: 1600 }),
                });
              });
              await api.uploadPhoto({
                slug: room.slug,
                filePath: f.tempFilePath,
                size: f.size,
                width: info.width,
                height: info.height,
                tag: defaultTag,
                authorName: account.display_name,
              });
              okCount++;
            } catch { /* continue next photo */ }
          }
          wx.hideLoading();
          this.setData({ uploading: false });
          wx.showToast({ title: `已上传 ${okCount} 张原图`, icon: 'success' });
          this.loadRoom();
        },
      });
    } catch {
      wx.showToast({ title: '请先登录后上传', icon: 'none' });
    }
  },

  async handleReveal() {
    const { room } = this.data;
    if (!room) return;
    try {
      await this.ensureLoggedIn();
      await api.revealRoom(room.slug);
      wx.showToast({ title: '已揭晓开奖', icon: 'success' });
      this.loadRoom();
    } catch {
      wx.showToast({ title: '揭晓失败', icon: 'none' });
    }
  },

  async handleAiAward() {
    const { room, awardLoading } = this.data;
    if (!room || awardLoading) return;
    this.setData({ awardLoading: true });
    try {
      await this.ensureLoggedIn();
      await api.aiAward(room.slug);
      await this.loadRoom();
    } catch {
      wx.showToast({ title: '请先在后端配置 AI 密钥', icon: 'none' });
    } finally {
      this.setData({ awardLoading: false });
    }
  },

  goCreate() {
    wx.switchTab({ url: '/pages/create/index' });
  },
});

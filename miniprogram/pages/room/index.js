const api = require('../../utils/api');
const ICONS = require('../../utils/icons');

function splitMasonry(list) {
  const left = [];
  const right = [];
  let leftH = 0;
  let rightH = 0;
  for (const item of list) {
    const ratio = item.width > 0 && item.height > 0 ? Math.min(1.65, Math.max(0.65, item.height / item.width)) : 1.25;
    if (leftH <= rightH) {
      left.push(item);
      leftH += ratio;
    } else {
      right.push(item);
      rightH += ratio;
    }
  }
  return { left, right };
}

Page({
  data: {
    icons: ICONS,
    room: null,
    roomDate: '',
    moments: [],
    activeTag: 'all',
    filteredMoments: [],
    leftCol: [],
    rightCol: [],
    rankedMoments: [],
    top1: null,
    top23: [],
    restRanked: [],
    me: { remaining: 5, used: 0 },
    stats: { moments: 0, participants: 0, likes: 0, votes: 0 },
    activeTab: 'wall',
    loading: false,
    uploading: false,
    awardLoading: false,
    detailMoment: null,
    detailComments: [],
    commentDraft: '',
    sendingComment: false,
  },

  onLoad(options) {
    if (options?.slug) {
      if (options.code) api.saveRoomCode(options.slug, options.code);
      getApp().setActiveRoom(options.slug, options.tab || 'wall');
    }
  },

  onShow() {
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ selected: 1, visible: true });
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

  applyFilter(moments, tag) {
    const filtered = tag === 'all' ? moments : moments.filter(m => m.tag === tag);
    const { left, right } = splitMasonry(filtered);
    this.setData({
      activeTag: tag,
      filteredMoments: filtered,
      leftCol: left,
      rightCol: right,
    });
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
          this.setData({ room: null, moments: [], filteredMoments: [], leftCol: [], rightCol: [] });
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
      const nextDetail = this.data.detailMoment
        ? (moments.find(m => m.id === this.data.detailMoment.id) || null)
        : null;

      this.setData({
        room: res.room,
        roomDate,
        moments,
        rankedMoments: ranked,
        top1: ranked[0] || null,
        top23: ranked.slice(1, 3),
        restRanked: ranked.slice(3),
        me: res.me || { remaining: 5, used: 0 },
        stats: res.stats || { moments: moments.length, participants: 0, likes: 0, votes: 0 },
        detailMoment: nextDetail,
      });
      this.applyFilter(moments, this.data.activeTag);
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

  selectTag(e) {
    const tag = e.currentTarget.dataset.tag;
    this.applyFilter(this.data.moments, tag);
  },

  copyRoomCode() {
    const code = this.data.room?.code;
    if (!code) return;
    wx.setClipboardData({ data: code });
  },

  async openDetail(e) {
    const id = e.currentTarget.dataset.id;
    const found = this.data.moments.find(m => m.id === id);
    if (!found || !this.data.room) return;
    this.toggleTabBar(false);
    this.setData({ detailMoment: found, detailComments: [], commentDraft: '' });
    try {
      const res = await api.momentDetail(this.data.room.slug, id);
      this.setData({
        detailMoment: res.moment || found,
        detailComments: res.comments || [],
      });
    } catch { /* keep preview */ }
  },

  closeDetail() {
    this.toggleTabBar(true);
    this.setData({ detailMoment: null, detailComments: [], commentDraft: '' });
  },

  // 自定义 tabbar 由框架独立渲染在页面之上，z-index 抢不过它 —— 抽屉打开时必须显式隐藏
  toggleTabBar(visible) {
    const bar = typeof this.getTabBar === 'function' ? this.getTabBar() : null;
    if (bar && typeof bar.setData === 'function') bar.setData({ visible });
  },


  noop() {},

  previewDetailFull() {
    const cur = this.data.detailMoment;
    if (!cur) return;
    const current = cur.original_url || cur.image_url;
    const urls = this.data.moments.map(m => m.original_url || m.image_url).filter(Boolean);
    wx.previewImage({ current, urls });
  },

  saveDetailOriginal() {
    const cur = this.data.detailMoment;
    const url = cur?.original_url || cur?.image_url;
    if (!url) return;
    wx.showLoading({ title: '正在保存原图…', mask: true });
    wx.downloadFile({
      url,
      success(dl) {
        if (dl.statusCode !== 200) {
          wx.hideLoading();
          wx.showToast({ title: '下载失败', icon: 'none' });
          return;
        }
        wx.saveImageToPhotosAlbum({
          filePath: dl.tempFilePath,
          success() {
            wx.hideLoading();
            getApp().bumpSavedCount(1);
            wx.showToast({ title: '原图已存入相册', icon: 'success' });
          },
          fail(err) {
            wx.hideLoading();
            if (String(err?.errMsg || '').includes('auth deny')) {
              wx.showModal({
                title: '需要相册权限',
                content: '请在设置中开启「保存到相册」权限',
                success: r => { if (r.confirm) wx.openSetting(); },
              });
            } else {
              wx.showToast({ title: '保存失败', icon: 'none' });
            }
          },
        });
      },
      fail() {
        wx.hideLoading();
        wx.showToast({ title: '下载失败', icon: 'none' });
      },
    });
  },

  onCommentInput(e) {
    this.setData({ commentDraft: e.detail.value });
  },

  async sendComment() {
    const body = (this.data.commentDraft || '').trim();
    const { room, detailMoment, sendingComment } = this.data;
    if (!body || !room || !detailMoment || sendingComment) return;
    this.setData({ sendingComment: true });
    try {
      const account = await this.ensureLoggedIn();
      const res = await api.postComment(room.slug, detailMoment.id, body, account.display_name);
      this.setData({
        commentDraft: '',
        detailComments: [...this.data.detailComments, res.comment],
      });
      wx.showToast({ title: '短评已发送', icon: 'success' });
    } catch {
      wx.showToast({ title: '发送失败', icon: 'none' });
    } finally {
      this.setData({ sendingComment: false });
    }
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
      const tags = Array.isArray(room.tags) && room.tags.length ? room.tags : ['精彩瞬间'];
      const chosenTag = await new Promise(resolve => {
        if (tags.length === 1) return resolve(tags[0]);
        wx.showActionSheet({
          alertText: '选择照片所属分栏',
          itemList: tags,
          success: res => resolve(tags[res.tapIndex] || tags[0]),
          fail: () => resolve(null),
        });
      });
      if (!chosenTag) return;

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
                tag: chosenTag,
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
    wx.navigateTo({ url: '/pages/create/index' });
  },
});

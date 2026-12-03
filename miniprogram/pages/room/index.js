const api = require('../../utils/api');
const ICONS = require('../../utils/icons');
const { vibrateLight } = require('../../utils/haptics');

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
    sheetDetent: 'medium',
    sheetDragging: false,
    sheetDragY: 0,
    sheetStyle: '',
    sheetVisible: false,
  },

  onLoad(options) {
    if (options?.slug) {
      if (options.code) api.saveRoomCode(options.slug, options.code);
      getApp().setActiveRoom(options.slug, options.tab || 'wall');
    }
  },

  onShow() {
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ selected: 1, visible: !this.data.detailMoment });
    }
    const app = getApp();
    this.setData({ activeTab: app.globalData.activeRoomTab || 'wall' });
    this.loadRoom();
  },

  onUnload() {
    clearTimeout(this._openTimer);
    clearTimeout(this._closeTimer);
  },

  onPullDownRefresh() {
    if (this.data.detailMoment || Date.now() - (this._sheetDismissedAt || 0) < 800) {
      wx.stopPullDownRefresh();
      return;
    }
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

  getRpxRatio() {
    try {
      const w = (wx.getWindowInfo && wx.getWindowInfo().windowWidth)
        || (wx.getSystemInfoSync && wx.getSystemInfoSync().windowWidth)
        || 390;
      return w / 750;
    } catch {
      return 390 / 750;
    }
  },

  async openDetail(e) {
    const id = e.currentTarget.dataset.id;
    const found = this.data.moments.find(m => m.id === id);
    if (!found || !this.data.room) return;
    clearTimeout(this._openTimer);
    clearTimeout(this._closeTimer);
    this._closingSheet = false;
    this.toggleTabBar(false);
    this.setData({
      detailMoment: found,
      detailComments: [],
      commentDraft: '',
      sheetDetent: 'medium',
      sheetDragging: false,
      sheetDragY: 0,
      sheetStyle: '',
      sheetVisible: false,
    });
    this._openTimer = setTimeout(() => {
      if (this.data.detailMoment) this.setData({ sheetVisible: true });
    }, 20);
    try {
      const res = await api.momentDetail(this.data.room.slug, id);
      this.setData({
        detailMoment: res.moment || found,
        detailComments: res.comments || [],
      });
    } catch { /* keep preview */ }
  },

  closeDetail() {
    if (!this.data.detailMoment || this._closingSheet) return;
    this._closingSheet = true;
    this._sheetDismissedAt = Date.now();
    clearTimeout(this._openTimer);
    clearTimeout(this._closeTimer);

    const exitStyle = this.data.sheetDragY > 0
      ? `transform: translateY(${Math.max(this.data.sheetDragY + 60, 120)}px);`
      : '';

    this.setData({
      sheetVisible: false,
      sheetDragging: false,
      sheetStyle: exitStyle,
    });

    this._closeTimer = setTimeout(() => {
      this._closingSheet = false;
      this.toggleTabBar(true);
      this.setData({
        detailMoment: null,
        detailComments: [],
        commentDraft: '',
        sheetDetent: 'medium',
        sheetDragging: false,
        sheetDragY: 0,
        sheetStyle: '',
        sheetVisible: false,
      });
    }, 145);
  },

  toggleSheetDetent() {
    const next = this.data.sheetDetent === 'medium' ? 'large' : 'medium';
    this.setData({
      sheetDetent: next,
      sheetDragging: false,
      sheetDragY: 0,
      sheetStyle: '',
    });
  },

  onSheetTouchStart(e) {
    const touch = e.touches?.[0] || e.changedTouches?.[0];
    if (!touch) return;
    this._sheetStartY = touch.clientY;
    this._sheetDragDelta = 0;
    this._sheetMoved = false;
  },

  onSheetTouchMove(e) {
    const touch = e.touches?.[0] || e.changedTouches?.[0];
    if (!touch || this._sheetStartY == null) return;
    const dy = touch.clientY - this._sheetStartY;
    this._sheetDragDelta = dy;
    if (Math.abs(dy) < 2 && !this._sheetMoved) return;
    this._sheetMoved = true;

    let sheetStyle = '';
    if (dy >= 0) {
      sheetStyle = `transform: translateY(${Math.round(dy)}px);`;
    } else if (this.data.sheetDetent === 'medium') {
      const winH = (wx.getWindowInfo && wx.getWindowInfo().windowHeight)
        || (wx.getSystemInfoSync && wx.getSystemInfoSync().windowHeight)
        || 753;
      const maxExpand = Math.round(winH * 0.26);
      const expand = Math.min(maxExpand, Math.round(-dy));
      sheetStyle = `height: calc(62vh + ${expand}px);`;
    }

    this.setData({
      sheetDragging: true,
      sheetDragY: dy > 0 ? Math.round(dy) : 0,
      sheetStyle,
    });
  },

  onSheetTouchEnd(e) {
    if (this._sheetStartY == null) return;
    let dy = this._sheetDragDelta || 0;
    if (!this._sheetMoved && e.changedTouches?.[0]) {
      dy = e.changedTouches[0].clientY - this._sheetStartY;
    }
    this._sheetStartY = null;
    this._sheetDragDelta = 0;

    if (!this._sheetMoved && Math.abs(dy) < 8) {
      if (this.data.sheetDragging) {
        this.setData({ sheetDragging: false, sheetDragY: 0, sheetStyle: '' });
      }
      return;
    }
    this._sheetMoved = false;

    const thresholdPx = 96 * this.getRpxRatio();
    if (this.data.sheetDetent === 'medium') {
      if (dy > thresholdPx) {
        this.closeDetail();
      } else if (dy < -thresholdPx) {
        this.setData({ sheetDetent: 'large', sheetDragging: false, sheetDragY: 0, sheetStyle: '' });
      } else {
        this.setData({ sheetDragging: false, sheetDragY: 0, sheetStyle: '' });
      }
      return;
    }

    if (dy > thresholdPx * 2.5) {
      this.closeDetail();
    } else if (dy > thresholdPx) {
      this.setData({ sheetDetent: 'medium', sheetDragging: false, sheetDragY: 0, sheetStyle: '' });
    } else {
      this.setData({ sheetDragging: false, sheetDragY: 0, sheetStyle: '' });
    }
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
      if (room.mode === 'gentle') {
        await api.toggleLike(room.slug, id);
      } else {
        await api.toggleVote(room.slug, id, !active);
      }
      vibrateLight();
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
          if (okCount > 0) vibrateLight();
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

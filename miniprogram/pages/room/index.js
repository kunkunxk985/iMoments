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

function permissionDenied(err) {
  return /auth.*den(y|ied)|permission|authorize.*fail|access denied|无权限/i.test(err?.errMsg || '');
}

function emptyRoom() {
  return {
    room: null, roomDate: '', activeTag: 'all', leftCol: [], rightCol: [],
    top1: null, top23: [], restRanked: [], me: {}, stats: {},
    uploadCount: 0, placeDraft: '', storyDraft: '',
    loading: false, deleting: false, deleteBusy: false, awardLoading: false, uploading: false,
    detailMoment: null, detailFullReady: false, detailComments: [], commentDraft: '', sendingComment: false,
    sheetDetent: 'medium', sheetDragging: false, sheetDragY: 0, sheetStyle: '', sheetVisible: false,
  };
}

function card({ id, author_name, thumb_url, image_url, tag, liked, voted, likes, votes }) {
  return { id, author_name, thumb_url: thumb_url || image_url, tag, liked, voted, likes, votes };
}

Page({
  data: { icons: ICONS, activeTab: 'wall', winHeight: 753, ...emptyRoom() },

  resetRoom(slug) {
    if (this.data.uploading) wx.hideLoading();
    clearTimeout(this._openTimer);
    clearTimeout(this._closeTimer);
    this._closingSheet = false;
    this._sheetStartY = null;
    this._session = { slug };
    this._moments = [];
    this._me = { remaining: 5, used: 0 };
    this._stats = { moments: 0, participants: 0, likes: 0, votes: 0 };
    this._momentsRev = 0;
    this._projCache = {};
    this.setData({ ...emptyRoom(), activeTab: getApp().globalData.activeRoomTab || 'wall' });
    this.toggleTabBar(true);
  },

  current(session) {
    return !!session && session === this._session && session.slug === getApp().globalData.activeRoomSlug;
  },

  leaveRoom(message, forget = true) {
    if (forget) api.forgetRoom(this._session.slug);
    getApp().setActiveRoom('');
    this.resetRoom('');
    wx.switchTab({ url: '/pages/home/index' });
    wx.showToast({ title: message, icon: 'none' });
  },

  onLoad(options) {
    const metrics = this.getWindowMetrics();
    this.setData({ winHeight: metrics.winHeight });
    if (options?.slug) {
      if (options.code) api.saveRoomCode(options.slug, options.code);
      getApp().setActiveRoom(options.slug, options.tab || 'wall');
    }
  },

  onShow() {
    if (typeof ICONS.pick === 'function') this.setData({ icons: ICONS.pick() });
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ selected: 1, visible: !this.data.detailMoment && !this.data.uploadCount });
    }
    const app = getApp();
    this.setData({ activeTab: app.globalData.activeRoomTab || 'wall' });
    return this.loadRoom();
  },

  onUnload() {
    if (this.data.uploading) wx.hideLoading();
    this._session = null;
    clearTimeout(this._openTimer);
    clearTimeout(this._closeTimer);
  },

  onPullDownRefresh() {
    if (this.data.detailMoment || this.data.uploadCount || Date.now() - (this._sheetDismissedAt || 0) < 800) {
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

  // 原图和完整元数据留在逻辑层，仅传递当前视图需要的卡片，并按数据版本缓存投影结果。
  projection(room, tab, tag) {
    const rev = this._momentsRev || 0;
    const key = `${rev}:${tab}:${tag}:${room.mode}:${room.revealed ? 1 : 0}`;
    if (this._projCache?.[key]) return this._projCache[key];
    let result;
    if (tab === 'rank') {
      const ranked = [...this._moments].sort((a, b) => room.mode === 'gentle'
        ? b.likes - a.likes
        : ((b.votes || 0) - (a.votes || 0)) || (b.likes - a.likes)).map(card);
      result = { leftCol: [], rightCol: [], top1: ranked[0] || null, top23: ranked.slice(1, 3), restRanked: ranked.slice(3) };
    } else {
      const filtered = tag === 'all' ? this._moments : this._moments.filter(m => m.tag === tag);
      const { left, right } = splitMasonry(filtered);
      result = { leftCol: left.map(card), rightCol: right.map(card), top1: null, top23: [], restRanked: [] };
    }
    this._projCache = this._projCache || {};
    this._projCache[key] = result;
    return result;
  },

  applyRoomPayload(res) {
    const { room, moments = [] } = res;
    this._moments = moments;
    this._me = { ...(res.me || { remaining: 5, used: 0 }) };
    this._stats = { ...(res.stats || { moments: moments.length, participants: 0, likes: 0, votes: 0 }) };
    this._momentsRev = (this._momentsRev || 0) + 1;
    this._projCache = {};
    const { activeTab, activeTag, detailMoment } = this.data;
    const tag = room.tags?.includes(activeTag) ? activeTag : 'all';
    this.setData({
      room, roomDate: (room.created_at || '').slice(0, 10).replace(/-/g, '.'),
      activeTag: tag, ...this.projection(room, activeTab, tag),
      me: { ...this._me },
      stats: { ...this._stats },
      loading: false,
    });
    if (detailMoment) {
      const next = moments.find(m => m.id === detailMoment.id);
      if (next) this.setData({ detailMoment: next });
      else this.closeDetail();
    }
  },

  async loadRoom() {
    const app = getApp();
    let slug = app.globalData.activeRoomSlug;
    if (this._session?.slug !== slug || !this._session) this.resetRoom(slug);
    const session = this._session;
    const request = {};
    session.request = request;
    const latest = () => this.current(session) && session.request === request;

    const cached = slug && !this._moments.length && typeof api.peekRoomDetail === 'function'
      ? api.peekRoomDetail(slug)
      : null;
    if (cached) {
      this.applyRoomPayload(cached);
    } else if (!this.data.room) {
      this.setData({ loading: true });
    }

    try {
      if (!slug) {
        const list = await api.rooms();
        if (!latest()) return;
        const first = list.unlocked?.[0] || list.rooms?.[0];
        if (!first) return;
        slug = session.slug = first.slug;
        app.setActiveRoom(slug, this.data.activeTab);
        const fast = typeof api.peekRoomDetail === 'function' ? api.peekRoomDetail(slug) : null;
        if (fast) this.applyRoomPayload(fast);
      }
      const res = await api.roomDetail(slug);
      if (!latest()) return;
      this.applyRoomPayload(res);
    } catch (err) {
      if (!latest()) return;
      if (slug && (err.status === 403 || err.code === 'room_locked')) this.leaveRoom('口令失效，请重新加入');
      else if (slug && (err.status === 404 || err.code === 'not_found')) this.leaveRoom('活动不存在或已删除');
      else wx.showToast({ title: '加载失败，请下拉重试', icon: 'none' });
    } finally {
      if (latest()) this.setData({ loading: false });
    }
  },

  switchViewTab(e) {
    const tab = e.currentTarget.dataset.tab;
    const { room, activeTag } = this.data;
    if (!room || tab === this.data.activeTab) return;
    getApp().globalData.activeRoomTab = tab;
    this.setData({ activeTab: tab, ...this.projection(room, tab, activeTag) });
  },

  selectTag(e) {
    const tag = e.currentTarget.dataset.tag;
    if (this.data.room) this.setData({ activeTag: tag, ...this.projection(this.data.room, 'wall', tag) });
  },

  async handleDeleteRoom() {
    const { room, deleting, uploading, detailMoment } = this.data;
    const session = this._session;
    if (!room?.is_creator || deleting || uploading || this.data.uploadCount || session?.picking || detailMoment || !this.current(session)) return;
    this.setData({ deleting: true });
    let loggedIn = false;
    try {
      await this.ensureLoggedIn();
      loggedIn = true;
      if (!this.current(session)) return;
      const confirmed = await new Promise(resolve => wx.showModal({
        title: '删除活动？',
        content: `「${room.title}」及其中的所有照片和短评将无法恢复。`,
        confirmText: '删除',
        ...(typeof ICONS.modalDangerColor === 'function' ? { confirmColor: ICONS.modalDangerColor() } : {}),
        success: res => resolve(res.confirm),
        fail: () => resolve(false),
      }));
      if (!confirmed || !this.current(session) || !this.data.room?.is_creator) return;
      this.setData({ deleteBusy: true });
      await api.deleteRoom(room.slug);
      if (this.current(session)) this.leaveRoom('活动已删除', false);
    } catch (err) {
      if (!this.current(session)) return;
      if (!loggedIn) wx.showToast({ title: '请先登录后删除', icon: 'none' });
      else if (err.status === 404 || err.code === 'not_found') this.leaveRoom('活动不存在或已删除');
      else if (err.status === 403 || err.code === 'forbidden') {
        this.setData({ room: { ...this.data.room, is_creator: false } });
        wx.showToast({ title: '仅发起人可删除活动', icon: 'none' });
      } else wx.showToast({ title: '删除失败，请重试', icon: 'none' });
    } finally {
      if (this.current(session)) this.setData({ deleting: false, deleteBusy: false });
    }
  },

  copyRoomCode() {
    const code = this.data.room?.code;
    if (!code) return;
    wx.setClipboardData({ data: code });
  },

  getWindowMetrics() {
    if (this._metrics) return this._metrics;
    try {
      const info = (wx.getWindowInfo && wx.getWindowInfo())
        || (wx.getSystemInfoSync && wx.getSystemInfoSync())
        || {};
      const winWidth = info.windowWidth || 390;
      const winHeight = info.windowHeight || 753;
      this._metrics = { winWidth, winHeight, rpxRatio: winWidth / 750 };
    } catch {
      this._metrics = { winWidth: 390, winHeight: 753, rpxRatio: 390 / 750 };
    }
    return this._metrics;
  },

  getRpxRatio() {
    return this.getWindowMetrics().rpxRatio;
  },

  onDetailImgLoad() {
    if (!this.data.detailFullReady) this.setData({ detailFullReady: true });
  },

  async openDetail(e) {
    const id = e.currentTarget.dataset.id;
    const session = this._session;
    if (!this.current(session) || this.data.deleting || this.data.uploadCount || session.picking) return;
    const found = this._moments.find(m => m.id === id);
    if (!found || !this.data.room) return;
    clearTimeout(this._openTimer);
    clearTimeout(this._closeTimer);
    this._closingSheet = false;
    const sheet = {};
    session.sheet = sheet;
    const cachedDetail = typeof api.peekMomentDetail === 'function'
      ? api.peekMomentDetail(this.data.room.slug, id)
      : null;
    const cachedMoment = cachedDetail?.moment ? { ...found, ...cachedDetail.moment } : found;
    this.toggleTabBar(false);
    this.setData({
      detailMoment: cachedMoment,
      detailFullReady: !cachedMoment.image_url || cachedMoment.image_url === cachedMoment.thumb_url,
      sendingComment: false,
      detailComments: cachedDetail?.comments || [],
      commentDraft: '',
      sheetDetent: 'medium',
      sheetDragging: false,
      sheetDragY: 0,
      sheetStyle: '',
      sheetVisible: false,
    });
    this._openTimer = setTimeout(() => {
      if (this.data.detailMoment) this.setData({ sheetVisible: true });
    }, 16);
    try {
      const res = await api.momentDetail(this.data.room.slug, id);
      if (!this.current(session) || session.sheet !== sheet) return;
      const comments = res.comments || [];
      this.setData({
        detailMoment: this._moments.includes(found) ? { ...found, ...res.moment } : this.data.detailMoment,
        detailComments: comments.concat(this.data.detailComments.filter(c => !comments.some(m => m.id === c.id))),
      });
    } catch { /* keep preview */ }
  },

  onWxsSheetEnd({ dy = 0, moved = false, detent = 'medium' } = {}) {
    if (!moved && Math.abs(dy) < 8) return;
    const thresholdPx = 96 * this.getRpxRatio();
    if (detent === 'medium') {
      if (dy > thresholdPx) {
        this.closeDetail(dy);
      } else if (dy < -thresholdPx) {
        this.setData({ sheetDetent: 'large', sheetDragging: false, sheetDragY: 0, sheetStyle: '' });
      }
      return;
    }
    if (dy > thresholdPx * 2.5) {
      this.closeDetail(dy);
    } else if (dy > thresholdPx) {
      this.setData({ sheetDetent: 'medium', sheetDragging: false, sheetDragY: 0, sheetStyle: '' });
    }
  },

  closeDetail(dragY) {
    if (!this.data.detailMoment || this._closingSheet) return;
    this._session.sheet = null;
    this._closingSheet = true;
    this._sheetDismissedAt = Date.now();
    clearTimeout(this._openTimer);
    clearTimeout(this._closeTimer);

    const startY = typeof dragY === 'number' && dragY > 0 ? dragY : this.data.sheetDragY;
    const exitStyle = startY > 0
      ? `transform: translateY(${Math.max(Math.round(startY) + 60, 120)}px);`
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
        detailFullReady: false,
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
    const urls = this._moments.map(m => m.original_url || m.image_url).filter(Boolean);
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
            if (permissionDenied(err)) {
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
    const session = this._session;
    const sheet = session?.sheet;
    const active = () => this.current(session) && sheet && session.sheet === sheet;
    if (!active() || !body || !room || !detailMoment || sendingComment) return;
    this.setData({ sendingComment: true });
    try {
      const account = await this.ensureLoggedIn();
      if (!active()) return;
      const res = await api.postComment(room.slug, detailMoment.id, body, account.display_name);
      if (!active()) return;
      this.setData({
        commentDraft: '',
        detailComments: [...this.data.detailComments, res.comment],
      });
      wx.showToast({ title: '短评已发送', icon: 'success' });
    } catch {
      if (active()) wx.showToast({ title: '发送失败', icon: 'none' });
    } finally {
      if (active()) this.setData({ sendingComment: false });
    }
  },

  async ensureLoggedIn() {
    const app = getApp();
    if (app.globalData.account) return app.globalData.account;
    const res = await api.wechatLogin();
    if (!res?.account) throw new Error('login_failed');
    app.globalData.account = res.account;
    return res.account;
  },

  patchMomentPatch(id, updated, extra = {}) {
    const patch = { ...extra };
    const { activeTab, room, detailMoment } = this.data;
    if (activeTab === 'rank' && room) {
      Object.assign(patch, this.projection(room, 'rank', this.data.activeTag));
    } else {
      const li = (this.data.leftCol || []).findIndex(m => m.id === id);
      if (li >= 0) {
        patch[`leftCol[${li}].liked`] = updated.liked;
        patch[`leftCol[${li}].likes`] = updated.likes;
        patch[`leftCol[${li}].voted`] = updated.voted;
        patch[`leftCol[${li}].votes`] = updated.votes;
      } else {
        const ri = (this.data.rightCol || []).findIndex(m => m.id === id);
        if (ri >= 0) {
          patch[`rightCol[${ri}].liked`] = updated.liked;
          patch[`rightCol[${ri}].likes`] = updated.likes;
          patch[`rightCol[${ri}].voted`] = updated.voted;
          patch[`rightCol[${ri}].votes`] = updated.votes;
        }
      }
    }
    if (detailMoment && detailMoment.id === id) {
      patch['detailMoment.liked'] = updated.liked;
      patch['detailMoment.likes'] = updated.likes;
      patch['detailMoment.voted'] = updated.voted;
      patch['detailMoment.votes'] = updated.votes;
    }
    this.setData(patch);
  },

  async handleInteract(e) {
    const { id, active } = e.currentTarget.dataset;
    const { room } = this.data;
    const session = this._session;
    if (!this.current(session) || !room) return;
    const idx = this._moments.findIndex(m => m.id === id);
    const target = idx >= 0 ? this._moments[idx] : null;
    const isGentle = room.mode === 'gentle';

    if (target && !isGentle) {
      const wantVote = active !== undefined ? !active : !target.voted;
      if (wantVote && typeof this._me?.remaining === 'number' && this._me.remaining <= 0) {
        wx.showToast({ title: '5 票已投完，可取消后再改投', icon: 'none' });
        return;
      }
    }

    let snapshot = null;
    const prevRemaining = this._me?.remaining;
    const prevUsed = this._me?.used;
    const prevStatsLikes = this._stats?.likes;
    const prevStatsVotes = this._stats?.votes;

    try {
      await this.ensureLoggedIn();
      if (!this.current(session)) return;
      vibrateLight();

      if (target) {
        snapshot = { ...target };
        const extra = {};
        if (isGentle) {
          const nextLiked = !target.liked;
          const delta = nextLiked ? 1 : -1;
          target.liked = nextLiked;
          target.likes = Math.max(0, (Number(target.likes) || 0) + delta);
          if (typeof prevStatsLikes === 'number') {
            this._stats.likes = Math.max(0, prevStatsLikes + delta);
            extra['stats.likes'] = this._stats.likes;
          }
        } else {
          const nextVoted = active !== undefined ? !active : !target.voted;
          const delta = nextVoted ? 1 : -1;
          target.voted = nextVoted;
          if (typeof target.votes === 'number') target.votes = Math.max(0, target.votes + delta);
          if (typeof prevRemaining === 'number') {
            this._me.remaining = Math.max(0, prevRemaining - delta);
            extra['me.remaining'] = this._me.remaining;
          }
          if (typeof prevUsed === 'number') {
            this._me.used = Math.max(0, prevUsed + delta);
          }
          if (typeof prevStatsVotes === 'number') {
            this._stats.votes = Math.max(0, prevStatsVotes + delta);
            extra['stats.votes'] = this._stats.votes;
          }
        }
        this._momentsRev = (this._momentsRev || 0) + 1;
        this._projCache = {};
        this.patchMomentPatch(id, target, extra);
      }

      const res = isGentle
        ? await api.toggleLike(room.slug, id)
        : await api.toggleVote(room.slug, id, snapshot ? target.voted : !active);
      if (!this.current(session)) return;

      if (target && res) {
        const syncExtra = {};
        let changed = false;
        if (isGentle) {
          if (typeof res.liked === 'boolean' && res.liked !== target.liked) { target.liked = res.liked; changed = true; }
          if (typeof res.likes === 'number' && res.likes !== target.likes) { target.likes = res.likes; changed = true; }
        } else {
          if (typeof res.voted === 'boolean' && res.voted !== target.voted) { target.voted = res.voted; changed = true; }
          if (typeof res.votes === 'number' && res.votes !== target.votes) { target.votes = res.votes; changed = true; }
          if (typeof res.remaining === 'number' && res.remaining !== this._me.remaining) {
            this._me.remaining = res.remaining;
            syncExtra['me.remaining'] = res.remaining;
            changed = true;
          }
          if (typeof res.used === 'number' && res.used !== this._me.used) {
            this._me.used = res.used;
            syncExtra['me.used'] = res.used;
            changed = true;
          }
        }
        if (changed) {
          this._momentsRev = (this._momentsRev || 0) + 1;
          this._projCache = {};
          this.patchMomentPatch(id, target, syncExtra);
        }
      } else if (!target) {
        await this.loadRoom();
      }
    } catch (err) {
      if (!this.current(session)) return;
      if (snapshot && idx >= 0) {
        this._moments[idx] = snapshot;
        this._momentsRev = (this._momentsRev || 0) + 1;
        this._projCache = {};
        const rbExtra = {};
        if (typeof prevRemaining === 'number') {
          this._me.remaining = prevRemaining;
          rbExtra['me.remaining'] = prevRemaining;
        }
        if (typeof prevUsed === 'number') {
          this._me.used = prevUsed;
        }
        if (typeof prevStatsLikes === 'number') {
          this._stats.likes = prevStatsLikes;
          rbExtra['stats.likes'] = prevStatsLikes;
        }
        if (typeof prevStatsVotes === 'number') {
          this._stats.votes = prevStatsVotes;
          rbExtra['stats.votes'] = prevStatsVotes;
        }
        this.patchMomentPatch(id, snapshot, rbExtra);
      }
      wx.showToast({
        title: err.code === 'no_ballots_left' ? '5 票已投完，可取消后再改投' : '操作失败',
        icon: 'none',
      });
    }
  },

  async handleUploadPhoto() {
    const { room, uploading, deleting, detailMoment, uploadCount } = this.data;
    const session = this._session;
    if (!room || !this.current(session) || session.picking || uploading || deleting || detailMoment || uploadCount) return;
    session.picking = true;
    let account;
    try {
      account = await this.ensureLoggedIn();
      if (!this.current(session)) return;
      const tags = room.tags?.length ? room.tags : ['精彩瞬间'];
      const tag = tags.length === 1 ? tags[0] : await new Promise(resolve => wx.showActionSheet({
        alertText: '选择照片所属分栏', itemList: tags,
        success: res => resolve(tags[res.tapIndex]), fail: () => resolve(null),
      }));
      if (!tag || !this.current(session)) return;
      const { tempFiles } = await new Promise((resolve, reject) => wx.chooseMedia({
        count: 9, mediaType: ['image'], sourceType: ['album', 'camera'], sizeType: ['original'],
        success: resolve, fail: reject,
      }));
      if (!this.current(session) || !tempFiles?.length) return;
      session.batch = { files: tempFiles, slug: room.slug, tag, authorName: account.display_name };
      this.toggleTabBar(false);
      this.setData({ uploadCount: tempFiles.length, placeDraft: '', storyDraft: '' });
    } catch (err) {
      if (!this.current(session)) return;
      const message = err?.errMsg || '';
      if (!account) wx.showToast({ title: '请先登录后上传', icon: 'none' });
      else if (permissionDenied(err)) {
        wx.showModal({
          title: '需要相册或相机权限', content: '请在设置中允许访问相册或相机后重试。', confirmText: '去设置',
          success: res => { if (res.confirm && this.current(session)) wx.openSetting(); },
        });
      } else if (!/cancel/i.test(message)) wx.showToast({ title: '选择照片失败，请重试', icon: 'none' });
    } finally {
      session.picking = false;
    }
  },

  onPlaceInput(e) { this.setData({ placeDraft: e.detail.value }); },
  onStoryInput(e) { this.setData({ storyDraft: e.detail.value }); },

  cancelUpload() {
    if (!this.data.uploadCount) return;
    this._session.batch = null;
    this.setData({ uploadCount: 0, placeDraft: '', storyDraft: '' });
    this.toggleTabBar(true);
  },

  skipUpload() { return this.confirmUpload(true); },

  confirmUpload(skip) {
    const session = this._session;
    if (!this.current(session) || !session.batch) return;
    const { files, ...options } = session.batch;
    options.place = skip === true ? '' : this.data.placeDraft.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
    options.story = skip === true ? '' : this.data.storyDraft.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, '').trim();
    this.cancelUpload();
    return this.uploadBatch(session, files, options);
  },

  async uploadBatch(session, files, options) {
    if (!this.current(session) || this.data.uploading) return;
    this.setData({ uploading: true });
    const failed = [];
    const reasons = new Set();
    const total = files.length;
    // Kick off image dimension probes in parallel so each photo uploads immediately with 3 parallel slots.
    const infoPromises = files.map(file => new Promise(resolve => wx.getImageInfo({
      src: file.tempFilePath, success: resolve,
      fail: () => resolve({ width: 1200, height: 1600 }),
    })));
    for (const [index, file] of files.entries()) {
      if (!this.current(session)) return;
      wx.showLoading({ title: `正在上传 ${index + 1}/${total}`, mask: true });
      try {
        const info = (await infoPromises[index]) || { width: 1200, height: 1600 };
        if (!this.current(session)) return;
        await api.uploadPhoto({
          ...options, filePath: file.tempFilePath, size: file.size,
          width: info.width, height: info.height, imageType: info.type,
        });
      } catch (err) {
        failed.push(file);
        reasons.add(err.code === 'file_too_large' ? '照片过大'
          : err.code === 'unsupported_image' ? '不支持的图片格式' : '上传失败');
      }
    }
    if (!this.current(session)) return;
    wx.hideLoading();
    const count = total - failed.length;
    if (count) {
      vibrateLight();
      await this.loadRoom();
    }
    if (!this.current(session)) return;
    this.setData({ uploading: false });
    if (!failed.length) {
      wx.showToast({ title: `已上传 ${count} 张原图`, icon: 'success' });
      return;
    }
    wx.showModal({
      title: `${failed.length} 张上传失败`,
      content: `成功 ${count} 张，失败 ${failed.length} 张。${[...reasons].join('、')}。仅重试失败的照片？`,
      confirmText: '重试',
      success: res => { if (res.confirm) return this.uploadBatch(session, failed, options); },
    });
  },

  async handleReveal() {
    const { room } = this.data;
    const session = this._session;
    if (!this.current(session) || !room) return;
    try {
      await this.ensureLoggedIn();
      if (!this.current(session)) return;
      await api.revealRoom(room.slug);
      if (!this.current(session)) return;
      wx.showToast({ title: '已揭晓开奖', icon: 'success' });
      this.loadRoom();
    } catch {
      if (this.current(session)) wx.showToast({ title: '揭晓失败', icon: 'none' });
    }
  },

  async handleAiAward() {
    const { room, awardLoading } = this.data;
    const session = this._session;
    if (!this.current(session) || !room || awardLoading) return;
    this.setData({ awardLoading: true });
    try {
      await this.ensureLoggedIn();
      if (!this.current(session)) return;
      await api.aiAward(room.slug);
      if (!this.current(session)) return;
      await this.loadRoom();
    } catch {
      if (this.current(session)) wx.showToast({ title: '请先在后端配置 AI 密钥', icon: 'none' });
    } finally {
      if (this.current(session)) this.setData({ awardLoading: false });
    }
  },

  goCreate() {
    wx.navigateTo({ url: '/pages/create/index' });
  },
});

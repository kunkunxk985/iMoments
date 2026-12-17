const api = require('../../utils/api');
const ICONS = require('../../utils/icons');
const { vibrateLight } = require('../../utils/haptics');
const { parseRoomEntry } = require('../../utils/room-entry');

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

const MODE_LABELS = { gentle: '温柔共赏', ballot: '稀缺选票冲榜', blind: '盲盒开奖' };
const KEYBOARD_MAX_OFFSET_RPX = 600;

function roundRectPath(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

function wrapCanvasText(ctx, text, maxWidth, maxLines) {
  const chars = Array.from(String(text || '').replace(/\s+/g, ' ').trim());
  const lines = [];
  let line = '';
  for (const ch of chars) {
    const next = line + ch;
    if (ctx.measureText(next).width > maxWidth && line) {
      lines.push(line);
      line = ch;
      if (lines.length === maxLines) break;
    } else {
      line = next;
    }
  }
  if (lines.length < maxLines && line) lines.push(line);
  if (lines.length === maxLines) {
    const consumed = lines.join('').length;
    if (consumed < chars.length) {
      let last = lines[maxLines - 1];
      while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) last = last.slice(0, -1);
      lines[maxLines - 1] = `${last}…`;
    }
  }
  return lines;
}

// 2D Canvas 邀请海报：所有颜色取自 icons.js 的 posterPalette，页面 JS 不出现字面量颜色。
function drawInvitePoster(ctx, W, H, { room, roomDate, stats, palette: p, qr, qrImg }) {
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, p.bgStart);
  bg.addColorStop(1, p.bgEnd);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const glowA = ctx.createRadialGradient(W * 0.12, H * 0.06, 10, W * 0.12, H * 0.06, W * 0.8);
  glowA.addColorStop(0, p.glow);
  glowA.addColorStop(1, p.clear);
  ctx.fillStyle = glowA;
  ctx.fillRect(0, 0, W, H);

  const glowB = ctx.createRadialGradient(W * 0.92, H * 0.94, 10, W * 0.92, H * 0.94, W * 0.75);
  glowB.addColorStop(0, p.glow);
  glowB.addColorStop(1, p.clear);
  ctx.fillStyle = glowB;
  ctx.fillRect(0, 0, W, H);

  const cardX = 48;
  const cardY = 48;
  const cardW = W - 96;
  const cardH = H - 96;
  ctx.save();
  ctx.shadowColor = p.shadow;
  ctx.shadowBlur = 36;
  ctx.shadowOffsetY = 14;
  roundRectPath(ctx, cardX, cardY, cardW, cardH, 56);
  ctx.fillStyle = p.card;
  ctx.fill();
  ctx.restore();
  roundRectPath(ctx, cardX, cardY, cardW, cardH, 56);
  ctx.lineWidth = 2;
  ctx.strokeStyle = p.cardEdge;
  ctx.stroke();

  const padX = cardX + 30;
  const rightX = cardX + cardW - 30;
  const contentW = rightX - padX;

  ctx.font = '600 24px sans-serif';
  const badgeText = '拾光相册 · 实时相册';
  const badgeW = ctx.measureText(badgeText).width + 44;
  roundRectPath(ctx, padX, 104, badgeW, 50, 25);
  ctx.fillStyle = p.tintGold;
  ctx.fill();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = p.gold;
  ctx.fillText(badgeText, padX + 22, 130);

  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = p.ink;
  ctx.font = '700 56px sans-serif';
  const titleLines = wrapCanvasText(ctx, room.title || '拾光相册', contentW, 2);
  let y = 240;
  for (const line of titleLines) {
    ctx.fillText(line, padX, y);
    y += 70;
  }

  ctx.font = '400 26px sans-serif';
  ctx.fillStyle = p.inkSoft;
  const tagLines = wrapCanvasText(ctx, room.tagline || '实时收集现场照片，投票选出今天最动人的瞬间', contentW, 2);
  y = titleLines.length > 1 ? 372 : 306;
  for (const line of tagLines) {
    ctx.fillText(line, padX, y);
    y += 40;
  }

  const metaY = Math.max(436, y + 36);
  ctx.font = '600 26px sans-serif';
  ctx.fillStyle = p.ink;
  ctx.fillText(`${roomDate || ''} · ${Number(stats?.moments ?? room.moment_count ?? 0)} 张照片`, padX, metaY);
  ctx.textAlign = 'right';
  ctx.fillStyle = p.gold;
  ctx.fillText(MODE_LABELS[room.mode] || '实时相册', rightX, metaY);
  ctx.textAlign = 'left';

  const dividerY = metaY + 26;
  ctx.strokeStyle = p.line;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(padX, dividerY);
  ctx.lineTo(rightX, dividerY);
  ctx.stroke();

  const codeLabelY = dividerY + 52;
  if (room.code) {
    const codeText = String(room.code);
    ctx.font = '500 24px sans-serif';
    ctx.fillStyle = p.inkSoft;
    ctx.fillText('活动口令', padX, codeLabelY);
    ctx.font = codeText.length > 5 ? '700 46px sans-serif' : '700 62px sans-serif';
    ctx.fillStyle = p.gold;
    ctx.fillText(codeText, padX, codeLabelY + 68);
    ctx.textAlign = 'right';
    ctx.font = '400 23px sans-serif';
    ctx.fillStyle = p.inkSoft;
    ctx.fillText('扫码或输入口令', rightX, codeLabelY + 34);
    ctx.fillText('即可加入实时相册', rightX, codeLabelY + 68);
    ctx.textAlign = 'left';
  } else {
    ctx.font = '500 24px sans-serif';
    ctx.fillStyle = p.inkSoft;
    ctx.fillText('公开活动', padX, codeLabelY);
    ctx.font = '700 40px sans-serif';
    ctx.fillStyle = p.gold;
    ctx.fillText('扫码直达活动相册', padX, codeLabelY + 58);
  }

  const frameW = 448;
  const frameX = (W - frameW) / 2;
  const frameY = Math.max(636, dividerY + 158);
  const frameH = 398;
  roundRectPath(ctx, frameX, frameY, frameW, frameH, 36);
  ctx.fillStyle = p.qrBg;
  ctx.fill();
  ctx.strokeStyle = p.line;
  ctx.lineWidth = 2;
  ctx.stroke();

  const qrSize = 256;
  const qrX = (W - qrSize) / 2;
  const qrY = frameY + 26;
  if (qrImg) {
    ctx.drawImage(qrImg, qrX, qrY, qrSize, qrSize);
  } else {
    roundRectPath(ctx, qrX, qrY, qrSize, qrSize, 28);
    ctx.fillStyle = p.qrPlaceholderBg;
    ctx.fill();
    ctx.strokeStyle = p.line;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.fillStyle = p.qrInk;
    ctx.font = '700 34px sans-serif';
    ctx.fillText('小程序码', W / 2, qrY + 110);
    ctx.fillStyle = p.qrSoft;
    ctx.font = '400 22px sans-serif';
    ctx.fillText(qr && qr.mode === 'fallback' ? '开发模式 · 扫码直达' : '扫码直达活动相册', W / 2, qrY + 152);
    ctx.font = '400 19px sans-serif';
    ctx.fillText(String((qr && qr.scene) || room.slug || '').slice(0, 22), W / 2, qrY + 188);
    ctx.textAlign = 'left';
  }
  ctx.textAlign = 'center';
  ctx.font = '500 22px sans-serif';
  ctx.fillStyle = p.qrSoft;
  ctx.fillText('长按识别小程序码 · 直达活动相册', W / 2, frameY + frameH - 28);
  ctx.textAlign = 'left';

  ctx.font = '600 24px sans-serif';
  ctx.fillStyle = p.gold;
  ctx.fillText('拾光相册 · iMoments', padX, 1112);
  ctx.textAlign = 'right';
  ctx.font = '400 22px sans-serif';
  ctx.fillStyle = p.inkSoft;
  ctx.fillText('邀请你一起收集高光瞬间', rightX, 1112);
  ctx.textAlign = 'left';
}

function loadCanvasImage(canvas, src) {
  return new Promise(resolve => {
    if (!canvas || typeof canvas.createImage !== 'function' || !src) { resolve(null); return; }
    try {
      const img = canvas.createImage();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    } catch { resolve(null); }
  });
}

function dataUrlToFile(dataUrl, name) {
  const match = /^data:image\/(?:png|jpe?g);base64,(.+)$/i.exec(String(dataUrl || ''));
  if (!match) return Promise.resolve('');
  return new Promise(resolve => {
    try {
      const fs = wx.getFileSystemManager();
      const filePath = `${wx.env.USER_DATA_PATH}/${name}`;
      fs.writeFile({
        filePath, data: match[1], encoding: 'base64',
        success: () => resolve(filePath),
        fail: () => resolve(''),
      });
    } catch { resolve(''); }
  });
}

function emptyRoom() {
  return {
    room: null, roomDate: '', activeTag: 'all', leftCol: [], rightCol: [],
    top1: null, top23: [], restRanked: [], me: {}, stats: {},
    uploadCount: 0, placeDraft: '', storyDraft: '',
    loading: false, deleting: false, deleteBusy: false, awardLoading: false, uploading: false,
    inviteOpen: false, posterOpen: false, posterLoading: false, posterPath: '',
    detailMoment: null, detailFullReady: false, detailComments: [], commentDraft: '', sendingComment: false,
    detailIndex: -1, detailTotal: 0, detailCursor: '', detailEpoch: 0,
    sheetDetent: 'medium', sheetDragging: false, sheetDragY: 0, sheetStyle: '', sheetVisible: false,
    keyboardOffset: 0,
  };
}

function card({ id, author_name, thumb_url, image_url, tag, liked, voted, likes, votes }) {
  return { id, author_name, thumb_url: thumb_url || image_url, tag, liked, voted, likes, votes };
}

function concealBlind(moment, room) {
  if (!moment || room?.mode !== 'blind' || room.revealed) return moment;
  return { ...moment, votes: null, rank: null };
}

function imageReady(moment) {
  return !moment?.image_url || moment.image_url === moment.thumb_url;
}

Page({
  data: { icons: ICONS, activeTab: 'wall', winHeight: 753, ...emptyRoom() },

  resetRoom(slug) {
    if (this.data.uploading) wx.hideLoading();
    clearTimeout(this._openTimer);
    clearTimeout(this._closeTimer);
    this._closingSheet = false;
    this._sheetStartY = null;
    clearTimeout(this._prefetchTimer);
    this._prefetchInflight = new Set();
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
    const entry = parseRoomEntry(options);
    if (entry) {
      if (entry.code) api.saveRoomCode(entry.slug, entry.code);
      getApp().setActiveRoom(entry.slug, options?.tab || 'wall');
    }
  },

  onShow() {
    if (typeof ICONS.pick === 'function') this.setData({ icons: ICONS.pick() });
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ selected: 1, visible: !this.data.detailMoment && !this.data.uploadCount && !this.data.inviteOpen });
    }
    const app = getApp();
    this.setData({ activeTab: app.globalData.activeRoomTab || 'wall' });
    return this.loadRoom();
  },

  onHide() {
    this.resetKeyboardOffset();
  },

  onUnload() {
    if (this.data.uploading) wx.hideLoading();
    this._session = null;
    clearTimeout(this._openTimer);
    clearTimeout(this._closeTimer);
    clearTimeout(this._prefetchTimer);
    this._prefetchInflight = new Set();
    this.resetKeyboardOffset();
  },

  onPullDownRefresh() {
    if (this.data.detailMoment || this.data.uploadCount || this.data.inviteOpen || Date.now() - (this._sheetDismissedAt || 0) < 800) {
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
      if (next) {
        this.setData({ detailMoment: concealBlind(next, room) });
        this.refreshDetailPager();
      } else this.closeDetail();
    }
  },

  detailSequence() {
    const room = this.data.room;
    const moments = this._moments || [];
    if (!room) return [];
    if (this.data.activeTab === 'rank') {
      if (room.mode === 'blind' && !room.revealed) return [];
      return [...moments].sort((a, b) => room.mode === 'gentle'
        ? b.likes - a.likes
        : ((b.votes || 0) - (a.votes || 0)) || (b.likes - a.likes));
    }
    const tag = this.data.activeTag;
    return tag && tag !== 'all' ? moments.filter(m => m.tag === tag) : moments.slice();
  },

  refreshDetailPager() {
    if (!this.data.detailMoment) return;
    const list = this.detailSequence();
    const index = list.findIndex(m => String(m.id) === String(this.data.detailMoment.id));
    this.setData({
      detailIndex: index,
      detailTotal: list.length,
      detailCursor: index >= 0 ? `${index + 1} / ${list.length}` : '',
    });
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
    this.refreshDetailPager();
  },

  selectTag(e) {
    const tag = e.currentTarget.dataset.tag;
    if (this.data.room) this.setData({ activeTag: tag, ...this.projection(this.data.room, 'wall', tag) });
    this.refreshDetailPager();
  },

  async handleDeleteRoom() {
    const { room, deleting, uploading, detailMoment, inviteOpen } = this.data;
    const session = this._session;
    if (!room?.is_creator || deleting || uploading || this.data.uploadCount || session?.picking || detailMoment || inviteOpen || !this.current(session)) return;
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
      const screenHeight = Number(info.screenHeight) || 0;
      const safeBottom = info.safeArea && Number.isFinite(Number(info.safeArea.bottom)) && screenHeight > 0
        ? Math.max(0, screenHeight - Number(info.safeArea.bottom))
        : 0;
      this._metrics = { winWidth, winHeight, rpxRatio: winWidth / 750, safeBottom };
    } catch {
      this._metrics = { winWidth: 390, winHeight: 753, rpxRatio: 390 / 750, safeBottom: 0 };
    }
    return this._metrics;
  },

  getRpxRatio() {
    return this.getWindowMetrics().rpxRatio;
  },

  computeKeyboardOffset(heightPx) {
    const height = Number(heightPx) || 0;
    if (height <= 0) return 0;
    const ratio = this.getRpxRatio() || 0.5;
    const safeBottom = Math.max(0, Number(this.getWindowMetrics().safeBottom) || 0);
    const usable = Math.max(0, height - safeBottom);
    const offset = Math.round(usable / ratio);
    return Math.max(0, Math.min(KEYBOARD_MAX_OFFSET_RPX, offset));
  },

  onKeyboardHeightChange(e) {
    const offset = this.computeKeyboardOffset(e?.detail?.height);
    if (offset !== this.data.keyboardOffset) this.setData({ keyboardOffset: offset });
  },

  onKeyboardBlur() {
    this.resetKeyboardOffset();
  },

  resetKeyboardOffset() {
    if (this.data.keyboardOffset) this.setData({ keyboardOffset: 0 });
  },

  onDetailImgLoad(e) {
    const epoch = e?.currentTarget?.dataset?.epoch;
    if (epoch !== undefined && Number(epoch) !== this.data.detailEpoch) return;
    if (!this.data.detailFullReady) this.setData({ detailFullReady: true });
    this.prefetchNextDetail({ immediate: false });
  },

  async presentDetail(found, list, index, sheet) {
    const session = this._session;
    const room = this.data.room;
    if (!this.current(session) || !found || !room) return;
    if (sheet && session.sheet !== sheet) return;
    const cachedDetail = typeof api.peekMomentDetail === 'function'
      ? api.peekMomentDetail(room.slug, found.id)
      : null;
    const cachedMoment = concealBlind(cachedDetail?.moment ? { ...found, ...cachedDetail.moment } : found, room);
    const epoch = (this.data.detailEpoch || 0) + 1;
    this._detailEpoch = epoch;
    this.setData({
      detailMoment: cachedMoment,
      detailFullReady: imageReady(cachedMoment),
      detailComments: cachedDetail?.comments || [],
      detailIndex: index,
      detailTotal: list.length,
      detailCursor: `${index + 1} / ${list.length}`,
      detailEpoch: epoch,
      commentDraft: '',
    });
    clearTimeout(this._prefetchTimer);
    try {
      const res = await api.momentDetail(room.slug, found.id);
      if (!this.current(session) || session.sheet !== sheet || this._detailEpoch !== epoch) return;
      const base = this._moments.find(m => String(m.id) === String(found.id)) || found;
      const moment = concealBlind({ ...base, ...res.moment }, this.data.room);
      const comments = res.comments || [];
      const changed = moment.image_url !== cachedMoment.image_url || moment.thumb_url !== cachedMoment.thumb_url;
      this.setData({
        detailMoment: moment,
        detailComments: comments.concat(this.data.detailComments.filter(c => !comments.some(m => m.id === c.id))),
        ...(changed ? { detailFullReady: imageReady(moment) } : {}),
      });
    } catch { /* keep the thumb preview and any cached comments */ }
    if (this.current(session) && session.sheet === sheet && this._detailEpoch === epoch) {
      this.prefetchNextDetail({ immediate: imageReady(this.data.detailMoment) });
    }
  },

  // 静默预取下一张照片的详情（含完整图片与短评），不触碰当前页面状态，失败直接吞掉。
  prefetchNextDetail({ immediate = false } = {}) {
    const { detailMoment, room } = this.data;
    if (!detailMoment || !room || typeof api.momentDetail !== 'function') return;
    const list = this.detailSequence();
    const index = list.findIndex(m => String(m.id) === String(detailMoment.id));
    const next = index >= 0 ? list[index + 1] : null;
    if (!next) return;
    const slug = room.slug;
    const key = `${slug}:${next.id}`;
    const hasCache = typeof api.peekMomentDetail === 'function' ? api.peekMomentDetail(slug, next.id) : null;
    if (hasCache) return;
    const session = this._session;
    const run = () => {
      if (!this.current(session) || !this.data.detailMoment) return;
      if (this._prefetchInflight?.has(key)) return;
      if (typeof api.peekMomentDetail === 'function' && api.peekMomentDetail(slug, next.id)) return;
      this._prefetchInflight = this._prefetchInflight || new Set();
      this._prefetchInflight.add(key);
      try {
        Promise.resolve(api.momentDetail(slug, next.id))
          .catch(() => {})
          .finally(() => { this._prefetchInflight?.delete(key); });
      } catch {
        this._prefetchInflight.delete(key);
      }
    };
    if (immediate) {
      run();
      return;
    }
    clearTimeout(this._prefetchTimer);
    this._prefetchTimer = setTimeout(run, 0);
  },

  async openDetail(e) {
    const id = e.currentTarget.dataset.id;
    const session = this._session;
    if (!this.current(session) || this.data.deleting || this.data.uploadCount || this.data.inviteOpen || session.picking) return;
    const list = this.detailSequence();
    let index = list.findIndex(m => String(m.id) === String(id));
    const found = index >= 0 ? list[index] : this._moments.find(m => String(m.id) === String(id));
    if (!found || !this.data.room) return;
    const seq = index >= 0 ? list : [found];
    if (index < 0) index = 0;
    clearTimeout(this._openTimer);
    clearTimeout(this._closeTimer);
    this._closingSheet = false;
    const sheet = {};
    session.sheet = sheet;
    this.toggleTabBar(false);
    this.setData({
      sendingComment: false,
      sheetDetent: 'medium',
      sheetDragging: false,
      sheetDragY: 0,
      sheetStyle: '',
      sheetVisible: false,
    });
    this._openTimer = setTimeout(() => {
      if (this.data.detailMoment) this.setData({ sheetVisible: true });
    }, 16);
    await this.presentDetail(found, seq, index, sheet);
  },

  showPrevDetail() {
    return this.stepDetail(-1);
  },

  showNextDetail() {
    return this.stepDetail(1);
  },

  stepDetail(delta) {
    if (!this.data.detailMoment || this._closingSheet) return;
    const list = this.detailSequence();
    const index = list.findIndex(m => String(m.id) === String(this.data.detailMoment.id));
    const next = index + delta;
    if (index < 0 || next < 0 || next >= list.length) return;
    return this.presentDetail(list[next], list, next, this._session?.sheet);
  },

  onDetailSwipeStart(e) {
    const touch = e.touches?.[0];
    if (!touch) return;
    this._detailSwipe = { x: touch.clientX, y: touch.clientY };
  },

  onDetailSwipeEnd(e) {
    const start = this._detailSwipe;
    this._detailSwipe = null;
    const touch = e.changedTouches?.[0];
    if (!start || !touch || !this.data.detailMoment) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy)) return;
    return this.stepDetail(dx < 0 ? 1 : -1);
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
    clearTimeout(this._prefetchTimer);

    const startY = typeof dragY === 'number' && dragY > 0 ? dragY : this.data.sheetDragY;
    const exitStyle = startY > 0
      ? `transform: translateY(${Math.max(Math.round(startY) + 60, 120)}px);`
      : '';

    this.setData({
      sheetVisible: false,
      sheetDragging: false,
      sheetStyle: exitStyle,
      keyboardOffset: 0,
    });

    this._closeTimer = setTimeout(() => {
      this._closingSheet = false;
      this.toggleTabBar(true);
      this.setData({
        detailMoment: null,
        detailFullReady: false,
        detailComments: [],
        commentDraft: '',
        detailIndex: -1,
        detailTotal: 0,
        detailCursor: '',
        sheetDetent: 'medium',
        sheetDragging: false,
        sheetDragY: 0,
        sheetStyle: '',
        sheetVisible: false,
        keyboardOffset: 0,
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

  // 供隐私弹窗等外部浮层关闭时按页面当前叠加态恢复 tabbar
  syncTabBar() {
    const visible = !this.data.detailMoment && !this.data.uploadCount && !this.data.inviteOpen;
    this.toggleTabBar(visible);
    return visible;
  },

  openInvite() {
    const { room, detailMoment, uploadCount, deleting, inviteOpen } = this.data;
    if (!room || detailMoment || uploadCount || deleting || inviteOpen) return;
    this.setData({ inviteOpen: true });
    this.toggleTabBar(false);
  },

  closeInvite() {
    if (!this.data.inviteOpen) return;
    this.setData({ inviteOpen: false, posterOpen: false, posterLoading: false, posterPath: '' });
    this.syncTabBar();
  },

  onInviteShareTap() {
    vibrateLight();
  },

  closePoster() {
    if (!this.data.posterOpen) return;
    this.setData({ posterOpen: false });
  },

  getPosterCanvas() {
    return new Promise(resolve => {
      try {
        const query = wx.createSelectorQuery().in(this);
        query.select('#invitePosterCanvas').fields({ node: true, size: true }).exec(res => {
          resolve(res && res[0] && res[0].node ? res[0].node : null);
        });
      } catch { resolve(null); }
    });
  },

  async loadInviteQrcode(room) {
    let res = null;
    try {
      if (typeof api.roomQrcode === 'function') res = await api.roomQrcode(room.slug);
    } catch { res = null; }
    if (res && res.available && typeof res.image === 'string') {
      const path = await dataUrlToFile(res.image, `invite-qr-${room.slug}.png`);
      if (path) return { mode: 'wxacode', path, scene: res.scene || room.slug };
    }
    return { mode: 'fallback', path: '', scene: (res && res.scene) || room.slug };
  },

  async renderInvitePoster(room, qr) {
    const canvas = await this.getPosterCanvas();
    if (!canvas) throw new Error('canvas_unavailable');
    const W = 750;
    const H = 1200;
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas_unavailable');
    const palette = typeof ICONS.posterPalette === 'function' ? ICONS.posterPalette() : null;
    if (!palette) throw new Error('palette_unavailable');
    const qrImg = qr && qr.path ? await loadCanvasImage(canvas, qr.path) : null;
    drawInvitePoster(ctx, W, H, {
      room, roomDate: this.data.roomDate, stats: this.data.stats, palette, qr, qrImg,
    });
    const res = await new Promise((resolve, reject) => {
      wx.canvasToTempFilePath({
        canvas, x: 0, y: 0, width: W, height: H, destWidth: W, destHeight: H,
        fileType: 'png', quality: 1, success: resolve, fail: reject,
      }, this);
    });
    return res && res.tempFilePath ? res.tempFilePath : '';
  },

  async openPoster() {
    const { room, posterLoading } = this.data;
    if (!room || posterLoading) return;
    this.setData({ posterLoading: true });
    try {
      const qr = await this.loadInviteQrcode(room);
      const posterPath = await this.renderInvitePoster(room, qr);
      if (!posterPath) throw new Error('poster_empty');
      if (!this.data.inviteOpen) return;
      this.setData({ posterOpen: true, posterPath, posterLoading: false });
    } catch {
      if (this.current(this._session)) {
        this.setData({ posterLoading: false });
        wx.showToast({ title: '海报生成失败，请重试', icon: 'none' });
      }
    }
  },

  savePoster() {
    const { posterPath } = this.data;
    if (!posterPath) return;
    wx.showLoading({ title: '正在保存海报…', mask: true });
    wx.saveImageToPhotosAlbum({
      filePath: posterPath,
      success: () => {
        wx.hideLoading();
        vibrateLight();
        wx.showToast({ title: '海报已存入相册', icon: 'success' });
      },
      fail: err => {
        wx.hideLoading();
        const message = err?.errMsg || '';
        if (/privacy/i.test(message)) {
          wx.showToast({ title: '需同意隐私保护指引后保存', icon: 'none' });
        } else if (permissionDenied(err)) {
          wx.showModal({
            title: '需要相册权限', content: '请在设置中开启「保存到相册」权限', confirmText: '去设置',
            ...(typeof ICONS.modalDangerColor === 'function' ? { confirmColor: ICONS.modalDangerColor() } : {}),
            success: res => { if (res.confirm) wx.openSetting(); },
          });
        } else if (!/cancel/i.test(message)) {
          wx.showToast({ title: '保存失败，请重试', icon: 'none' });
        }
      },
    });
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
    } catch (err) {
      if (active()) {
        wx.showToast({
          title: err?.code === 'content_unsafe' ? '内容包含敏感信息，请修改后重试' : '发送失败',
          icon: 'none',
        });
      }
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
    const { room, uploading, deleting, detailMoment, uploadCount, inviteOpen } = this.data;
    const session = this._session;
    if (!room || !this.current(session) || session.picking || uploading || deleting || detailMoment || uploadCount || inviteOpen) return;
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
    this.setData({ uploadCount: 0, placeDraft: '', storyDraft: '', keyboardOffset: 0 });
    this.syncTabBar();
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
        reasons.add(err.code === 'file_too_large' || err.code === 'thumb_too_large' ? '照片过大'
          : err.code === 'unsupported_image' ? '不支持的图片格式'
            : err.code === 'content_unsafe' ? '内容包含敏感信息，请修改后重试' : '上传失败');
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

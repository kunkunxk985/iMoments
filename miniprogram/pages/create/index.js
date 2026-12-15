const api = require('../../utils/api');
const ICONS = require('../../utils/icons');
const { vibrateLight } = require('../../utils/haptics');

Page({
  data: {
    icons: ICONS,
    aiPrompt: '',
    aiLoading: false,
    title: '',
    tagline: '',
    visibility: 'private',
    mode: 'ballot',
    tagsText: '仪式现场 亲友合照 餐桌花絮 幸福特写',
    submitting: false,
  },

  onShow() {
    if (typeof ICONS.pick === 'function') this.setData({ icons: ICONS.pick() });
  },

  onFieldInput(e) {
    const field = e.currentTarget.dataset.field;
    this.setData({ [field]: e.detail.value });
  },

  setVisibility(e) {
    this.setData({ visibility: e.currentTarget.dataset.val });
  },

  setMode(e) {
    this.setData({ mode: e.currentTarget.dataset.val });
  },

  async ensureLoggedIn() {
    const app = getApp();
    if (app.globalData.account) return app.globalData.account;
    const res = await api.wechatLogin();
    app.globalData.account = res.account;
    return res.account;
  },

  async runAi(surprise) {
    if (this.data.aiLoading) return;
    if (!surprise && !this.data.aiPrompt.trim()) {
      wx.showToast({ title: '先写一句活动想法，或点随机灵感', icon: 'none' });
      return;
    }
    this.setData({ aiLoading: true });
    try {
      await this.ensureLoggedIn();
      const res = await api.aiVibe(this.data.aiPrompt.trim(), { surprise });
      const v = res.vibe;
      this.setData({
        title: v.title || this.data.title,
        tagline: v.tagline || this.data.tagline,
        visibility: v.visibility || this.data.visibility,
        mode: v.mode || this.data.mode,
        tagsText: Array.isArray(v.tags) ? v.tags.join(' ') : this.data.tagsText,
      });
      wx.showToast({ title: 'AI 已填好方案，可直接微调', icon: 'none' });
    } catch {
      wx.showToast({ title: '请先在后端 .env.local 配置 AI 密钥', icon: 'none' });
    } finally {
      this.setData({ aiLoading: false });
    }
  },

  handleAiFill() {
    this.runAi(false);
  },

  handleAiSurprise() {
    this.runAi(true);
  },

  async handleSubmit() {
    const { title, tagline, visibility, mode, tagsText, submitting } = this.data;
    if (submitting) return;
    const cleanTitle = title.trim();
    const cleanTagline = tagline.trim() || '实时收集现场照片，投票选出今天最动人的瞬间';
    const tags = [...new Set(tagsText.trim().split(/[\s,，]+/).filter(Boolean))].slice(0, 4);
    if (!cleanTitle) {
      wx.showToast({ title: '请填写活动标题', icon: 'none' });
      return;
    }
    if (tags.length < 3) {
      wx.showToast({ title: '请至少填写 3 个照片分栏', icon: 'none' });
      return;
    }
    this.setData({ submitting: true });
    try {
      const account = await this.ensureLoggedIn();
      const res = await api.createRoom({
        title: cleanTitle,
        tagline: cleanTagline,
        visibility,
        mode,
        tags,
        creator_name: account.display_name,
      });
      getApp().setActiveRoom(res.room.slug, 'wall');
      this.setData({ title: '', tagline: '', aiPrompt: '' });
      vibrateLight();
      wx.showToast({
        title: res.room.code ? `创建成功，口令 ${res.room.code}` : '创建成功',
        icon: 'success',
      });
      wx.switchTab({ url: '/pages/room/index' });
    } catch {
      wx.showToast({ title: '创建失败，请检查后端服务', icon: 'none' });
    } finally {
      this.setData({ submitting: false });
    }
  },
});

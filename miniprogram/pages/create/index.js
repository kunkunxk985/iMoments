const api = require('../../utils/api');
const ICONS = require('../../utils/icons');
const { vibrateLight } = require('../../utils/haptics');

const LOCAL_SCENARIOS = [
  {
    key: 'wedding',
    label: '婚礼',
    keywords: ['婚礼', '结婚', '新郎', '新娘'],
    title: '草坪婚礼·光影见证',
    tagline: '记录誓言、拥抱与餐桌笑声，邀请亲友上传现场照片，一起选出最动人的幸福瞬间。',
    visibility: 'private',
    mode: 'ballot',
    tags: ['仪式现场', '亲友合照', '餐桌花絮', '幸福特写'],
  },
  {
    key: 'camping',
    label: '露营',
    keywords: ['露营', '山野', '帐篷', '篝火'],
    title: '山野露营·晚风收藏',
    tagline: '从搭帐篷到围炉夜话，把山野风景和朋友的笑脸留在同一本相册。',
    visibility: 'private',
    mode: 'gentle',
    tags: ['山野风景', '搭营时刻', '围炉夜话', '伙伴合照'],
  },
  {
    key: 'birthday',
    label: '生日',
    keywords: ['生日', '蛋糕', '许愿', '派对'],
    title: '生日派对·愿望闪光',
    tagline: '收集蛋糕、蜡烛和每一个惊喜表情，让今天的快乐被完整保存。',
    visibility: 'private',
    mode: 'blind',
    tags: ['生日主角', '许愿时刻', '惊喜瞬间', '合照留念'],
  },
  {
    key: 'party',
    label: '聚会',
    keywords: ['聚会', '聚餐', '朋友', '同学', '团建'],
    title: '朋友聚会·快乐同频',
    tagline: '把聚餐、游戏和不经意的笑闹都放进来，拼出属于我们的聚会纪念册。',
    visibility: 'private',
    mode: 'gentle',
    tags: ['聚餐现场', '游戏时刻', '笑闹抓拍', '朋友合照'],
  },
];

function isTimeout(err, status) {
  return status === 408 || status === 504
    || ['timeout', 'request_timeout', 'ai_timeout'].includes(err?.code)
    || /timeout|timed out|超时/i.test(`${err?.errMsg || ''} ${err?.message || ''}`);
}

function aiFallbackMessage(err) {
  const code = String(err?.code || '');
  const status = Number(err?.status) || 0;
  if (code === 'ai_not_configured') return '后端未配置 AI 密钥，已填入本地精选模板';
  if (status === 429 || ['rate_limited', 'ai_rate_limited', 'too_many_requests'].includes(code)) {
    return 'AI 当前限流，已填入本地精选模板，可稍后重试';
  }
  if (isTimeout(err, status)) return 'AI 响应超时，已填入本地精选模板，可稍后重试';
  if (['network_error', 'cloud_network_error', 'cloud_unavailable', 'cloud_init_failed', 'ai_unavailable'].includes(code) || status >= 500) {
    return 'AI 服务暂不可达，已填入本地精选模板';
  }
  return 'AI 暂时不可用，已填入本地精选模板';
}

function createErrorMessage(err) {
  const code = String(err?.code || '');
  const status = Number(err?.status) || 0;
  if (code === 'content_unsafe') return '内容包含敏感信息，请修改后重试';
  if (code === 'login_required') return '请先完成微信登录后再创建';
  if (code === 'invalid_input') return '活动信息未通过校验，请检查标题、导语和分栏';
  if (code === 'room_limit_reached') return '创建活动已达 30 个上限，请先整理旧活动';
  if (code === 'idempotency_conflict') return '重复创建的内容不一致，请修改后重试';
  if (code === 'code_unavailable') return '活动口令分配失败，请稍后重试';
  if (code === 'write_conflict') return '创建请求发生冲突，请稍后重试';
  if (status === 429 || code === 'too_many_requests') return '操作过于频繁，请稍后再创建';
  if (isTimeout(err, status)) return '创建请求超时，请检查网络后重试';
  if (['network_error', 'cloud_network_error', 'cloud_unavailable', 'cloud_init_failed'].includes(code)) {
    return '无法连接后端服务，请检查网络或开发者设置';
  }
  if (status >= 500) return '后端服务暂时不可用，请稍后重试';
  return '创建失败，请稍后重试';
}

Page({
  data: {
    icons: ICONS,
    aiPrompt: '',
    aiLoading: false,
    aiNotice: '',
    aiUsingFallback: false,
    localScenarios: LOCAL_SCENARIOS.map(({ key, label }) => ({ key, label })),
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

  applyVibe(v) {
    if (!v || !Array.isArray(v.tags)) {
      const err = new Error('ai_unavailable');
      err.code = 'ai_unavailable';
      throw err;
    }
    this.setData({
      title: v.title || this.data.title,
      tagline: v.tagline || this.data.tagline,
      visibility: v.visibility || this.data.visibility,
      mode: v.mode || this.data.mode,
      tagsText: v.tags.join(' '),
    });
  },

  fillLocalScenario({ prompt = '', surprise = false, key = '', notice = '' } = {}) {
    let scenario = key ? LOCAL_SCENARIOS.find(item => item.key === key) : null;
    if (!scenario && prompt) {
      scenario = LOCAL_SCENARIOS.find(item => item.keywords.some(word => prompt.includes(word)));
    }
    if (!scenario && surprise) {
      this._localCursor = (Number.isInteger(this._localCursor) ? this._localCursor + 1 : 0) % LOCAL_SCENARIOS.length;
      scenario = LOCAL_SCENARIOS[this._localCursor];
    }
    if (!scenario) scenario = LOCAL_SCENARIOS.find(item => item.key === 'party');
    this.applyVibe(scenario);
    this.setData({
      aiUsingFallback: true,
      aiNotice: notice || `已填入本地精选「${scenario.label}」模板，可直接微调`,
    });
    return scenario;
  },

  handleLocalTemplate(e) {
    const scenario = this.fillLocalScenario({ key: e.currentTarget.dataset.key });
    wx.showToast({ title: `已填入${scenario.label}模板`, icon: 'none' });
  },

  async runAi(surprise) {
    if (this.data.aiLoading) return;
    const prompt = this.data.aiPrompt.trim();
    if (!surprise && !prompt) {
      wx.showToast({ title: '先写一句活动想法，或点随机灵感', icon: 'none' });
      return;
    }
    this.setData({ aiLoading: true, aiNotice: '' });
    try {
      await this.ensureLoggedIn();
      const res = await api.aiVibe(prompt, { surprise });
      this.applyVibe(res?.vibe);
      this.setData({ aiUsingFallback: false, aiNotice: '' });
      wx.showToast({ title: 'AI 已填好方案，可直接微调', icon: 'none' });
    } catch (err) {
      const message = aiFallbackMessage(err);
      this.fillLocalScenario({ prompt, surprise, notice: message });
      wx.showToast({ title: message, icon: 'none', duration: 2600 });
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
    const tags = [...new Set(tagsText.trim().split(/[\s,，]+/).filter(Boolean))];
    if (!cleanTitle) {
      wx.showToast({ title: '请填写活动标题', icon: 'none' });
      return;
    }
    if (cleanTitle.length > 40) {
      wx.showToast({ title: '活动标题最多 40 字', icon: 'none' });
      return;
    }
    if (cleanTagline.length > 80) {
      wx.showToast({ title: '活动导语最多 80 字', icon: 'none' });
      return;
    }
    if (tags.length < 3 || tags.length > 4) {
      wx.showToast({ title: '照片分栏请填写 3–4 个', icon: 'none' });
      return;
    }
    if (tags.some(tag => tag.length > 12)) {
      wx.showToast({ title: '每个照片分栏最多 12 字', icon: 'none' });
      return;
    }
    if (!['private', 'public'].includes(visibility) || !['gentle', 'ballot', 'blind'].includes(mode)) {
      wx.showToast({ title: '请选择有效的活动权限与互动方式', icon: 'none' });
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
      this.setData({ title: '', tagline: '', aiPrompt: '', aiNotice: '', aiUsingFallback: false });
      vibrateLight();
      wx.showToast({
        title: res.room.code ? `创建成功，口令 ${res.room.code}` : '创建成功',
        icon: 'success',
      });
      wx.switchTab({ url: '/pages/room/index' });
    } catch (err) {
      wx.showToast({ title: createErrorMessage(err), icon: 'none', duration: 2600 });
    } finally {
      this.setData({ submitting: false });
    }
  },
});

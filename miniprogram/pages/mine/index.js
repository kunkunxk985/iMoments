const api = require('../../utils/api');
const ICONS = require('../../utils/icons');
const {
  DEFAULT_API_BASE,
  getApiBase,
  setApiBase,
  getCloudConfig,
  setCloudConfig,
} = require('../../utils/config');

const WXACODE_ENV_LABELS = { release: '正式版', trial: '体验版', develop: '开发版' };
const BRAND_VERSION_LABEL = '拾光相册 · v1.0.0';
const BRAND_TAP_WINDOW_MS = 3000;
const BRAND_TAP_UNLOCK = 5;

function readMiniProgramEnv() {
  try {
    const version = wx.getAccountInfoSync?.()?.miniProgram?.envVersion;
    if (version === 'release' || version === 'trial' || version === 'develop') return version;
  } catch { /* 模拟器或测试环境没有账号信息接口 */ }
  return '';
}

function healthErrorMessage(err, useCloud) {
  const code = String(err?.code || '');
  const status = Number(err?.status) || 0;
  const detail = `${err?.errMsg || ''} ${err?.message || ''}`;
  if (status === 408 || status === 504 || /timeout|timed out/i.test(detail)) {
    return '连接超时，请检查服务状态与网络';
  }
  if (code === 'cloud_unavailable') return '当前基础库不支持微信云托管，请升级或切换 HTTP';
  if (code === 'cloud_init_failed') return '云托管初始化失败，请检查环境 ID';
  if (code === 'cloud_network_error') return '云托管连接失败，请检查环境 ID、服务名与网络';
  if (code === 'network_error') {
    return useCloud
      ? '云托管连接失败，请检查环境 ID、服务名与网络'
      : '无法连接 HTTP 服务，请检查域名、网络及服务是否启动';
  }
  if (status === 404 || code === 'not_found') return '服务已响应，但缺少 /api/health，请检查后端版本或路径';
  if (status === 401 || status === 403) return '服务已响应，但健康检查被拒绝，请检查访问权限';
  if (status >= 500) return `后端服务异常（HTTP ${status}），请稍后重试`;
  return `连接失败${code ? `（${code}）` : ''}，请检查配置后重试`;
}

Page({
  data: {
    icons: ICONS,
    account: null,
    stats: { rooms: 0, moments: 0 },
    savedCount: 0,
    apiBase: '',
    defaultApiBase: DEFAULT_API_BASE,
    useCloud: false,
    cloudEnv: '',
    cloudService: '',
    healthChecking: false,
    healthStatus: 'idle',
    healthMessage: '',
    healthLatency: 0,
    healthReady: null,
    nickDraft: '',
    savingNick: false,
    loading: false,
    devExpanded: false,
    showDevSettings: false,
    devUnlocked: false,
    envVersion: '',
    brandVersionLabel: BRAND_VERSION_LABEL,
  },

  onShow() {
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ selected: 3 });
    }
    const app = getApp();
    const cloud = getCloudConfig();
    const envVersion = readMiniProgramEnv();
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
      useCloud: cloud.useCloud,
      cloudEnv: cloud.env,
      cloudService: cloud.service,
      envVersion,
      showDevSettings: this.data.devUnlocked || envVersion !== 'release',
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
    } catch (err) {
      const title = err?.code === 'content_unsafe' ? '内容包含敏感信息，请修改后重试' : '保存失败';
      wx.showToast({ title, icon: 'none' });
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

  clearHealthState() {
    this.setData({ healthStatus: 'idle', healthMessage: '', healthLatency: 0, healthReady: null });
  },

  syncDevConfig() {
    const cloud = getCloudConfig();
    this.setData({
      apiBase: getApiBase(),
      useCloud: cloud.useCloud,
      cloudEnv: cloud.env,
      cloudService: cloud.service,
    });
  },

  persistDevDraft() {
    if (this.data.useCloud) {
      setCloudConfig({ env: this.data.cloudEnv, service: this.data.cloudService });
    } else {
      setApiBase(this.data.apiBase);
    }
    this.syncDevConfig();
  },

  onApiInput(e) {
    this.setData({ apiBase: e.detail.value, healthStatus: 'idle', healthMessage: '' });
  },

  saveApiBase() {
    setApiBase(this.data.apiBase);
    this.syncDevConfig();
    this.clearHealthState();
    wx.showToast({ title: 'HTTP 域名已保存', icon: 'success' });
  },

  setTransport(e) {
    const useCloud = e.currentTarget.dataset.mode === 'cloud';
    if (useCloud === this.data.useCloud) return;
    setCloudConfig({ useCloud });
    this.syncDevConfig();
    this.clearHealthState();
  },

  onCloudEnvInput(e) {
    this.setData({ cloudEnv: e.detail.value, healthStatus: 'idle', healthMessage: '' });
  },

  onCloudServiceInput(e) {
    this.setData({ cloudService: e.detail.value, healthStatus: 'idle', healthMessage: '' });
  },

  saveCloudConfig() {
    setCloudConfig({ env: this.data.cloudEnv, service: this.data.cloudService });
    this.syncDevConfig();
    this.clearHealthState();
    wx.showToast({ title: '云托管配置已保存', icon: 'success' });
  },

  async testConnection() {
    if (this.data.healthChecking) return;
    this.persistDevDraft();
    this.setData({ healthChecking: true, healthStatus: 'checking', healthMessage: '正在测试连接…', healthLatency: 0 });
    const startedAt = Date.now();
    try {
      const res = await api.health();
      if (!res || res.ok !== true) {
        const err = new Error('invalid_health_response');
        err.code = 'invalid_health_response';
        throw err;
      }
      const latency = Math.max(0, Date.now() - startedAt);
      const transport = this.data.useCloud ? '微信云托管' : 'HTTP';
      const version = res.version ? ` · v${res.version}` : '';
      const message = `${transport} 连接正常 · ${latency} ms${version}`;
      const wxacodeEnv = WXACODE_ENV_LABELS[res.wxacode_env] ? res.wxacode_env : 'release';
      const storageMode = res.storage_mode === 's3' ? 's3' : 'disk';
      const healthReady = {
        wechat: res.wechat_ready === true,
        ai: res.ai_ready === true,
        wxacodeEnv,
        wxacodeLabel: WXACODE_ENV_LABELS[wxacodeEnv],
        storageMode,
        storageLabel: storageMode === 's3' ? '对象存储' : '本地磁盘',
        contentCheck: res.content_check_ready === true,
      };
      this.setData({ healthStatus: 'success', healthMessage: message, healthLatency: latency, healthReady });
      wx.showToast({ title: `连接正常 ${latency}ms`, icon: 'success' });
    } catch (err) {
      const message = healthErrorMessage(err, this.data.useCloud);
      this.setData({ healthStatus: 'error', healthMessage: message, healthLatency: 0, healthReady: null });
      wx.showToast({ title: message, icon: 'none', duration: 2800 });
    } finally {
      this.setData({ healthChecking: false });
    }
  },

  resetDevConfig() {
    setApiBase('');
    setCloudConfig({ useCloud: null, env: '', service: '' });
    this.syncDevConfig();
    this.clearHealthState();
    wx.showToast({ title: '已恢复默认配置', icon: 'success' });
  },

  toggleDevCard() {
    this.setData({ devExpanded: !this.data.devExpanded });
  },

  onBrandTap() {
    const now = Date.now();
    const recent = (this._brandTaps || []).filter(ts => now - ts < BRAND_TAP_WINDOW_MS);
    recent.push(now);
    this._brandTaps = recent;
    if (recent.length < BRAND_TAP_UNLOCK) return;
    this._brandTaps = [];
    this.setData({ devUnlocked: true, showDevSettings: true });
  },
});

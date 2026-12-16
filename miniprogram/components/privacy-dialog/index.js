const ICONS = require('../../utils/icons');

// 同一时间只保留一个全局隐私监听，由当前可见页面的弹窗实例响应。
let activeDialog = null;
let hookRegistered = false;

function currentPage() {
  try {
    const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : [];
    return pages && pages.length ? pages[pages.length - 1] : null;
  } catch {
    return null;
  }
}

function registerPrivacyHook() {
  if (hookRegistered || typeof wx.onNeedPrivacyAuthorization !== 'function') return;
  hookRegistered = true;
  wx.onNeedPrivacyAuthorization(resolve => {
    if (activeDialog && typeof activeDialog.open === 'function') {
      activeDialog.open(resolve);
      return;
    }
    if (typeof resolve === 'function') resolve({ event: 'disagree' });
  });
}

Component({
  options: { styleIsolation: 'apply-shared' },
  data: {
    visible: false,
    contractName: '《拾光相册隐私保护指引》',
    icons: ICONS,
  },
  lifetimes: {
    attached() {
      registerPrivacyHook();
      if (!activeDialog) activeDialog = this;
      this.refreshSetting();
    },
    detached() {
      if (activeDialog === this) activeDialog = null;
    },
  },
  pageLifetimes: {
    show() {
      activeDialog = this;
      registerPrivacyHook();
      if (typeof ICONS.pick === 'function') this.setData({ icons: ICONS.pick() });
      this.refreshSetting();
    },
    hide() {
      if (activeDialog === this) activeDialog = null;
      if (this.data.visible) this.close('disagree');
    },
  },
  methods: {
    refreshSetting() {
      if (typeof wx.getPrivacySetting !== 'function') return;
      try {
        wx.getPrivacySetting({
          success: res => {
            if (res && res.privacyContractName) this.setData({ contractName: res.privacyContractName });
          },
        });
      } catch { /* 低版本基础库无此接口时保持默认文案 */ }
    },
    open(resolve) {
      if (typeof resolve === 'function') {
        this._resolves = this._resolves || [];
        this._resolves.push(resolve);
      }
      this.refreshSetting();
      if (typeof ICONS.pick === 'function') this.setData({ icons: ICONS.pick() });
      if (!this.data.visible) {
        this.setData({ visible: true });
        this.hideTabBar();
        this.triggerEvent('privacychange', { visible: true });
      }
    },
    close(event = 'disagree') {
      if (!this.data.visible) return;
      const pending = this._resolves || [];
      this._resolves = [];
      this.setData({ visible: false });
      this.restoreTabBar();
      this.triggerEvent('privacychange', { visible: false });
      for (const resolve of pending) {
        if (event === 'agree') resolve({ buttonId: 'privacy-agree-btn', event: 'agree' });
        else resolve({ event: 'disagree' });
      }
    },
    handleAgree() {
      this.close('agree');
    },
    handleDisagree() {
      this.close('disagree');
    },
    openContract() {
      if (typeof wx.openPrivacyContract !== 'function') return;
      try { wx.openPrivacyContract({}); } catch { /* ignore */ }
    },
    hideTabBar() {
      const page = currentPage();
      if (!page) return;
      const bar = typeof page.getTabBar === 'function' ? page.getTabBar() : null;
      if (bar && typeof bar.setData === 'function') bar.setData({ visible: false });
    },
    restoreTabBar() {
      const page = currentPage();
      if (!page) return;
      if (typeof page.syncTabBar === 'function') {
        page.syncTabBar();
        return;
      }
      const bar = typeof page.getTabBar === 'function' ? page.getTabBar() : null;
      if (bar && typeof bar.setData === 'function') bar.setData({ visible: true });
    },
    noop() {},
  },
});

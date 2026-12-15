const ICONS = require('../utils/icons');
const { vibrateLight } = require('../utils/haptics');

const TABS = [
  { pagePath: '/pages/home/index', text: '首页', icon: 'tabHome', activeIcon: 'tabHomeOn' },
  { pagePath: '/pages/room/index', text: '活动', icon: 'tabRoom', activeIcon: 'tabRoomOn' },
  { pagePath: '/pages/downloads/index', text: '下载', icon: 'tabDownload', activeIcon: 'tabDownloadOn' },
  { pagePath: '/pages/mine/index', text: '我的', icon: 'tabMine', activeIcon: 'tabMineOn' },
];

function buildList(theme) {
  const set = typeof ICONS.pick === 'function' ? ICONS.pick(theme) : ICONS;
  return TABS.map(tab => ({
    pagePath: tab.pagePath,
    text: tab.text,
    icon: set[tab.icon],
    activeIcon: set[tab.activeIcon],
  }));
}

Component({
  data: {
    selected: 0,
    visible: true,
    list: buildList('light'),
  },
  lifetimes: {
    attached() {
      this.syncTheme();
      if (typeof wx.onThemeChange === 'function') {
        this._onThemeChange = () => this.syncTheme();
        wx.onThemeChange(this._onThemeChange);
      }
    },
    detached() {
      if (this._onThemeChange && typeof wx.offThemeChange === 'function') {
        wx.offThemeChange(this._onThemeChange);
      }
      this._onThemeChange = null;
    },
  },
  methods: {
    syncTheme() {
      this.setData({ list: buildList() });
    },
    switchTab(e) {
      const { path, index } = e.currentTarget.dataset;
      if (this.data.selected !== index) vibrateLight();
      this.setData({ selected: index });
      wx.switchTab({ url: path });
    },
  },
});

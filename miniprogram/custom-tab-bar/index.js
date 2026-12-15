const ICONS = require('../utils/icons');
const { vibrateLight } = require('../utils/haptics');

Component({
  data: {
    selected: 0,
    visible: true,
    list: [
      { pagePath: '/pages/home/index', text: '首页', icon: ICONS.tabHome, activeIcon: ICONS.tabHomeOn },
      { pagePath: '/pages/room/index', text: '活动', icon: ICONS.tabRoom, activeIcon: ICONS.tabRoomOn },
      { pagePath: '/pages/downloads/index', text: '下载', icon: ICONS.tabDownload, activeIcon: ICONS.tabDownloadOn },
      { pagePath: '/pages/mine/index', text: '我的', icon: ICONS.tabMine, activeIcon: ICONS.tabMineOn },
    ],
  },
  methods: {
    switchTab(e) {
      const { path, index } = e.currentTarget.dataset;
      if (this.data.selected !== index) vibrateLight();
      this.setData({ selected: index });
      wx.switchTab({ url: path });
    },
  },
});

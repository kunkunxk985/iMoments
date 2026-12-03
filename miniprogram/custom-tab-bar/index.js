Component({
  data: {
    selected: 0,
    list: [
      { pagePath: '/pages/home/index', text: '首页', icon: '⌂' },
      { pagePath: '/pages/room/index', text: '活动', icon: '◫' },
      { pagePath: '/pages/create/index', text: '创建', isCenter: true },
      { pagePath: '/pages/downloads/index', text: '下载', icon: '↓' },
      { pagePath: '/pages/mine/index', text: '我的', icon: '○' },
    ],
  },
  methods: {
    switchTab(e) {
      const { path, index } = e.currentTarget.dataset;
      this.setData({ selected: index });
      wx.switchTab({ url: path });
    },
  },
});

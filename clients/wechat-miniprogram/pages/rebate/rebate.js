const api = require('../../utils/api');

/** 返利流水类型映射（type 见 adp_rebate_flow DDL） */
const TYPE_MAP = {
  1: { text: '待结算', icon: '⏳', cls: 'pending' },
  2: { text: '返利入账', icon: '✓', cls: 'in' },
  3: { text: '退款冲回', icon: '↩', cls: 'back' },
  4: { text: '提现冻结', icon: '❄', cls: 'frozen' },
  5: { text: '提现退回', icon: '↩', cls: 'back' },
};

Page({
  data: {
    statusBarHeight: 20,
    navBarHeight: 44,
    summary: { balance: 0, pending: 0, totalEarned: 0 },
    flows: [],
    page: 1,
    hasMore: true,
    loading: false,
    loaded: false,
  },

  onLoad() {
    // 自定义导航（app.json navigationStyle=custom，返回按钮需自绘）
    const win = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
    const statusBarHeight = win.statusBarHeight || 20;
    const menu = wx.getMenuButtonBoundingClientRect ? wx.getMenuButtonBoundingClientRect() : null;
    const navBarHeight = menu ? (menu.top - statusBarHeight) * 2 + menu.height : 44;
    this.setData({ statusBarHeight, navBarHeight });

  },

  onBack() {
    wx.navigateBack({ fail: () => wx.switchTab({ url: '/pages/my/my' }) });
  },

  onShow() {
    // 每次进入刷新（从订单页返回可能已变化）
    const userId = wx.getStorageSync('userId') || '';
    if (!userId) return;
    this.setData({ page: 1, flows: [], hasMore: true, loaded: false });
    this.loadSummary(userId);
    this.loadFlows(userId, true);
  },

  async loadSummary(userId) {
    const summary = await api.getRebateSummary(userId);
    this.setData({ summary });
  },

  async loadFlows(userId, reset = false) {
    if (this.data.loading || (!reset && !this.data.hasMore)) return;
    this.setData({ loading: true });
    const page = reset ? 1 : this.data.page + 1;
    const res = await api.getRebateFlows(userId, page);
    const flows = res.list.map((f) => {
      const t = TYPE_MAP[f.type] || { text: '其他', icon: '•', cls: 'other' };
      return {
        id: f.id,
        typeText: t.text,
        icon: t.icon,
        cls: t.cls,
        amountYuan: f.amountYuan,
        remark: f.remark || '',
        timeText: (f.create_time || '').replace('T', ' ').slice(0, 16),
        positive: f.amountYuan > 0,
      };
    });
    this.setData({
      flows: reset ? flows : this.data.flows.concat(flows),
      page: res.page || page,
      hasMore: flows.length >= 20,
      loading: false,
      loaded: true,
    });
  },

  onReachBottom() {
    const userId = wx.getStorageSync('userId') || '';
    if (userId) this.loadFlows(userId);
  },
});

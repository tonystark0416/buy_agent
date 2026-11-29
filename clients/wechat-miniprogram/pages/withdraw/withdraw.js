const api = require('../../utils/api');

/** 提现单状态 */
const WITHDRAW_STATUS = { 0: '处理中', 1: '已到账', 2: '已退回' };

Page({
  data: {
    statusBarHeight: 20,
    navBarHeight: 44,
    balance: 0,        // 可提现（元）
    minAmount: 1,      // 最低提现额（元）
    amount: '',        // 用户输入（元）
    submitting: false,
    records: [],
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
    const userId = wx.getStorageSync('userId') || '';
    if (!userId) return;
    this.loadSummary(userId);
    this.loadRecords(userId);
  },

  async loadSummary(userId) {
    const s = await api.getRebateSummary(userId);
    this.setData({ balance: s.balance, minAmount: Math.max(0.01, s.minWithdrawAmount || 1) });
  },

  async loadRecords(userId) {
    const res = await api.getRebateWithdrawList(userId, 1);
    const records = res.list.map((w) => ({
      ...w,
      statusText: WITHDRAW_STATUS[w.status] || '处理中',
      statusCls: w.status === 1 ? 'ok' : w.status === 2 ? 'back' : 'doing',
      timeText: (w.create_time || '').replace('T', ' ').slice(0, 16),
    }));
    this.setData({ records, loaded: true });
  },

  onAmountInput(e) {
    this.setData({ amount: e.detail.value });
  },

  /** 全部提现 */
  onFillAll() {
    this.setData({ amount: String(this.data.balance) });
  },

  async onSubmit() {
    const userId = wx.getStorageSync('userId') || '';
    if (!userId) {
      wx.showToast({ title: '请先登录', icon: 'none' });
      return;
    }
    const amountYuan = Number(this.data.amount);
    if (!amountYuan || amountYuan <= 0) {
      wx.showToast({ title: '请输入提现金额', icon: 'none' });
      return;
    }
    if (amountYuan < this.data.minAmount) {
      wx.showToast({ title: `最低提现 ${this.data.minAmount} 元`, icon: 'none' });
      return;
    }
    if (this.data.submitting) return;
    this.setData({ submitting: true });

    const res = await api.applyRebateWithdraw(userId, Math.round(amountYuan * 100));
    this.setData({ submitting: false });

    if (res.code === 200) {
      wx.showToast({ title: '已提交，打款处理中', icon: 'success' });
      this.setData({ amount: '' });
      this.loadSummary(userId);
      this.loadRecords(userId);
    } else {
      wx.showModal({ title: '提现失败', content: res.msg || '请稍后再试', showCancel: false });
    }
  },

  onGoFlows() {
    wx.navigateTo({ url: '/pages/rebate/rebate' });
  },
});

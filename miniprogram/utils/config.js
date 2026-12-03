// 小程序后端接口地址配置：本地联调默认 http://localhost:8000，上线后改为已备案的 HTTPS 域名
const DEFAULT_API_BASE = 'http://localhost:8000';

function getApiBase() {
  const custom = wx.getStorageSync('im_api_base');
  return (custom && typeof custom === 'string' ? custom : DEFAULT_API_BASE).replace(/\/+$/, '');
}

function setApiBase(url) {
  const clean = String(url || '').trim().replace(/\/+$/, '');
  if (clean) wx.setStorageSync('im_api_base', clean);
  else wx.removeStorageSync('im_api_base');
  return getApiBase();
}

function resolveMediaUrl(url) {
  if (!url) return '';
  if (/^https?:\/\//i.test(url) || /^data:/i.test(url)) return url;
  return `${getApiBase()}${url.startsWith('/') ? '' : '/'}${url}`;
}

module.exports = {
  DEFAULT_API_BASE,
  getApiBase,
  setApiBase,
  resolveMediaUrl,
};

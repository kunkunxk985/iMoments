// 小程序后端接口地址与微信云托管配置：
// 本地联调保持 DEFAULT_USE_CLOUD = false，请求走 http://localhost:8000；
// 上线微信云托管时改为 true 并配置云托管环境 ID 与服务名（X-WX-SERVICE）
const DEFAULT_API_BASE = 'http://localhost:8000';
const DEFAULT_USE_CLOUD = false;
const DEFAULT_CLOUD_ENV = '';
const DEFAULT_CLOUD_SERVICE = 'imoments';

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

function isUseCloud() {
  const override = wx.getStorageSync('im_use_cloud');
  return typeof override === 'boolean' ? override : DEFAULT_USE_CLOUD;
}

function setUseCloud(enabled) {
  if (enabled === null || enabled === undefined) wx.removeStorageSync('im_use_cloud');
  else wx.setStorageSync('im_use_cloud', Boolean(enabled));
  return isUseCloud();
}

function getCloudConfig() {
  const env = String(wx.getStorageSync('im_cloud_env') || DEFAULT_CLOUD_ENV).trim();
  const service = String(wx.getStorageSync('im_cloud_service') || DEFAULT_CLOUD_SERVICE).trim() || DEFAULT_CLOUD_SERVICE;
  return {
    useCloud: isUseCloud(),
    env,
    service,
  };
}

function setCloudConfig({ useCloud, env, service } = {}) {
  if (useCloud !== undefined) setUseCloud(useCloud);
  if (env !== undefined) {
    const cleanEnv = String(env || '').trim();
    if (cleanEnv) wx.setStorageSync('im_cloud_env', cleanEnv);
    else wx.removeStorageSync('im_cloud_env');
  }
  if (service !== undefined) {
    const cleanSvc = String(service || '').trim();
    if (cleanSvc) wx.setStorageSync('im_cloud_service', cleanSvc);
    else wx.removeStorageSync('im_cloud_service');
  }
  return getCloudConfig();
}

function resolveMediaUrl(url) {
  if (!url) return '';
  if (/^https?:\/\//i.test(url) || /^data:/i.test(url)) return url;
  return `${getApiBase()}${url.startsWith('/') ? '' : '/'}${url}`;
}

module.exports = {
  DEFAULT_API_BASE,
  DEFAULT_USE_CLOUD,
  DEFAULT_CLOUD_ENV,
  DEFAULT_CLOUD_SERVICE,
  useCloud: DEFAULT_USE_CLOUD,
  getApiBase,
  setApiBase,
  isUseCloud,
  setUseCloud,
  getCloudConfig,
  setCloudConfig,
  resolveMediaUrl,
};

// Unified WeChat Open Platform client: jscode2session, access_token cache & retry,
// getwxacodeunlimit cache, and msgSecCheck v2 / imgSecCheck content safety.

const ROOM_ENTRY_PAGE = 'pages/room/index';
const WXACODE_ENV_VERSIONS = ['release', 'trial', 'develop'];
const QRCODE_TTL_MS = 24 * 60 * 60 * 1000;
const QRCODE_MAX_ENTRIES = 200;
const TOKEN_REFRESH_CODES = [40001, 40014, 42001];

function envMap() {
  return typeof process !== 'undefined' && process?.env ? process.env : {};
}

export function wechatEnvVersion() {
  const raw = envMap().WECHAT_ENV_VERSION || '';
  return WXACODE_ENV_VERSIONS.includes(raw) ? raw : 'release';
}

export function wechatCredentials() {
  const env = envMap();
  const appId = typeof env.WECHAT_APPID === 'string' ? env.WECHAT_APPID.trim() : '';
  const appSecret = typeof env.WECHAT_SECRET === 'string' ? env.WECHAT_SECRET.trim() : '';
  return { appId, appSecret, ready: appId.length > 0 && appSecret.length > 0 };
}

export function contentCheckConfig() {
  const env = envMap();
  if (env.WECHAT_CONTENT_CHECK !== '1') return null;
  const { appId, appSecret, ready } = wechatCredentials();
  return ready ? { appId, appSecret } : null;
}

export function buildRoomScene(room) {
  const code = room.visibility === 'private' && room.code ? `_${room.code}` : '';
  return `${room.slug}${code}`;
}

export function createWechatClient({ fail }) {
  const qrcodeCache = new Map();
  let wxTokenCache = null;

  async function getAccessToken(appId, appSecret, unavailable = { code: 'qrcode_unavailable', status: 502 }) {
    if (wxTokenCache && wxTokenCache.appId === appId && wxTokenCache.expiresAt > Date.now() + 60000) {
      return wxTokenCache.token;
    }
    let res;
    try {
      res = await fetch(
        `https://api.weixin.qq.com/cgi-bin/token?grant_type=client_credential&appid=${encodeURIComponent(appId)}&secret=${encodeURIComponent(appSecret)}`,
        { signal: AbortSignal.timeout(8000) },
      );
    } catch { fail(unavailable.code, unavailable.status); }
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.access_token) fail(unavailable.code, unavailable.status);
    const ttl = Math.max(60, Number(data.expires_in) || 7200);
    wxTokenCache = { appId, token: data.access_token, expiresAt: Date.now() + ttl * 1000 };
    return data.access_token;
  }

  async function code2Session(wxCode, appId, appSecret) {
    const wxUrl = `https://api.weixin.qq.com/sns/jscode2session?appid=${encodeURIComponent(appId)}&secret=${encodeURIComponent(appSecret)}&js_code=${encodeURIComponent(wxCode)}&grant_type=authorization_code`;
    let wxRes;
    try { wxRes = await fetch(wxUrl, { signal: AbortSignal.timeout(8000) }); }
    catch { fail('wechat_auth_unavailable', 503); }
    const wxData = await wxRes.json().catch(() => null);
    if (!wxData?.openid) fail('wechat_auth_failed', 401);
    return String(wxData.openid);
  }

  function assertChecked(data) {
    const errcode = Number(data?.errcode) || 0;
    const suggest = data?.result?.suggest;
    if (errcode === 87014 || suggest === 'risky' || suggest === 'review') fail('content_unsafe', 422);
    if (errcode !== 0) fail('content_check_unavailable', 503);
  }

  async function accessForCheck() {
    const cfg = contentCheckConfig();
    if (!cfg) return null;
    try {
      return await getAccessToken(cfg.appId, cfg.appSecret, { code: 'content_check_unavailable', status: 503 });
    } catch (err) {
      if (err?.code === 'content_unsafe') throw err;
      fail('content_check_unavailable', 503);
    }
  }

  async function postMsgSecCheck(payload, retried = false) {
    const token = await accessForCheck();
    if (!token) return null;
    let res;
    try {
      res = await fetch(`https://api.weixin.qq.com/wxa/msg_sec_check?access_token=${encodeURIComponent(token)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(8000),
      });
    } catch { fail('content_check_unavailable', 503); }
    const data = await res.json().catch(() => null);
    const errcode = Number(data?.errcode) || 0;
    if (!retried && TOKEN_REFRESH_CODES.includes(errcode)) {
      wxTokenCache = null;
      return postMsgSecCheck(payload, true);
    }
    if (!res.ok || !data) fail('content_check_unavailable', 503);
    assertChecked(data);
    return data;
  }

  async function postImgSecCheck(bytes, contentType = 'image/jpeg', retried = false) {
    const token = await accessForCheck();
    if (!token) return null;
    const type = String(contentType || '').toLowerCase().includes('png') ? 'image/png' : 'image/jpeg';
    const form = new FormData();
    form.append('media', new Blob([bytes], { type }), type === 'image/png' ? 'image.png' : 'image.jpg');
    let res;
    try {
      res = await fetch(`https://api.weixin.qq.com/wxa/img_sec_check?access_token=${encodeURIComponent(token)}`, {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(8000),
      });
    } catch { fail('content_check_unavailable', 503); }
    const data = await res.json().catch(() => null);
    const errcode = Number(data?.errcode) || 0;
    if (!retried && TOKEN_REFRESH_CODES.includes(errcode)) {
      wxTokenCache = null;
      return postImgSecCheck(bytes, contentType, true);
    }
    if (!res.ok || !data) fail('content_check_unavailable', 503);
    assertChecked(data);
    return data;
  }

  async function requestQrcode(scene, appId, appSecret, retried = false, envVersion = wechatEnvVersion()) {
    const token = await getAccessToken(appId, appSecret);
    let res;
    try {
      res = await fetch(`https://api.weixin.qq.com/wxa/getwxacodeunlimit?access_token=${encodeURIComponent(token)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ scene, page: ROOM_ENTRY_PAGE, width: 430, check_path: false, env_version: envVersion }),
        signal: AbortSignal.timeout(10000),
      });
    } catch { fail('qrcode_unavailable', 502); }
    const type = res.headers.get('content-type') || '';
    if (type.includes('application/json')) {
      const err = await res.json().catch(() => null);
      const errcode = Number(err?.errcode) || 0;
      if (!retried && TOKEN_REFRESH_CODES.includes(errcode)) {
        wxTokenCache = null;
        return requestQrcode(scene, appId, appSecret, true, envVersion);
      }
      fail('qrcode_unavailable', 502);
    }
    if (!res.ok) fail('qrcode_unavailable', 502);
    let bytes;
    try { bytes = new Uint8Array(await res.arrayBuffer()); } catch { fail('qrcode_unavailable', 502); }
    if (!bytes.length || bytes.length > 512 * 1024) fail('qrcode_unavailable', 502);
    return bytes;
  }

  async function getRoomQrcode(room, appId, appSecret) {
    const scene = buildRoomScene(room);
    const envVersion = wechatEnvVersion();
    const key = `${appId}:${envVersion}:${scene}`;
    const hit = qrcodeCache.get(key);
    if (hit && hit.expiresAt > Date.now()) return { scene, buffer: hit.buffer, cached: true };
    const bytes = await requestQrcode(scene, appId, appSecret, false, envVersion);
    const buffer = Buffer.from(bytes);
    qrcodeCache.set(key, { buffer, expiresAt: Date.now() + QRCODE_TTL_MS });
    if (qrcodeCache.size > QRCODE_MAX_ENTRIES) {
      const oldest = qrcodeCache.keys().next().value;
      if (oldest !== undefined) qrcodeCache.delete(oldest);
    }
    return { scene, buffer, cached: false };
  }

  return {
    ROOM_ENTRY_PAGE,
    code2Session,
    postMsgSecCheck,
    postImgSecCheck,
    getRoomQrcode,
  };
}

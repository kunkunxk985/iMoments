const { getApiBase, getCloudConfig, isUseCloud, resolveMediaUrl } = require('./config');

let _cloudInitedEnv = null;
const _memCache = {};
const _inflight = {};
const _STORAGE_CACHE_KEYS = {
  rooms: 'im_swr_rooms',
  me: 'im_swr_me',
};

function cacheRoomKey(slug) {
  return `im_swr_room_${slug}`;
}

function readSwr(key, storageKey) {
  if (_memCache[key]) return _memCache[key];
  if (storageKey && typeof wx !== 'undefined' && typeof wx.getStorageSync === 'function') {
    try {
      const stored = wx.getStorageSync(storageKey);
      if (stored && stored.data) {
        _memCache[key] = stored;
        return stored;
      }
    } catch { /* ignore */ }
  }
  return null;
}

function writeSwr(key, data, storageKey) {
  const entry = { ts: Date.now(), data };
  _memCache[key] = entry;
  if (storageKey && typeof wx !== 'undefined') {
    try {
      if (typeof wx.setStorage === 'function') wx.setStorage({ key: storageKey, data: entry });
      else if (typeof wx.setStorageSync === 'function') wx.setStorageSync(storageKey, entry);
    } catch { /* ignore */ }
  }
  return data;
}

function clearSwr(key, storageKey) {
  delete _memCache[key];
  if (storageKey && typeof wx !== 'undefined' && typeof wx.removeStorageSync === 'function') {
    try { wx.removeStorageSync(storageKey); } catch { /* ignore */ }
  }
}

function clearAllSwr() {
  for (const k of Object.keys(_memCache)) delete _memCache[k];
  if (typeof wx !== 'undefined' && typeof wx.removeStorageSync === 'function') {
    try {
      wx.removeStorageSync(_STORAGE_CACHE_KEYS.rooms);
      wx.removeStorageSync(_STORAGE_CACHE_KEYS.me);
    } catch { /* ignore */ }
  }
}

function dedupFetch(key, fetcher) {
  if (_inflight[key]) return _inflight[key];
  const p = Promise.resolve()
    .then(fetcher)
    .finally(() => { delete _inflight[key]; });
  _inflight[key] = p;
  return p;
}

function ensureCloudInit(env) {
  if (!wx.cloud || typeof wx.cloud.init !== 'function') return;
  const target = env || '';
  if (_cloudInitedEnv === target) return;
  wx.cloud.init({
    ...(target ? { env: target } : {}),
    traceUser: true,
  });
  _cloudInitedEnv = target;
}

function makeUuid() {
  const hex = () => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0');
  return `${hex()}${hex()}-${hex()}-4${hex().slice(1)}-a${hex().slice(1)}-${hex()}${hex()}${hex()}`;
}

function getVisitorKey() {
  let key = wx.getStorageSync('im_visitor_key');
  if (!key) {
    key = makeUuid();
    wx.setStorageSync('im_visitor_key', key);
  }
  return key;
}

function getAccountToken() {
  return wx.getStorageSync('im_account_token') || '';
}

function setAccountToken(token) {
  if (token) wx.setStorageSync('im_account_token', token);
  else wx.removeStorageSync('im_account_token');
}

function getUnlockedCodes() {
  const list = wx.getStorageSync('im_unlocked_codes');
  return Array.isArray(list) ? list : [];
}

function rememberUnlockedCode(code) {
  if (!code) return;
  const prev = getUnlockedCodes().filter(c => c !== code);
  wx.setStorageSync('im_unlocked_codes', [code, ...prev].slice(0, 12));
}

function getRoomCode(slug) {
  const map = wx.getStorageSync('im_room_codes') || {};
  return map[slug] || '';
}

function saveRoomCode(slug, code) {
  if (!slug || !code) return;
  const map = wx.getStorageSync('im_room_codes') || {};
  map[slug] = code;
  wx.setStorageSync('im_room_codes', map);
  if (/^\d{4}$/.test(code)) rememberUnlockedCode(code);
}

function uploadError(code) {
  return Object.assign(new Error(code), { code });
}

function photoMime(path, type) {
  const ext = String(type || path.split(/[?#]/)[0].split('.').pop()).toLowerCase().replace(/^image\//, '');
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'png' || ext === 'webp') return `image/${ext}`;
  throw uploadError('unsupported_image');
}

function checkPhotoSize(bytes, maxMiB) {
  if (!Number.isSafeInteger(bytes) || bytes < 1) throw uploadError('invalid_upload');
  if (bytes > maxMiB * 1024 * 1024) throw uploadError('file_too_large');
  return bytes;
}

function buildHeaders(extra = {}) {
  const headers = {
    'content-type': 'application/json',
    'x-visitor-key': getVisitorKey(),
    ...extra,
  };
  const token = getAccountToken();
  if (token) headers['x-account-token'] = token;
  return headers;
}

function handleRequestSuccess(res, resolve, reject) {
  if (res.statusCode >= 200 && res.statusCode < 300) {
    resolve(res.data);
  } else {
    const err = new Error(res.data?.error || `HTTP_${res.statusCode}`);
    err.code = res.data?.error || 'request_failed';
    err.status = res.statusCode;
    reject(err);
  }
}

function handleRequestFail(err, reject, fallbackCode = 'network_error') {
  const e = new Error(err?.errMsg || fallbackCode);
  e.code = fallbackCode;
  reject(e);
}

function request(path, { method = 'GET', data, headers = {} } = {}) {
  if (isUseCloud()) {
    return new Promise((resolve, reject) => {
      if (typeof wx === 'undefined' || !wx.cloud || typeof wx.cloud.callContainer !== 'function') {
        const err = new Error('cloud_unavailable');
        err.code = 'cloud_unavailable';
        reject(err);
        return;
      }
      const { env, service } = getCloudConfig();
      try {
        ensureCloudInit(env);
      } catch (initErr) {
        handleRequestFail(initErr, reject, 'cloud_init_failed');
        return;
      }
      // wx.cloud.callContainer does not support PATCH on all base libs; server /api/auth/profile accepts POST as well.
      const cloudMethod = method === 'PATCH' ? 'POST' : method;
      wx.cloud.callContainer({
        ...(env ? { config: { env } } : {}),
        path,
        method: cloudMethod,
        data,
        header: {
          ...buildHeaders(headers),
          'X-WX-SERVICE': service,
        },
        timeout: 15000,
        success: res => handleRequestSuccess(res, resolve, reject),
        fail: err => handleRequestFail(err, reject, 'cloud_network_error'),
      });
    });
  }

  return new Promise((resolve, reject) => {
    wx.request({
      url: `${getApiBase()}${path}`,
      method,
      data,
      header: buildHeaders(headers),
      timeout: 15000,
      success: res => handleRequestSuccess(res, resolve, reject),
      fail: err => handleRequestFail(err, reject, 'network_error'),
    });
  });
}

// Binary uploads use wx.uploadFile directly; in cloud deployments configure PUBLIC_ORIGIN for signed media URLs.
function uploadFileToSignedUrl(signedUrl, filePath) {
  return new Promise((resolve, reject) => {
    wx.uploadFile({
      url: resolveMediaUrl(signedUrl),
      filePath,
      name: 'file',
      timeout: 60000,
      success(res) {
        if (res.statusCode >= 200 && res.statusCode < 300) resolve(true);
        else reject(new Error(`upload_failed_${res.statusCode}`));
      },
      fail(err) {
        reject(new Error(err?.errMsg || 'upload_network_error'));
      },
    });
  });
}

function normalizeMoment(m) {
  return {
    ...m,
    image_url: resolveMediaUrl(m.image_url),
    thumb_url: resolveMediaUrl(m.thumb_url || m.image_url),
    original_url: resolveMediaUrl(m.original_url || m.image_url),
  };
}

function normalizeRoom(r) {
  return {
    ...r,
    cover_url: resolveMediaUrl(r.cover_url),
  };
}

module.exports = {
  getAccountToken,
  setAccountToken,
  getUnlockedCodes,
  saveRoomCode,
  getRoomCode,
  resolveMediaUrl,

  health() {
    return request('/api/health');
  },

  me() {
    return dedupFetch('me', async () => writeSwr('me', await request('/api/me'), _STORAGE_CACHE_KEYS.me));
  },

  peekMe() {
    return readSwr('me', _STORAGE_CACHE_KEYS.me)?.data || null;
  },

  wechatLogin({ displayName = '', avatarUrl = '' } = {}) {
    return new Promise((resolve, reject) => {
      wx.login({
        success: async loginRes => {
          try {
            const devId = getVisitorKey();
            const res = await request('/api/auth/wechat', {
              method: 'POST',
              data: {
                code: loginRes.code || devId,
                dev_id: devId,
                display_name: displayName,
                avatar_url: avatarUrl,
                unlocked_codes: getUnlockedCodes(),
              },
            });
            if (res.token) setAccountToken(res.token);
            clearAllSwr();
            resolve(res);
          } catch (err) {
            reject(err);
          }
        },
        fail: err => reject(new Error(err?.errMsg || 'wx_login_failed')),
      });
    });
  },

  async logout() {
    try { await request('/api/auth/logout', { method: 'POST', data: {} }); } catch { /* ignore */ }
    setAccountToken('');
    clearAllSwr();
  },

  peekRooms() {
    const raw = readSwr('rooms', _STORAGE_CACHE_KEYS.rooms)?.data;
    if (!raw) return null;
    return {
      ...raw,
      rooms: (raw.rooms || []).map(normalizeRoom),
      unlocked: (raw.unlocked || []).map(normalizeRoom),
    };
  },

  rooms() {
    return dedupFetch('rooms', async () => {
      const codes = getUnlockedCodes();
      const qs = codes.length ? `?codes=${encodeURIComponent(codes.join(','))}` : '';
      const res = await request(`/api/rooms${qs}`);
      const normalized = {
        ...res,
        rooms: (res.rooms || []).map(normalizeRoom),
        unlocked: (res.unlocked || []).map(normalizeRoom),
      };
      writeSwr('rooms', res, _STORAGE_CACHE_KEYS.rooms);
      return normalized;
    });
  },

  async createRoom(payload) {
    const res = await request('/api/rooms', {
      method: 'POST',
      data: payload,
      headers: { 'idempotency-key': makeUuid() },
    });
    if (res.room?.visibility === 'private' && res.room?.code) {
      saveRoomCode(res.room.slug, res.room.code);
    }
    clearSwr('rooms', _STORAGE_CACHE_KEYS.rooms);
    return { ...res, room: normalizeRoom(res.room) };
  },

  async unlockRoom(code) {
    const res = await request('/api/rooms/unlock', {
      method: 'POST',
      data: { code },
    });
    if (res.room?.slug) saveRoomCode(res.room.slug, res.room.code || code);
    clearSwr('rooms', _STORAGE_CACHE_KEYS.rooms);
    return { ...res, room: normalizeRoom(res.room) };
  },

  forgetRoom(slug) {
    clearSwr(`room:${slug}`, cacheRoomKey(slug));
    const codes = { ...(wx.getStorageSync('im_room_codes') || {}) };
    const code = codes[slug];
    if (!code) return;
    delete codes[slug];
    wx.setStorageSync('im_room_codes', codes);
    if (!Object.values(codes).includes(code)) {
      wx.setStorageSync('im_unlocked_codes', getUnlockedCodes().filter(c => c !== code));
    }
  },

  async deleteRoom(slug) {
    const code = getRoomCode(slug);
    const result = await request(`/api/rooms/${encodeURIComponent(slug)}/delete`, {
      method: 'POST', data: {}, headers: code ? { 'x-room-code': code } : {},
    });
    this.forgetRoom(slug);
    clearSwr('rooms', _STORAGE_CACHE_KEYS.rooms);
    return result;
  },

  peekRoomDetail(slug) {
    if (!slug) return null;
    const raw = readSwr(`room:${slug}`, cacheRoomKey(slug))?.data;
    if (!raw) return null;
    return {
      ...raw,
      room: normalizeRoom(raw.room),
      moments: (raw.moments || []).map(normalizeMoment),
    };
  },

  roomDetail(slug) {
    return dedupFetch(`room:${slug}`, async () => {
      const code = getRoomCode(slug);
      const res = await request(`/api/rooms/${encodeURIComponent(slug)}`, {
        headers: code ? { 'x-room-code': code } : {},
      });
      const normalized = {
        ...res,
        room: normalizeRoom(res.room),
        moments: (res.moments || []).map(normalizeMoment),
      };
      writeSwr(`room:${slug}`, res, cacheRoomKey(slug));
      return normalized;
    });
  },

  prefetchRoom(slug) {
    if (!slug || _inflight[`room:${slug}`]) return;
    const cached = _memCache[`room:${slug}`];
    if (cached && Date.now() - cached.ts < 2500) return;
    this.roomDetail(slug).catch(() => {});
  },

  // 活动直达小程序码：后端未配置微信密钥时返回 { mode: 'fallback', available: false }，前端据此绘制占位码。
  roomQrcode(slug) {
    const code = getRoomCode(slug);
    return request(`/api/rooms/${encodeURIComponent(slug)}/qrcode`, {
      headers: code ? { 'x-room-code': code } : {},
    });
  },

  toggleLike(slug, momentId) {
    const code = getRoomCode(slug);
    clearSwr(`room:${slug}`);
    return request(`/api/moments/${momentId}/like`, {
      method: 'POST',
      data: {},
      headers: code ? { 'x-room-code': code } : {},
    });
  },

  toggleVote(slug, momentId, voting) {
    const code = getRoomCode(slug);
    clearSwr(`room:${slug}`);
    return request(`/api/moments/${momentId}/${voting ? 'vote' : 'unvote'}`, {
      method: 'POST',
      data: {},
      headers: code ? { 'x-room-code': code } : {},
    });
  },

  deleteMoment(slug, momentId) {
    const code = getRoomCode(slug);
    clearSwr(`room:${slug}`, cacheRoomKey(slug));
    clearSwr('rooms', _STORAGE_CACHE_KEYS.rooms);
    clearSwr(`moment:${slug}:${momentId}`);
    return request(`/api/moments/${momentId}/delete`, {
      method: 'POST',
      data: {},
      headers: code ? { 'x-room-code': code } : {},
    });
  },

  deleteMoments(slug, ids) {
    const code = getRoomCode(slug);
    clearSwr(`room:${slug}`, cacheRoomKey(slug));
    clearSwr('rooms', _STORAGE_CACHE_KEYS.rooms);
    for (const id of ids || []) clearSwr(`moment:${slug}:${id}`);
    return request(`/api/rooms/${encodeURIComponent(slug)}/moments/batch-delete`, {
      method: 'POST',
      data: { ids },
      headers: code ? { 'x-room-code': code } : {},
    });
  },

  revealRoom(slug) {
    const code = getRoomCode(slug);
    clearSwr(`room:${slug}`, cacheRoomKey(slug));
    return request(`/api/rooms/${encodeURIComponent(slug)}/reveal`, {
      method: 'POST',
      data: {},
      headers: code ? { 'x-room-code': code } : {},
    });
  },

  aiVibe(prompt, { surprise = false } = {}) {
    return request('/api/ai/vibe', {
      method: 'POST',
      data: { prompt, surprise },
    });
  },

  aiAward(slug) {
    const code = getRoomCode(slug);
    clearSwr(`room:${slug}`, cacheRoomKey(slug));
    return request(`/api/rooms/${encodeURIComponent(slug)}/ai-award`, {
      method: 'POST',
      data: {},
      headers: code ? { 'x-room-code': code } : {},
    });
  },

  peekMomentDetail(slug, momentId) {
    const raw = readSwr(`moment:${slug}:${momentId}`)?.data;
    if (!raw) return null;
    return {
      ...raw,
      moment: raw.moment ? normalizeMoment(raw.moment) : null,
      comments: raw.comments || [],
    };
  },

  momentDetail(slug, momentId) {
    return dedupFetch(`moment:${slug}:${momentId}`, async () => {
      const code = getRoomCode(slug);
      const res = await request(`/api/moments/${momentId}`, {
        headers: code ? { 'x-room-code': code } : {},
      });
      writeSwr(`moment:${slug}:${momentId}`, res);
      return {
        ...res,
        moment: res.moment ? normalizeMoment(res.moment) : null,
        comments: res.comments || [],
      };
    });
  },

  postComment(slug, momentId, body, authorName) {
    const code = getRoomCode(slug);
    clearSwr(`moment:${slug}:${momentId}`);
    return request(`/api/moments/${momentId}/comments`, {
      method: 'POST',
      data: { body, author_name: authorName || '微信好友' },
      headers: code ? { 'x-room-code': code } : {},
    });
  },

  updateProfile({ display_name, avatar_url, bio }) {
    const data = {};
    if (display_name !== undefined) data.display_name = display_name;
    if (avatar_url !== undefined) data.avatar_url = avatar_url;
    if (bio !== undefined) data.bio = bio;
    return request('/api/auth/profile', {
      method: 'PATCH',
      data,
    });
  },

  compressImageVariant(filePath, { quality = 80, compressedWidth } = {}) {
    return new Promise((resolve) => {
      if (typeof wx === 'undefined' || typeof wx.compressImage !== 'function') {
        resolve(filePath);
        return;
      }
      wx.compressImage({
        src: filePath,
        quality,
        ...(compressedWidth ? { compressedWidth } : {}),
        success: res => resolve(res?.tempFilePath || filePath),
        fail: () => resolve(filePath),
      });
    });
  },

  measureFileSize(filePath, fallbackSize) {
    return new Promise((resolve) => {
      if (typeof wx === 'undefined' || typeof wx.getFileSystemManager !== 'function') {
        resolve(fallbackSize);
        return;
      }
      try {
        const fs = wx.getFileSystemManager();
        if (typeof fs?.getFileInfo === 'function') {
          fs.getFileInfo({
            filePath,
            success: res => resolve(Number(res?.size) > 0 ? Number(res.size) : fallbackSize),
            fail: () => resolve(fallbackSize),
          });
          return;
        }
      } catch { /* fallback */ }
      resolve(fallbackSize);
    });
  },

  // Native WeChat photo upload pipeline: compress display/thumb concurrently -> reserve signed URLs -> parallel wx.uploadFile -> complete
  async uploadPhoto({ slug, filePath, imageType, size, width, height, tag, place = '', story = '', authorName = '' }) {
    const code = getRoomCode(slug);
    const headers = code ? { 'x-room-code': code } : {};
    const originalType = photoMime(filePath, imageType);
    const origSize = checkPhotoSize(Number(size) || await this.measureFileSize(filePath, 0), 32);
    const safeW = Math.min(Math.max(Number(width) || 1200, 100), 12000);
    const safeH = Math.min(Math.max(Number(height) || 1600, 100), 12000);

    const fullPromise = this.compressImageVariant(filePath, { quality: 80 });
    const thumbLimit = 1024 * 1024;
    const thumbSteps = [
      { quality: 50, compressedWidth: 720 },
      { quality: 40, compressedWidth: 540 },
      { quality: 30, compressedWidth: 360 },
      { quality: 20, compressedWidth: 240 },
    ];
    let thumbPath = filePath;
    let thumbRawSize = origSize;
    for (const step of thumbSteps) {
      if (thumbRawSize > 0 && thumbRawSize < thumbLimit && thumbPath !== filePath) break;
      thumbPath = await this.compressImageVariant(filePath, step);
      thumbRawSize = await this.measureFileSize(thumbPath, thumbRawSize);
    }
    if (!(thumbRawSize > 0 && thumbRawSize < thumbLimit)) throw uploadError('thumb_too_large');
    const fullPath = await fullPromise;
    const fullRawSize = await this.measureFileSize(fullPath, origSize);
    const fullSize = checkPhotoSize(fullRawSize, 12);
    const thumbSize = checkPhotoSize(thumbRawSize, 2);

    const ticket = await request(`/api/rooms/${encodeURIComponent(slug)}/uploads`, {
      method: 'POST',
      headers,
      data: {
        author_name: authorName || '微信好友',
        place,
        tag,
        story,
        content_type: fullPath === filePath ? originalType : 'image/jpeg',
        size: fullSize,
        thumb_size: thumbSize,
        width: safeW,
        height: safeH,
        keep_original: true,
        original_size: origSize,
        original_width: safeW,
        original_height: safeH,
        original_type: originalType,
      },
    });

    await Promise.all([
      uploadFileToSignedUrl(ticket.full.signedUrl, fullPath),
      uploadFileToSignedUrl(ticket.thumb.signedUrl, thumbPath),
      ...(ticket.original?.signedUrl ? [uploadFileToSignedUrl(ticket.original.signedUrl, filePath)] : []),
    ]);

    clearSwr(`room:${slug}`, cacheRoomKey(slug));
    clearSwr('rooms', _STORAGE_CACHE_KEYS.rooms);

    return request(`/api/moments/${ticket.id}/complete`, {
      method: 'POST',
      data: {},
      headers,
    });
  },
};

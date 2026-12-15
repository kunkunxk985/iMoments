const { getApiBase, getCloudConfig, isUseCloud, resolveMediaUrl } = require('./config');

let _cloudInitedEnv = null;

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

  me() {
    return request('/api/me');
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
  },

  async rooms() {
    const codes = getUnlockedCodes();
    const qs = codes.length ? `?codes=${encodeURIComponent(codes.join(','))}` : '';
    const res = await request(`/api/rooms${qs}`);
    return {
      ...res,
      rooms: (res.rooms || []).map(normalizeRoom),
      unlocked: (res.unlocked || []).map(normalizeRoom),
    };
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
    return { ...res, room: normalizeRoom(res.room) };
  },

  async unlockRoom(code) {
    const res = await request('/api/rooms/unlock', {
      method: 'POST',
      data: { code },
    });
    if (res.room?.slug) saveRoomCode(res.room.slug, res.room.code || code);
    return { ...res, room: normalizeRoom(res.room) };
  },

  forgetRoom(slug) {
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
    return result;
  },

  async roomDetail(slug) {
    const code = getRoomCode(slug);
    const res = await request(`/api/rooms/${encodeURIComponent(slug)}`, {
      headers: code ? { 'x-room-code': code } : {},
    });
    return {
      ...res,
      room: normalizeRoom(res.room),
      moments: (res.moments || []).map(normalizeMoment),
    };
  },

  toggleLike(slug, momentId) {
    const code = getRoomCode(slug);
    return request(`/api/moments/${momentId}/like`, {
      method: 'POST',
      data: {},
      headers: code ? { 'x-room-code': code } : {},
    });
  },

  toggleVote(slug, momentId, voting) {
    const code = getRoomCode(slug);
    return request(`/api/moments/${momentId}/${voting ? 'vote' : 'unvote'}`, {
      method: 'POST',
      data: {},
      headers: code ? { 'x-room-code': code } : {},
    });
  },

  deleteMoment(slug, momentId) {
    const code = getRoomCode(slug);
    return request(`/api/moments/${momentId}/delete`, {
      method: 'POST',
      data: {},
      headers: code ? { 'x-room-code': code } : {},
    });
  },

  revealRoom(slug) {
    const code = getRoomCode(slug);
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
    return request(`/api/rooms/${encodeURIComponent(slug)}/ai-award`, {
      method: 'POST',
      data: {},
      headers: code ? { 'x-room-code': code } : {},
    });
  },

  async momentDetail(slug, momentId) {
    const code = getRoomCode(slug);
    const res = await request(`/api/moments/${momentId}`, {
      headers: code ? { 'x-room-code': code } : {},
    });
    return {
      ...res,
      moment: res.moment ? normalizeMoment(res.moment) : null,
      comments: res.comments || [],
    };
  },

  postComment(slug, momentId, body, authorName) {
    const code = getRoomCode(slug);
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

  // Native WeChat photo upload pipeline: compress display/thumb variants -> reserve signed URLs -> wx.uploadFile -> complete
  async uploadPhoto({ slug, filePath, imageType, size, width, height, tag, place = '', story = '', authorName = '' }) {
    const code = getRoomCode(slug);
    const headers = code ? { 'x-room-code': code } : {};
    const originalType = photoMime(filePath, imageType);
    const origSize = checkPhotoSize(Number(size) || await this.measureFileSize(filePath, 0), 32);
    const safeW = Math.min(Math.max(Number(width) || 1200, 100), 12000);
    const safeH = Math.min(Math.max(Number(height) || 1600, 100), 12000);

    const fullPath = await this.compressImageVariant(filePath, { quality: 80 });
    const thumbPath = await this.compressImageVariant(filePath, { quality: 50, compressedWidth: 720 });
    const fullSize = checkPhotoSize(await this.measureFileSize(fullPath, origSize), 12);
    const thumbSize = checkPhotoSize(await this.measureFileSize(thumbPath, origSize), 2);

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

    await uploadFileToSignedUrl(ticket.full.signedUrl, fullPath);
    await uploadFileToSignedUrl(ticket.thumb.signedUrl, thumbPath);
    if (ticket.original?.signedUrl) {
      await uploadFileToSignedUrl(ticket.original.signedUrl, filePath);
    }

    return request(`/api/moments/${ticket.id}/complete`, {
      method: 'POST',
      data: {},
      headers,
    });
  },
};

// iMoments · 拾光相册 — WeChat Mini Program Business Routes.
// Object paths, visitor identity and counters are never taken from client claims alone.
import { generateRoomVibe, judgeMomentSubmission, generateRoomAward, hasUnsafeText } from './ai.mjs';
import {
  isValidAvatar, publicAccount, randomHex, sha256Hex, shortUid,
} from './account.mjs';

const ROOM_COLS = 'id,slug,code,share_code,title,tagline,visibility,mode,theme,tags,cover_thumb_path,revealed,ai_curator_note,creator_id,creator_name,moment_count,created_at';
const MOMENT_COLS = 'id,room_id,author_id,author_name,place,tag,story,object_path,thumb_path,original_path,original_width,original_height,ai_score,ai_caption,status,width,height,likes,votes,comment_count,created_at';
const COMMENT_COLS = 'id,moment_id,author_id,author_name,body,floor,created_at';
const ACCOUNT_COLS = 'id,handle,display_name,avatar_url,bio,unlocked_codes,created_at';
const MODES = ['gentle', 'ballot', 'blind'];
const BALLOTS = 5;
const MAX_ROOM_MOMENTS = 200;
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_FULL = 12 * 1024 * 1024;
const MAX_THUMB = 2 * 1024 * 1024;
const MAX_ORIGINAL = 32 * 1024 * 1024;
const GATE_ALL = '00000000-0000-4000-8000-000000000000';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const PENDING_TTL_MS = 2 * 60 * 60 * 1000;
const PENDING_SWEEP_INTERVAL_MS = 10 * 60 * 1000;
const PENDING_SWEEP_BATCH = 200;
const WXACODE_ENV_VERSIONS = ['release', 'trial', 'develop'];

export function application({
  db, storage, BackendError, rateLimit,
  pendingTtlMs = PENDING_TTL_MS,
  pendingSweepIntervalMs = PENDING_SWEEP_INTERVAL_MS,
} = {}) {
  const fail = (code, status) => { throw new BackendError(code, status); };
  const pendingTtl = Number.isFinite(Number(pendingTtlMs)) && Number(pendingTtlMs) >= 0 ? Number(pendingTtlMs) : PENDING_TTL_MS;
  const pendingSweepInterval = Number.isFinite(Number(pendingSweepIntervalMs)) && Number(pendingSweepIntervalMs) >= 0
    ? Number(pendingSweepIntervalMs)
    : PENDING_SWEEP_INTERVAL_MS;
  let lastPendingSweepAt = 0;
  let pendingSweepRunning = false;
  const wechatOpenids = new Map();
  const rateWindowMs = Math.max(1000, Number(rateLimit?.windowMs) || 60_000);
  const rateMax = Math.max(1, Number(rateLimit?.max) || 30);
  const rateHits = new Map();
  const allowRate = key => {
    const now = Date.now();
    const fresh = (rateHits.get(key) || []).filter(ts => now - ts < rateWindowMs);
    if (fresh.length >= rateMax) {
      rateHits.set(key, fresh);
      return false;
    }
    fresh.push(now);
    rateHits.set(key, fresh);
    if (rateHits.size > 4000) {
      const oldest = rateHits.keys().next().value;
      if (oldest !== undefined) rateHits.delete(oldest);
    }
    return true;
  };
  const clientKey = (request, ident) => {
    if (ident?.account?.id) return `acct:${ident.account.id}`;
    if (ident?.visitorId) return ident.visitorId;
    const token = request.headers.get('x-account-token') || '';
    if (token) return `tok:${token.slice(0, 16)}`;
    const forwarded = request.headers.get('x-forwarded-for') || '';
    if (forwarded) return `ip:${forwarded.split(',')[0].trim()}`;
    return 'local';
  };
  const enforceRate = (bucket, request, ident) => {
    if (!allowRate(`${bucket}:${clientKey(request, ident)}`)) fail('rate_limited', 429);
  };
  // The reviewed schema carries no DB defaults; the Function supplies generated values.
  const stamp = () => ({ id: crypto.randomUUID(), created_at: new Date().toISOString() });
  const rows = result => { if (result?.error) fail(result.error.code || 'database_unavailable', result.error.status || 503); return result?.data; };
  const isUuid = v => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
  const isCode = v => typeof v === 'string' && /^[0-9]{4}$/.test(v);
  const isShare = v => typeof v === 'string' && /^SG-[A-Z0-9]{6}$/.test(v);
  const clean = (v, max, required = false) => typeof v === 'string'
    && (!required || v.trim().length > 0) && v.trim().length <= max && !/[\u0000-\u001f\u007f]/.test(v);
  const cleanMultiline = (v, max) => typeof v === 'string'
    && v.trim().length <= max && !/[\u0000-\u0009\u000b\u000c\u000e-\u001f\u007f]/.test(v);
  const one = async (table, cols, filters) => {
    let query = db.from(table).select(cols);
    for (const [key, value] of filters) query = query.eq(key, value);
    const found = rows(await query.limit(1));
    return found?.length ? found[0] : null;
  };

  async function input(request, maxBytes = 16384) {
    if (!request.headers.get('content-type')?.startsWith('application/json')) fail('invalid_input', 400);
    const reader = request.body?.getReader(); if (!reader) fail('invalid_input', 400);
    let size = 0; const chunks = [];
    try {
      while (true) {
        const { done, value } = await reader.read(); if (done) break;
        size += value.length; if (size > maxBytes) { await reader.cancel(); fail('payload_too_large', 413); }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { fail('invalid_input', 400); }
  }

  async function resolveIdentity(ctx) {
    const rawVisitorKey = ctx.request.headers.get('x-visitor-key');
    const visitorId = isUuid(rawVisitorKey) ? `v:${rawVisitorKey}` : null;

    // 1. Cross-device iMoments Account Session Token (works across phone & desktop)
    const rawToken = ctx.request.headers.get('x-account-token');
    if (rawToken && /^[a-f0-9]{48,96}$/.test(rawToken)) {
      try {
        const tokenHash = await sha256Hex(rawToken);
        const session = await one('sessions', 'id,account_id,expires_at', [['token_hash', tokenHash]]);
        if (session && Date.parse(session.expires_at) > Date.now()) {
          const account = await one('accounts', ACCOUNT_COLS, [['id', session.account_id]]);
          if (account) {
            try {
              const secret = await one('accounts', 'wx_openid', [['id', account.id]]);
              rememberOpenid(account.id, secret?.wx_openid);
            } catch { /* older databases may not have wx_openid yet */ }
            return {
              id: `u:${account.id}`,
              visitorId,
              name: account.display_name,
              avatar_url: account.avatar_url || '',
              authenticated: true,
              account,
              sessionId: session.id,
            };
          }
        }
      } catch {
        // Ignore if accounts/sessions tables are not yet migrated; gracefully fall back
      }
    }

    // Anonymous device visitor UUID
    if (visitorId) return { id: visitorId, visitorId, name: '', avatar_url: '', authenticated: false, account: null, sessionId: null };
    return { id: null, visitorId: null, name: '', avatar_url: '', authenticated: false, account: null, sessionId: null };
  }
  const requireAccount = ident => { if (!ident?.authenticated || !ident?.id) fail('login_required', 401); return ident.id; };
  const isActor = (ident, ownerId) => Boolean(ident?.authenticated && ident?.id && ownerId && ownerId === ident.id);

  async function createSession(accountId) {
    const token = randomHex(32);
    const tokenHash = await sha256Hex(token);
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
    rows(await db.from('sessions').insert({ ...stamp(), token_hash: tokenHash, account_id: accountId, expires_at: expiresAt }));
    return token;
  }

  async function syncAccountCode(ident, code) {
    if (!ident.account || !isCode(code)) return;
    const prev = Array.isArray(ident.account.unlocked_codes) ? ident.account.unlocked_codes : [];
    if (prev.includes(code)) return;
    const next = [code, ...prev.filter(isCode)].slice(0, 12);
    try {
      rows(await db.from('accounts').update({ unlocked_codes: next }).eq('id', ident.account.id).select('id'));
      ident.account.unlocked_codes = next;
    } catch { /* non-fatal */ }
  }

  async function loadProfiles(actorIds) {
    const map = new Map();
    const accountIds = [...new Set(
      actorIds
        .filter(id => typeof id === 'string' && id.startsWith('u:'))
        .map(id => id.slice(2))
        .filter(isUuid)
    )];
    for (const accId of accountIds) {
      try {
        const acc = await one('accounts', 'id,handle,display_name,avatar_url', [['id', accId]]);
        if (acc) {
          map.set(`u:${acc.id}`, {
            display_name: acc.display_name,
            avatar_url: acc.avatar_url || '',
            handle: acc.handle,
            uid: shortUid(acc.id),
          });
        }
      } catch { /* ignore if table unavailable */ }
    }
    return map;
  }

  async function roomBySlug(slug) {
    if (typeof slug !== 'string' || !/^[a-z0-9-]{3,40}$/.test(slug)) fail('invalid_input', 400);
    const room = await one('rooms', ROOM_COLS, [['slug', slug]]);
    if (!room || room.visibility === 'deleted') fail('not_found', 404);
    return room;
  }
  function roomCode(request) {
    const value = request.headers.get('x-room-code');
    return isCode(value) || isShare(value) ? value : null;
  }
  function assertAccess(room, ident, code) {
    if (room.visibility === 'public') return;
    if (isActor(ident, room.creator_id)) return;
    if (ident.account && Array.isArray(ident.account.unlocked_codes) && room.code && ident.account.unlocked_codes.includes(room.code)) return;
    if (code && (code === room.code || code === room.share_code)) return;
    fail('room_locked', 403);
  }

  async function bump(table, id, column, delta) {
    for (let attempt = 0; attempt < 6; attempt++) {
      const found = rows(await db.from(table).select(`id,${column}`).eq('id', id).limit(1));
      if (!found?.length) fail('not_found', 404);
      const current = Number(found[0][column]) || 0;
      const next = Math.max(0, current + delta);
      if (column === 'moment_count' && delta > 0 && current >= MAX_ROOM_MOMENTS) fail('room_full', 409);
      const updated = rows(await db.from(table).update({ [column]: next }).eq('id', id).eq(column, current).select(`id,${column}`));
      if (updated?.length) return Number(updated[0][column]);
    }
    fail('write_conflict', 409);
  }

  async function ballotRow(roomId, voterId) {
    return one('ballots', 'id,used', [['room_id', roomId], ['voter_id', voterId]]);
  }
  async function moveBallot(roomId, voterId, delta) {
    for (let attempt = 0; attempt < 6; attempt++) {
      const found = await ballotRow(roomId, voterId);
      if (!found) {
        if (delta < 0) return 0;
        const inserted = rows(await db.from('ballots').insertIfAbsent({ ...stamp(), room_id: roomId, voter_id: voterId, used: 1 }, { onConflict: 'room_id,voter_id' }).select('id,used'));
        if (inserted?.length) return Number(inserted[0].used);
        continue;
      }
      const used = Number(found.used) || 0;
      if (delta > 0 && used >= BALLOTS) fail('no_ballots_left', 409);
      const next = Math.max(0, Math.min(BALLOTS, used + delta));
      const updated = rows(await db.from('ballots').update({ used: next }).eq('id', found.id).eq('used', used).select('id,used'));
      if (updated?.length) return Number(updated[0].used);
    }
    fail('write_conflict', 409);
  }

  async function signImages(moments) {
    const map = new Map();
    await Promise.all(moments.map(async moment => {
      if (!moment.object_path || moment.status !== 'ready') return;
      try {
        const [full, thumb, orig] = await Promise.all([
          storage.createSignedUrl(moment.object_path, 3600),
          moment.thumb_path ? storage.createSignedUrl(moment.thumb_path, 3600) : Promise.resolve(null),
          moment.original_path ? storage.createSignedUrl(moment.original_path, 3600) : Promise.resolve(null),
        ]);
        map.set(moment.id, {
          image_url: full.signedUrl,
          thumb_url: thumb ? thumb.signedUrl : full.signedUrl,
          original_url: orig ? orig.signedUrl : full.signedUrl,
        });
      } catch { fail('storage_unavailable', 503); }
    }));
    return map;
  }
  async function coverUrl(room) {
    if (!room.cover_thumb_path) return null;
    try { return (await storage.createSignedUrl(room.cover_thumb_path, 3600)).signedUrl; }
    catch { fail('storage_unavailable', 503); }
  }

  async function myState(room, ident) {
    if (!ident?.authenticated || !ident.id) return { liked: [], voted: [], used: 0, remaining: BALLOTS };
    // Sequential reads: the injected database client is not safe for concurrent requests.
    const likes = rows(await db.from('likes').select('moment_id').eq('room_id', room.id).eq('voter_id', ident.id).eq('active', true).limit(MAX_ROOM_MOMENTS));
    const votes = rows(await db.from('votes').select('moment_id').eq('room_id', room.id).eq('voter_id', ident.id).eq('active', true).limit(20));
    const ballot = await ballotRow(room.id, ident.id);
    const used = Number(ballot?.used) || 0;
    return { liked: (likes || []).map(r => r.moment_id), voted: (votes || []).map(r => r.moment_id), used, remaining: Math.max(0, BALLOTS - used) };
  }

  function rankMap(moments) {
    const sorted = [...moments].sort((a, b) => (b.votes - a.votes) || (b.likes - a.likes) || (a.created_at < b.created_at ? -1 : 1));
    return new Map(sorted.map((moment, index) => [moment.id, index + 1]));
  }
  const showsVotes = room => room.mode === 'ballot' || (room.mode === 'blind' && room.revealed);

  function publicMoment(moment, images, state, room, ranks, profiles) {
    const urls = images.get(moment.id) || {};
    const origW = Number(moment.original_width) || moment.width;
    const origH = Number(moment.original_height) || moment.height;
    const prof = profiles?.get(moment.author_id);
    return {
      id: moment.id,
      author_name: prof?.display_name || moment.author_name,
      author_avatar: prof?.avatar_url || '',
      author_handle: prof?.handle || '',
      author_uid: prof?.uid || '',
      place: moment.place, tag: moment.tag, story: moment.story,
      width: moment.width, height: moment.height,
      original_width: origW, original_height: origH,
      has_original: Boolean(moment.original_path),
      ai_score: typeof moment.ai_score === 'number' && moment.ai_score > 0 ? moment.ai_score : 0,
      ai_caption: typeof moment.ai_caption === 'string' ? moment.ai_caption : '',
      likes: moment.likes, comment_count: moment.comment_count,
      votes: showsVotes(room) ? moment.votes : null,
      rank: showsVotes(room) ? (ranks.get(moment.id) || null) : null,
      created_at: moment.created_at,
      image_url: urls.image_url || null,
      thumb_url: urls.thumb_url || urls.image_url || null,
      original_url: urls.original_url || urls.image_url || null,
      liked: state.likedSet ? state.likedSet.has(moment.id) : state.liked.includes(moment.id),
      voted: state.votedSet ? state.votedSet.has(moment.id) : state.voted.includes(moment.id),
      mine: isActor(state.ident, moment.author_id),
      can_delete: isActor(state.ident, moment.author_id) || isActor(state.ident, room.creator_id),
    };
  }
  function publicRoom(room, cover, ident, profiles) {
    const prof = profiles?.get(room.creator_id);
    return {
      id: room.id, slug: room.slug, title: room.title, tagline: room.tagline, visibility: room.visibility,
      mode: room.mode, theme: room.theme, tags: Array.isArray(room.tags) ? room.tags : [], revealed: room.revealed,
      ai_curator_note: typeof room.ai_curator_note === 'string' ? room.ai_curator_note : '',
      creator_name: prof?.display_name || room.creator_name,
      creator_avatar: prof?.avatar_url || '',
      creator_handle: prof?.handle || '',
      creator_uid: prof?.uid || '',
      moment_count: room.moment_count, created_at: room.created_at,
      cover_url: cover || null, is_creator: isActor(ident, room.creator_id),
      code: room.visibility === 'private' ? room.code : null,
      share_code: room.visibility === 'private' ? room.share_code : null,
    };
  }

  async function roomView(room, ident) {
    const moments = rows(await db.from('moments').select(MOMENT_COLS).eq('room_id', room.id).eq('status', 'ready').order('created_at', { ascending: false }).limit(MAX_ROOM_MOMENTS)) || [];
    const state = await myState(room, ident);
    state.voterId = ident.id;
    state.ident = ident;
    state.likedSet = new Set(state.liked);
    state.votedSet = new Set(state.voted);
    const ranks = rankMap(moments);
    const profiles = await loadProfiles([room.creator_id, ...moments.map(m => m.author_id)]);
    const [images, roomCover] = await Promise.all([signImages(moments), coverUrl(room)]);
    const items = moments.map(moment => publicMoment(moment, images, state, room, ranks, profiles));
    const participants = new Set(moments.map(moment => moment.author_id)).size;
    return {
      room: publicRoom(room, roomCover, ident, profiles),
      moments: items,
      me: { liked: state.liked, voted: state.voted, used: state.used, remaining: state.remaining, authenticated: ident.authenticated, name: ident.name, avatar_url: ident.avatar_url },
      stats: {
        moments: moments.length, participants,
        likes: moments.reduce((sum, moment) => sum + moment.likes, 0),
        votes: showsVotes(room) ? moments.reduce((sum, moment) => sum + moment.votes, 0) : null,
      },
      unlocked: true,
    };
  }

  async function momentInRoom(id, request, ident) {
    if (!isUuid(id)) fail('invalid_input', 400);
    const moment = await one('moments', MOMENT_COLS, [['id', id]]);
    if (!moment || moment.status !== 'ready') fail('not_found', 404);
    const room = await one('rooms', ROOM_COLS, [['id', moment.room_id]]);
    if (!room || room.visibility === 'deleted') fail('not_found', 404);
    assertAccess(room, ident, roomCode(request));
    return { moment, room };
  }

  async function verifyImage(objectPath, maxBytes) {
    let response;
    try { response = await storage.download(objectPath); }
    catch (error) { if (error?.code === 'storage_object_not_found') fail('upload_pending', 409); fail('storage_unavailable', 503); }
    const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    if (!response.ok || !response.body || !IMAGE_TYPES.includes(type)) { await response.body?.cancel(); fail('invalid_upload', 422); }
    const reader = response.body.getReader(); let size = 0, timedOut = false;
    const timer = setTimeout(() => { timedOut = true; void reader.cancel().catch(() => {}); }, 25000);
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (timedOut) fail('storage_unavailable', 503);
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) fail('invalid_upload', 422);
      }
      if (size === 0) fail('invalid_upload', 422);
      return size;
    } catch (error) {
      if (error instanceof BackendError) throw error;
      fail('storage_unavailable', 503);
    } finally { clearTimeout(timer); await reader.cancel().catch(() => {}); reader.releaseLock(); }
  }

  async function commentList(momentId) {
    const list = rows(await db.from('comments').select(COMMENT_COLS).eq('moment_id', momentId).order('floor', { ascending: true }).limit(200)) || [];
    const profiles = await loadProfiles(list.map(row => row.author_id));
    return list.map(row => {
      const prof = profiles.get(row.author_id);
      return {
        id: row.id,
        author_name: prof?.display_name || row.author_name,
        author_avatar: prof?.avatar_url || '',
        body: row.body, floor: row.floor, created_at: row.created_at,
      };
    });
  }

  // 活动直达小程序码：scene 同时承载 slug 与私密房口令（32 字符以内），本地未配置密钥时降级返回 JSON。
  const ROOM_ENTRY_PAGE = 'pages/room/index';
  const QRCODE_TTL_MS = 24 * 60 * 60 * 1000;
  const QRCODE_MAX_ENTRIES = 200;
  const qrcodeCache = new Map();
  let wxTokenCache = null;

  const wechatEnvVersion = () => {
    const raw = (typeof process !== 'undefined' && process?.env?.WECHAT_ENV_VERSION) || '';
    return WXACODE_ENV_VERSIONS.includes(raw) ? raw : 'release';
  };

  // 过期 pending 上传回收：仅清理早于阈值的 pending 记录，ready 与刚创建的 pending 不受影响。
  async function sweepExpiredPending() {
    const now = Date.now();
    if (pendingSweepRunning) return;
    if (now - lastPendingSweepAt < pendingSweepInterval) return;
    pendingSweepRunning = true;
    lastPendingSweepAt = now;
    try {
      const candidates = rows(await db.from('moments')
        .select('id,object_path,thumb_path,original_path,created_at')
        .eq('status', 'pending')
        .order('created_at', { ascending: true })
        .limit(PENDING_SWEEP_BATCH)) || [];
      const cutoff = now - pendingTtl;
      const expired = candidates.filter(moment => {
        const createdAt = Date.parse(moment.created_at);
        return Number.isFinite(createdAt) && createdAt < cutoff;
      });
      if (!expired.length) return;
      const paths = [];
      for (const moment of expired) {
        const updated = rows(await db.from('moments')
          .update({ status: 'deleted' })
          .eq('id', moment.id)
          .eq('status', 'pending')
          .select('id,status'));
        if (updated?.length) {
          paths.push(moment.object_path, moment.thumb_path, moment.original_path);
        }
      }
      const cleanPaths = paths.filter(Boolean);
      if (!cleanPaths.length) return;
      if (typeof storage.deleteObjects === 'function') await storage.deleteObjects(cleanPaths);
      else if (typeof storage.deleteObject === 'function') await Promise.all(cleanPaths.map(p => storage.deleteObject(p)));
    } catch {
      // 回收失败不影响正常上传流程
    } finally {
      pendingSweepRunning = false;
    }
  }

  function buildRoomScene(room) {
    const code = room.visibility === 'private' && room.code ? `_${room.code}` : '';
    return `${room.slug}${code}`;
  }

  async function getWechatAccessToken(appId, appSecret, unavailable = { code: 'qrcode_unavailable', status: 502 }) {
    if (wxTokenCache && wxTokenCache.appId === appId && wxTokenCache.expiresAt > Date.now() + 60000) {
      return wxTokenCache.token;
    }
    let res;
    try {
      res = await fetch(`https://api.weixin.qq.com/cgi-bin/token?grant_type=client_credential&appid=${encodeURIComponent(appId)}&secret=${encodeURIComponent(appSecret)}`, { signal: AbortSignal.timeout(8000) });
    } catch { fail(unavailable.code, unavailable.status); }
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.access_token) fail(unavailable.code, unavailable.status);
    const ttl = Math.max(60, Number(data.expires_in) || 7200);
    wxTokenCache = { appId, token: data.access_token, expiresAt: Date.now() + ttl * 1000 };
    return data.access_token;
  }

  function contentCheckConfig() {
    const env = typeof process !== 'undefined' && process?.env ? process.env : {};
    if (env.WECHAT_CONTENT_CHECK !== '1') return null;
    const appId = typeof env.WECHAT_APPID === 'string' ? env.WECHAT_APPID.trim() : '';
    const appSecret = typeof env.WECHAT_SECRET === 'string' ? env.WECHAT_SECRET.trim() : '';
    if (!appId || !appSecret) return null;
    return { appId, appSecret };
  }

  function rememberOpenid(accountId, openid) {
    if (accountId && openid) wechatOpenids.set(accountId, String(openid));
  }

  function assertChecked(data) {
    const errcode = Number(data?.errcode) || 0;
    const suggest = data?.result?.suggest;
    if (errcode === 87014 || suggest === 'risky' || suggest === 'review') fail('content_unsafe', 422);
    if (errcode !== 0) fail('content_check_unavailable', 503);
  }

  async function wechatAccessForCheck() {
    const cfg = contentCheckConfig();
    if (!cfg) return null;
    try {
      const token = await getWechatAccessToken(cfg.appId, cfg.appSecret, { code: 'content_check_unavailable', status: 503 });
      return token;
    } catch (err) {
      if (err?.code === 'content_unsafe') throw err;
      fail('content_check_unavailable', 503);
    }
  }

  async function postMsgSecCheck(payload, retried = false) {
    const token = await wechatAccessForCheck();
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
    if (!retried && [40001, 40014, 42001].includes(errcode)) {
      wxTokenCache = null;
      return postMsgSecCheck(payload, true);
    }
    if (!res.ok || !data) fail('content_check_unavailable', 503);
    assertChecked(data);
    return data;
  }

  async function postImgSecCheck(bytes, contentType = 'image/jpeg', retried = false) {
    const token = await wechatAccessForCheck();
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
    if (!retried && [40001, 40014, 42001].includes(errcode)) {
      wxTokenCache = null;
      return postImgSecCheck(bytes, contentType, true);
    }
    if (!res.ok || !data) fail('content_check_unavailable', 503);
    assertChecked(data);
    return data;
  }

  async function ensureTextSafe(text, scene, ident) {
    const content = typeof text === 'string' ? text.trim() : '';
    if (!content || !contentCheckConfig()) return;
    const openid = wechatOpenids.get(ident?.account?.id) || '';
    if (!openid) fail('content_check_unavailable', 503);
    await postMsgSecCheck({ version: 2, scene, openid, content });
  }

  async function readCheckImage(objectPath) {
    let response;
    try { response = await storage.download(objectPath); }
    catch { fail('content_check_unavailable', 503); }
    let bytes;
    try { bytes = new Uint8Array(await response.arrayBuffer()); }
    catch { fail('content_check_unavailable', 503); }
    if (!bytes.byteLength) fail('content_check_unavailable', 503);
    if (bytes.byteLength >= 1024 * 1024) return null;
    return { bytes, contentType: response.headers.get('content-type') || 'image/jpeg' };
  }

  async function discardPendingMoment(moment) {
    rows(await db.from('moments').update({ status: 'deleted' }).eq('id', moment.id).eq('status', 'pending').select('id,status'));
    const paths = [moment.object_path, moment.thumb_path, moment.original_path].filter(Boolean);
    if (!paths.length) return;
    if (typeof storage.deleteObjects === 'function') await storage.deleteObjects(paths);
    else if (typeof storage.deleteObject === 'function') await Promise.all(paths.map(item => storage.deleteObject(item)));
  }

  async function requestWechatQrcode(scene, appId, appSecret, retried = false, envVersion = wechatEnvVersion()) {
    const token = await getWechatAccessToken(appId, appSecret);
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
      // access_token 失效（40001/40014/42001）时清缓存并重试一次
      if (!retried && [40001, 40014, 42001].includes(errcode)) {
        wxTokenCache = null;
        return requestWechatQrcode(scene, appId, appSecret, true, envVersion);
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
    const bytes = await requestWechatQrcode(scene, appId, appSecret, false, envVersion);
    const buffer = Buffer.from(bytes);
    qrcodeCache.set(key, { buffer, expiresAt: Date.now() + QRCODE_TTL_MS });
    if (qrcodeCache.size > QRCODE_MAX_ENTRIES) {
      const oldest = qrcodeCache.keys().next().value;
      if (oldest !== undefined) qrcodeCache.delete(oldest);
    }
    return { scene, buffer, cached: false };
  }

  return async ctx => {
    const request = ctx.request;
    const path = new URL(request.url).pathname;
    if (!path.startsWith('/api/')) fail('not_found', 404);
    const method = request.method;
    if (path === '/api/health' && method === 'GET') {
      const env = typeof process !== 'undefined' && process?.env ? process.env : {};
      const appId = typeof env.WECHAT_APPID === 'string' ? env.WECHAT_APPID.trim() : '';
      const appSecret = typeof env.WECHAT_SECRET === 'string' ? env.WECHAT_SECRET.trim() : '';
      const aiKey = (typeof env.OPENAI_API_KEY === 'string' && env.OPENAI_API_KEY.trim())
        || (typeof env.DASHSCOPE_API_KEY === 'string' && env.DASHSCOPE_API_KEY.trim())
        || '';
      const contentCheck = env.WECHAT_CONTENT_CHECK === '1' && appId.length > 0 && appSecret.length > 0;
      return Response.json({
        ok: true,
        service: 'imoments',
        version: 4,
        wxacode_env: wechatEnvVersion(),
        wechat_ready: appId.length > 0 && appSecret.length > 0,
        ai_ready: aiKey.length > 0,
        storage_mode: storage?.mode === 's3' ? 's3' : 'disk',
        content_check_ready: contentCheck,
      });
    }

    const ident = await resolveIdentity(ctx);

    // Account: Current identity + stats
    if (path === '/api/me' && method === 'GET') {
      let stats = { rooms: 0, moments: 0 };
      if (ident.id) {
        try {
          const myRooms = (rows(await db.from('rooms').select('id,visibility').eq('creator_id', ident.id).limit(100)) || []).filter(r => r.visibility !== 'deleted');
          const myMoments = rows(await db.from('moments').select('id').eq('author_id', ident.id).eq('status', 'ready').limit(200)) || [];
          stats = { rooms: myRooms.length, moments: myMoments.length };
        } catch { /* ignore */ }
      }
      return Response.json({
        id: ident.id,
        name: ident.name,
        avatar_url: ident.avatar_url,
        authenticated: ident.authenticated,
        account: publicAccount(ident.account),
        stats,
      });
    }

    // Account: WeChat Mini Program one-tap login (wx.login -> jscode2session or local DevTools fallback)
    if (path === '/api/auth/wechat' && method === 'POST') {
      enforceRate('wechat_auth', request, ident);
      const body = await input(request, 96 * 1024);
      const wxCode = typeof body?.code === 'string' ? body.code.trim() : '';
      if (!wxCode || wxCode.length > 128) fail('invalid_input', 400);

      const appId = (typeof process !== 'undefined' && process?.env?.WECHAT_APPID) || '';
      const appSecret = (typeof process !== 'undefined' && process?.env?.WECHAT_SECRET) || '';
      const isProd = process?.env?.NODE_ENV === 'production' && process?.env?.ALLOW_DEV_AUTH !== '1';
      let openid = '';

      if (appId && appSecret) {
        const wxUrl = `https://api.weixin.qq.com/sns/jscode2session?appid=${encodeURIComponent(appId)}&secret=${encodeURIComponent(appSecret)}&js_code=${encodeURIComponent(wxCode)}&grant_type=authorization_code`;
        let wxRes;
        try { wxRes = await fetch(wxUrl, { signal: AbortSignal.timeout(8000) }); }
        catch { fail('wechat_auth_unavailable', 503); }
        const wxData = await wxRes.json().catch(() => null);
        if (!wxData?.openid) fail('wechat_auth_failed', 401);
        openid = String(wxData.openid);
      } else if (isProd) {
        fail('wechat_auth_not_configured', 503);
      } else {
        // Local DevTools / Test Account mode when WECHAT_SECRET is not configured
        const devSeed = typeof body?.dev_id === 'string' && body.dev_id.trim() ? body.dev_id.trim() : wxCode;
        openid = `dev:${devSeed}`;
      }

      const openHash = await sha256Hex(`wx:${openid}`);
      const handle = `wx_${openHash.slice(0, 14)}`;
      let account = await one('accounts', ACCOUNT_COLS, [['handle', handle]]);

      if (!account) {
        const rawName = typeof body?.display_name === 'string' ? body.display_name.trim().slice(0, 24) : '';
        const displayName = clean(rawName, 24, true) ? rawName : `微信好友 ${openHash.slice(0, 4).toUpperCase()}`;
        const rawAvatar = typeof body?.avatar_url === 'string' ? body.avatar_url.trim() : '';
        const avatarUrl = isValidAvatar(rawAvatar) ? rawAvatar : '';
        const codes = Array.isArray(body?.unlocked_codes) ? [...new Set(body.unlocked_codes.filter(isCode))].slice(0, 12) : [];
        const inserted = rows(await db.from('accounts').insertIfAbsent({
          ...stamp(),
          handle,
          display_name: displayName,
          avatar_url: avatarUrl,
          bio: '',
          unlocked_codes: codes,
        }, { onConflict: 'handle' }).select(ACCOUNT_COLS));
        account = inserted?.[0] || await one('accounts', ACCOUNT_COLS, [['handle', handle]]);
      }

      if (!account) fail('write_conflict', 409);
      try {
        rows(await db.from('accounts').update({ wx_openid: openid }).eq('id', account.id).select('id'));
      } catch { /* older databases may not have wx_openid yet */ }
      rememberOpenid(account.id, openid);
      const token = await createSession(account.id);
      return Response.json({ token, account: publicAccount(account), mode: appId && appSecret ? 'wechat' : 'dev' });
    }

    // Account: Logout current device session
    if (path === '/api/auth/logout' && method === 'POST') {
      if (ident.sessionId) {
        try {
          rows(await db.from('sessions').update({ expires_at: new Date(0).toISOString() }).eq('id', ident.sessionId).select('id'));
        } catch { /* ignore */ }
      }
      return Response.json({ ok: true });
    }

    // Account: Update custom nickname, avatar & bio (instantly syncs across all rooms/photos/comments)
    if (path === '/api/auth/profile' && (method === 'PATCH' || method === 'POST')) {
      if (!ident.account) fail('login_required', 401);
      const body = await input(request, 96 * 1024);
      const patch = {};
      if (body?.display_name !== undefined) {
        if (!clean(body.display_name, 24, true)) fail('invalid_input', 400);
        patch.display_name = body.display_name.trim();
      }
      if (body?.avatar_url !== undefined) {
        const av = typeof body.avatar_url === 'string' ? body.avatar_url.trim() : '';
        if (!isValidAvatar(av)) fail('invalid_avatar', 400);
        patch.avatar_url = av;
      }
      if (body?.bio !== undefined) {
        if (!clean(body.bio, 60)) fail('invalid_input', 400);
        patch.bio = body.bio.trim();
      }
      if (Object.keys(patch).length === 0) return Response.json({ account: publicAccount(ident.account) });
      const profileText = [patch.display_name, patch.bio].filter(part => typeof part === 'string' && part.trim()).join('\n');
      await ensureTextSafe(profileText, 1, ident);
      const updated = rows(await db.from('accounts').update(patch).eq('id', ident.account.id).select(ACCOUNT_COLS));
      if (!updated?.length) fail('not_found', 404);
      return Response.json({ account: publicAccount(updated[0]) });
    }

    // AI Capability 1: One-sentence Room Vibe Architect & Live AI Random Inspiration
    if (path === '/api/ai/vibe' && method === 'POST') {
      enforceRate('ai_vibe', request, ident);
      requireAccount(ident);
      const body = await input(request);
      const surprise = body?.surprise === true;
      const prompt = typeof body?.prompt === 'string' ? body.prompt.trim().slice(0, 60) : '';
      if (!prompt && !surprise) fail('invalid_input', 400);
      const avoid = Array.isArray(body?.avoid) ? body.avoid.slice(0, 8) : [];
      try {
        const vibe = await generateRoomVibe(prompt, { surprise, avoid });
        return Response.json({ vibe });
      } catch (err) {
        fail(err?.code || 'ai_unavailable', err?.status || 503);
      }
    }

    if (path === '/api/rooms' && method === 'GET') {
      const url = new URL(request.url);
      const queryCodes = (url.searchParams.get('codes') || '').split(',').map(v => v.trim()).filter(isCode);
      const accountCodes = ident.account && Array.isArray(ident.account.unlocked_codes) ? ident.account.unlocked_codes.filter(isCode) : [];
      const codes = [...new Set([...accountCodes, ...queryCodes])].slice(0, 12);
      const publicRooms = rows(await db.from('rooms').select(ROOM_COLS).eq('visibility', 'public').order('created_at', { ascending: false }).limit(60)) || [];
      let unlocked = [];
      if (codes.length) {
        const matched = rows(await db.from('rooms').select(ROOM_COLS).in('code', codes).limit(codes.length)) || [];
        const byCode = new Map(matched.filter(room => room?.visibility === 'private').map(room => [room.code, room]));
        unlocked = codes.map(code => byCode.get(code)).filter(Boolean);
      }
      const profiles = await loadProfiles([...publicRooms, ...unlocked].map(r => r.creator_id));
      const withCover = list => Promise.all(list.map(async room => publicRoom(room, await coverUrl(room), ident, profiles)));
      const [roomsOut, unlockedOut] = await Promise.all([withCover(publicRooms), withCover(unlocked)]);
      const momentTotal = publicRooms.reduce((sum, room) => sum + (Number(room.moment_count) || 0), 0);
      return Response.json({
        rooms: roomsOut,
        unlocked: unlockedOut,
        stats: { rooms: publicRooms.length, moments: momentTotal },
        me: { id: ident.id, authenticated: ident.authenticated, account: publicAccount(ident.account) },
      });
    }

    if (path === '/api/rooms' && method === 'POST') {
      const voterId = requireAccount(ident);
      const body = await input(request);
      const key = request.headers.get('idempotency-key');
      if (!isUuid(key)) fail('invalid_input', 400);
      if (!clean(body?.title, 40, true) || !clean(body?.tagline, 80, true)) fail('invalid_input', 400);
      if (!['public', 'private'].includes(body?.visibility) || !MODES.includes(body?.mode)) fail('invalid_input', 400);
      const tags = Array.isArray(body?.tags) ? body.tags.map(v => typeof v === 'string' ? v.trim() : '').filter(Boolean) : [];
      if (tags.length < 3 || tags.length > 4 || tags.some(tag => tag.length > 12) || new Set(tags).size !== tags.length) fail('invalid_input', 400);
      const creatorName = ident.account ? ident.account.display_name : (typeof body?.creator_name === 'string' ? body.creator_name.trim() : '');
      if (!clean(creatorName, 24, true)) fail('invalid_input', 400);
      const owned = (rows(await db.from('rooms').select('id,visibility').eq('creator_id', voterId).limit(60)) || []).filter(r => r.visibility !== 'deleted');
      if (owned.length >= 30) fail('room_limit_reached', 409);
      const base = {
        title: body.title.trim(), tagline: body.tagline.trim(), visibility: body.visibility, mode: body.mode,
        theme: 'amber', tags, creator_id: voterId, creator_name: creatorName,
        cover_thumb_path: null, revealed: false, ai_curator_note: '', moment_count: 0, idempotency_key: key,
      };
      const previous = await one('rooms', ROOM_COLS, [['creator_id', voterId], ['idempotency_key', key]]);
      if (previous) {
        if (previous.title !== base.title || previous.mode !== base.mode) fail('idempotency_conflict', 409);
        const profiles = await loadProfiles([previous.creator_id]);
        return Response.json({ room: publicRoom(previous, await coverUrl(previous), ident, profiles), created: false });
      }
      await ensureTextSafe([base.title, base.tagline, ...tags].join('\n'), 3, ident);
      const slug = `r-${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
      let created = null;
      for (let attempt = 0; attempt < (body.visibility === 'private' ? 14 : 1) && !created; attempt++) {
        const code = body.visibility === 'private' ? String(Math.floor(Math.random() * 10000)).padStart(4, '0') : null;
        const share = body.visibility === 'private'
          ? `SG-${Array.from({ length: 6 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 32)]).join('')}`
          : null;
        try {
          const inserted = rows(await db.from('rooms')
            .insertIfAbsent({ ...base, ...stamp(), slug, code, share_code: share }, { onConflict: body.visibility === 'private' ? 'code' : 'creator_id,idempotency_key' })
            .select(ROOM_COLS));
          if (inserted?.length) created = inserted[0];
        } catch (error) {
          if (error?.code !== 'duplicate_key') throw error;
          const winner = await one('rooms', ROOM_COLS, [['creator_id', voterId], ['idempotency_key', key]]);
          if (winner) created = winner;
        }
      }
      if (!created) fail(body.visibility === 'private' ? 'code_unavailable' : 'write_conflict', body.visibility === 'private' ? 503 : 409);
      if (created.visibility === 'private' && created.code) await syncAccountCode(ident, created.code);
      const profiles = await loadProfiles([created.creator_id]);
      return Response.json({ room: publicRoom(created, null, ident, profiles), created: true }, { status: 201 });
    }

    if (path === '/api/rooms/unlock' && method === 'POST') {
      const body = await input(request);
      const code = typeof body?.code === 'string' ? body.code.trim().toUpperCase() : '';
      if (!isCode(code) && !isShare(code)) fail('invalid_input', 400);
      const voterId = ident.id || 'anonymous';
      const gate = await one('gate_attempts', 'id,fails,window_start', [['room_id', GATE_ALL], ['voter_id', voterId]]);
      const fresh = gate && Date.now() - Date.parse(gate.window_start) < 15 * 60 * 1000;
      if (fresh && Number(gate.fails) >= 12) fail('too_many_attempts', 429);
      const room = isCode(code) ? await one('rooms', ROOM_COLS, [['code', code]]) : await one('rooms', ROOM_COLS, [['share_code', code]]);
      if (!room || room.visibility !== 'private') {
        if (gate) {
          const fails = fresh ? Number(gate.fails) + 1 : 1;
          rows(await db.from('gate_attempts').update({ fails, window_start: new Date().toISOString() }).eq('id', gate.id).eq('fails', Number(gate.fails)).select('id'));
        } else {
          rows(await db.from('gate_attempts').insertIfAbsent({ id: crypto.randomUUID(), room_id: GATE_ALL, voter_id: voterId, fails: 1, window_start: new Date().toISOString() }, { onConflict: 'room_id,voter_id' }).select('id'));
        }
        fail('code_not_found', 404);
      }
      if (gate) rows(await db.from('gate_attempts').update({ fails: 0, window_start: new Date().toISOString() }).eq('id', gate.id).select('id'));
      if (room.code) await syncAccountCode(ident, room.code);
      const profiles = await loadProfiles([room.creator_id]);
      return Response.json({ room: publicRoom(room, await coverUrl(room), ident, profiles) });
    }

    // AI Capability 2: Real Multimodal Vision Judge & Polaroid Caption (glm-4v-flash)
    const aiJudgeRoute = path.match(/^\/api\/rooms\/([a-z0-9-]{3,40})\/ai-judge$/);
    if (aiJudgeRoute && method === 'POST') {
      requireAccount(ident);
      const room = await roomBySlug(aiJudgeRoute[1]);
      assertAccess(room, ident, roomCode(request));
      const body = await input(request, 320 * 1024);
      const imageDataUrl = typeof body?.image_data_url === 'string' && body.image_data_url.length <= 260 * 1024 ? body.image_data_url : '';
      try {
        const verdict = await judgeMomentSubmission({
          room,
          tag: typeof body?.tag === 'string' ? body.tag.slice(0, 16) : '',
          place: typeof body?.place === 'string' ? body.place.slice(0, 40) : '',
          story: typeof body?.story === 'string' ? body.story.slice(0, 140) : '',
          fileName: typeof body?.file_name === 'string' ? body.file_name.slice(0, 80) : '',
          imageDataUrl,
        });
        return Response.json({ verdict });
      } catch (err) {
        fail(err?.code || 'ai_unavailable', err?.status || 503);
      }
    }

    // AI Capability 3: Room Chief Curator Summary & TOP 3 Award Speech
    const aiAwardRoute = path.match(/^\/api\/rooms\/([a-z0-9-]{3,40})\/ai-award$/);
    if (aiAwardRoute && method === 'POST') {
      enforceRate('ai_award', request, ident);
      requireAccount(ident);
      const room = await roomBySlug(aiAwardRoute[1]);
      assertAccess(room, ident, roomCode(request));
      const moments = rows(await db.from('moments').select(MOMENT_COLS).eq('room_id', room.id).eq('status', 'ready').limit(MAX_ROOM_MOMENTS)) || [];
      const recentComments = rows(await db.from('comments').select('id,author_name,body,created_at').eq('room_id', room.id).order('created_at', { ascending: false }).limit(12)) || [];
      try {
        const note = await generateRoomAward({ room, moments, topComments: recentComments });
        rows(await db.from('rooms').update({ ai_curator_note: note }).eq('id', room.id).select('id,ai_curator_note'));
        return Response.json({ ai_curator_note: note });
      } catch (err) {
        fail(err?.code || 'ai_unavailable', err?.status || 503);
      }
    }

    const qrcodeRoute = path.match(/^\/api\/rooms\/([a-z0-9-]{3,40})\/qrcode$/);
    if (qrcodeRoute) {
      if (method !== 'GET') fail('method_not_allowed', 405);
      enforceRate('qrcode', request, ident);
      const room = await roomBySlug(qrcodeRoute[1]);
      assertAccess(room, ident, roomCode(request));
      const code = room.visibility === 'private' ? room.code : null;
      const scene = buildRoomScene(room);
      const appId = (typeof process !== 'undefined' && process?.env?.WECHAT_APPID) || '';
      const appSecret = (typeof process !== 'undefined' && process?.env?.WECHAT_SECRET) || '';
      if (!appId || !appSecret) {
        return Response.json({
          mode: 'fallback', available: false, reason: 'wechat_not_configured',
          slug: room.slug, code, scene, page: ROOM_ENTRY_PAGE, title: room.title,
        });
      }
      const qr = await getRoomQrcode(room, appId, appSecret);
      return Response.json({
        mode: 'wxacode', available: true, cached: qr.cached,
        slug: room.slug, code, scene, page: ROOM_ENTRY_PAGE, title: room.title,
        image: `data:image/png;base64,${qr.buffer.toString('base64')}`,
      });
    }

    const roomRoute = path.match(/^\/api\/rooms\/([a-z0-9-]{3,40})(\/reveal|\/delete)?$/);
    if (roomRoute) {
      const action = roomRoute[2] || '';
      if (action && method !== 'POST') fail('method_not_allowed', 405);
      if (!action && method !== 'GET') fail('method_not_allowed', 405);
      if (action === '/delete') requireAccount(ident);
      const room = await roomBySlug(roomRoute[1]);
      const code = roomCode(request);
      assertAccess(room, ident, code);
      if (action === '/delete') {
        if (!isActor(ident, room.creator_id)) fail('forbidden', 403);
        const updated = rows(await db.from('rooms').update({ visibility: 'deleted', cover_thumb_path: null, moment_count: 0 }).eq('id', room.id).eq('visibility', room.visibility).select('id,visibility'));
        if (!updated?.length) fail('not_found', 404);
        const roomMoments = rows(await db.from('moments').update({ status: 'deleted' }).eq('room_id', room.id).select('id,object_path,thumb_path,original_path').limit(2000)) || [];
        const paths = [
          room.cover_thumb_path,
          ...roomMoments.flatMap(m => [m.object_path, m.thumb_path, m.original_path]),
        ].filter(Boolean);
        if (paths.length) {
          if (typeof storage.deleteObjects === 'function') await storage.deleteObjects(paths);
          else if (typeof storage.deleteObject === 'function') await Promise.all(paths.map(p => storage.deleteObject(p)));
        }
        return Response.json({ slug: room.slug, deleted: true });
      }
      if (action === '/reveal') {
        requireAccount(ident);
        if (room.mode !== 'blind') fail('invalid_mode', 409);
        if (room.revealed) return Response.json({ revealed: true });
        const updated = rows(await db.from('rooms').update({ revealed: true }).eq('id', room.id).eq('revealed', false).select('id,revealed'));
        if (!updated?.length) fail('write_conflict', 409);
        return Response.json({ revealed: true });
      }
      return Response.json(await roomView(room, ident));
    }

    const uploadRoute = path.match(/^\/api\/rooms\/([a-z0-9-]{3,40})\/uploads$/);
    if (uploadRoute && method === 'POST') {
      const voterId = requireAccount(ident);
      const room = await roomBySlug(uploadRoute[1]);
      assertAccess(room, ident, roomCode(request));
      await sweepExpiredPending();
      const body = await input(request);
      const place = typeof body?.place === 'string' ? body.place : '';
      const story = typeof body?.story === 'string' ? body.story.replace(/\r\n?/g, '\n') : '';
      const authorName = ident.account ? ident.account.display_name : (typeof body?.author_name === 'string' ? body.author_name.trim() : '');
      if (!clean(authorName, 24, true) || !clean(place, 40) || !cleanMultiline(story, 140)) fail('invalid_input', 400);
      const tag = typeof body?.tag === 'string' ? body.tag.trim() : '';
      const tags = Array.isArray(room.tags) ? room.tags : [];
      if (!tags.includes(tag)) fail('invalid_input', 400);
      if (!IMAGE_TYPES.includes(body?.content_type)) fail('invalid_upload', 422);
      const size = Number(body?.size), thumbSize = Number(body?.thumb_size);
      const width = Number(body?.width), height = Number(body?.height);
      if (!Number.isSafeInteger(size) || size < 1 || size > MAX_FULL) fail('invalid_upload', 422);
      if (!Number.isSafeInteger(thumbSize) || thumbSize < 1 || thumbSize > MAX_THUMB) fail('invalid_upload', 422);
      if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || width > 12000 || height > 12000) fail('invalid_input', 400);

      const keepOriginal = body?.keep_original === true;
      const origSize = keepOriginal ? Number(body?.original_size) : 0;
      const origWidth = keepOriginal ? (Number(body?.original_width) || width) : width;
      const origHeight = keepOriginal ? (Number(body?.original_height) || height) : height;
      const origType = keepOriginal && IMAGE_TYPES.includes(body?.original_type) ? body.original_type : body.content_type;
      if (keepOriginal && (!Number.isSafeInteger(origSize) || origSize < 1 || origSize > MAX_ORIGINAL)) {
        fail('invalid_upload', 422);
      }

      if (Number(room.moment_count) >= MAX_ROOM_MOMENTS) fail('room_full', 409);

      if (hasUnsafeText(`${place} ${story} ${body?.file_name || ''}`)) fail('unsafe_content', 422);
      await ensureTextSafe([place.trim(), story.trim()].filter(Boolean).join('\n'), 3, ident);
      const aiScore = typeof body?.ai_score === 'number' && body.ai_score >= 1 && body.ai_score <= 100 ? Math.round(body.ai_score) : 0;
      const aiCaption = typeof body?.ai_caption === 'string' && body.ai_caption.trim().length > 0 && clean(body.ai_caption, 80)
        ? body.ai_caption.trim()
        : '';

      const id = crypto.randomUUID();
      const nowIso = new Date().toISOString();
      const objectPath = `moments/${id}/full`, thumbPath = `moments/${id}/thumb`;
      const originalPath = keepOriginal && origSize > 0 ? `moments/${id}/orig` : null;
      rows(await db.from('moments').insert({
        id, room_id: room.id, author_id: voterId, author_name: authorName,
        place: place.trim(), tag, story: story.trim(),
        object_path: objectPath, thumb_path: thumbPath,
        original_path: originalPath, original_width: origWidth, original_height: origHeight,
        ai_score: aiScore, ai_caption: aiCaption,
        status: 'pending', width, height, likes: 0, votes: 0, comment_count: 0, created_at: nowIso,
      }));
      let full, thumb, original = null;
      try {
        [full, thumb, original] = await Promise.all([
          storage.createSignedUploadUrl(objectPath, { upsert: false, contentType: body.content_type }),
          storage.createSignedUploadUrl(thumbPath, { upsert: false, contentType: 'image/jpeg' }),
          originalPath ? storage.createSignedUploadUrl(originalPath, { upsert: false, contentType: origType }) : Promise.resolve(null),
        ]);
      } catch { fail('storage_unavailable', 503); }
      return Response.json({
        id, full, thumb, original,
        ai_score: aiScore, ai_caption: aiCaption,
        max_full: MAX_FULL, max_thumb: MAX_THUMB, max_original: MAX_ORIGINAL,
      }, { status: 201 });
    }

    const completeRoute = path.match(/^\/api\/moments\/([0-9a-f-]{36})\/complete$/);
    if (completeRoute && method === 'POST') {
      const voterId = requireAccount(ident);
      if (!isUuid(completeRoute[1])) fail('invalid_input', 400);
      const moment = await one('moments', MOMENT_COLS, [['id', completeRoute[1]]]);
      if (!moment || moment.status === 'deleted') fail('not_found', 404);
      if (moment.author_id !== voterId) fail('forbidden', 403);
      const room = await one('rooms', ROOM_COLS, [['id', moment.room_id]]);
      if (!room || room.visibility === 'deleted') fail('not_found', 404);
      assertAccess(room, ident, roomCode(request));
      if (moment.status === 'ready') return Response.json({ id: moment.id, status: 'ready' });
      await verifyImage(moment.object_path, MAX_FULL);
      await verifyImage(moment.thumb_path, MAX_THUMB);
      if (moment.original_path) {
        await verifyImage(moment.original_path, MAX_ORIGINAL);
      }
      if (contentCheckConfig()) {
        let failure = null;
        try {
          const thumb = await readCheckImage(moment.thumb_path);
          if (!thumb) failure = { code: 'thumb_too_large', status: 422 };
          else {
            await postImgSecCheck(thumb.bytes, thumb.contentType);
            for (const extra of [moment.object_path, moment.original_path]) {
              if (!extra) continue;
              const image = await readCheckImage(extra);
              if (image) await postImgSecCheck(image.bytes, image.contentType);
            }
          }
        } catch (err) {
          if (err?.code !== 'content_unsafe') throw err;
          failure = { code: err.code, status: err.status || 422 };
        }
        if (failure) {
          await discardPendingMoment(moment);
          fail(failure.code, failure.status);
        }
      }
      // Reserve capacity with the counter's compare-and-set before publishing a pending upload.
      await bump('rooms', room.id, 'moment_count', 1);
      try {
        const updated = rows(await db.from('moments').update({ status: 'ready' }).eq('id', moment.id).eq('author_id', voterId).eq('status', 'pending').select('id,status'));
        if (!updated?.length) fail('write_conflict', 409);
      } catch (err) {
        await bump('rooms', room.id, 'moment_count', -1);
        throw err;
      }
      if (!room.cover_thumb_path) {
        rows(await db.from('rooms').update({ cover_thumb_path: moment.thumb_path }).eq('id', room.id).select('id'));
      }
      return Response.json({ id: moment.id, status: 'ready', slug: room.slug });
    }

    const batchDeleteRoute = path.match(/^\/api\/rooms\/([a-z0-9-]{3,40})\/moments\/batch-delete$/);
    if (batchDeleteRoute && method === 'POST') {
      requireAccount(ident);
      const room = await roomBySlug(batchDeleteRoute[1]);
      assertAccess(room, ident, roomCode(request));
      const body = await input(request, 32 * 1024);
      const ids = [...new Set((Array.isArray(body?.ids) ? body.ids : []).filter(isUuid))].slice(0, 50);
      if (!ids.length) fail('invalid_input', 400);
      const found = rows(await db.from('moments').select(MOMENT_COLS).in('id', ids).eq('room_id', room.id).limit(ids.length)) || [];
      const byId = new Map(found.map(moment => [moment.id, moment]));
      const deleted = [];
      const skipped = [];
      const paths = [];
      let coverHit = false;
      for (const id of ids) {
        const moment = byId.get(id);
        if (!moment || moment.status !== 'ready' || moment.room_id !== room.id) {
          skipped.push(id);
          continue;
        }
        if (!isActor(ident, moment.author_id) && !isActor(ident, room.creator_id)) {
          skipped.push(id);
          continue;
        }
        const updated = rows(await db.from('moments').update({ status: 'deleted' }).eq('id', moment.id).eq('status', 'ready').select('id,status'));
        if (!updated?.length) {
          skipped.push(id);
          continue;
        }
        await bump('rooms', room.id, 'moment_count', -1);
        deleted.push(id);
        paths.push(moment.object_path, moment.thumb_path, moment.original_path);
        if (moment.thumb_path && room.cover_thumb_path === moment.thumb_path) coverHit = true;
      }
      if (paths.length) await storage.deleteObjects?.(paths.filter(Boolean));
      let coverUrlOut = null;
      if (coverHit) {
        const remaining = rows(await db.from('moments').select('thumb_path').eq('room_id', room.id).eq('status', 'ready').order('created_at', { ascending: false }).limit(1)) || [];
        const nextCover = remaining[0]?.thumb_path || null;
        rows(await db.from('rooms').update({ cover_thumb_path: nextCover }).eq('id', room.id).select('id'));
        room.cover_thumb_path = nextCover;
        coverUrlOut = nextCover ? await coverUrl(room) : null;
      }
      return Response.json({ deleted, skipped, cover_url: coverUrlOut });
    }

    const deleteMomentRoute = path.match(/^\/api\/moments\/([0-9a-f-]{36})\/delete$/);
    if (deleteMomentRoute && method === 'POST') {
      requireAccount(ident);
      const { moment, room } = await momentInRoom(deleteMomentRoute[1], request, ident);
      if (!isActor(ident, moment.author_id) && !isActor(ident, room.creator_id)) fail('forbidden', 403);
      const updated = rows(await db.from('moments').update({ status: 'deleted' }).eq('id', moment.id).eq('status', 'ready').select('id,status'));
      if (!updated?.length) fail('not_found', 404);
      await bump('rooms', room.id, 'moment_count', -1);
      await storage.deleteObjects?.([moment.object_path, moment.thumb_path, moment.original_path]);
      if (moment.thumb_path && room.cover_thumb_path === moment.thumb_path) {
        const remaining = rows(await db.from('moments').select('thumb_path').eq('room_id', room.id).eq('status', 'ready').order('created_at', { ascending: false }).limit(1)) || [];
        const nextCover = remaining[0]?.thumb_path || null;
        rows(await db.from('rooms').update({ cover_thumb_path: nextCover }).eq('id', room.id).select('id'));
      }
      return Response.json({ id: moment.id, deleted: true });
    }

    const momentRoute = path.match(/^\/api\/moments\/([0-9a-f-]{36})$/);
    if (momentRoute && method === 'GET') {
      const { moment, room } = await momentInRoom(momentRoute[1], request, ident);
      const images = await signImages([moment]);
      const state = await myState(room, ident);
      state.voterId = ident.id;
      state.ident = ident;
      const all = rows(await db.from('moments').select('id,votes,likes,created_at').eq('room_id', room.id).eq('status', 'ready').limit(MAX_ROOM_MOMENTS)) || [];
      const ranks = rankMap(all);
      const profiles = await loadProfiles([moment.author_id]);
      return Response.json({
        moment: publicMoment(moment, images, state, room, ranks, profiles),
        comments: await commentList(moment.id),
        me: { liked: state.liked, voted: state.voted, used: state.used, remaining: state.remaining },
        room: { slug: room.slug, mode: room.mode, theme: room.theme, revealed: room.revealed, title: room.title },
      });
    }

    const likeRoute = path.match(/^\/api\/moments\/([0-9a-f-]{36})\/like$/);
    if (likeRoute && method === 'POST') {
      const voterId = requireAccount(ident);
      const { moment, room } = await momentInRoom(likeRoute[1], request, ident);
      const existing = await one('likes', 'id,active', [['moment_id', moment.id], ['voter_id', voterId]]);
      let liked;
      if (!existing) {
        const inserted = rows(await db.from('likes').insertIfAbsent({ ...stamp(), moment_id: moment.id, room_id: room.id, voter_id: voterId, active: true }, { onConflict: 'moment_id,voter_id' }).select('id,active'));
        if (!inserted?.length) fail('write_conflict', 409);
        liked = true;
      } else {
        liked = !existing.active;
        const updated = rows(await db.from('likes').update({ active: liked }).eq('id', existing.id).eq('active', existing.active).select('id,active'));
        if (!updated?.length) fail('write_conflict', 409);
      }
      const likes = await bump('moments', moment.id, 'likes', liked ? 1 : -1);
      return Response.json({ id: moment.id, liked, likes });
    }

    const voteRoute = path.match(/^\/api\/moments\/([0-9a-f-]{36})\/(vote|unvote)$/);
    if (voteRoute && method === 'POST') {
      const voterId = requireAccount(ident);
      const { moment, room } = await momentInRoom(voteRoute[1], request, ident);
      if (room.mode === 'gentle') fail('invalid_mode', 409);
      const casting = voteRoute[2] === 'vote';
      const existing = await one('votes', 'id,active', [['moment_id', moment.id], ['voter_id', voterId]]);
      if (casting && existing?.active) fail('already_voted', 409);
      if (!casting && !existing?.active) fail('not_voted', 409);
      const used = await moveBallot(room.id, voterId, casting ? 1 : -1);
      let voted;
      if (!existing) {
        const inserted = rows(await db.from('votes').insertIfAbsent({ ...stamp(), moment_id: moment.id, room_id: room.id, voter_id: voterId, active: true }, { onConflict: 'moment_id,voter_id' }).select('id,active'));
        if (!inserted?.length) { await moveBallot(room.id, voterId, -1); fail('write_conflict', 409); }
        voted = true;
      } else {
        voted = casting;
        const updated = rows(await db.from('votes').update({ active: voted }).eq('id', existing.id).eq('active', existing.active).select('id,active'));
        if (!updated?.length) { await moveBallot(room.id, voterId, casting ? -1 : 1); fail('write_conflict', 409); }
      }
      let votes;
      try { votes = await bump('moments', moment.id, 'votes', casting ? 1 : -1); }
      catch (error) { await moveBallot(room.id, voterId, casting ? -1 : 1).catch(() => {}); throw error; }
      return Response.json({ id: moment.id, voted, votes: showsVotes(room) ? votes : null, used, remaining: Math.max(0, BALLOTS - used) });
    }

    const commentRoute = path.match(/^\/api\/moments\/([0-9a-f-]{36})\/comments$/);
    if (commentRoute && method === 'GET') {
      const { moment } = await momentInRoom(commentRoute[1], request, ident);
      return Response.json({ comments: await commentList(moment.id) });
    }
    if (commentRoute && method === 'POST') {
      const voterId = requireAccount(ident);
      const { moment, room } = await momentInRoom(commentRoute[1], request, ident);
      const body = await input(request);
      const authorName = ident.account ? ident.account.display_name : (typeof body?.author_name === 'string' ? body.author_name.trim() : '');
      if (!clean(body?.body, 300, true) || !clean(authorName, 24, true)) fail('invalid_input', 400);
      if (hasUnsafeText(body.body)) fail('unsafe_content', 422);
      await ensureTextSafe(body.body.trim(), 2, ident);
      const mine = rows(await db.from('comments').select('id').eq('moment_id', moment.id).eq('author_id', voterId).limit(101)) || [];
      if (mine.length >= 100) fail('comment_limit_reached', 409);
      if (Number(moment.comment_count) >= 300) fail('comment_limit_reached', 409);
      const floor = await bump('moments', moment.id, 'comment_count', 1);
      const id = crypto.randomUUID();
      const inserted = rows(await db.from('comments').insert({
        id, moment_id: moment.id, room_id: room.id, author_id: voterId,
        author_name: authorName, body: body.body.trim(), floor, created_at: new Date().toISOString(),
      }).select(COMMENT_COLS));
      if (!inserted?.length) { await bump('moments', moment.id, 'comment_count', -1).catch(() => {}); fail('write_conflict', 409); }
      const row = inserted[0];
      return Response.json({
        comment: {
          id: row.id,
          author_name: ident.account?.display_name || row.author_name,
          author_avatar: ident.account?.avatar_url || '',
          body: row.body, floor: row.floor, created_at: row.created_at,
        },
      }, { status: 201 });
    }

    fail('not_found', 404);
  };
}

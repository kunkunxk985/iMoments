// 活动直达入口解析：兼容分享 query、扫码 path/result、scene、纯 slug 与传统口令。

function decodeText(raw) {
  if (raw === undefined || raw === null) return '';
  let text = String(raw);
  try { text = decodeURIComponent(text); } catch { /* 保留原值继续校验 */ }
  return text.trim();
}

function parseRoomCode(raw) {
  const text = decodeText(raw).toUpperCase();
  return /^(?:[0-9]{4}|SG-[A-Z0-9]{6})$/.test(text) ? text : '';
}

function parseRoomScene(raw) {
  const text = decodeText(raw);
  const match = text.match(/^([a-z0-9-]{3,40})(?:_([0-9]{4}|[Ss][Gg]-[A-Za-z0-9]{6}))?$/);
  if (!match) return null;
  return { slug: match[1], code: match[2] ? match[2].toUpperCase() : '' };
}

function parseRoomEntry(options) {
  if (!options || typeof options !== 'object') return null;
  if (options.scene) {
    const parsed = parseRoomScene(options.scene);
    if (parsed) return parsed;
  }
  if (typeof options.slug === 'string' && /^[a-z0-9-]{3,40}$/.test(options.slug)) {
    return { slug: options.slug, code: parseRoomCode(options.code) };
  }
  return null;
}

function parseQuery(text) {
  const query = {};
  const source = text.includes('?') ? text.slice(text.indexOf('?') + 1) : text;
  for (const part of source.split('#')[0].split('&')) {
    const eq = part.indexOf('=');
    if (eq < 1) continue;
    const key = decodeText(part.slice(0, eq)).toLowerCase();
    const value = decodeText(part.slice(eq + 1));
    if (key && value && query[key] === undefined) query[key] = value;
  }
  return query;
}

function parseScanText(raw) {
  const text = decodeText(raw);
  if (!text) return null;

  const directCode = parseRoomCode(text);
  if (directCode) return { type: 'code', code: directCode };

  const directRoom = parseRoomScene(text);
  if (directRoom) return { type: 'room', ...directRoom };

  // path 可能是 pages/room/index?scene=...，result 也可能是完整二维码 URL 或 scene=...。
  if (!text.includes('=')) return null;
  const query = parseQuery(text);
  const room = parseRoomEntry(query);
  if (room) return { type: 'room', ...room };
  const code = parseRoomCode(query.code);
  return code ? { type: 'code', code } : null;
}

function parseScanEntry(scanRes) {
  if (typeof scanRes === 'string') return parseScanText(scanRes);
  if (!scanRes || typeof scanRes !== 'object') return null;
  // 微信扫码的 path 更可靠；若 path 只是页面地址，则继续解析 result 中的 scene/query。
  for (const raw of [scanRes.path, scanRes.result]) {
    const parsed = parseScanText(raw);
    if (parsed) return parsed;
  }
  return null;
}

module.exports = { parseRoomScene, parseRoomEntry, parseRoomCode, parseScanText, parseScanEntry };

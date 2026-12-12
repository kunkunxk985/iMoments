// iMoments · 拾光相册 — WeChat Account & Session Helpers.
// Uses standard Web Crypto (crypto.subtle) on Node.js >= 22.

const enc = new TextEncoder();

function toHex(bytes) {
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

export function randomHex(bytes = 16) {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return toHex(arr);
}

export async function sha256Hex(value) {
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(String(value)));
  return toHex(new Uint8Array(digest));
}

export function isValidAvatar(avatarUrl) {
  if (avatarUrl === '') return true;
  if (typeof avatarUrl !== 'string') return false;
  if (/^https?:\/\/[^\s]{8,512}$/.test(avatarUrl)) return true;
  return false;
}

export function shortUid(accountId) {
  const clean = String(accountId || '').replace(/-/g, '').slice(0, 6).toUpperCase();
  return clean ? `IM-${clean}` : 'IM-GUEST';
}

export function publicAccount(row) {
  if (!row) return null;
  return {
    id: row.id,
    uid: shortUid(row.id),
    handle: row.handle,
    display_name: row.display_name,
    avatar_url: typeof row.avatar_url === 'string' ? row.avatar_url : '',
    bio: typeof row.bio === 'string' ? row.bio : '',
    unlocked_codes: Array.isArray(row.unlocked_codes) ? row.unlocked_codes : [],
    created_at: row.created_at,
  };
}

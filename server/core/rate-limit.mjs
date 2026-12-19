// Sliding-window in-memory rate limiter with bounded key eviction.

export function clientKey(request, ident) {
  if (ident?.account?.id) return `acct:${ident.account.id}`;
  if (ident?.visitorId) return ident.visitorId;
  const token = request.headers.get('x-account-token') || '';
  if (token) return `tok:${token.slice(0, 16)}`;
  const forwarded = request.headers.get('x-forwarded-for') || '';
  if (forwarded) return `ip:${forwarded.split(',')[0].trim()}`;
  return 'local';
}

export function createRateLimiter({ windowMs = 60_000, max = 30, maxKeys = 4000 } = {}) {
  const rateWindowMs = Math.max(1000, Number(windowMs) || 60_000);
  const rateMax = Math.max(1, Number(max) || 30);
  const limitKeys = Math.max(100, Number(maxKeys) || 4000);
  const hits = new Map();

  function allow(key) {
    const now = Date.now();
    const fresh = (hits.get(key) || []).filter(ts => now - ts < rateWindowMs);
    if (fresh.length >= rateMax) {
      hits.set(key, fresh);
      return false;
    }
    fresh.push(now);
    hits.set(key, fresh);
    if (hits.size > limitKeys) {
      const oldest = hits.keys().next().value;
      if (oldest !== undefined) hits.delete(oldest);
    }
    return true;
  }

  return {
    allow,
    enforce(bucket, request, ident, fail) {
      if (!allow(`${bucket}:${clientKey(request, ident)}`)) fail('rate_limited', 429);
    },
  };
}

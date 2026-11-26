// Session cache for freshly uploaded moment metadata before list refresh.

const LOCAL_AI_CACHE_KEY = "imoments_local_ai_meta_v2";

export function cacheMomentAi(id: string, score: number, caption: string, origW: number, origH: number) {
  try {
    const raw = JSON.parse(sessionStorage.getItem(LOCAL_AI_CACHE_KEY) || "{}");
    raw[id] = { score, caption, origW, origH };
    sessionStorage.setItem(LOCAL_AI_CACHE_KEY, JSON.stringify(raw));
  } catch { /* ignore */ }
}

export function getCachedMomentAi(id: string): { score?: number; caption?: string; origW?: number; origH?: number } | null {
  try {
    const raw = JSON.parse(sessionStorage.getItem(LOCAL_AI_CACHE_KEY) || "{}");
    return raw[id] || null;
  } catch { return null; }
}

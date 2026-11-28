import { useState } from "react";
import { SearchIcon, SparklesIcon, XIcon } from "lucide-react";
import { api, message, type Moment, type SearchResult } from "@/src/api";
import { Spinner } from "@/src/components/bits";

/** "一句话找照片": ask for photos in plain words; AI matches against each photo's scene caption, story and place. */

const EXAMPLES = ["有猫的", "海边的日落", "窗边的光", "夜晚的街道", "暖色调的"];

export function PhotoSearch({ slug, code, moments, onOpen }: {
  slug: string; code: string | null; moments: Moment[]; onOpen: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<(SearchResult & { q: string }) | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (q: string) => {
    const text = q.trim();
    if (!text || busy) return;
    setQuery(text); setBusy(true); setError(null);
    try {
      const next = await api.searchPhotos(slug, code, text);
      setResult({ ...next, q: text });
    } catch (caught) { setError(message(caught)); }
    finally { setBusy(false); }
  };
  const clear = () => { setResult(null); setQuery(""); setError(null); };

  const byId = new Map(moments.map(m => [m.id, m]));
  const hits = (result?.matches ?? []).map(item => ({ ...item, moment: byId.get(item.id) })).filter(item => item.moment);

  return (
    <section className="g-psearch" aria-label="一句话找照片">
      <form className="g-psearch-bar" onSubmit={event => { event.preventDefault(); void run(query); }}>
        <SparklesIcon className="g-psearch-spark" aria-hidden="true" />
        <input
          value={query}
          onChange={event => setQuery(event.target.value)}
          maxLength={30}
          placeholder="用一句话找照片，例如：有猫的、海边的日落"
          aria-label="用一句话描述你想找的照片"
        />
        {result || query ? <button type="button" className="g-psearch-clear" onClick={clear} aria-label="清空"><XIcon /></button> : null}
        <button type="submit" className="g-btn g-btn-sm g-btn-primary" disabled={busy || !query.trim()}>
          {busy ? <Spinner size={12} /> : <SearchIcon />}{busy ? "AI 查找中" : "找照片"}
        </button>
      </form>

      {!result && !busy ? (
        <div className="g-psearch-examples">
          <span>试试：</span>
          {EXAMPLES.map(example => <button key={example} type="button" onClick={() => void run(example)}>{example}</button>)}
        </div>
      ) : null}

      {error ? <p className="g-psearch-note">{error}</p> : null}

      {result ? (
        <div className="g-psearch-result">
          <div className="g-psearch-head">
            <b>{hits.length ? `找到 ${hits.length} 张「${result.q}」` : `没有找到「${result.q}」`}</b>
            <span>{hits.length ? (result.summary || "") : "换个说法试试，比如描述颜色、物体或场景"}{result.engine === "rules" ? " · 未接入 AI，按文字匹配" : ""}</span>
            <button type="button" className="g-btn g-btn-sm g-btn-quiet" onClick={clear}>返回全部照片</button>
          </div>
          {hits.length ? (
            <div className="g-psearch-grid">
              {hits.map(({ id, why, moment }) => (
                <button key={id} type="button" className="g-psearch-card" onClick={() => onOpen(id)}>
                  {moment!.thumb_url ? <img src={moment!.thumb_url} alt={moment!.ai_caption || moment!.story || "照片"} loading="lazy" /> : null}
                  <span className="g-psearch-why"><SparklesIcon />{why}</span>
                  <span className="g-psearch-by">{moment!.author_name}{moment!.place ? ` · ${moment!.place}` : ""}</span>
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

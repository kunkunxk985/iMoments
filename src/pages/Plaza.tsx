import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowUpRightIcon, CompassIcon, KeyRoundIcon, LayoutGridIcon, ListIcon, LockIcon, PlusIcon, SearchIcon, XIcon } from "lucide-react";
import { toast } from "sonner";
import { api, timeAgo, type Account, type Plaza as PlazaData, type Room } from "@/src/api";
import { MODES, MODE_IDS, themeClass, type ModeId } from "@/src/config/theme";
import { navigate, setParams, type Route } from "@/src/lib/router";
import { unlockedRooms } from "@/src/lib/visitor";
import { Avatar, Empty, ErrorState, SkeletonCard, clockText, lightPhrase, useNow } from "@/src/components/bits";
import { RoomCard } from "@/src/components/RoomCard";
import { Colophon } from "@/src/components/Colophon";

type Sort = "hot" | "new";
type DisplayMode = "folio" | "index";

function LeadExhibition({ room }: { room: Room }) {
  const [loaded, setLoaded] = useState(false);
  const open = () => navigate(`/r/${room.slug}`);

  return (
    <section
      className={`g-lead ${themeClass(room.theme)}`}
      onClick={open}
      onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); open(); } }}
      tabIndex={0}
      role="link"
      aria-label={`进入主展厅：${room.title}`}
    >
      <div className="g-lead-media" data-loaded={loaded || !room.cover_url}>
        {room.cover_url ? (
          <img src={room.cover_url} alt={`${room.title} 主展封面`} decoding="async" onLoad={() => setLoaded(true)} />
        ) : (
          <div className="g-lead-empty"><span>{room.title.slice(0, 1)}</span></div>
        )}
        <span className="g-lead-cursor" aria-hidden="true">进入主展厅 <ArrowUpRightIcon /></span>
      </div>

      <div className="g-lead-sheet">
        <div className="g-lead-kicker">
          <span className="g-mono-label">FEATURED EXHIBITION · NO. 01</span>
          <span className="g-lead-mode">
            <i className="g-theme-dot" aria-hidden="true" />
            {MODES[room.mode].name}
          </span>
        </div>

        <div className="g-lead-main">
          <h2>{room.title}</h2>
          <p>{room.tagline}</p>
          <div className="g-lead-tags">
            {room.tags.map(t => <span key={t} className="g-tag">{t}</span>)}
          </div>
        </div>

        <div className="g-lead-foot">
          <div className="g-lead-meta">
            <span className="g-card-creator">
              <Avatar name={room.creator_name} src={room.creator_avatar} size={22} />
              <b>{room.creator_name}</b>
              <em className="g-live-mark">正在征集</em>
            </span>
            <span className="g-lead-count">
              <b>{String(room.moment_count).padStart(2, "0")}</b> 幅作品 · {timeAgo(room.created_at)}
            </span>
          </div>
          <span className="g-lead-cta">
            步入展厅 <ArrowUpRightIcon />
          </span>
        </div>
      </div>
    </section>
  );
}

function ArchiveIndex({ rooms }: { rooms: Room[] }) {
  const [activeId, setActiveId] = useState<string>(rooms[0]?.id ?? "");
  const active = rooms.find(r => r.id === activeId) ?? rooms[0];

  return (
    <div className="g-index-layout" data-dimmed={Boolean(activeId)}>
      <div className="g-index-list" role="list">
        <div className="g-index-head" aria-hidden="true">
          <span>NO.</span>
          <span>EXHIBITION / 展览主题</span>
          <span className="g-hide-sm">赛制</span>
          <span className="g-hide-xs">作品</span>
          <span>策展人</span>
        </div>
        {rooms.map((room, idx) => {
          const isCurrent = active?.id === room.id;
          return (
            <div
              key={room.id}
              role="listitem"
              tabIndex={0}
              className={`g-index-row ${themeClass(room.theme)}`}
              data-active={isCurrent}
              onMouseEnter={() => setActiveId(room.id)}
              onFocus={() => setActiveId(room.id)}
              onClick={() => navigate(`/r/${room.slug}`)}
              onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); navigate(`/r/${room.slug}`); } }}
            >
              <span className="g-index-no">{String(idx + 1).padStart(2, "0")}</span>
              <div className="g-index-title">
                <div>
                  <b>{room.title}</b>
                  {room.visibility === "private" ? <LockIcon width={12} height={12} /> : null}
                </div>
                <p>{room.tagline}</p>
              </div>
              <span className="g-index-mode g-hide-sm">
                <i className="g-theme-dot" aria-hidden="true" />
                {MODES[room.mode].short}
              </span>
              <span className="g-index-works g-hide-xs">{String(room.moment_count).padStart(2, "0")} 幅</span>
              <span className="g-index-creator">
                <span>{room.creator_name}</span>
                <ArrowUpRightIcon />
              </span>
            </div>
          );
        })}
      </div>

      {active ? (
        <aside className={`g-index-preview ${themeClass(active.theme)}`} onClick={() => navigate(`/r/${active.slug}`)} aria-hidden="true">
          <div className="g-index-preview-frame">
            {active.cover_url ? (
              <img key={active.id} src={active.cover_url} alt="" />
            ) : (
              <div className="g-lead-empty"><span>{active.title.slice(0, 1)}</span></div>
            )}
          </div>
          <div className="g-index-preview-meta">
            <span className="g-mono-label">PREVIEW · {MODES[active.mode].name}</span>
            <h4>{active.title}</h4>
            <p>{active.tagline}</p>
            <div className="g-lead-tags">
              {active.tags.slice(0, 4).map(t => <span key={t} className="g-tag">{t}</span>)}
            </div>
          </div>
        </aside>
      ) : null}
    </div>
  );
}

export function Plaza({ route, version, account }: { route: Route; version: number; account: Account | null }) {
  const openCreate = () => {
    if (!account) {
      toast("请先注册或登录拾光账号后再创办活动");
      setParams({ account: "1" });
      return;
    }
    setParams({ create: "1" });
  };
  const [data, setData] = useState<PlazaData | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [sort, setSort] = useState<Sort>("hot");
  const [display, setDisplay] = useState<DisplayMode>("folio");
  const [query, setQuery] = useState("");
  const now = useNow(30_000);
  const mode = (route.params.get("mode") ?? "all") as ModeId | "all";

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const next = await api.plaza(unlockedRooms().map(row => row.code), signal);
      setData(next); setError(null);
    } catch (caught) {
      if ((caught as Error)?.name === "AbortError") return;
      setError(caught);
    } finally { setLoading(false); }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    void load(controller.signal);
    return () => controller.abort();
  }, [load, version]);

  useEffect(() => {
    const onFocus = () => { if (document.visibilityState === "visible") void load(); };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void load(); }, 30_000);
    return () => { window.removeEventListener("focus", onFocus); document.removeEventListener("visibilitychange", onFocus); window.clearInterval(timer); };
  }, [load]);

  const rooms = useMemo(() => {
    const all = data?.rooms ?? [];
    const needle = query.trim().toLowerCase();
    const matched = needle
      ? all.filter(room => [room.title, room.tagline, room.creator_name, ...room.tags].join(" ").toLowerCase().includes(needle))
      : all;
    const filtered = mode === "all" ? matched : matched.filter(room => room.mode === mode);
    return [...filtered].sort((a, b) => sort === "new"
      ? Date.parse(b.created_at) - Date.parse(a.created_at)
      : (b.moment_count - a.moment_count) || (Date.parse(b.created_at) - Date.parse(a.created_at)));
  }, [data, mode, sort, query]);

  const showLead = display === "folio" && !query.trim() && mode === "all" && rooms.length >= 1;
  const leadRoom = showLead ? rooms[0] : null;
  const folioRooms = showLead ? rooms.slice(1) : rooms;
  const gridDensity = folioRooms.length === 1 ? "single" : folioRooms.length === 2 ? "pair" : "many";

  return (
    <div className="g-wrap g-plaza">
      <header className="g-editorial-header">
        <div className="g-editorial-ruler">
          <span className="g-mono-label">CURATED PHOTOGRAPHY EXHIBITIONS</span>
          <span className="g-mono-label">{clockText(now)} · {lightPhrase(now.getHours())}</span>
        </div>

        <div className="g-masthead">
          <div className="g-masthead-title">
            <h1>
              把此刻的光，
              <span className="g-masthead-sub">策成一间展厅。</span>
            </h1>
            <p>
              每一间拾光房间都是一场多人共创的摄影小展。自由定义空间边界与打榜机制，收集散落在不同经纬度的真实快门。
            </p>
          </div>

          <div className="g-ledger" aria-label="广场展陈概览">
            <div className="g-ledger-item">
              <span className="g-mono-label">EXHIBITIONS</span>
              <b>{data ? String(data.stats.rooms).padStart(2, "0") : "—"}</b>
              <em>间公开画廊</em>
            </div>
            <div className="g-ledger-item">
              <span className="g-mono-label">ARCHIVE WORKS</span>
              <b>{data ? String(data.stats.moments).padStart(2, "0") : "—"}</b>
              <em>幅定格瞬间</em>
            </div>
            {data?.unlocked.length ? (
              <div className="g-ledger-item">
                <span className="g-mono-label">PRIVATE KEYS</span>
                <b>{String(data.unlocked.length).padStart(2, "0")}</b>
                <em>间私密已解锁</em>
              </div>
            ) : null}
          </div>
        </div>
      </header>

      <div className="g-toolbar">
        <div className="g-toolbar-modes" role="group" aria-label="赛制筛选">
          <button type="button" className="g-chip" aria-pressed={mode === "all"} onClick={() => setParams({ mode: null })}>
            全部展厅
          </button>
          {MODE_IDS.map(id => (
            <button key={id} type="button" className="g-chip" aria-pressed={mode === id} onClick={() => setParams({ mode: id })}>
              {MODES[id].name}
              <span className="g-chip-count">{(data?.rooms ?? []).filter(room => room.mode === id).length}</span>
            </button>
          ))}
        </div>

        <span className="g-toolbar-spacer" />

        <div className="g-toolbar-controls">
          <span className="g-search">
            <SearchIcon />
            <input value={query} onChange={event => setQuery(event.target.value)} placeholder="检索展览、导语或分栏…" aria-label="搜索公开房间" />
            {query ? <button type="button" onClick={() => setQuery("")} aria-label="清空搜索"><XIcon /></button> : null}
          </span>

          <label className="g-sr" htmlFor="plaza-sort">排序方式</label>
          <select id="plaza-sort" className="g-select" value={sort} onChange={event => setSort(event.target.value as Sort)}>
            <option value="hot">按作品热度</option>
            <option value="new">按策展时间</option>
          </select>

          <div className="g-display-toggle" role="group" aria-label="浏览视图切换">
            <button type="button" aria-pressed={display === "folio"} onClick={() => setDisplay("folio")} title="画册视图">
              <LayoutGridIcon /><span>画册</span>
            </button>
            <button type="button" aria-pressed={display === "index"} onClick={() => setDisplay("index")} title="目录索引视图">
              <ListIcon /><span>目录</span>
            </button>
          </div>
        </div>
      </div>

      {error && !data ? <ErrorState error={error} onRetry={() => { setLoading(true); void load(); }} /> : null}

      {loading && !data ? (
        <div className="g-grid">{Array.from({ length: 3 }, (_, index) => <SkeletonCard key={index} />)}</div>
      ) : rooms.length ? (
        display === "index" ? (
          <ArchiveIndex rooms={rooms} />
        ) : (
          <>
            {leadRoom ? <LeadExhibition room={leadRoom} /> : null}
            {folioRooms.length ? (
              <section className="g-folio-section" aria-label="全部展览画册">
                {leadRoom ? (
                  <div className="g-section-head">
                    <span className="g-mono-label">
                      {folioRooms.length === 1
                        ? "EXHIBITION CATALOGUE · NO. 02"
                        : `EXHIBITION CATALOGUE · 02 — ${String(rooms.length).padStart(2, "0")}`}
                    </span>
                    <span>正在展出的公开征集</span>
                  </div>
                ) : null}
                <div className="g-grid" data-density={gridDensity}>
                  {folioRooms.map((room, index) => (
                    <RoomCard
                      key={room.id}
                      room={room}
                      index={index}
                      catalogNo={leadRoom ? index + 2 : index + 1}
                    />
                  ))}
                </div>
              </section>
            ) : null}
          </>
        )
      ) : !error ? (
        <Empty
          icon={<CompassIcon />}
          title={query.trim() ? `没有匹配「${query.trim()}」的展厅` : mode === "all" ? "第一间展厅正待揭幕" : `还没有「${MODES[mode as ModeId]?.name ?? ""}」赛制的展厅`}
          text={query.trim() ? "换个关键词，或清空搜索查看全部公开房间。也可以自己创办一间正好叫这个名字的主题展厅。" : "十秒即可策展一间拾光房间：输入想法让 AI 生成整套导语与分栏，或自由定制你的摄影征集主题。"}
          action={query.trim()
            ? <button type="button" className="g-btn g-btn-quiet" onClick={() => setQuery("")}><XIcon />清空搜索</button>
            : <button type="button" className="g-btn g-btn-primary" onClick={openCreate}><PlusIcon />创办第一间拾光展厅</button>}
        />
      ) : null}

      {data?.unlocked.length ? (
        <section className="g-strip">
          <div className="g-section-head">
            <span className="g-mono-label"><LockIcon width={12} height={12} /> PRIVATE ARCHIVE</span>
            <span>本机已凭口令解锁的私密展厅</span>
          </div>
          <div className="g-grid" data-density={data.unlocked.length === 1 ? "single" : data.unlocked.length === 2 ? "pair" : "many"}>
            {data.unlocked.map((room, index) => (
              <RoomCard key={room.id} room={room} index={index} catalogNo={index + 1} />
            ))}
          </div>
        </section>
      ) : (
        <div className="g-private-invite">
          <div>
            <span className="g-mono-label">PRIVATE ROOM ACCESS</span>
            <p>收到朋友发来的 4 位数字房间口令？无需登录即可凭口令步入私密展厅观展。</p>
          </div>
          <button type="button" className="g-btn g-btn-quiet" onClick={() => setParams({ gate: "1" })}>
            <KeyRoundIcon /> 输入 4 位口令进房
          </button>
        </div>
      )}

      <Colophon
        note="所有公开展厅、私密口令房、摄影原片、选票与走心短评均由真实创作者实时共创并归档于云端存储，多人跨设备访问同一链接即可同步观展与互动。"
        onCreate={openCreate}
      />
    </div>
  );
}

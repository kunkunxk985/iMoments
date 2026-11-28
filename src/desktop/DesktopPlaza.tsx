import { useEffect, useState } from "react";
import { ArrowLeftIcon, ArrowRightIcon, ArrowUpRightIcon, CompassIcon, KeyRoundIcon, LayoutGridIcon, ListIcon, LockIcon, Maximize2Icon, Minimize2Icon, PlusIcon, SearchIcon, XIcon } from "lucide-react";
import type { Plaza as PlazaData, Room } from "@/src/api";
import { timeAgo } from "@/src/api";
import { MODES, MODE_IDS, themeClass, type ModeId } from "@/src/config/theme";
import { navigate, setParams } from "@/src/lib/router";
import { Avatar, Empty, ErrorState, SkeletonCard, clockText, lightPhrase, useNow } from "@/src/components/bits";
import { RoomCard } from "@/src/components/RoomCard";
import { Colophon } from "@/src/components/Colophon";
import { QuickStart } from "@/src/components/QuickStart";

type Sort = "hot" | "new";
type DisplayMode = "folio" | "index";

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

export function DesktopPlaza({
  data,
  rooms,
  loading,
  error,
  mode,
  sort,
  query,
  onSortChange,
  onQueryChange,
  onRetry,
  onCreate,
  immersive,
  onToggleImmersive,
}: {
  data: PlazaData | null;
  rooms: Room[];
  loading: boolean;
  error: unknown;
  mode: ModeId | "all";
  sort: Sort;
  query: string;
  onSortChange: (next: Sort) => void;
  onQueryChange: (next: string) => void;
  onRetry: () => void;
  onCreate: () => void;
  immersive: boolean;
  onToggleImmersive: () => void;
}) {
  const [stageIdx, setStageIdx] = useState(0);
  const [display, setDisplay] = useState<DisplayMode>("folio");
  const now = useNow(30_000);

  const stageRooms = data?.rooms ?? [];
  const safeIdx = stageIdx < stageRooms.length ? stageIdx : 0;
  const active = stageRooms[safeIdx] ?? null;

  useEffect(() => {
    if (stageRooms.length <= 1) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
      if (e.key === "ArrowLeft") setStageIdx(i => (i - 1 + stageRooms.length) % stageRooms.length);
      if (e.key === "ArrowRight") setStageIdx(i => (i + 1) % stageRooms.length);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [stageRooms.length]);

  const scrollToArchive = () => {
    document.getElementById("desktop-archive")?.scrollIntoView({ behavior: "smooth" });
  };

  const stepStage = (delta: number) => {
    if (stageRooms.length <= 1) return;
    setStageIdx(i => (i + delta + stageRooms.length) % stageRooms.length);
  };

  const gridDensity = rooms.length === 1 ? "single" : rooms.length === 2 ? "pair" : "many";

  return (
    <div className="d-plaza">
      {/* 100dvh Full-Bleed Cinema Curtain Hero Stage (Awwwards SOTM Signature Experience) */}
      {active ? (
        <section className={`d-cinema ${themeClass(active.theme)}`} aria-label="全屏电影幕布主展位">
          {/* Full-bleed edge-to-edge photograph with curtain wipe transition */}
          <div className="d-cinema-backdrop" key={active.id}>
            {active.cover_url ? (
              <img src={active.cover_url} alt="" />
            ) : (
              <div className="d-cinema-fallback" />
            )}
            <div className="d-cinema-scrim" aria-hidden="true" />
          </div>

          {/* Subtle Optical Viewfinder Frame Corners */}
          <span className="d-cinema-vf d-cinema-vf-tl" aria-hidden="true" />
          <span className="d-cinema-vf d-cinema-vf-tr" aria-hidden="true" />
          <span className="d-cinema-vf d-cinema-vf-bl" aria-hidden="true" />
          <span className="d-cinema-vf d-cinema-vf-br" aria-hidden="true" />

          <div className="g-wrap d-cinema-inner">
            {/* Top Editorial Ruler Inside Cinema Stage */}
            <div className="d-cinema-ruler">
              <span className="g-mono-label">
                EXHIBITION {String(safeIdx + 1).padStart(2, "0")} / {String(stageRooms.length).padStart(2, "0")} · {MODES[active.mode].name}
              </span>
              <span className="g-mono-label">
                {clockText(now)} · {lightPhrase(now.getHours())}
              </span>
              <span className="g-mono-label">
                {String(data?.stats.rooms ?? 0).padStart(2, "0")} EXHIBITIONS · {String(data?.stats.moments ?? 0).padStart(2, "0")} WORKS
              </span>
            </div>

            {/* Centerpiece Monumental Title & Curator Statement */}
            <div className="d-cinema-center" key={`copy-${active.id}`}>
              <div className="d-cinema-eyebrow">
                <i className="g-theme-dot" aria-hidden="true" />
                <span>FEATURED CURATION · 正在征集</span>
              </div>
              <h1 onClick={() => navigate(`/r/${active.slug}`)}>{active.title}</h1>
              <p>{active.tagline}</p>

              <div className="d-cinema-tags">
                {active.tags.map(t => <span key={t} className="d-cinema-tag">{t}</span>)}
              </div>

              <div className="d-cinema-cta-row">
                <button type="button" className="d-cinema-enter" onClick={() => navigate(`/r/${active.slug}`)}>
                  <span>步入展厅</span>
                  <ArrowUpRightIcon />
                </button>
                <div className="d-cinema-curator">
                  <Avatar name={active.creator_name} src={active.creator_avatar} size={28} />
                  <div>
                    <b>{active.creator_name}</b>
                    <span>{String(active.moment_count).padStart(2, "0")} 幅作品 · {timeAgo(active.created_at)}</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Bottom Film-Reel Scrubber & Archive Scroll Trigger */}
            <div className="d-cinema-dock">
              <div className="d-cinema-reel" role="tablist" aria-label="切换全屏主展厅">
                {stageRooms.slice(0, 6).map((item, idx) => (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={idx === safeIdx}
                    className="d-cinema-frame"
                    onClick={() => setStageIdx(idx)}
                  >
                    <span className="d-cinema-frame-thumb">
                      {item.cover_url ? <img src={item.cover_url} alt="" /> : <i>{item.title.slice(0, 1)}</i>}
                    </span>
                    <span className="d-cinema-frame-info">
                      <em>{String(idx + 1).padStart(2, "0")}A</em>
                      <b>{item.title}</b>
                    </span>
                  </button>
                ))}
              </div>

              <div className="d-cinema-nav">
                {stageRooms.length > 1 ? (
                  <div className="d-cinema-arrows">
                    <button type="button" aria-label="上一间展厅" onClick={() => stepStage(-1)}><ArrowLeftIcon /></button>
                    <button type="button" aria-label="下一间展厅" onClick={() => stepStage(1)}><ArrowRightIcon /></button>
                  </div>
                ) : null}
                <button type="button" className="d-cinema-scroll" onClick={onToggleImmersive} title={immersive ? "退出沉浸全屏" : "进入沉浸全屏浏览"}>
                  {immersive ? <Minimize2Icon /> : <Maximize2Icon />}
                  <span>{immersive ? "退出全屏" : "沉浸全屏"}</span>
                </button>
                <button type="button" className="d-cinema-scroll" onClick={scrollToArchive}>
                  <span>探索全部目录</span>
                  <ArrowUpRightIcon style={{ transform: "rotate(135deg)" }} />
                </button>
              </div>
            </div>
          </div>
        </section>
      ) : loading ? (
        <div className="g-wrap g-plaza">
          <div className="g-grid">{Array.from({ length: 3 }, (_, index) => <SkeletonCard key={index} />)}</div>
        </div>
      ) : null}

      {/* Curated Exhibition Archive & Index Below the Curtain */}
      <div id="desktop-archive" className="g-wrap d-archive">
        <QuickStart demoRoom={rooms[0] ?? null} onCreate={onCreate} />
        <div className="d-archive-head">
          <div>
            <span className="g-mono-label">EXHIBITION ARCHIVE · 全部公开策展</span>
            <h2>把此刻的光，<span>策成一间展厅。</span></h2>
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
          </div>
        </div>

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
              <input value={query} onChange={event => onQueryChange(event.target.value)} placeholder="检索展览、导语或分栏…" aria-label="搜索公开房间" />
              {query ? <button type="button" onClick={() => onQueryChange("")} aria-label="清空搜索"><XIcon /></button> : null}
            </span>

            <label className="g-sr" htmlFor="plaza-sort">排序方式</label>
            <select id="plaza-sort" className="g-select" value={sort} onChange={event => onSortChange(event.target.value as Sort)}>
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

        {error && !data ? <ErrorState error={error} onRetry={onRetry} /> : null}

        {rooms.length ? (
          display === "index" ? (
            <ArchiveIndex rooms={rooms} />
          ) : (
            <div className="g-grid" data-density={gridDensity}>
              {rooms.map((room, index) => (
                <RoomCard key={room.id} room={room} index={index} catalogNo={index + 1} />
              ))}
            </div>
          )
        ) : !loading && !error ? (
          <Empty
            icon={<CompassIcon />}
            title={query.trim() ? `没有匹配「${query.trim()}」的展厅` : mode === "all" ? "第一间展厅正待揭幕" : `还没有「${MODES[mode as ModeId]?.name ?? ""}」赛制的展厅`}
            text={query.trim() ? "换个关键词，或清空搜索查看全部公开房间。" : "点击创办活动，让 AI 一键策展你的摄影征集展厅。"}
            action={query.trim()
              ? <button type="button" className="g-btn g-btn-quiet" onClick={() => onQueryChange("")}><XIcon />清空搜索</button>
              : <button type="button" className="g-btn g-btn-primary" onClick={onCreate}><PlusIcon />创办第一间拾光展厅</button>}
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
              <p>收到朋友发来的 4 位数字房间口令？输入口令即可直接步入私密展厅观展。</p>
            </div>
            <button type="button" className="g-btn g-btn-quiet" onClick={() => setParams({ gate: "1" })}>
              <KeyRoundIcon /> 输入 4 位口令进房
            </button>
          </div>
        )}

        <Colophon
          note="所有公开展厅、私密口令房、摄影原片、选票与走心短评均由真实创作者实时共创并归档于云端存储，桌面端与手机端实时同步。"
          onCreate={onCreate}
        />
      </div>
    </div>
  );
}

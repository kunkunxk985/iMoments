import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowUpRightIcon, CompassIcon, DownloadIcon, HomeIcon, ImageIcon, KeyRoundIcon, LayoutGridIcon, ListIcon, LockIcon, PlusIcon, QrCodeIcon, SearchIcon, TrophyIcon, UserIcon, XIcon } from "lucide-react";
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

function LeadExhibition({ rooms }: { rooms: Room[] }) {
  const [activeIdx, setActiveIdx] = useState(0);
  const safeIdx = activeIdx < rooms.length ? activeIdx : 0;
  const room = rooms[safeIdx];
  const [loadedId, setLoadedId] = useState<string | null>(null);
  if (!room) return null;

  const open = () => navigate(`/r/${room.slug}`);
  const isLoaded = loadedId === room.id || !room.cover_url;
  const numStr = String(safeIdx + 1).padStart(2, "0");

  return (
    <section className={`g-lead-wrap ${themeClass(room.theme)}`}>
      {/* Ambient Light Spill (Tracing Art inspired — soft blurred cover aura in Darkroom & Cotton Paper) */}
      {room.cover_url ? (
        <div className="g-lead-ambient" aria-hidden="true">
          <img key={room.id} src={room.cover_url} alt="" />
        </div>
      ) : null}

      <div
        className="g-lead"
        onClick={open}
        onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); open(); } }}
        tabIndex={0}
        role="link"
        aria-label={`进入主展厅：${room.title}`}
      >
        <div className="g-lead-media" data-loaded={isLoaded}>
          {room.cover_url ? (
            <img
              key={room.id}
              src={room.cover_url}
              alt={`${room.title} 主展封面`}
              decoding="async"
              onLoad={() => setLoadedId(room.id)}
            />
          ) : (
            <div className="g-lead-empty"><span>{room.title.slice(0, 1)}</span></div>
          )}
          <span className="g-vf g-vf-tl" aria-hidden="true" />
          <span className="g-vf g-vf-tr" aria-hidden="true" />
          <span className="g-vf g-vf-bl" aria-hidden="true" />
          <span className="g-vf g-vf-br" aria-hidden="true" />
          <span className="g-lead-cursor" aria-hidden="true">+ VIEW · 步入展厅 <ArrowUpRightIcon /></span>
        </div>

        <div className="g-lead-sheet">
          <div className="g-lead-kicker">
            <span className="g-mono-label">FEATURED EXHIBITION · NO. {numStr}</span>
            <span className="g-lead-mode">
              <i className="g-theme-dot" aria-hidden="true" />
              {MODES[room.mode].name}
            </span>
          </div>

          <div className="g-lead-main" key={room.id}>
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
                <em className="g-live-mark">进行中</em>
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
      </div>

      {/* Siena Film-Strip Exhibition Switcher */}
      {rooms.length >= 2 ? (
        <div className="g-lead-reel" role="tablist" aria-label="主展厅胶片轮播切换">
          <span className="g-mono-label g-reel-label">EXHIBITION REEL · {String(rooms.length).padStart(2, "0")}</span>
          <div className="g-reel-frames">
            {rooms.slice(0, 6).map((item, idx) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={idx === safeIdx}
                className="g-reel-item"
                onClick={() => setActiveIdx(idx)}
              >
                <span className="g-reel-thumb">
                  {item.cover_url ? <img src={item.cover_url} alt="" /> : <i>{item.title.slice(0, 1)}</i>}
                </span>
                <span className="g-reel-meta">
                  <em>{String(idx + 1).padStart(2, "0")}A</em>
                  <b>{item.title}</b>
                </span>
              </button>
            ))}
          </div>
        </div>
      ) : null}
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
          <span>编号</span>
          <span>项目主题</span>
          <span className="g-hide-sm">赛制</span>
          <span className="g-hide-xs">照片</span>
          <span>主理人</span>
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
              <span className="g-index-works g-hide-xs">{String(room.moment_count).padStart(2, "0")} 张</span>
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
            <span className="g-mono-label">预览 · {MODES[active.mode].name}</span>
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
      toast("请先注册或登录拾光账号后再创建实时相册");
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

  const allRooms = useMemo(() => [...(data?.rooms ?? []), ...(data?.unlocked ?? [])], [data]);
  const topRoom = useMemo(() => {
    if (!allRooms.length) return null;
    return [...allRooms].sort((a, b) => (b.moment_count - a.moment_count) || (Date.parse(b.created_at) - Date.parse(a.created_at)))[0];
  }, [allRooms]);
  const topRankRoom = useMemo(() => {
    const rankable = allRooms.filter(r => r.mode !== "gentle");
    const pool = rankable.length ? rankable : allRooms;
    if (!pool.length) return null;
    return [...pool].sort((a, b) => (b.moment_count - a.moment_count) || (Date.parse(b.created_at) - Date.parse(a.created_at)))[0];
  }, [allRooms]);

  const openHotRoom = () => {
    if (topRoom) navigate(`/r/${topRoom.slug}`);
    else openCreate();
  };
  const openRankings = () => {
    if (topRankRoom) navigate(`/r/${topRankRoom.slug}?view=rank`);
    else toast("创建带投票的相册后即可查看实时排行榜");
  };
  const openDownload = () => {
    if (topRoom) navigate(`/r/${topRoom.slug}?view=download`);
    else toast("进入任意相册后即可批量保存原图");
  };

  const showLead = display === "folio" && !query.trim() && mode === "all" && rooms.length >= 1;
  const leadRoom = showLead ? rooms[0] : null;
  const folioRooms = showLead ? rooms.slice(1) : rooms;
  const gridDensity = folioRooms.length === 1 ? "single" : folioRooms.length === 2 ? "pair" : "many";

  return (
    <div className="g-wrap g-plaza">
      <header className="g-editorial-header">
        <div className="g-editorial-ruler g-en-only">
          <span className="g-mono-label">CURATED PHOTOGRAPHY EXHIBITIONS</span>
          <span className="g-mono-label">{clockText(now)} · {lightPhrase(now.getHours())}</span>
        </div>

        {/* Desktop Monumental Masthead */}
        <div className="g-masthead g-en-only">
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

        {/* Mobile Clean Functional Home (Faithful to Wu Yueqi's Annotated Mockups #1 & #3) */}
        <div className="g-mhome-hero">
          <div className="g-mhome-title">
            <h1>我的实时相册</h1>
            <p>实时收集照片，投票选出最佳瞬间</p>
          </div>

          {/* Row 1: Two Prominent Primary Cards — 当前活动 (Left) + 排行榜 (Right, swapped per red arrow!) */}
          <div className="g-mhome-primary-row">
            <button type="button" className="g-mcard-big" onClick={openHotRoom}>
              <div className="g-mcard-head">
                <b>当前活动</b>
                <em className="g-mpill-live">进行中</em>
              </div>
              <div className="g-mcard-art">
                {topRoom?.cover_url ? (
                  <img src={topRoom.cover_url} alt="" />
                ) : (
                  <span className="g-mcard-illus"><ImageIcon /></span>
                )}
              </div>
              <span className="g-mcard-sub">
                {topRoom ? `${topRoom.title} · ${topRoom.moment_count} 张` : "查看所有人上传的照片"}
              </span>
            </button>

            <button type="button" className="g-mcard-big" onClick={openRankings}>
              <div className="g-mcard-head">
                <b>排行榜</b>
                <em className="g-mpill-sync">实时更新</em>
              </div>
              <div className="g-mcard-art g-mcard-trophy-art" aria-hidden="true">
                <TrophyIcon className="g-mtrophy-icon" />
                <span className="g-mbars">
                  <i style={{ height: "38%" }} />
                  <i style={{ height: "62%" }} />
                  <i style={{ height: "88%" }} />
                </span>
              </div>
              <span className="g-mcard-sub">查看实时投票结果与前三名</span>
            </button>
          </div>

          {/* Row 2: Two Slimmed Secondary Cards — 创建实时相册 + 原图下载 (Shrunk per green circles!) */}
          <div className="g-mhome-secondary-row">
            <button type="button" className="g-mcard-slim" onClick={openCreate}>
              <span className="g-mslim-icon"><PlusIcon /></span>
              <div className="g-mslim-text">
                <b>创建实时相册</b>
                <span>主理人建项目并分享</span>
              </div>
            </button>

            <button type="button" className="g-mcard-slim" onClick={openDownload}>
              <span className="g-mslim-icon"><DownloadIcon /></span>
              <div className="g-mslim-text">
                <b>原图下载</b>
                <span>多选打包保存相册照片</span>
              </div>
            </button>
          </div>

          {/* Join Private Project Strip + Project Record List (Mockup #1 "项目记录") */}
          <div className="g-mhome-records">
            <div className="g-mrecords-head">
              <div>
                <b>项目记录</b>
                <span>点击项目进入查看照片墙与投票结果</span>
              </div>
              <button type="button" className="g-mjoin-pill" onClick={() => setParams({ gate: "1" })}>
                <KeyRoundIcon />输入口令加入
              </button>
            </div>

            {allRooms.length ? (
              <div className="g-mrecord-list">
                {allRooms.map(item => (
                  <button key={item.id} type="button" className="g-mrecord-item" onClick={() => navigate(`/r/${item.slug}`)}>
                    <span className="g-mrecord-thumb">
                      {item.cover_url ? <img src={item.cover_url} alt="" loading="lazy" /> : <i>{item.title.slice(0, 1)}</i>}
                    </span>
                    <span className="g-mrecord-info">
                      <b>
                        {item.title}
                        {item.visibility === "private" ? <LockIcon width={12} height={12} /> : null}
                      </b>
                      <em>{MODES[item.mode].short} · {item.moment_count} 张照片 · {item.creator_name}</em>
                    </span>
                    <span className="g-mrecord-go" aria-hidden="true">
                      <QrCodeIcon />
                    </span>
                  </button>
                ))}
              </div>
            ) : !loading ? (
              <button type="button" className="g-mrecord-empty" onClick={openCreate}>
                <PlusIcon /> 还没有项目记录，点击创建第一个实时相册
              </button>
            ) : null}
          </div>
        </div>
      </header>

      {/* Desktop Toolbar & Monograph Folio (Hidden on Mobile so Mobile stays clean & uncluttered) */}
      <div className="g-desktop-plaza">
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
              {leadRoom ? <LeadExhibition rooms={rooms} /> : null}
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

      {/* Unified Mobile Fixed 5-Tab Bottom Bar (Matches Mockups #3, #4, #5: 首页 | 活动 | +创建 | 下载 | 我的) */}
      <nav className="g-plaza-tabbar" aria-label="手机底部导航">
        <button type="button" className="g-ptab" data-active="true" onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}>
          <HomeIcon /><span>首页</span>
        </button>
        <button type="button" className="g-ptab" onClick={openHotRoom}>
          <ImageIcon /><span>活动</span>
        </button>
        <button type="button" className="g-ptab g-ptab-create" onClick={openCreate} aria-label="创建实时相册">
          <span className="g-ptab-plus"><PlusIcon /></span>
          <span>创建</span>
        </button>
        <button type="button" className="g-ptab" onClick={openDownload}>
          <DownloadIcon /><span>下载</span>
        </button>
        <button type="button" className="g-ptab" onClick={() => setParams({ account: "1" })}>
          <UserIcon /><span>{account ? "我的" : "登录"}</span>
        </button>
      </nav>
    </div>
  );
}

import { useCallback, useEffect, useMemo, useState } from "react";
import { DownloadIcon, HomeIcon, ImageIcon, KeyRoundIcon, LockIcon, Maximize2Icon, Minimize2Icon, PlusIcon, QrCodeIcon, TrophyIcon, UserIcon } from "lucide-react";
import { toast } from "sonner";
import { api, type Account, type Plaza as PlazaData } from "@/src/api";
import { MODES, type ModeId } from "@/src/config/theme";
import { navigate, setParams, type Route } from "@/src/lib/router";
import { unlockedRooms } from "@/src/lib/visitor";
import { useIsMobile } from "@/src/lib/viewport";
import { DesktopPlaza } from "@/src/desktop/DesktopPlaza";

type Sort = "hot" | "new";

export function Plaza({ route, version, account, immersive, onToggleImmersive }: { route: Route; version: number; account: Account | null; immersive: boolean; onToggleImmersive: () => void }) {
  const isMobile = useIsMobile();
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
  const [query, setQuery] = useState("");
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

  // Isolated Desktop Cinema & Darkroom Gallery Experience (> 760px)
  if (!isMobile) {
    return (
      <DesktopPlaza
        data={data}
        rooms={rooms}
        loading={loading}
        error={error}
        mode={mode}
        sort={sort}
        query={query}
        onSortChange={setSort}
        onQueryChange={setQuery}
        onRetry={() => { setLoading(true); void load(); }}
        onCreate={openCreate}
        immersive={immersive}
        onToggleImmersive={onToggleImmersive}
      />
    );
  }

  // Isolated Mobile Champagne Warm Album Experience (<= 760px — Faithful to Wu Yueqi's 5 HD Mockups)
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

  return (
    <div className="g-wrap g-plaza m-silk-canvas">
      <header className="g-editorial-header">
        <div className="g-mhome-hero">
          <div className="g-mhome-title-row">
            <div className="g-mhome-title">
              <h1>我的实时相册</h1>
              <p>实时收集照片，投票选出最佳瞬间</p>
            </div>
            <button
              type="button"
              className="g-mhome-fs-btn"
              onClick={onToggleImmersive}
              aria-label={immersive ? "退出沉浸全屏" : "进入沉浸全屏"}
            >
              {immersive ? <Minimize2Icon /> : <Maximize2Icon />}
              <span>{immersive ? "退出" : "全屏"}</span>
            </button>
          </div>

          {/* Row 1: Two Tall Primary Cards — 当前活动 (Left) + 排行榜 (Right) */}
          <div className="g-mhome-primary-row">
            <button type="button" className="g-mcard-big m-tactile-card" onClick={openHotRoom}>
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

            <button type="button" className="g-mcard-big m-tactile-card" onClick={openRankings}>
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

          {/* Row 2: Two Slimmed Secondary Cards — 创建实时相册 + 原图下载 */}
          <div className="g-mhome-secondary-row">
            <button type="button" className="g-mcard-slim m-tactile-card" onClick={openCreate}>
              <span className="g-mslim-icon"><PlusIcon /></span>
              <div className="g-mslim-text">
                <b>创建实时相册</b>
                <span>主理人建项目并分享</span>
              </div>
            </button>

            <button type="button" className="g-mcard-slim m-tactile-card" onClick={openDownload}>
              <span className="g-mslim-icon"><DownloadIcon /></span>
              <div className="g-mslim-text">
                <b>原图下载</b>
                <span>多选打包保存相册照片</span>
              </div>
            </button>
          </div>

          {/* Project Record Card List */}
          <div className="g-mhome-records m-tactile-card">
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

      {/* Unified Mobile Fixed 5-Tab Bottom Bar */}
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

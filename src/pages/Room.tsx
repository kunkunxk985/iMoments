import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeftIcon, CameraIcon, ClapperboardIcon, ScrollTextIcon, CheckIcon, CheckSquareIcon, CopyIcon, DownloadIcon, EyeIcon, FilmIcon, GiftIcon, HomeIcon, ImageIcon, KeyRoundIcon, LayersIcon, LayoutGridIcon, LinkIcon, LockIcon, PuzzleIcon, PlusIcon, QrCodeIcon, RefreshCwIcon, Trash2Icon, TrophyIcon, TvIcon, UsersIcon, UserIcon } from "lucide-react";
import { toast } from "sonner";
import { api, message, timeAgo, type Account, type Moment, type RoomView } from "@/src/api";
import { MODES, THEMES, themeClass, type ThemeId } from "@/src/config/theme";
import { navigate, setParams, type Route } from "@/src/lib/router";
import { codeFor, forgetUnlock, rememberUnlock } from "@/src/lib/visitor";
import { copyText, shareLink } from "@/src/lib/copy";
import { sha256Blob } from "@/src/lib/image";
import { Avatar, Ballots, Empty, ErrorState, Spinner } from "@/src/components/bits";
import { Colophon } from "@/src/components/Colophon";
import { Gallery, type WallLayout } from "@/src/features/Gallery";
import { CuratorAwardBox, Leaderboard } from "@/src/features/Leaderboard";
import { QrCodeSvg, QrDialog } from "@/src/dialogs/QrDialog";
import { ChallengePanel } from "@/src/features/Challenge";
import { PhotoSearch } from "@/src/features/PhotoSearch";

// Heavy overlays load on demand. The lightbox is prefetched once the room is idle so the first tap feels instant.
const loadLightbox = () => import("@/src/features/Lightbox");
const Lightbox = lazy(() => loadLightbox().then(m => ({ default: m.Lightbox })));
const Upload = lazy(() => import("@/src/dialogs/Upload").then(m => ({ default: m.Upload })));
const StageScreen = lazy(() => import("@/src/features/StageScreen").then(m => ({ default: m.StageScreen })));
const PosterDialog = lazy(() => import("@/src/dialogs/PosterDialog").then(m => ({ default: m.PosterDialog })));
const FilmDialog = lazy(() => import("@/src/dialogs/FilmDialog").then(m => ({ default: m.FilmDialog })));
const ReportDialog = lazy(() => import("@/src/dialogs/ReportDialog").then(m => ({ default: m.ReportDialog })));
const Mosaic = lazy(() => import("@/src/features/Mosaic").then(m => ({ default: m.Mosaic })));

type RoomTab = "gallery" | "rank" | "download" | "mosaic";

export function Room({ slug, route, version, account, onTheme }: { slug: string; route: Route; version: number; account: Account | null; onTheme: (theme: ThemeId) => void }) {
  const [data, setData] = useState<RoomView | null>(null);
  const [, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [locked, setLocked] = useState(false);
  const rawView = route.params.get("view");
  const view: RoomTab = rawView === "rank" || rawView === "download" || rawView === "mosaic" ? rawView : "gallery";
  const setView = (next: RoomTab) => setParams({ view: next === "gallery" ? null : next });
  const [challengeBusy, setChallengeBusy] = useState(false);
  const scoringRef = useRef(new Set<string>());
  const [tag, setTag] = useState<string>("all");
  const [wallLayout, setWallLayout] = useState<WallLayout>("masonry");
  const [dlSort, setDlSort] = useState<"new" | "hot">("new");
  const [pending, setPending] = useState<Set<string>>(new Set());
  const [confirmReveal, setConfirmReveal] = useState(false);
  const [revealing, setRevealing] = useState(false);
  const [confirmDeleteRoom, setConfirmDeleteRoom] = useState(false);
  const [deletingRoom, setDeletingRoom] = useState(false);
  const [generatingAward, setGeneratingAward] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [batchDownloading, setBatchDownloading] = useState(false);
  const urlCode = route.params.get("code");
  const code = codeFor(slug) ?? urlCode;
  const openId = route.params.get("m");
  const uploadOpen = route.params.get("upload") === "1";
  const stageOpen = route.params.get("stage") === "1";
  const posterOpen = route.params.get("poster") === "1";
  const qrOpen = route.params.get("qr") === "1";
  const filmOpen = route.params.get("film") === "1";
  const reportOpen = route.params.get("report") === "1";
  const autoTried = useRef<string | null>(null);
  const heroBgRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        const node = heroBgRef.current;
        if (node) node.style.transform = `translate3d(0, ${Math.min(window.scrollY, 700) * 0.16}px, 0)`;
      });
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => { window.removeEventListener("scroll", onScroll); if (frame) window.cancelAnimationFrame(frame); };
  }, [slug]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void loadLightbox(); }, 1500);
    return () => window.clearTimeout(timer);
  }, []);

  const load = useCallback(async (signal?: AbortSignal, silent = false) => {
    if (!silent) setLoading(true);
    try {
      const next = await api.room(slug, codeFor(slug) ?? urlCode, signal);
      setData(next); setError(null); setLocked(false);
      onTheme(next.room.theme);
    } catch (caught) {
      if ((caught as Error)?.name === "AbortError") return;
      if ((caught as { code?: string })?.code === "room_locked") { setLocked(true); setError(null); }
      else setError(caught);
    } finally { if (!silent) setLoading(false); }
  }, [slug, urlCode, onTheme]);

  useEffect(() => {
    const controller = new AbortController();
    setTag("all"); setData(null); setLocked(false); setSelecting(false); setSelectedIds(new Set());
    void load(controller.signal);
    return () => controller.abort();
  }, [load, version]);

  useEffect(() => {
    if (!locked || !urlCode || autoTried.current === urlCode) return;
    autoTried.current = urlCode;
    void (async () => {
      try {
        const room = await api.unlock(urlCode);
        rememberUnlock(room);
        toast.success(`口令正确，已进入「${room.title}」`);
        setLocked(false);
        void load();
      } catch (caught) { toast.error(message(caught)); }
    })();
  }, [locked, urlCode, load]);

  // Poll faster while a live challenge is running so the big screen feels real-time.
  const liveChallenge = Boolean(data?.challenge?.active);
  useEffect(() => {
    const timer = window.setInterval(() => { if (document.visibilityState === "visible" && !locked) void load(undefined, true); }, liveChallenge ? 4_000 : 12_000);
    const onFocus = () => { if (document.visibilityState === "visible" && !locked) void load(undefined, true); };
    window.addEventListener("focus", onFocus);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", onFocus); };
  }, [load, locked, liveChallenge]);

  const patch = useCallback((id: string, changes: Partial<Moment>) => {
    setData(current => current ? { ...current, moments: current.moments.map(moment => moment.id === id ? { ...moment, ...changes } : moment) } : current);
  }, []);
  const mark = useCallback((id: string, on: boolean) => {
    setPending(current => { const next = new Set(current); if (on) next.add(id); else next.delete(id); return next; });
  }, []);

  const guardLogin = useCallback((action: string) => {
    if (account) return true;
    toast(`请先注册或登录拾光账号后再${action}`);
    setParams({ account: "1", upload: null });
    return false;
  }, [account]);

  useEffect(() => {
    if (uploadOpen && !account) {
      toast("请先注册或登录拾光账号后再上传照片");
      setParams({ upload: null, account: "1" });
    }
  }, [uploadOpen, account]);

  // Host safety net: if an entrant closed the page before the AI referee finished, score it from here.
  useEffect(() => {
    if (!data?.can_host || !data.challenge) return;
    const stale = data.moments.filter(m => m.challenge?.id === data.challenge?.id && m.challenge?.score === null
      && Date.now() - Date.parse(m.created_at) > 10_000 && !scoringRef.current.has(m.id));
    if (!stale.length) return;
    const next = stale[0];
    scoringRef.current.add(next.id);
    void api.challengeScore(next.id, code)
      .then(result => patch(next.id, { challenge: { id: data.challenge!.id, score: result.score, comment: result.comment, engine: result.engine } }))
      .catch(() => { scoringRef.current.delete(next.id); });
  }, [data, code, patch]);

  const startChallenge = async (minutes: number) => {
    if (!guardLogin("发起挑战") || challengeBusy) return;
    setChallengeBusy(true);
    try {
      const next = await api.startChallenge(slug, code, minutes);
      setData(curr => curr ? { ...curr, challenge: next } : curr);
      toast.success(`新一轮挑战：${next.prompt}`, { description: `${minutes} 分钟倒计时开始，打开投屏让大家扫码参赛` });
    } catch (caught) { toast.error(message(caught)); }
    finally { setChallengeBusy(false); }
  };
  const endChallenge = async () => {
    if (challengeBusy) return;
    setChallengeBusy(true);
    try {
      const next = await api.endChallenge(slug, code);
      setData(curr => curr ? { ...curr, challenge: next } : curr);
      toast.success("本轮挑战已结束，排名已锁定");
    } catch (caught) { toast.error(message(caught)); }
    finally { setChallengeBusy(false); }
  };

  const toggleLike = useCallback(async (id: string) => {
    if (!guardLogin("点赞")) return;
    const current = data?.moments.find(moment => moment.id === id);
    if (!current || pending.has(id)) return;
    const liked = !current.liked;
    mark(id, true);
    patch(id, { liked, likes: Math.max(0, current.likes + (liked ? 1 : -1)) });
    try {
      const result = await api.like(id, code);
      patch(id, { liked: result.liked, likes: result.likes });
    } catch (caught) {
      patch(id, { liked: current.liked, likes: current.likes });
      toast.error(message(caught));
    } finally { mark(id, false); }
  }, [guardLogin, data, pending, code, mark, patch]);

  const castVote = useCallback(async (id: string, cast: boolean) => {
    if (!guardLogin(cast ? "投票" : "撤回选票")) return;
    const current = data?.moments.find(moment => moment.id === id);
    if (!current || pending.has(id)) return;
    if (cast && (data?.me.remaining ?? 0) <= 0) { toast.error("你在这个房间的 5 张选票已用完，可以先撤回一张再投。"); return; }
    mark(id, true);
    patch(id, { voted: cast, votes: current.votes === null ? null : Math.max(0, current.votes + (cast ? 1 : -1)) });
    setData(state => state ? { ...state, me: { ...state.me, remaining: Math.max(0, state.me.remaining + (cast ? -1 : 1)), used: Math.max(0, state.me.used + (cast ? 1 : -1)) } } : state);
    try {
      const result = await api.vote(id, code, cast);
      patch(id, { voted: result.voted, votes: result.votes });
      setData(state => state ? { ...state, me: { ...state.me, remaining: result.remaining, used: 5 - result.remaining } } : state);
      toast.success(cast ? "选票已投出，榜单实时更新" : "选票已撤回，回到你的票夹");
    } catch (caught) {
      patch(id, { voted: current.voted, votes: current.votes });
      setData(state => state ? { ...state, me: { ...state.me, remaining: Math.max(0, state.me.remaining + (cast ? 1 : -1)), used: Math.max(0, state.me.used + (cast ? -1 : 1)) } } : state);
      toast.error(message(caught));
    } finally { mark(id, false); }
  }, [guardLogin, data, pending, code, mark, patch]);

  const room = data?.room;
  useEffect(() => {
    if (room) document.title = `${room.title} · iMoments 拾光画廊`;
  }, [room?.title]);
  const moments = data?.moments ?? [];
  const showsVotes = !!room && (room.mode === "ballot" || (room.mode === "blind" && room.revealed));
  const ranks = useMemo(() => {
    const map = new Map<string, number>();
    if (!showsVotes) return map;
    [...moments].sort((a, b) => (b.votes ?? 0) - (a.votes ?? 0) || b.likes - a.likes || (a.created_at < b.created_at ? -1 : 1))
      .forEach((moment, index) => map.set(moment.id, index + 1));
    return map;
  }, [moments, showsVotes]);
  const filtered = useMemo(() => tag === "all" ? moments : moments.filter(moment => moment.tag === tag), [moments, tag]);
  const dlList = useMemo(() => {
    const list = [...filtered];
    if (dlSort === "hot") {
      return list.sort((a, b) => ((b.votes ?? 0) - (a.votes ?? 0)) || (b.likes - a.likes));
    }
    return list.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  }, [filtered, dlSort]);

  const lightboxList = filtered.some(moment => moment.id === openId) ? filtered : moments;
  const lightboxIndex = lightboxList.findIndex(moment => moment.id === openId);
  const tagCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const moment of moments) counts.set(moment.tag, (counts.get(moment.tag) ?? 0) + 1);
    return counts;
  }, [moments]);

  const toggleSelectId = useCallback((id: string) => {
    setSelectedIds(curr => {
      const next = new Set(curr);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const downloadSelected = async () => {
    if (!selectedIds.size || batchDownloading) return;
    setBatchDownloading(true);
    let savedCount = 0;
    try {
      const chosen = moments.filter(m => selectedIds.has(m.id));
      for (const item of chosen) {
        if (item.original_chunked) {
          const manifest = await api.originalParts(item.id, code);
          const buffers: ArrayBuffer[] = [];
          for (const part of manifest.parts) {
            const res = await fetch(part.signedUrl, { credentials: "same-origin" });
            if (!res.ok) throw new Error("chunk_failed");
            buffers.push(await res.arrayBuffer());
          }
          const blob = new Blob(buffers, { type: manifest.content_type || "image/jpeg" });
          if (manifest.sha256 && (await sha256Blob(blob)) !== manifest.sha256) throw new Error("sha256_mismatch");
          const ext = manifest.content_type === "image/png" ? "png" : manifest.content_type === "image/webp" ? "webp" : "jpg";
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = `iMoments-${item.author_name}-${item.id.slice(0, 6)}.${ext}`;
          a.click();
          window.setTimeout(() => URL.revokeObjectURL(url), 8000);
          savedCount++;
        } else {
          const targetUrl = item.original_url || item.image_url;
          if (!targetUrl) continue;
          try {
            const res = await fetch(targetUrl, { credentials: "same-origin" });
            const blob = await res.blob();
            const ext = blob.type === "image/png" ? "png" : blob.type === "image/webp" ? "webp" : "jpg";
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = `iMoments-${item.author_name}-${item.id.slice(0, 6)}.${ext}`;
            a.click();
            window.setTimeout(() => URL.revokeObjectURL(url), 8000);
          } catch {
            window.open(targetUrl, "_blank", "noopener,noreferrer");
          }
          savedCount++;
        }
      }
      toast.success(`已触发下载 ${savedCount} 张原图`);
      setSelecting(false);
      setSelectedIds(new Set());
    } catch {
      toast.error("部分原图拉取失败，可点开单张照片保存");
    } finally {
      setBatchDownloading(false);
    }
  };

  const reveal = async () => {
    if (!guardLogin("开奖揭晓")) return;
    if (!room || revealing) return;
    setRevealing(true);
    try {
      await api.reveal(room.slug, code);
      setConfirmReveal(false);
      toast.success("已放榜！票数与排行榜现在对所有人公开");
      void load();
    } catch (caught) { toast.error(message(caught)); }
    finally { setRevealing(false); }
  };

  const generateAward = async () => {
    if (!guardLogin("生成 AI 颁奖词")) return;
    if (!room || generatingAward) return;
    setGeneratingAward(true);
    try {
      const note = await api.aiAward(room.slug, code, { title: room.title, mode: room.mode, revealed: room.revealed, moments });
      setData(curr => curr ? { ...curr, room: { ...curr.room, ai_curator_note: note } } : curr);
      toast.success("AI 颁奖词已更新并保存");
    } catch (caught) {
      toast.error(message(caught));
    } finally {
      setGeneratingAward(false);
    }
  };

  const deleteMoment = async (id: string) => {
    try {
      await api.deleteMoment(id, code);
      setData(curr => {
        if (!curr) return curr;
        const nextMoments = curr.moments.filter(m => m.id !== id);
        return {
          ...curr,
          moments: nextMoments,
          room: { ...curr.room, moment_count: Math.max(0, curr.room.moment_count - 1) },
          stats: { ...curr.stats, moments: nextMoments.length },
        };
      });
      setSelectedIds(curr => {
        if (!curr.has(id)) return curr;
        const next = new Set(curr);
        next.delete(id);
        return next;
      });
      setParams({ m: null });
      toast.success("照片已删除");
    } catch (caught) {
      toast.error(message(caught));
    }
  };

  const deleteRoom = async () => {
    if (!room || deletingRoom) return;
    setDeletingRoom(true);
    try {
      await api.deleteRoom(room.slug, code);
      forgetUnlock(room.slug);
      toast.success("活动相册已删除");
      navigate("/");
    } catch (caught) {
      toast.error(message(caught));
    } finally {
      setDeletingRoom(false);
      setConfirmDeleteRoom(false);
    }
  };

  if (locked) {
    return (
      <div className="g-wrap g-room-body">
        <Empty
          icon={<LockIcon />}
          title="这是一间私密口令相册"
          text="输入 4 位房间口令即可进入照片墙查看与互动。"
          action={<>
            <button type="button" className="g-btn g-btn-primary" onClick={() => setParams({ gate: "1" })}><KeyRoundIcon />输入 4 位口令</button>
            <button type="button" className="g-btn g-btn-ghost" onClick={() => navigate("/")}><ArrowLeftIcon />回到首页</button>
          </>}
        />
      </div>
    );
  }

  if (error && !data) {
    return <div className="g-wrap g-room-body"><ErrorState error={error} onRetry={() => void load()} /></div>;
  }
  if (!room || !data) {
    return (
      <div className="g-wrap g-room-body">
        <div className="g-empty"><span className="g-empty-mark"><Spinner size={24} /></span><h3>正在打开相册…</h3><p>正在读取照片墙与实时票数。</p></div>
      </div>
    );
  }

  const theme = THEMES[room.theme] ?? THEMES.amber;
  const link = shareLink(room.slug, room.code);
  const createdDateStr = new Date(room.created_at).toLocaleDateString("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit" }).replace(/\//g, ".");
  const actions = {
    onOpen: (id: string) => setParams({ m: id }),
    onLike: (id: string) => void toggleLike(id),
    onVote: (id: string, cast: boolean) => void castVote(id, cast),
    pending,
    selecting,
    selectedIds,
    onToggleSelect: toggleSelectId,
  };

  return (
    <div className={themeClass(room.theme)}>
      {/* Desktop Exhibition Header (Hidden on Mobile) */}
      <section className="g-hero g-room-masthead g-en-only">
        <div className="g-hero-bg" ref={heroBgRef} />
        <div className="g-wrap g-hero-in">
          <div className="g-hero-top">
            <button type="button" className="g-hero-back" onClick={() => navigate("/")}><ArrowLeftIcon />返回广场</button>
            <span className="g-hero-kicker">
              <span className="g-theme-dot" aria-hidden="true" />
              <span className="g-mono-label">EXHIBITION ROOM</span>
              <span aria-hidden="true">·</span>
              <span>{room.visibility === "private" ? "私密口令房" : "公开画廊"} · {MODES[room.mode].name} · {theme.name}</span>
            </span>
          </div>

          <div className="g-hero-grid">
            <div className="g-room-statement">
              <h1>{room.title}</h1>
              <p className="g-hero-tagline">{room.tagline}</p>
              <div className="g-hero-meta">
                <span className="g-hero-creator"><Avatar name={room.creator_name} src={room.creator_avatar} size={20} /><b>{room.creator_name}</b> 策展</span>
                <span className="g-stat-sep" aria-hidden="true">/</span>
                <span><b>{String(data.stats.moments).padStart(2, "0")}</b> 幅作品</span>
                <span className="g-stat-sep" aria-hidden="true">/</span>
                <span><b>{data.stats.likes}</b> 喜欢</span>
                <span className="g-stat-sep" aria-hidden="true">/</span>
                {data.stats.votes !== null ? <span><b>{data.stats.votes}</b> 选票</span> : <span>票数封存中</span>}
                <span className="g-stat-sep" aria-hidden="true">/</span>
                <span>{data.stats.participants} 位参展者 · {timeAgo(room.created_at)}</span>
              </div>
              <p className="g-hero-rule">{MODES[room.mode].rule}</p>
            </div>

            <div className="g-hero-side">
              {room.mode !== "gentle" && account ? <Ballots remaining={data.me.remaining} /> : null}
              <div className="g-hero-actions">
                <button type="button" className="g-btn g-btn-primary g-btn-lg" onClick={() => { if (guardLogin("上传照片")) setParams({ upload: "1", m: null }); }}><CameraIcon />投递作品</button>
                <button type="button" className="g-btn g-btn-stage" onClick={() => setParams({ stage: "1", m: null })} title="开启 16:9 现场流光投屏大屏">
                  <TvIcon />16:9 投屏
                </button>
                <button type="button" className="g-btn g-btn-ghost g-btn-icon" title="重新同步房间数据" aria-label="重新同步房间数据" onClick={() => void load()}><RefreshCwIcon /></button>
              </div>
              <div className="g-share">
                {room.visibility === "private" ? (
                  <button type="button" className="g-code-pill" title="点击复制 4 位口令" onClick={async () => toast[await copyText(room.code ?? "") ? "success" : "error"]("口令已复制")}>
                    <KeyRoundIcon />{room.code}<CopyIcon />
                  </button>
                ) : null}
                <button type="button" className="g-btn g-btn-sm g-btn-ghost" onClick={() => setParams({ qr: "1", m: null })}>
                  <QrCodeIcon />二维码
                </button>
                <button type="button" className="g-btn g-btn-sm g-btn-ghost" onClick={() => setParams({ poster: "1", m: null })}>
                  <ImageIcon />九宫格海报
                </button>
                {moments.length > 0 ? (
                  <button
                    type="button"
                    className="g-btn g-btn-sm g-btn-ghost"
                    aria-pressed={view === "download"}
                    onClick={() => setView(view === "download" ? "gallery" : "download")}
                  >
                    <CheckSquareIcon />{view === "download" ? "返回展墙" : "批量下载原图"}
                  </button>
                ) : null}
                <button type="button" className="g-btn g-btn-sm g-btn-ghost" onClick={() => setParams({ film: "1", m: null })} title="AI 编排顺序与字幕，生成可下载的光影短片">
                  <ClapperboardIcon />AI 一键成片
                </button>
                {account && moments.some(m => m.mine) ? (
                  <button type="button" className="g-btn g-btn-sm g-btn-ghost" onClick={() => setParams({ report: "1", m: null })} title="AI 看完你拍的照片，生成专属摄影人格卡片">
                    <ScrollTextIcon />我的拾光报告
                  </button>
                ) : null}
                <button type="button" className="g-btn g-btn-sm g-btn-ghost" onClick={async () => toast[await copyText(link) ? "success" : "error"](room.visibility === "private" ? "分享链接已复制，对方打开即自动解锁" : "展厅链接已复制")}>
                  <LinkIcon />复制链接
                </button>
                {room.is_creator ? (
                  confirmDeleteRoom ? (
                    <span style={{ display: "inline-flex", gap: 6 }}>
                      <button type="button" className="g-btn g-btn-sm g-btn-ghost" disabled={deletingRoom} onClick={() => setConfirmDeleteRoom(false)}>取消</button>
                      <button type="button" className="g-btn g-btn-sm g-btn-danger" disabled={deletingRoom} onClick={() => void deleteRoom()}>
                        {deletingRoom ? <Spinner size={12} /> : <Trash2Icon />}{deletingRoom ? "删除中…" : "确认删除"}
                      </button>
                    </span>
                  ) : (
                    <button type="button" className="g-btn g-btn-sm g-btn-ghost g-btn-danger" onClick={() => setConfirmDeleteRoom(true)} title="删除这个活动房间">
                      <Trash2Icon />删除活动
                    </button>
                  )
                ) : null}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Mobile Clean Floating Room Card + Centered 2-Tab Bar (With Delicate Botanical Line Watermark) */}
      <section className="g-mroom-top">
        <div className="g-wrap">
          <div className="g-mroom-card m-tactile-card">
            <svg className="m-botanical-mark" viewBox="0 0 80 80" fill="none" aria-hidden="true">
              <path d="M24 68C28 50 38 34 52 16" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
              <path d="M37 46C28 44 21 38 19 29C27 29 35 35 37 46Z" stroke="currentColor" strokeWidth="1.1" />
              <path d="M42 34C51 32 58 26 60 17C52 17 44 23 42 34Z" stroke="currentColor" strokeWidth="1.1" />
              <circle cx="52" cy="15" r="3.2" stroke="currentColor" strokeWidth="1.1" />
            </svg>
            <button type="button" className="g-mroom-back" onClick={() => navigate("/")} aria-label="返回首页">
              <ArrowLeftIcon />
            </button>
            <div className="g-mroom-center">
              <h1>{room.title}</h1>
              <span>
                {createdDateStr} · {room.creator_name}
                {room.visibility === "private" && room.code ? ` · 口令 ${room.code}` : ""}
              </span>
            </div>
            <button type="button" className="g-mroom-qr" onClick={() => setParams({ qr: "1", m: null })} aria-label="打开邀请二维码">
              <QrCodeSvg value={link} size={30} dark="#2b231b" light="#ffffff" />
              <em>邀请</em>
            </button>
          </div>

          {view !== "download" ? (
            <div className="g-mroom-tabs" role="tablist" aria-label="照片墙与排行榜切换">
              <button
                type="button"
                role="tab"
                aria-selected={view === "gallery"}
                onClick={() => setView("gallery")}
              >
                <span>照片墙</span>
              </button>
              {room.mode !== "gentle" ? (
                <button
                  type="button"
                  role="tab"
                  aria-selected={view === "rank"}
                  onClick={() => setView("rank")}
                >
                  <span>排行榜</span>
                </button>
              ) : (
                <button
                  type="button"
                  role="tab"
                  aria-selected={false}
                  onClick={() => setView("download")}
                >
                  <span>原图管理</span>
                </button>
              )}
              <button
                type="button"
                role="tab"
                aria-selected={view === "mosaic"}
                onClick={() => setView("mosaic")}
              >
                <span>拼图</span>
              </button>
            </div>
          ) : null}
          {view !== "download" && moments.length > 0 ? (
            <div className="g-mroom-ai">
              <button type="button" onClick={() => setParams({ film: "1", m: null })}><ClapperboardIcon />AI 一键成片</button>
              {account && moments.some(m => m.mine) ? (
                <button type="button" onClick={() => setParams({ report: "1", m: null })}><ScrollTextIcon />我的拾光报告</button>
              ) : null}
            </div>
          ) : null}
        </div>
      </section>

      {/* Subbar Tag Strip (Shown in Gallery view) */}
      {view === "gallery" ? (
        <div className="g-subbar">
          <div className="g-wrap g-subbar-in">
            <div className="g-tags" role="group" aria-label="子分栏筛选">
              <button type="button" className="g-chip g-chip-theme" aria-pressed={tag === "all"} onClick={() => setTag("all")}>全部<span className="g-chip-count">{moments.length}</span></button>
              {room.tags.map(item => (
                <button key={item} type="button" className="g-chip g-chip-theme" aria-pressed={tag === item} onClick={() => setTag(item)}>
                  {item}<span className="g-chip-count">{tagCounts.get(item) ?? 0}</span>
                </button>
              ))}
            </div>
            <div className="g-display-toggle g-en-only" role="group" aria-label="桌面展陈模式切换">
              <button type="button" aria-pressed={wallLayout === "table"} onClick={() => setWallLayout("table")} title="可拖拽暗房自由光桌">
                <LayersIcon /><span>光桌</span>
              </button>
              <button type="button" aria-pressed={wallLayout === "masonry"} onClick={() => setWallLayout("masonry")} title="画廊瀑布流展墙">
                <LayoutGridIcon /><span>展墙</span>
              </button>
              <button type="button" aria-pressed={wallLayout === "strip"} onClick={() => setWallLayout("strip")} title="35mm 胶片卷轴横向翻阅">
                <FilmIcon /><span>卷轴</span>
              </button>
            </div>
            <div className="g-viewswitch" role="group" aria-label="视图切换">
              <button type="button" aria-pressed={true} onClick={() => setView("gallery")}><LayoutGridIcon />照片墙</button>
              {room.mode !== "gentle" ? (
                <button type="button" aria-pressed={false} onClick={() => setView("rank")}><TrophyIcon />实时排行榜</button>
              ) : null}
              <button type="button" aria-pressed={false} onClick={() => setView("mosaic")}><PuzzleIcon />共创拼图</button>
            </div>
          </div>
        </div>
      ) : null}

      <div className="g-wrap g-room-body">
        {room.mode === "blind" && !room.revealed && view !== "download" ? (
          <div className="g-sealed">
            <span className="g-sealed-icon"><GiftIcon /></span>
            <div>
              <h3>盲盒征集期 · 票数封存中</h3>
              <p>现在投票不显示具体票数，截止或晚宴放榜时点击揭晓公开完整排名。</p>
            </div>
            {confirmReveal ? (
              <span style={{ display: "inline-flex", gap: 8, marginLeft: "auto" }}>
                <button type="button" className="g-btn g-btn-sm g-btn-ghost" onClick={() => setConfirmReveal(false)}>再等等</button>
                <button type="button" className="g-btn g-btn-sm g-btn-theme" disabled={revealing} onClick={() => void reveal()}>{revealing ? <Spinner /> : <EyeIcon />}{revealing ? "放榜中…" : "确认放榜"}</button>
              </span>
            ) : (
              <button type="button" className="g-btn g-btn-theme" onClick={() => { if (guardLogin("揭晓放榜")) setConfirmReveal(true); }}><EyeIcon />揭晓榜单</button>
            )}
          </div>
        ) : null}

        {error ? <div style={{ marginBottom: 16 }}><ErrorState error={error} onRetry={() => void load()} /></div> : null}

        {view !== "download" ? (
          <ChallengePanel
            challenge={data.challenge} moments={moments} canHost={data.can_host} clockOffset={data.clock_offset} busy={challengeBusy}
            onStart={minutes => void startChallenge(minutes)} onEnd={() => void endChallenge()}
            onJoin={() => { if (guardLogin("参加挑战")) setParams({ upload: "1", m: null }); }}
            onOpen={actions.onOpen}
          />
        ) : null}

        {/* View 1: Album Management & Batch Original Download (Faithful to Mockup #2: 新人相册管理 / 打包下载全部原图) */}
        {view === "download" ? (
          <div className="g-dl-page">
            <div className="g-dl-headbar">
              <button type="button" className="g-btn g-btn-sm g-btn-quiet" onClick={() => setView("gallery")}>
                <ArrowLeftIcon />返回照片墙
              </button>
              <b>相册管理与原图下载</b>
              {room.is_creator ? (
                confirmDeleteRoom ? (
                  <button type="button" className="g-btn g-btn-sm g-btn-danger" disabled={deletingRoom} onClick={() => void deleteRoom()}>
                    <Trash2Icon />确认删房
                  </button>
                ) : (
                  <button type="button" className="g-btn g-btn-sm g-btn-ghost g-btn-danger" onClick={() => setConfirmDeleteRoom(true)}>
                    <Trash2Icon />删除相册
                  </button>
                )
              ) : <span style={{ width: 64 }} />}
            </div>

            <div className="g-dl-stats">
              <div className="g-dl-statcard">
                <div>
                  <span>照片总数</span>
                  <b>{data.stats.moments}</b>
                </div>
                <ImageIcon />
              </div>
              <div className="g-dl-statcard">
                <div>
                  <span>参与人数</span>
                  <b>{data.stats.participants}</b>
                </div>
                <UsersIcon />
              </div>
            </div>

            <div className="g-dl-filters">
              <select className="g-select" value={tag} onChange={e => setTag(e.target.value)} aria-label="筛选分栏">
                <option value="all">全部照片 ({moments.length})</option>
                {room.tags.map(t => (
                  <option key={t} value={t}>{t} ({tagCounts.get(t) ?? 0})</option>
                ))}
              </select>

              <select className="g-select" value={dlSort} onChange={e => setDlSort(e.target.value as "new" | "hot")} aria-label="排序方式">
                <option value="new">最新上传</option>
                <option value="hot">最高得票</option>
              </select>

              <button
                type="button"
                className="g-btn g-btn-sm g-btn-quiet"
                style={{ marginLeft: "auto" }}
                onClick={() => {
                  if (selectedIds.size === dlList.length) setSelectedIds(new Set());
                  else setSelectedIds(new Set(dlList.map(m => m.id)));
                }}
              >
                {selectedIds.size === dlList.length && dlList.length > 0 ? "取消全选" : "全选"}
              </button>
            </div>

            {dlList.length === 0 ? (
              <Empty icon={<ImageIcon />} title="暂无可下载的照片" text="上传照片后即可在此多选保存高清原图。" />
            ) : (
              <div className="g-dl-grid">
                {dlList.map(item => {
                  const checked = selectedIds.has(item.id);
                  return (
                    <div key={item.id} className="g-dl-card" data-checked={checked} onClick={() => toggleSelectId(item.id)}>
                      <div className="g-dl-media">
                        {item.thumb_url ? <img src={item.thumb_url} alt="" loading="lazy" /> : null}
                        <span className="g-dl-check" data-checked={checked}>
                          {checked ? <CheckIcon /> : null}
                        </span>
                      </div>
                      <div className="g-dl-foot">
                        <span className="g-dl-author">
                          <Avatar name={item.author_name} src={item.author_avatar} size={18} />
                          <b>{item.author_name}</b>
                          <em>{item.tag}</em>
                        </span>
                        {item.can_delete ? (
                          <button
                            type="button"
                            className="g-dl-del"
                            onClick={e => {
                              e.stopPropagation();
                              void deleteMoment(item.id);
                            }}
                          >
                            <Trash2Icon />删除
                          </button>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="g-dl-bar">
              <span>已选 <b>{selectedIds.size}</b> 张</span>
              <button
                type="button"
                className="g-dl-submit"
                disabled={selectedIds.size === 0 || batchDownloading}
                onClick={() => void downloadSelected()}
              >
                {batchDownloading ? <Spinner size={14} /> : <DownloadIcon />}
                {batchDownloading ? "正在保存原图…" : selectedIds.size === dlList.length && dlList.length > 0 ? "下载全部原图" : "下载所选原图"}
              </button>
            </div>
          </div>
        ) : view === "mosaic" ? (
          <Suspense fallback={<div className="g-empty"><span className="g-empty-mark"><Spinner size={22} /></span><h3>正在拼图…</h3></div>}>
            <div className="g-mosaic-intro">
              <div>
                <b>共创拼图</b>
                <span>每张照片都是一块拼图，按颜色自动找到自己的位置，大家一起拼出这间相册的封面。点任意一块可以查看原作。</span>
              </div>
              <button type="button" className="g-btn g-btn-sm g-btn-quiet" onClick={() => setView("gallery")}><ArrowLeftIcon />返回照片墙</button>
            </div>
            <Mosaic moments={moments} targetUrl={room.cover_url} onOpen={actions.onOpen} />
          </Suspense>
        ) : moments.length === 0 ? (
          <Empty
            icon={<CameraIcon />}
            title="照片墙等待第一张瞬间"
            text="从手机相册选择第一张照片上传，它会立刻成为当前相册封面并展示在照片墙上。"
            action={<button type="button" className="g-btn g-btn-theme g-btn-lg" onClick={() => { if (guardLogin("上传照片")) setParams({ upload: "1" }); }}><CameraIcon />上传第一张照片</button>}
          />
        ) : view === "gallery" || room.mode === "gentle" ? (
          <>
            {moments.length >= 4 ? <PhotoSearch slug={room.slug} code={code} moments={moments} onOpen={actions.onOpen} /> : null}
            <div className="g-en-only" style={{ marginBottom: 20 }}>
              <CuratorAwardBox note={room.ai_curator_note} generating={generatingAward} onGenerate={() => void generateAward()} mode={room.mode} count={moments.length} />
            </div>
            <Gallery
              moments={filtered}
              ranks={ranks}
              mode={room.mode}
              revealed={room.revealed}
              remaining={data.me.remaining}
              actions={actions}
              layout={wallLayout}
              onUpload={tag === "all" ? () => { if (guardLogin("上传照片")) setParams({ upload: "1", m: null }); } : undefined}
            />
          </>
        ) : (
          <Leaderboard
            moments={moments} mode={room.mode} revealed={room.revealed} roomTitle={room.title}
            curatorNote={room.ai_curator_note} generatingAward={generatingAward} onGenerateAward={() => void generateAward()}
            onRefresh={() => { void load(); toast.success("已同步最新票数"); }}
            onOpen={actions.onOpen}
          />
        )}

        <div className="g-en-only">
          <Colophon
            note={`${room.is_creator ? "你是本间展厅的策展创办者。" : `本间展厅由 ${room.creator_name} 策展创办。`}所有作品、AI 视觉注脚、选票与走心短评均实时同步，支持右上角一键开启 16:9 现场流光展映。`}
          />
        </div>
      </div>

      {/* Circular Floating Upload Photo FAB on Mobile Photo Wall (Faithful to Mockup #4!) */}
      {view === "gallery" ? (
        <button
          type="button"
          className="g-mfab-upload"
          onClick={() => { if (guardLogin("上传照片")) setParams({ upload: "1", m: null }); }}
          aria-label="上传照片"
        >
          <ImageIcon />
          <span>上传照片</span>
        </button>
      ) : null}

      {/* Unified Mobile Fixed 5-Tab Bottom Bar (首页 | 活动 | +创建 | 下载 | 我的 — Matches Mockups #3, #4, #5) */}
      <nav className="g-plaza-tabbar" aria-label="手机底部导航">
        <button type="button" className="g-ptab" onClick={() => navigate("/")}>
          <HomeIcon /><span>首页</span>
        </button>
        <button type="button" className="g-ptab" data-active={view === "gallery" || view === "rank"} onClick={() => setView("gallery")}>
          <ImageIcon /><span>活动</span>
        </button>
        <button
          type="button"
          className="g-ptab g-ptab-create"
          onClick={() => { if (guardLogin("上传照片")) setParams({ upload: "1", m: null }); }}
          aria-label="上传照片到当前活动"
        >
          <span className="g-ptab-plus"><PlusIcon /></span>
          <span>传图</span>
        </button>
        <button
          type="button"
          className="g-ptab"
          data-active={view === "download"}
          onClick={() => {
            if (view !== "download" && selectedIds.size === 0 && moments.length > 0) {
              setSelectedIds(new Set(moments.map(m => m.id)));
            }
            setView("download");
          }}
        >
          <DownloadIcon /><span>下载</span>
        </button>
        <button type="button" className="g-ptab" onClick={() => setParams({ account: "1" })}>
          <UserIcon /><span>{account ? "我的" : "登录"}</span>
        </button>
      </nav>

      <Suspense fallback={null}>
      {uploadOpen && account ? (
        <Upload
          slug={room.slug} roomTitle={room.title} code={code} tags={room.tags} theme={room.theme} account={account}
          challenge={data.challenge}
          onClose={() => setParams({ upload: null })}
          onUploaded={id => { void load(); setParams({ upload: null, m: id }); }}
        />
      ) : null}

      {stageOpen ? (
        <StageScreen
          room={room} moments={moments} ranks={ranks} code={code} stats={data.stats}
          challenge={data.challenge} clockOffset={data.clock_offset}
          onClose={() => setParams({ stage: null })}
        />
      ) : null}

      {reportOpen && account ? (
        <ReportDialog room={room} moments={moments} code={code} accountName={account.display_name} onClose={() => setParams({ report: null })} />
      ) : null}

      {filmOpen ? (
        <FilmDialog room={room} moments={moments} code={code} onClose={() => setParams({ film: null })} />
      ) : null}

      {posterOpen ? (
        <PosterDialog
          room={room} moments={moments} stats={data.stats}
          onClose={() => setParams({ poster: null })}
        />
      ) : null}

      {qrOpen ? (
        <QrDialog
          room={room}
          onClose={() => setParams({ qr: null })}
          onOpenPoster={() => setParams({ qr: null, poster: "1" })}
        />
      ) : null}

      {lightboxIndex >= 0 ? (
        <Lightbox
          moments={lightboxList} index={lightboxIndex} code={code} mode={room.mode} revealed={room.revealed}
          theme={room.theme} roomTitle={room.title} remaining={data.me.remaining} pending={pending} account={account}
          onClose={() => setParams({ m: null })}
          onNavigate={id => setParams({ m: id })}
          onLike={actions.onLike} onVote={actions.onVote}
          onCommentPosted={id => {
            const current = data.moments.find(moment => moment.id === id);
            if (current) patch(id, { comment_count: current.comment_count + 1 });
          }}
          onDelete={deleteMoment}
        />
      ) : null}
      </Suspense>
    </div>
  );
}

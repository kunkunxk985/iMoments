import { useMemo, useRef, useState } from "react";
import { ArrowUpRightIcon, CameraIcon, CrownIcon, HeartIcon, RotateCcwIcon, SparklesIcon, TicketIcon } from "lucide-react";
import type { Moment } from "@/src/api";
import type { ModeId } from "@/src/config/theme";
import type { ShotActions } from "@/src/features/Gallery";
import { Avatar } from "@/src/components/bits";

type PrintPos = { x: number; y: number; rot: number; z: number };

function seededJitter(id: string, salt: number): number {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return ((h >>> 0) % 1000) / 1000;
}

function initialPositions(moments: Moment[]): Record<string, PrintPos> {
  const map: Record<string, PrintPos> = {};
  const n = moments.length;
  moments.forEach((m, idx) => {
    // Organic curated spread across the darkroom light table
    const cols = n <= 2 ? n : n <= 4 ? 2 : 3;
    const rows = Math.ceil(n / cols);
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const baseX = cols === 1 ? 50 : 18 + (col / (cols - 1)) * 64;
    const baseY = rows === 1 ? 48 : 22 + (row / (rows - 1)) * 54;
    const jx = (seededJitter(m.id, 11) - 0.5) * 8;
    const jy = (seededJitter(m.id, 29) - 0.5) * 9;
    const rot = (seededJitter(m.id, 47) - 0.5) * 7.2;
    map[m.id] = {
      x: Math.max(15, Math.min(85, baseX + jx)),
      y: Math.max(18, Math.min(80, baseY + jy)),
      rot: Number(rot.toFixed(2)),
      z: idx + 1,
    };
  });
  return map;
}

export function GalleryRedDots({ count, id, bump }: { count: number; id: string; bump?: boolean }) {
  if (count <= 0) return null;
  const dots = Math.min(5, count);
  const extra = count - dots;
  return (
    <span className="d-reddots" data-bump={bump} title={`已获 ${count} 枚收藏红点选票`}>
      {Array.from({ length: dots }, (_, i) => {
        const dy = (seededJitter(id, 70 + i) - 0.5) * 3;
        return <i key={i} className="d-reddot" style={{ transform: `translateY(${dy.toFixed(1)}px)` }} />;
      })}
      {extra > 0 ? <em className="d-reddot-extra">+{extra}</em> : null}
    </span>
  );
}

export function LightTable({
  moments,
  ranks,
  mode,
  revealed,
  remaining,
  actions,
  onUpload,
}: {
  moments: Moment[];
  ranks: Map<string, number>;
  mode: ModeId;
  revealed: boolean;
  remaining: number;
  actions: ShotActions;
  onUpload?: () => void;
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [positions, setPositions] = useState<Record<string, PrintPos>>(() => initialPositions(moments));
  const [topZ, setTopZ] = useState(() => moments.length + 2);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [bumpingId, setBumpingId] = useState<string | null>(null);
  const dragRef = useRef<{
    id: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);
  const justDraggedRef = useRef(false);

  const canVote = mode !== "gentle";
  const sealed = mode === "blind" && !revealed;

  const mergedPositions = useMemo(() => {
    const base = initialPositions(moments);
    const out: Record<string, PrintPos> = {};
    for (const m of moments) {
      out[m.id] = positions[m.id] ?? base[m.id];
    }
    return out;
  }, [moments, positions]);

  const maxVotes = useMemo(() => Math.max(1, ...moments.map(m => m.votes ?? m.likes)), [moments]);

  const handlePointerMoveStage = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = stageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * 100;
    const py = ((e.clientY - rect.top) / rect.height) * 100;
    el.style.setProperty("--lx", `${px.toFixed(2)}%`);
    el.style.setProperty("--ly", `${py.toFixed(2)}%`);

    const drag = dragRef.current;
    if (!drag) return;
    const dxPct = ((e.clientX - drag.startX) / rect.width) * 100;
    const dyPct = ((e.clientY - drag.startY) / rect.height) * 100;
    if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > 5) {
      drag.moved = true;
    }
    setPositions(curr => ({
      ...curr,
      [drag.id]: {
        ...(curr[drag.id] ?? mergedPositions[drag.id]),
        x: Math.max(10, Math.min(90, drag.origX + dxPct)),
        y: Math.max(14, Math.min(86, drag.origY + dyPct)),
      },
    }));
  };

  const handlePointerUpStage = () => {
    if (dragRef.current?.moved) {
      justDraggedRef.current = true;
      window.setTimeout(() => { justDraggedRef.current = false; }, 120);
    }
    dragRef.current = null;
  };

  const resetTable = () => {
    setPositions(initialPositions(moments));
    setTopZ(moments.length + 2);
  };

  const sortByRank = () => {
    const ordered = [...moments].sort((a, b) => ((b.votes ?? 0) - (a.votes ?? 0)) || (b.likes - a.likes));
    const next: Record<string, PrintPos> = {};
    const cols = Math.min(3, Math.max(1, ordered.length));
    const rows = Math.ceil(ordered.length / cols);
    ordered.forEach((m, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      next[m.id] = {
        x: cols === 1 ? 50 : 20 + (col / (cols - 1)) * 60,
        y: rows === 1 ? 48 : 24 + (row / (rows - 1)) * 52,
        rot: 0,
        z: ordered.length - idx + 2,
      };
    });
    setPositions(next);
  };

  return (
    <div className="d-lt-shell">
      <div className="d-lt-bar">
        <span className="g-mono-label">
          DARKROOM LIGHT TABLE · {String(moments.length).padStart(2, "0")} SILVER-GELATIN PRINTS
        </span>
        <span className="d-lt-hint">自由拖拽相片重新策展 · 票数越高画幅越大 · 点击相片打开暗房大图</span>
        <div className="d-lt-actions">
          <button type="button" className="g-btn g-btn-sm g-btn-quiet" onClick={sortByRank}>
            <SparklesIcon />按人气排布
          </button>
          <button type="button" className="g-btn g-btn-sm g-btn-ghost" onClick={resetTable}>
            <RotateCcwIcon />重置光桌
          </button>
          {onUpload ? (
            <button type="button" className="g-btn g-btn-sm g-btn-primary" onClick={onUpload}>
              <CameraIcon />放上新相片
            </button>
          ) : null}
        </div>
      </div>

      <div
        ref={stageRef}
        className="d-lt-canvas"
        onPointerMove={handlePointerMoveStage}
        onPointerUp={handlePointerUpStage}
        onPointerLeave={handlePointerUpStage}
      >
        {/* Optical Loupe Spotlight & Calibration Marks */}
        <div className="d-lt-beam" aria-hidden="true" />
        <span className="d-lt-cross d-lt-cross-1" aria-hidden="true">+</span>
        <span className="d-lt-cross d-lt-cross-2" aria-hidden="true">+</span>
        <span className="d-lt-cross d-lt-cross-3" aria-hidden="true">+</span>
        <span className="d-lt-cross d-lt-cross-4" aria-hidden="true">+</span>

        {moments.map((moment, idx) => {
          const pos = mergedPositions[moment.id];
          const rank = ranks.get(moment.id) ?? null;
          const weight = (moment.votes ?? moment.likes) / maxVotes;
          const scale = moments.length <= 2 ? 1.12 : 0.92 + weight * 0.24;
          const busy = actions.pending.has(moment.id);
          const isHovered = hoveredId === moment.id;
          const isBumping = bumpingId === moment.id;

          return (
            <article
              key={moment.id}
              className="d-lt-print"
              data-hovered={isHovered}
              data-voted={moment.voted}
              style={{
                left: `${pos.x}%`,
                top: `${pos.y}%`,
                zIndex: isHovered ? topZ + 10 : pos.z,
                transform: `translate(-50%, -50%) rotate(${isHovered ? 0 : pos.rot}deg) scale(${isHovered ? scale * 1.05 : scale})`,
              }}
              onMouseEnter={() => setHoveredId(moment.id)}
              onMouseLeave={() => setHoveredId(curr => (curr === moment.id ? null : curr))}
              onPointerDown={e => {
                if ((e.target as HTMLElement).closest("button")) return;
                const nextZ = topZ + 1;
                setTopZ(nextZ);
                setPositions(curr => ({
                  ...curr,
                  [moment.id]: { ...(curr[moment.id] ?? pos), z: nextZ },
                }));
                dragRef.current = {
                  id: moment.id,
                  startX: e.clientX,
                  startY: e.clientY,
                  origX: pos.x,
                  origY: pos.y,
                  moved: false,
                };
              }}
              onClick={e => {
                if ((e.target as HTMLElement).closest("button")) return;
                if (justDraggedRef.current || dragRef.current?.moved) return;
                actions.onOpen(moment.id);
              }}
            >
              <div className="d-lt-print-head">
                <span className="d-lt-frame-no">{String(idx + 1).padStart(2, "0")}A · {moment.tag}</span>
                {rank && rank <= 3 ? (
                  <span className="d-lt-rank" data-medal={rank}><CrownIcon />TOP {rank}</span>
                ) : null}
              </div>

              <div className="d-lt-print-media">
                {moment.image_url || moment.thumb_url ? (
                  <img src={moment.thumb_url || moment.image_url || ""} alt={moment.story || moment.author_name} draggable={false} />
                ) : null}
                <span className="d-lt-inspect" aria-hidden="true">暗房看图 <ArrowUpRightIcon /></span>
              </div>

              <div className="d-lt-print-foot">
                <span className="d-lt-author">
                  <Avatar name={moment.author_name} src={moment.author_avatar} size={18} />
                  <b>{moment.author_name}</b>
                </span>

                {/* Gallery Red Dot Collector Stickers */}
                {!sealed && (moment.votes ?? 0) > 0 ? (
                  <GalleryRedDots count={moment.votes ?? 0} id={moment.id} bump={isBumping} />
                ) : null}

                <div className="d-lt-print-btns">
                  <button
                    type="button"
                    className="d-lt-btn"
                    data-on={moment.liked}
                    disabled={busy}
                    onClick={e => { e.stopPropagation(); actions.onLike(moment.id); }}
                    title="喜欢"
                  >
                    <HeartIcon fill={moment.liked ? "currentColor" : "none"} />{moment.likes}
                  </button>
                  {canVote ? (
                    <button
                      type="button"
                      className="d-lt-btn d-lt-btn-reddot"
                      data-on={moment.voted}
                      disabled={busy || (!moment.voted && remaining <= 0)}
                      onClick={e => {
                        e.stopPropagation();
                        setBumpingId(moment.id);
                        window.setTimeout(() => setBumpingId(null), 500);
                        actions.onVote(moment.id, !moment.voted);
                      }}
                      title={moment.voted ? "揭下我的红点选票" : "贴上一枚美术馆收藏红点选票"}
                    >
                      <TicketIcon />{moment.voted ? "已贴红点" : "贴红点"}
                    </button>
                  ) : null}
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}

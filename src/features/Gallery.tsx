import { useRef, useState } from "react";
import { ArrowUpRightIcon, CameraIcon, CheckIcon, CrownIcon, EyeOffIcon, HeartIcon, MapPinIcon, MessageCircleIcon, TicketIcon } from "lucide-react";
import type { Moment } from "@/src/api";
import type { ModeId } from "@/src/config/theme";
import { Avatar, Medal } from "@/src/components/bits";
import { GalleryRedDots, LightTable } from "@/src/desktop/LightTable";

export type WallLayout = "table" | "masonry" | "strip";

export type ShotActions = {
  onOpen: (id: string) => void;
  onLike: (id: string) => void;
  onVote: (id: string, cast: boolean) => void;
  pending: Set<string>;
  selecting?: boolean;
  selectedIds?: Set<string>;
  onToggleSelect?: (id: string) => void;
};

export function ShotCard({ moment, rank, mode, revealed, remaining, actions, index }: {
  moment: Moment; rank: number | null; mode: ModeId; revealed: boolean; remaining: number; actions: ShotActions; index: number;
}) {
  const [loaded, setLoaded] = useState(false);
  const [bump, setBump] = useState<"like" | "vote" | null>(null);
  const ratio = moment.width > 0 && moment.height > 0 ? `${moment.width} / ${moment.height}` : "3 / 4";
  const canVote = mode !== "gentle";
  const sealed = mode === "blind" && !revealed;
  const busy = actions.pending.has(moment.id);
  const isSelected = Boolean(actions.selecting && actions.selectedIds?.has(moment.id));
  const pulse = (kind: "like" | "vote") => { setBump(kind); window.setTimeout(() => setBump(null), 460); };
  const plateNo = String(index + 1).padStart(2, "0");
  const voteLabel = sealed
    ? (moment.voted ? "已投" : "投票")
    : (moment.voted ? `已投 · ${moment.votes ?? 0}` : `投票 · ${moment.votes ?? 0}`);

  const mobileCountLabel = canVote
    ? (sealed ? (moment.voted ? "已投" : "投票") : `${moment.votes ?? 0}票`)
    : `${moment.likes}`;
  const mobileActive = canVote ? moment.voted : moment.liked;

  const handleCardClick = () => {
    if (actions.selecting && actions.onToggleSelect) {
      actions.onToggleSelect(moment.id);
      return;
    }
    actions.onOpen(moment.id);
  };

  return (
    <article
      className={`g-shot g-shot-plate${isSelected ? " g-shot-selected" : ""}`}
      style={{ animationDelay: `${Math.min(index, 10) * 50}ms` }}
      onClick={handleCardClick}
      onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); handleCardClick(); } }}
      tabIndex={0}
      aria-label={actions.selecting ? `选择图片：${moment.author_name}` : `查看大图：${moment.author_name} 的瞬间`}
    >
      <div className="g-shot-media" data-loading={!loaded} data-loaded={loaded} style={{ aspectRatio: ratio }}>
        {!loaded ? <span className="g-shot-skeleton" /> : null}
        {moment.thumb_url ? (
          <img
            src={moment.thumb_url}
            alt={moment.story || `${moment.author_name} 的摄影作品`}
            loading={index < 6 ? "eager" : "lazy"}
            decoding="async"
            onLoad={() => setLoaded(true)}
          />
        ) : null}
        {actions.selecting ? (
          <span className="g-shot-check" data-checked={isSelected} aria-hidden="true">
            {isSelected ? <CheckIcon /> : null}
          </span>
        ) : rank && rank <= 3 ? (
          <Medal rank={rank} />
        ) : null}
        <span className="g-vf g-vf-tl" aria-hidden="true" />
        <span className="g-vf g-vf-tr" aria-hidden="true" />
        <span className="g-vf g-vf-bl" aria-hidden="true" />
        <span className="g-vf g-vf-br" aria-hidden="true" />
        <span className="g-shot-cursor" aria-hidden="true">+ VIEW <ArrowUpRightIcon /></span>
        {moment.story ? <div className="g-shot-overlay"><p className="g-shot-story">{moment.story}</p></div> : null}

        {/* Mobile Clean Photo-First Bottom Pills */}
        {!actions.selecting ? (
          <div className="g-shot-mobile-pills">
            <span className="g-mpill-author">
              <Avatar name={moment.author_name} src={moment.author_avatar} size={18} />
              <b>{moment.author_name}</b>
            </span>
            <button
              type="button"
              className="g-mpill-vote"
              data-on={mobileActive}
              disabled={busy || (canVote && !moment.voted && remaining <= 0)}
              aria-label={canVote ? "为这张照片投票" : "喜欢这张照片"}
              onClick={e => {
                e.stopPropagation();
                if (canVote) {
                  pulse("vote");
                  actions.onVote(moment.id, !moment.voted);
                } else {
                  pulse("like");
                  actions.onLike(moment.id);
                }
              }}
            >
              <HeartIcon fill={mobileActive ? "currentColor" : "none"} />
              <span>{mobileCountLabel}</span>
            </button>
          </div>
        ) : null}
      </div>

      {/* Desktop Editorial Placard */}
      <div className="g-shot-body">
        <div className="g-shot-placard">
          <span className="g-plate-no">PLATE {plateNo}</span>
          <span className="g-shot-cat">{moment.tag}</span>
          {canVote && !sealed && (moment.votes ?? 0) > 0 ? (
            <GalleryRedDots count={moment.votes ?? 0} id={moment.id} bump={bump === "vote"} />
          ) : null}
          {moment.place ? (
            <span className="g-shot-place"><MapPinIcon /><span>{moment.place}</span></span>
          ) : null}
        </div>

        {moment.ai_caption ? (
          <p className="g-shot-ai-caption" title="AI 画面注脚">
            “{moment.ai_caption}”
          </p>
        ) : null}

        <div className="g-shot-foot">
          <div className="g-shot-author">
            <Avatar name={moment.author_name} src={moment.author_avatar} size={22} />
            <b>{moment.author_name}</b>
          </div>

          {!actions.selecting ? (
            <div className="g-shot-actions">
              <button
                type="button" className="g-act" data-on={moment.liked} data-bump={bump === "like"} disabled={busy}
                aria-pressed={moment.liked} aria-label={moment.liked ? "取消喜欢" : "喜欢这张作品"}
                onClick={event => { event.stopPropagation(); pulse("like"); actions.onLike(moment.id); }}
              >
                <HeartIcon fill={moment.liked ? "currentColor" : "none"} />{moment.likes}
              </button>
              {canVote ? (
                <>
                  <button
                    type="button" className="g-act g-act-vote" data-on={moment.voted} data-bump={bump === "vote"}
                    disabled={busy || (!moment.voted && remaining <= 0)}
                    aria-pressed={moment.voted}
                    title={moment.voted ? "撤回这张选票" : sealed ? "投出一票（征集期内票数封存）" : remaining > 0 ? `投出一张选票（剩 ${remaining} 张）` : "选票已用完"}
                    onClick={event => { event.stopPropagation(); pulse("vote"); actions.onVote(moment.id, !moment.voted); }}
                  >
                    {moment.voted ? <CrownIcon /> : <TicketIcon />}
                    <span>{voteLabel}</span>
                  </button>
                  {sealed ? <span className="g-sealed-count"><EyeOffIcon />封存</span> : null}
                </>
              ) : null}
              <button
                type="button"
                className="g-act g-act-comment"
                aria-label="查看或发表短评"
                onClick={event => { event.stopPropagation(); actions.onOpen(moment.id); }}
              >
                <MessageCircleIcon />{moment.comment_count}
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </article>
  );
}

function FilmStripWall({ moments, ranks, mode, revealed, remaining, actions, onUpload }: {
  moments: Moment[]; ranks: Map<string, number>; mode: ModeId; revealed: boolean; remaining: number; actions: ShotActions; onUpload?: () => void;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const canVote = mode !== "gentle";
  const sealed = mode === "blind" && !revealed;

  return (
    <div className="g-filmstrip-shell">
      <div className="g-filmstrip-bar">
        <span className="g-mono-label">CONTACT SHEET · 35MM FILM REEL · {String(moments.length).padStart(2, "0")} FRAMES</span>
        <span className="g-filmstrip-hint">左右滑动或滚轮横向翻阅底片 · 点击任意帧开启暗房大图</span>
      </div>

      <div
        className="g-filmstrip-track"
        ref={trackRef}
        onWheel={e => {
          const el = trackRef.current;
          if (!el || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
          if (el.scrollWidth > el.clientWidth + 4) {
            e.preventDefault();
            el.scrollLeft += e.deltaY * 1.1;
          }
        }}
      >
        {moments.map((moment, idx) => {
          const frameNo = `${String(idx + 1).padStart(2, "0")}A`;
          const rank = ranks.get(moment.id) ?? null;
          const busy = actions.pending.has(moment.id);
          return (
            <article
              key={moment.id}
              className="g-film-frame"
              tabIndex={0}
              onClick={() => actions.onOpen(moment.id)}
              onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); actions.onOpen(moment.id); } }}
            >
              <div className="g-film-sprockets" aria-hidden="true">
                <i /><i /><i /><i /><i /><i />
                <span>{frameNo}</span>
              </div>
              <div className="g-film-photo">
                {moment.image_url || moment.thumb_url ? (
                  <img src={moment.image_url || moment.thumb_url || ""} alt={moment.story || moment.author_name} loading="lazy" decoding="async" />
                ) : null}
                {rank && rank <= 3 ? <Medal rank={rank} /> : null}
                <span className="g-vf g-vf-tl" aria-hidden="true" />
                <span className="g-vf g-vf-tr" aria-hidden="true" />
                <span className="g-vf g-vf-bl" aria-hidden="true" />
                <span className="g-vf g-vf-br" aria-hidden="true" />
              </div>
              <div className="g-film-meta">
                <div className="g-film-meta-top">
                  <span className="g-shot-author">
                    <Avatar name={moment.author_name} src={moment.author_avatar} size={20} />
                    <b>{moment.author_name}</b>
                  </span>
                  <span className="g-tag">{moment.tag}</span>
                </div>
                {moment.ai_caption || moment.story ? (
                  <p className="g-film-caption">{moment.ai_caption ? `“${moment.ai_caption}”` : moment.story}</p>
                ) : null}
                <div className="g-shot-actions">
                  <button
                    type="button" className="g-act" data-on={moment.liked} disabled={busy}
                    onClick={e => { e.stopPropagation(); actions.onLike(moment.id); }}
                  >
                    <HeartIcon fill={moment.liked ? "currentColor" : "none"} />{moment.likes}
                  </button>
                  {canVote ? (
                    <button
                      type="button" className="g-act g-act-vote" data-on={moment.voted}
                      disabled={busy || (!moment.voted && remaining <= 0)}
                      onClick={e => { e.stopPropagation(); actions.onVote(moment.id, !moment.voted); }}
                    >
                      {moment.voted ? <CrownIcon /> : <TicketIcon />}
                      <span>{sealed ? (moment.voted ? "已投" : "投票") : `${moment.votes ?? 0} 票`}</span>
                    </button>
                  ) : null}
                </div>
              </div>
            </article>
          );
        })}

        {onUpload ? (
          <button type="button" className="g-film-frame g-film-add" onClick={onUpload}>
            <div className="g-film-sprockets" aria-hidden="true">
              <i /><i /><i /><i /><i /><i />
              <span>{String(moments.length + 1).padStart(2, "0")}A</span>
            </div>
            <div className="g-film-add-body">
              <span className="g-shot-invite-icon"><CameraIcon /></span>
              <b>曝光下一帧</b>
              <span>上传同题摄影作品挂入胶片卷轴</span>
            </div>
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function Gallery({ moments, ranks, mode, revealed, remaining, actions, onUpload, layout = "masonry" }: {
  moments: Moment[]; ranks: Map<string, number>; mode: ModeId; revealed: boolean; remaining: number; actions: ShotActions; onUpload?: () => void; layout?: WallLayout;
}) {
  if (layout === "table" && moments.length > 0) {
    return (
      <LightTable
        moments={moments} ranks={ranks} mode={mode} revealed={revealed}
        remaining={remaining} actions={actions} onUpload={onUpload}
      />
    );
  }

  if (layout === "strip" && moments.length > 0) {
    return (
      <FilmStripWall
        moments={moments} ranks={ranks} mode={mode} revealed={revealed}
        remaining={remaining} actions={actions} onUpload={onUpload}
      />
    );
  }

  const showNextPlate = Boolean(onUpload && !actions.selecting && moments.length >= 1 && moments.length <= 3);
  const totalSlots = moments.length + (showNextPlate ? 1 : 0);
  const density = totalSlots === 1 ? "single" : totalSlots === 2 ? "pair" : "many";
  const nextPlateNo = String(moments.length + 1).padStart(2, "0");

  return (
    <div className="g-masonry" data-density={density}>
      {moments.map((moment, index) => (
        <ShotCard
          key={moment.id} moment={moment} index={index} mode={mode} revealed={revealed} remaining={remaining}
          rank={ranks.get(moment.id) ?? null} actions={actions}
        />
      ))}
      {showNextPlate ? (
        <article
          className="g-shot g-shot-plate g-shot-invite"
          onClick={onUpload}
          onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onUpload?.(); } }}
          tabIndex={0}
          role="button"
          aria-label="上传下一张同题照片"
        >
          <div className="g-shot-invite-canvas">
            <span className="g-mono-label g-en-only">PLATE {nextPlateNo} · OPEN CALL</span>
            <span className="g-shot-invite-icon"><CameraIcon /></span>
            <b>上传你的照片</b>
            <p>
              {mode === "gentle"
                ? "从相册挑一张照片共享上墙"
                : "上传照片参与实时投票冲榜"}
            </p>
            <span className="g-btn g-btn-sm g-btn-primary">
              <CameraIcon />上传照片
            </span>
          </div>
        </article>
      ) : null}
      {moments.length === 0 ? (
        <p style={{ color: "var(--site-muted)", fontSize: 13.5, lineHeight: 1.8 }}>
          这个分栏还没有照片。第一张上传的照片会自动成为当前相册封面。
        </p>
      ) : null}
    </div>
  );
}

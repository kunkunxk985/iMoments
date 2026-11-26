import { useState } from "react";
import { ArrowUpRightIcon, CameraIcon, CheckIcon, CrownIcon, EyeOffIcon, HeartIcon, MapPinIcon, MessageCircleIcon, TicketIcon } from "lucide-react";
import type { Moment } from "@/src/api";
import { MODES, type ModeId } from "@/src/config/theme";
import { Avatar, Medal } from "@/src/components/bits";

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
  const ratio = moment.width > 0 && moment.height > 0 ? `${moment.width} / ${moment.height}` : "3 / 2";
  const canVote = mode !== "gentle";
  const sealed = mode === "blind" && !revealed;
  const busy = actions.pending.has(moment.id);
  const isSelected = Boolean(actions.selecting && actions.selectedIds?.has(moment.id));
  const pulse = (kind: "like" | "vote") => { setBump(kind); window.setTimeout(() => setBump(null), 460); };
  const plateNo = String(index + 1).padStart(2, "0");
  const voteLabel = sealed
    ? (moment.voted ? "已投" : "投票")
    : (moment.voted ? `已投 ${moment.votes ?? 0}` : `${moment.votes ?? 0} 票`);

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
        <span className="g-shot-cursor" aria-hidden="true">观展 <ArrowUpRightIcon /></span>
        {moment.story ? <div className="g-shot-overlay"><p className="g-shot-story">{moment.story}</p></div> : null}
      </div>

      <div className="g-shot-body">
        <div className="g-shot-placard">
          <span className="g-plate-no">
            <span className="g-en-only">PLATE {plateNo}</span>
            <span className="g-cn-mobile">#{plateNo}</span>
          </span>
          <span className="g-shot-cat">{moment.tag}</span>
          {moment.place ? (
            <span className="g-shot-place"><MapPinIcon /><span>{moment.place}</span></span>
          ) : null}
        </div>

        {moment.story ? (
          <p className="g-shot-story-inline">{moment.story}</p>
        ) : null}

        {moment.ai_caption ? (
          <p className="g-shot-ai-caption" title="AI 画面注脚">
            “{moment.ai_caption}”
          </p>
        ) : null}

        <div className="g-shot-foot">
          <div className="g-shot-author">
            <Avatar name={moment.author_name} src={moment.author_avatar} size={20} />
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
                  {sealed ? <span className="g-sealed-count g-en-only"><EyeOffIcon />封存</span> : null}
                </>
              ) : null}
              <button
                type="button"
                className="g-act g-act-comment g-en-only"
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

export function Gallery({ moments, ranks, mode, revealed, remaining, actions, onUpload }: {
  moments: Moment[]; ranks: Map<string, number>; mode: ModeId; revealed: boolean; remaining: number; actions: ShotActions; onUpload?: () => void;
}) {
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
          aria-label="投递下一幅同题瞬间"
        >
          <div className="g-shot-invite-canvas">
            <span className="g-mono-label">
              <span className="g-en-only">PLATE {nextPlateNo} · OPEN CALL</span>
              <span className="g-cn-mobile">#{nextPlateNo} · 虚位待展</span>
            </span>
            <span className="g-shot-invite-icon"><CameraIcon /></span>
            <b>上传你的同题照片</b>
            <p>
              {mode === "gentle"
                ? "从相册挑一张照片挂上展示墙，一起填满这间实时相册。"
                : "从手机相册挑一张照片上墙冲榜，每人握有 5 张选票。"}
            </p>
            <span className="g-btn g-btn-sm g-btn-primary">
              <CameraIcon />上传照片
            </span>
          </div>
        </article>
      ) : null}
      {moments.length === 0 ? (
        <p style={{ color: "var(--site-muted)", fontSize: 13.5, lineHeight: 1.8 }}>
          这个子分栏还没有作品。{MODES[mode].name}模式下，第一张上传的瞬间会成为房间封面。
        </p>
      ) : null}
    </div>
  );
}

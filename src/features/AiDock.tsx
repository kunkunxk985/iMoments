import { ClapperboardIcon, PuzzleIcon, ScrollTextIcon, ZapIcon, ChevronRightIcon } from "lucide-react";
import type { Challenge, Moment } from "@/src/api";
import { challengeEntries, formatClock, useCountdown } from "@/src/features/Challenge";

/**
 * One home for the four AI features. Each tile shows live status, so people can see at a glance
 * what is happening and what they can do next.
 */
export function AiDock({
  challenge, clockOffset, canHost, moments, signedIn, hasMine, mosaicGoal = 24, active,
  onChallenge, onMosaic, onFilm, onReport,
}: {
  challenge: Challenge | null; clockOffset: number; canHost: boolean; moments: Moment[];
  signedIn: boolean; hasMine: boolean; mosaicGoal?: number; active?: "mosaic" | null;
  onChallenge: () => void; onMosaic: () => void; onFilm: () => void; onReport: () => void;
}) {
  const left = useCountdown(challenge, clockOffset);
  const live = Boolean(challenge?.active && left > 0);
  const entries = challengeEntries(challenge, moments);
  const best = entries.find(m => typeof m.challenge?.score === "number");
  const pieces = Math.min(mosaicGoal, moments.length);

  const challengeStatus = live
    ? <><i className="g-dock-live" />进行中 {formatClock(left)} · {entries.length} 件参赛</>
    : challenge
      ? (best ? <>本轮结束 · 最高 {best.challenge?.score} 分</> : <>本轮已结束</>)
      : canHost ? <>出一道题，全场限时开拍</> : <>主持人开题后在这里参赛</>;

  return (
    <nav className="g-dock" aria-label="AI 互动工具">
      <button type="button" className="g-dock-tile" data-tone="challenge" data-live={live || undefined} onClick={onChallenge}>
        <span className="g-dock-icon"><ZapIcon /></span>
        <span className="g-dock-text">
          <b>AI 现场挑战</b>
          <small>{challengeStatus}</small>
        </span>
        <ChevronRightIcon className="g-dock-go" aria-hidden="true" />
      </button>

      <button type="button" className="g-dock-tile" data-tone="mosaic" aria-pressed={active === "mosaic"} onClick={onMosaic}>
        <span className="g-dock-icon"><PuzzleIcon /></span>
        <span className="g-dock-text">
          <b>共创拼图</b>
          <small>{pieces >= mosaicGoal ? "已拼满，去看看" : `已拼 ${pieces} / ${mosaicGoal} 张`}</small>
          <span className="g-dock-bar" aria-hidden="true"><i style={{ width: `${(pieces / mosaicGoal) * 100}%` }} /></span>
        </span>
        <ChevronRightIcon className="g-dock-go" aria-hidden="true" />
      </button>

      <button type="button" className="g-dock-tile" data-tone="film" disabled={moments.length < 2} onClick={onFilm}>
        <span className="g-dock-icon"><ClapperboardIcon /></span>
        <span className="g-dock-text">
          <b>AI 一键成片</b>
          <small>{moments.length < 2 ? "至少 2 张照片后可用" : `${moments.length} 张照片剪成短片`}</small>
        </span>
        <ChevronRightIcon className="g-dock-go" aria-hidden="true" />
      </button>

      <button type="button" className="g-dock-tile" data-tone="report" onClick={onReport}>
        <span className="g-dock-icon"><ScrollTextIcon /></span>
        <span className="g-dock-text">
          <b>我的拾光报告</b>
          <small>{!signedIn ? "登录后查看你的摄影人格" : hasMine ? "AI 总结你的摄影人格" : "上传一张照片后解锁"}</small>
        </span>
        <ChevronRightIcon className="g-dock-go" aria-hidden="true" />
      </button>
    </nav>
  );
}

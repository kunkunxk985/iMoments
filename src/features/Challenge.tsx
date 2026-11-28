import { useEffect, useMemo, useRef, useState } from "react";
import { celebrate } from "@/src/lib/celebrate";
import { CameraIcon, FlagIcon, SparklesIcon, TimerIcon, TrophyIcon, ZapIcon } from "lucide-react";
import type { Challenge, Moment } from "@/src/api";
import { Avatar, Spinner } from "@/src/components/bits";

export const CHALLENGE_MINUTES = [3, 5, 10] as const;

/** Milliseconds left in the round, ticking 4x a second and corrected by the server clock offset. */
export function useCountdown(challenge: Challenge | null, clockOffset: number) {
  const [now, setNow] = useState(() => Date.now() + clockOffset);
  const active = Boolean(challenge?.active);
  useEffect(() => {
    setNow(Date.now() + clockOffset);
    if (!active) return;
    const timer = window.setInterval(() => setNow(Date.now() + clockOffset), 250);
    return () => window.clearInterval(timer);
  }, [active, clockOffset]);
  if (!challenge) return 0;
  return Math.max(0, Date.parse(challenge.ends_at) - now);
}

export function formatClock(ms: number) {
  const s = Math.ceil(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/** Challenge entries, best score first; unscored entries last (newest first among them). */
export function challengeEntries(challenge: Challenge | null, moments: Moment[]) {
  if (!challenge) return [];
  return moments
    .filter(m => m.challenge?.id === challenge.id)
    .sort((a, b) => {
      const sa = a.challenge?.score ?? -1, sb = b.challenge?.score ?? -1;
      return sb - sa || (a.created_at < b.created_at ? 1 : -1);
    });
}

const engineLabel = (engine: string) => engine === "cloud-llm" ? "AI 出题" : engine === "host" ? "主持人出题" : "题库出题";
const scoreLabel = (engine: string) => engine === "cloud-vision" ? "AI 看图打分" : engine === "rules" ? "规则估分" : "";

/** Counts up from 0 the first time a score appears, so new results land with a little drama. */
function CountUp({ value }: { value: number }) {
  const [shown, setShown] = useState(value);
  const seen = useRef<number | null>(null);
  useEffect(() => {
    if (seen.current === value) return;
    const from = seen.current ?? 0;
    seen.current = value;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) { setShown(value); return; }
    const start = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / 900);
      setShown(Math.round(from + (value - from) * (1 - Math.pow(1 - p, 3))));
      if (p < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return <>{shown}</>;
}

function ScoreBadge({ moment }: { moment: Moment }) {
  const score = moment.challenge?.score;
  return score === null || score === undefined
    ? <span className="g-ch-score" data-pending="true"><Spinner size={11} />评分中</span>
    : <span className="g-ch-score" title={scoreLabel(moment.challenge?.engine ?? "")}><CountUp value={score} /><small>分</small></span>;
}

/** Room-page panel: hosts start/end rounds, everyone sees the brief, countdown and live scores. */
export function ChallengePanel({ challenge, moments, canHost, clockOffset, busy, onStart, onEnd, onJoin, onOpen }: {
  challenge: Challenge | null; moments: Moment[]; canHost: boolean; clockOffset: number; busy: boolean;
  onStart: (minutes: number) => void; onEnd: () => void; onJoin: () => void; onOpen: (id: string) => void;
}) {
  const left = useCountdown(challenge, clockOffset);
  const entries = useMemo(() => challengeEntries(challenge, moments), [challenge, moments]);
  const [minutes, setMinutes] = useState<number>(5);
  const running = Boolean(challenge?.active && left > 0);

  if (!challenge) {
    if (!canHost) return null;
    return (
      <div className="g-ch g-ch-idle">
        <span className="g-ch-icon"><ZapIcon /></span>
        <div className="g-ch-idle-text">
          <b>AI 现场命题挑战</b>
          <span>AI 出一道拍摄题，大家限时去拍，AI 裁判看图打分，排名实时上大屏。</span>
        </div>
        <div className="g-ch-start">
          <div className="g-ch-minutes" role="group" aria-label="挑战时长">
            {CHALLENGE_MINUTES.map(value => (
              <button key={value} type="button" aria-pressed={minutes === value} onClick={() => setMinutes(value)}>{value} 分钟</button>
            ))}
          </div>
          <button type="button" className="g-btn g-btn-primary" disabled={busy} onClick={() => onStart(minutes)}>
            {busy ? <Spinner /> : <SparklesIcon />}{busy ? "AI 出题中…" : "开一轮挑战"}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="g-ch" data-state={running ? "live" : "ended"}>
      <div className="g-ch-head">
        <span className="g-ch-live">{running ? <><i />挑战进行中</> : <><FlagIcon />本轮已结束</>}</span>
        <span className="g-ch-engine">{engineLabel(challenge.engine)}</span>
        {running ? <span className="g-ch-clock"><TimerIcon />{formatClock(left)}</span> : null}
      </div>
      <h3 className="g-ch-prompt">{challenge.prompt}</h3>
      {challenge.hint ? <p className="g-ch-hint">{challenge.hint}</p> : null}
      {challenge.criteria.length ? (
        <div className="g-ch-criteria">{challenge.criteria.map(item => <span key={item}>{item}</span>)}</div>
      ) : null}
      <div className="g-ch-actions">
        {running ? (
          <button type="button" className="g-btn g-btn-primary" onClick={onJoin}><CameraIcon />拍一张参赛</button>
        ) : null}
        <span className="g-ch-count">{entries.length} 件参赛作品</span>
        <span className="g-spacer" />
        {canHost ? (running
          ? <button type="button" className="g-btn g-btn-sm g-btn-ghost" disabled={busy} onClick={onEnd}><FlagIcon />提前结束</button>
          : (
            <span className="g-ch-again">
              <div className="g-ch-minutes" role="group" aria-label="挑战时长">
                {CHALLENGE_MINUTES.map(value => (
                  <button key={value} type="button" aria-pressed={minutes === value} onClick={() => setMinutes(value)}>{value} 分</button>
                ))}
              </div>
              <button type="button" className="g-btn g-btn-sm g-btn-quiet" disabled={busy} onClick={() => onStart(minutes)}>
                {busy ? <Spinner size={12} /> : <SparklesIcon />}再来一轮
              </button>
            </span>
          )) : null}
      </div>
      {entries.length ? (
        <ol className="g-ch-list">
          {entries.slice(0, running ? 5 : 3).map((m, index) => (
            <li key={m.id}>
              <button type="button" onClick={() => onOpen(m.id)}>
                <span className="g-ch-rank" data-medal={m.challenge?.score !== null ? index + 1 : undefined}>{index + 1}</span>
                {m.thumb_url ? <img src={m.thumb_url} alt="" loading="lazy" /> : null}
                <span className="g-ch-entry">
                  <b>{m.author_name}</b>
                  <span>{m.challenge?.comment || "AI 裁判正在看这张…"}</span>
                </span>
                <ScoreBadge moment={m} />
              </button>
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}

/** Big-screen version for the 16:9 stage. */
export function ChallengeStage({ challenge, moments, clockOffset }: { challenge: Challenge; moments: Moment[]; clockOffset: number }) {
  const left = useCountdown(challenge, clockOffset);
  const entries = useMemo(() => challengeEntries(challenge, moments), [challenge, moments]);
  const running = challenge.active && left > 0;
  const duration = Math.max(1, Date.parse(challenge.ends_at) - Date.parse(challenge.starts_at));
  const progress = running ? left / duration : 0;
  const newest = useMemo(() => [...entries].sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[0], [entries]);

  // Confetti when a newly scored entry takes first place, and once more when the round ends.
  const leader = entries[0]?.challenge?.score !== null && entries[0]?.challenge?.score !== undefined ? entries[0].id : null;
  const lastLeader = useRef<string | null>(leader);
  const wasRunning = useRef(running);
  useEffect(() => {
    if (leader && leader !== lastLeader.current) celebrate({ y: window.innerHeight * 0.3 });
    lastLeader.current = leader;
  }, [leader]);
  useEffect(() => {
    if (wasRunning.current && !running && entries.length) celebrate({ pieces: 140 });
    wasRunning.current = running;
  }, [running, entries.length]);

  return (
    <div className="g-chs">
      <div className="g-chs-brief">
        <span className="g-ch-live">{running ? <><i />AI 现场命题挑战</> : <><TrophyIcon />挑战结果</>}</span>
        <h2>{challenge.prompt}</h2>
        {challenge.hint ? <p>{challenge.hint}</p> : null}
        <div className="g-chs-clock" style={{ ["--p" as string]: progress }}>
          <svg viewBox="0 0 120 120" aria-hidden="true">
            <defs>
              <linearGradient id="g-brand-ring" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#ffb547" /><stop offset="55%" stopColor="#ff6a6a" /><stop offset="100%" stopColor="#ff4f8b" />
              </linearGradient>
            </defs>
            <circle cx="60" cy="60" r="52" className="g-chs-ring-bg" />
            <circle cx="60" cy="60" r="52" className="g-chs-ring" pathLength={1} />
          </svg>
          <b>{running ? formatClock(left) : "结束"}</b>
        </div>
        <span className="g-chs-count">{entries.length} 件参赛作品 · 扫码进房间，点「拍一张参赛」</span>
      </div>
      <div className="g-chs-board">
        {entries.length === 0 ? (
          <div className="g-chs-empty"><CameraIcon /><b>等待第一张参赛作品</b><span>上传后 AI 裁判会立刻看图打分</span></div>
        ) : entries.slice(0, 6).map((m, index) => (
          <div key={m.id} className="g-chs-row" data-new={m.id === newest?.id && running}>
            <span className="g-ch-rank" data-medal={m.challenge?.score !== null ? index + 1 : undefined}>{index + 1}</span>
            {m.thumb_url ? <img src={m.thumb_url} alt="" /> : null}
            <span className="g-ch-entry">
              <span className="g-chs-author"><Avatar name={m.author_name} src={m.author_avatar} size={22} /><b>{m.author_name}</b></span>
              <span>{m.challenge?.comment || "AI 裁判正在看这张…"}</span>
            </span>
            <ScoreBadge moment={m} />
          </div>
        ))}
      </div>
    </div>
  );
}

import { CrownIcon, EyeOffIcon, GiftIcon, HeartIcon, MessageCircleIcon, RefreshCwIcon, SparklesIcon, TicketIcon, WandSparklesIcon } from "lucide-react";
import type { Moment } from "@/src/api";
import { medalName, type ModeId } from "@/src/config/theme";
import { Avatar, Spinner } from "@/src/components/bits";

export function CuratorAwardBox({
  note, generating, onGenerate, mode, count = 0,
}: {
  note: string;
  generating: boolean;
  onGenerate: () => void;
  mode: ModeId;
  count?: number;
}) {
  if (!note && count < 2) {
    return (
      <div className="g-curator-inline">
        <span className="g-curator-inline-text">
          <SparklesIcon width={14} height={14} />
          {mode === "gentle" ? "AI 展览手记：再多汇集几张照片，或随时生成共创引言" : "AI 颁奖词：积累作品与选票后可一键生成本场 TOP 3 颁奖词"}
        </span>
        <button type="button" className="g-btn g-btn-sm g-btn-quiet" disabled={generating} onClick={onGenerate}>
          {generating ? <Spinner size={12} /> : <WandSparklesIcon />}
          {generating ? "撰写中…" : "生成引言"}
        </button>
      </div>
    );
  }
  return (
    <div className="g-curator-box">
      <div className="g-curator-head">
        <span className="g-curator-icon"><SparklesIcon /></span>
        <div>
          <b>{mode === "gentle" ? "共创展览手记" : "本场高光与 TOP 3 颁奖词"}</b>
          <span>由 AI 结合实时作品、地点坐标与短评氛围撰写</span>
        </div>
        <button type="button" className="g-btn g-btn-sm g-btn-quiet" disabled={generating} onClick={onGenerate}>
          {generating ? <Spinner size={13} /> : <WandSparklesIcon />}
          {generating ? "撰写中…" : note ? "重新撰写" : "生成手记"}
        </button>
      </div>
      {note ? <p className="g-curator-text">{note}</p> : null}
    </div>
  );
}

export function Leaderboard({
  moments, mode, revealed, roomTitle, curatorNote, generatingAward, onGenerateAward, onRefresh, onOpen,
}: {
  moments: Moment[]; mode: ModeId; revealed: boolean; roomTitle?: string;
  curatorNote: string; generatingAward: boolean; onGenerateAward: () => void;
  onRefresh?: () => void;
  onOpen: (id: string) => void;
}) {
  const sealed = mode === "blind" && !revealed;
  const ranked = moments.filter(moment => moment.votes !== null).sort((a, b) => (b.votes ?? 0) - (a.votes ?? 0) || b.likes - a.likes);
  const total = ranked.reduce((sum, moment) => sum + (moment.votes ?? 0), 0);
  const max = Math.max(1, ...ranked.map(moment => moment.votes ?? 0));

  if (sealed) {
    return (
      <div className="g-rank">
        <CuratorAwardBox note={curatorNote} generating={generatingAward} onGenerate={onGenerateAward} mode={mode} />
        <div className="g-empty">
          <span className="g-empty-mark"><EyeOffIcon /></span>
          <h3>票数封存中，等待揭晓放榜</h3>
          <p>盲盒模式在征集期内隐藏具体票数，避免跟风投票。截止或晚宴放榜时点击揭晓，立即公开金银铜与完整榜单。</p>
        </div>
      </div>
    );
  }
  if (!ranked.length) {
    return (
      <div className="g-empty">
        <span className="g-empty-mark"><GiftIcon /></span>
        <h3>还没有照片参与冲榜</h3>
        <p>上传第一张照片，或为心仪瞬间投出一票，实时排行榜会立刻生成。</p>
      </div>
    );
  }

  const podium = ranked.slice(0, 3);
  const desktopRest = ranked.slice(3);

  return (
    <div className="g-rank">
      {/* Mobile Clean Leaderboard Header Card (Matches Mockup #5) */}
      <div className="g-mrank-head">
        <div>
          <h3>实时排行榜</h3>
          <span>{roomTitle ? `${roomTitle} · ` : ""}共 {ranked.length} 张作品 · 累计 {total} 票</span>
        </div>
        {onRefresh ? (
          <button type="button" className="g-mrank-refresh" onClick={onRefresh}>
            <RefreshCwIcon />实时更新
          </button>
        ) : null}
      </div>

      {/* Top-3 Hero Trio Preview (#1 Big Image + #2 & #3 Small Pair on Mobile; 3-Col Podium on Desktop) */}
      <div className="g-strip-head g-en-only" style={{ marginBottom: 0 }}>
        <TicketIcon width={16} height={16} />
        <h2>实时霸榜排行</h2>
        <span>{ranked.length} 幅作品 · 累计 {total} 票 · 每人 5 张选票</span>
      </div>

      <div className="g-podium" data-count={podium.length} data-layout={podium.length >= 3 ? "hero-trio" : undefined}>
        {podium.map((moment, index) => (
          <button key={moment.id} type="button" className="g-podium-item" data-medal={index + 1} onClick={() => onOpen(moment.id)} style={{ animationDelay: `${index * 90}ms` }}>
            <div className="g-podium-media">
              {moment.thumb_url ? <img src={moment.thumb_url} alt={moment.story || moment.author_name} loading="lazy" decoding="async" /> : null}
              <span className="g-medal" data-medal={index + 1}><CrownIcon /></span>
              <span className="g-podium-votes"><b>{moment.votes}</b><span>票 · {medalName(index + 1)}</span></span>
            </div>
            <div className="g-podium-body">
              <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <Avatar name={moment.author_name} src={moment.author_avatar} small />
                <b>{moment.author_name}</b>
              </span>
              {moment.story ? <p className="g-en-only">{moment.story}</p> : null}
              {moment.ai_caption ? <p className="g-podium-caption g-en-only">{moment.ai_caption}</p> : null}
              <span className="g-en-only" style={{ display: "flex", gap: 12, fontSize: 11.6, color: "var(--site-muted)" }}>
                <span style={{ display: "inline-flex", gap: 4, alignItems: "center" }}><HeartIcon width={12} height={12} />{moment.likes}</span>
                <span style={{ display: "inline-flex", gap: 4, alignItems: "center" }}><MessageCircleIcon width={12} height={12} />{moment.comment_count}</span>
                <span className="g-tag" style={{ marginLeft: "auto" }}>{moment.tag}</span>
              </span>
            </div>
          </button>
        ))}
      </div>

      {/* Mobile Full Medal-Ribbon Ranking Cards (#1 Gold Bordered, #2 Silver, #3 Bronze, #4+ Clean Rows — Matches Mockup #5) */}
      <div className="g-mrank-cards">
        {ranked.map((moment, idx) => {
          const rankNo = idx + 1;
          const pct = Math.max(8, Math.round(((moment.votes ?? 0) / max) * 100));
          return (
            <button key={moment.id} type="button" className="g-mrank-row" data-medal={rankNo <= 3 ? rankNo : undefined} onClick={() => onOpen(moment.id)}>
              <span className="g-mrank-badge" data-medal={rankNo <= 3 ? rankNo : undefined}>
                {rankNo}
              </span>
              <span className="g-mrank-thumb">
                {moment.thumb_url ? <img src={moment.thumb_url} alt="" loading="lazy" decoding="async" /> : null}
              </span>
              <span className="g-mrank-info">
                <b>{moment.author_name}</b>
                <em>{moment.tag}{moment.place ? ` · ${moment.place}` : ""}</em>
                {rankNo === 1 ? (
                  <span className="g-mrank-bar"><i style={{ width: `${pct}%` }} /></span>
                ) : null}
              </span>
              <span className="g-mrank-score">
                <b>{moment.votes ?? 0}</b>
                <small>票</small>
              </span>
            </button>
          );
        })}
      </div>

      {/* Desktop #4+ Rows & Curator Box */}
      {desktopRest.length ? (
        <div className="g-rank-list g-en-only">
          {desktopRest.map((moment, index) => (
            <button key={moment.id} type="button" className="g-rank-row" onClick={() => onOpen(moment.id)}>
              <span className="g-rank-no">{index + 4}</span>
              <span className="g-rank-thumb">{moment.thumb_url ? <img src={moment.thumb_url} alt="" loading="lazy" decoding="async" /> : null}</span>
              <span className="g-rank-main">
                <b>{moment.author_name} · {moment.tag}</b>
                <span>{moment.ai_caption || moment.place || moment.story}</span>
                <span className="g-rank-bar"><i style={{ width: `${Math.round(((moment.votes ?? 0) / max) * 100)}%` }} /></span>
              </span>
              <span className="g-rank-votes"><b>{moment.votes}</b><span>票</span></span>
            </button>
          ))}
        </div>
      ) : null}

      <CuratorAwardBox note={curatorNote} generating={generatingAward} onGenerate={onGenerateAward} mode={mode} count={moments.length} />
    </div>
  );
}

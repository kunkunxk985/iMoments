import { useState } from "react";
import { ArrowUpRightIcon, LockIcon } from "lucide-react";
import type { Room } from "@/src/api";
import { timeAgo } from "@/src/api";
import { MODES, themeClass } from "@/src/config/theme";
import { Avatar } from "@/src/components/bits";
import { navigate } from "@/src/lib/router";

export function RoomCard({ room, index = 0, catalogNo }: { room: Room; index?: number; catalogNo?: number }) {
  const [loaded, setLoaded] = useState(false);
  const open = () => navigate(`/r/${room.slug}`);
  const tags = room.tags.slice(0, 3);
  const numLabel = String(catalogNo ?? index + 1).padStart(2, "0");

  return (
    <article
      className={`g-card g-card-monograph ${themeClass(room.theme)}${room.visibility === "private" ? " g-card-private" : ""}`}
      style={{ animationDelay: `${Math.min(index, 8) * 55}ms` }}
      onClick={open}
      onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); open(); } }}
      tabIndex={0}
      role="link"
      aria-label={`进入房间：${room.title}`}
    >
      <div className="g-card-plate-meta">
        <span className="g-plate-no">
          <span className="g-en-only">NO. {numLabel}</span>
          <span className="g-cn-mobile">#{numLabel}</span>
        </span>
        <span className="g-plate-mode">
          <i className="g-theme-dot" aria-hidden="true" />
          {MODES[room.mode].short} · {String(room.moment_count).padStart(2, "0")} 幅
        </span>
        <span className="g-card-time">{timeAgo(room.created_at)}</span>
      </div>

      <div className="g-card-cover" data-loaded={loaded || !room.cover_url}>
        {room.cover_url ? (
          <img
            src={room.cover_url}
            alt={`${room.title} 封面`}
            loading={index < 6 ? "eager" : "lazy"}
            decoding="async"
            onLoad={() => setLoaded(true)}
          />
        ) : (
          <span className="g-card-empty"><span>{room.title.slice(0, 1)}</span></span>
        )}
        {room.visibility === "private" ? (
          <div className="g-card-top">
            <span className="g-badge g-badge-dark"><LockIcon />私密口令</span>
          </div>
        ) : null}
        <span className="g-card-cursor" aria-hidden="true">
          进入相册 <ArrowUpRightIcon />
        </span>
      </div>

      <div className="g-card-body">
        <div className="g-card-title-row">
          <h3 className="g-card-title">{room.title}</h3>
          <ArrowUpRightIcon className="g-card-arrow" aria-hidden="true" />
        </div>
        <p className="g-card-tagline">{room.tagline}</p>
        <div className="g-card-foot">
          <span className="g-card-creator">
            <Avatar name={room.creator_name} src={room.creator_avatar} size={18} />
            <b>{room.creator_name}</b>
          </span>
          <div className="g-card-tags">
            {tags.slice(0, 2).map(tag => <span key={tag} className="g-tag">{tag}</span>)}
          </div>
        </div>
      </div>
    </article>
  );
}

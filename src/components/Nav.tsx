import { useEffect, useState } from "react";
import { ApertureIcon, KeyRoundIcon, Maximize2Icon, Minimize2Icon, MoonIcon, PlusIcon, SunIcon, UserIcon } from "lucide-react";
import { toast } from "sonner";
import type { Account } from "@/src/api";
import type { Appearance } from "@/src/lib/visitor";
import { navigate, setParams, type Route } from "@/src/lib/router";
import { Avatar, clockText, useNow } from "@/src/components/bits";

export function Nav({
  route,
  account,
  appearance,
  onToggleAppearance,
  immersive,
  onToggleImmersive,
}: {
  route: Route;
  account: Account | null;
  appearance: Appearance;
  onToggleAppearance: () => void;
  immersive: boolean;
  onToggleImmersive: () => void;
}) {
  const [scrolled, setScrolled] = useState(false);
  const now = useNow(30_000);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <header className="g-nav" data-scrolled={scrolled} data-route={route.name}>
      <div className="g-wrap g-nav-in">
        <a className="g-brand" href="#/" onClick={event => { event.preventDefault(); navigate("/"); }} aria-label="iMoments 拾光画廊 · 回到探索广场">
          <span className="g-brand-mark"><ApertureIcon width={16} height={16} strokeWidth={1.9} /></span>
          <span className="g-brand-text">
            <span className="g-brand-en" translate="no">iMoments</span>
            <span className="g-brand-sep" aria-hidden="true">/</span>
            <span className="g-brand-cn">拾光画廊</span>
          </span>
        </a>

        <span className="g-nav-issue" aria-hidden="true">
          ARCHIVE EDITION · {clockText(now)}
        </span>

        <div className="g-nav-actions">
          <button
            type="button"
            className="g-btn g-btn-ghost g-theme-switch"
            onClick={onToggleImmersive}
            title={immersive ? "退出沉浸全屏浏览" : "进入沉浸全屏浏览"}
            aria-label={immersive ? "退出沉浸全屏浏览" : "进入沉浸全屏浏览"}
          >
            {immersive ? <Minimize2Icon /> : <Maximize2Icon />}
            <span className="g-btn-text">{immersive ? "退出全屏" : "全屏"}</span>
          </button>

          <button
            type="button"
            className="g-btn g-btn-ghost g-theme-switch"
            onClick={onToggleAppearance}
            title={appearance === "dark" ? "切换到棉纸白展厅模式" : "切换到暗房黑观展模式"}
            aria-label={appearance === "dark" ? "切换到棉纸白模式" : "切换到暗房黑模式"}
          >
            {appearance === "dark" ? <SunIcon /> : <MoonIcon />}
            <span className="g-btn-text">{appearance === "dark" ? "棉纸" : "暗房"}</span>
          </button>

          <button
            type="button"
            className={`g-btn g-btn-ghost${account ? " g-nav-user" : ""}`}
            onClick={() => setParams({ account: "1" })}
            title={account ? `我的拾光身份：${account.display_name} (@${account.handle})` : "注册或登录拾光账号"}
          >
            {account ? (
              <>
                <Avatar name={account.display_name} src={account.avatar_url} size={22} />
                <span className="g-btn-text">{account.display_name}</span>
              </>
            ) : (
              <>
                <UserIcon />
                <span className="g-btn-text">登录</span>
              </>
            )}
          </button>
          <button type="button" className="g-btn g-btn-quiet" onClick={() => setParams({ gate: "1" })} title="输入 4 位房间号进入私密房">
            <KeyRoundIcon /><span className="g-btn-text">口令进房</span>
          </button>
          <button
            type="button"
            className="g-btn g-btn-primary"
            onClick={() => {
              if (!account) {
                toast("请先注册或登录拾光账号后再创办活动");
                setParams({ account: "1" });
                return;
              }
              setParams({ create: "1" });
            }}
          >
            <PlusIcon /><span className="g-btn-text">创办活动</span>
          </button>
        </div>
      </div>
    </header>
  );
}

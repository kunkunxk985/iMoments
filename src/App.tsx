import { Suspense, lazy, useCallback, useEffect, useState } from "react";
import { Minimize2Icon } from "lucide-react";
import { toast } from "sonner";
import { Toaster } from "@/src/components/Toaster";
import { api, type Account } from "@/src/api";
import { useRoute, setParams } from "@/src/lib/router";
import { useImmersiveFullscreen } from "@/src/lib/immersive";
import { cachedAccount, clearAccountToken, setCachedAccount, setStoredAppearance, storedAppearance, type Appearance } from "@/src/lib/visitor";
import { themeClass, plazaThemeFor, type ThemeId } from "@/src/config/theme";
import { Nav } from "@/src/components/Nav";
import { Plaza } from "@/src/pages/Plaza";
import { Room } from "@/src/pages/Room";

// Dialogs are only needed after a click, so they load as separate chunks on demand.
const CreateRoom = lazy(() => import("@/src/dialogs/CreateRoom").then(m => ({ default: m.CreateRoom })));
const CodeGate = lazy(() => import("@/src/dialogs/CodeGate").then(m => ({ default: m.CodeGate })));
const AccountDialog = lazy(() => import("@/src/dialogs/AccountDialog").then(m => ({ default: m.AccountDialog })));
const DemoKit = lazy(() => import("@/src/dialogs/DemoKit").then(m => ({ default: m.DemoKit })));

export default function App() {
  const route = useRoute();
  const [theme, setTheme] = useState<ThemeId>("amber");
  const [plazaTheme, setPlazaTheme] = useState<ThemeId>(() => plazaThemeFor(new Date().getHours()));
  const [version, setVersion] = useState(0);
  const [account, setAccount] = useState<Account | null>(() => cachedAccount());
  const [accountStats, setAccountStats] = useState<{ rooms: number; moments: number }>({ rooms: 0, moments: 0 });
  const [appearance, setAppearance] = useState<Appearance>(() => {
    const saved = storedAppearance();
    if (saved) return saved;
    return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  });
  const immersive = useImmersiveFullscreen();
  const onTheme = useCallback((next: ThemeId) => setTheme(next), []);
  const bump = useCallback(() => setVersion(value => value + 1), []);

  useEffect(() => {
    document.documentElement.dataset.appearance = appearance;
  }, [appearance]);

  const toggleAppearance = useCallback(() => {
    setAppearance(curr => {
      const next: Appearance = curr === "dark" ? "light" : "dark";
      setStoredAppearance(next);
      return next;
    });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void api.me(controller.signal).then(res => {
      if (res.account) {
        setAccount(res.account);
        setCachedAccount(res.account);
      } else if (cachedAccount()) {
        clearAccountToken();
        setAccount(null);
      }
      setAccountStats(res.stats);
    }).catch(() => { /* keep cached state on transient offline */ });
    return () => controller.abort();
  }, [version]);

  useEffect(() => {
    if (route.name !== "plaza") return;
    const sync = () => setPlazaTheme(plazaThemeFor(new Date().getHours()));
    sync();
    const timer = window.setInterval(sync, 60_000);
    return () => window.clearInterval(timer);
  }, [route.name]);

  useEffect(() => {
    if (route.name === "plaza") document.title = "iMoments · 拾光画廊 — 主题瞬间共创与摄影展陈";
  }, [route.name]);

  useEffect(() => {
    if (route.params.get("create") === "1" && !account) {
      toast("请先注册或登录拾光账号后再创办活动");
      setParams({ create: null, account: "1" });
    }
  }, [route.params, account]);

  return (
    <div className={`g-shell ${themeClass(route.name === "room" ? theme : plazaTheme)}`}>
      <div className="g-bg" aria-hidden="true" />
      <Nav
        route={route}
        account={account}
        appearance={appearance}
        onToggleAppearance={toggleAppearance}
        immersive={immersive.active}
        onToggleImmersive={immersive.toggle}
      />
      <main className="g-main">
        {route.name === "room" && route.slug
          ? <Room slug={route.slug} route={route} version={version} account={account} onTheme={onTheme} />
          : <Plaza route={route} version={version} account={account} immersive={immersive.active} onToggleImmersive={immersive.toggle} />}
      </main>

      {immersive.active ? (
        <button
          type="button"
          className="g-immersive-exit"
          onClick={() => void immersive.exit()}
          title="退出沉浸全屏浏览（Esc）"
          aria-label="退出沉浸全屏浏览"
        >
          <Minimize2Icon />
          <span>退出沉浸</span>
        </button>
      ) : null}

      <Suspense fallback={null}>
        {route.params.get("create") === "1" && account ? <CreateRoom account={account} onClose={() => setParams({ create: null })} onCreated={bump} /> : null}
        {route.params.get("gate") === "1" ? <CodeGate onClose={() => setParams({ gate: null })} onUnlocked={bump} /> : null}
        {route.params.get("demo") === "1" ? <DemoKit account={account} onClose={() => { setParams({ demo: null }); bump(); }} /> : null}
        {route.params.get("account") === "1" ? (
          <AccountDialog
            account={account}
            stats={accountStats}
            onClose={() => setParams({ account: null })}
            onChanged={next => { setAccount(next); bump(); }}
          />
        ) : null}
      </Suspense>

      <Toaster position="top-center" offset={80} closeButton richColors />
    </div>
  );
}

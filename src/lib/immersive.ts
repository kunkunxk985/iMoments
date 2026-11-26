import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

type FullscreenDoc = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
};

type FullscreenEl = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

function nativeFullscreenElement(): Element | null {
  const doc = document as FullscreenDoc;
  return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
}

export function useImmersiveFullscreen() {
  const [active, setActive] = useState(false);
  const enteredNativeRef = useRef(false);

  const syncDom = useCallback((next: boolean) => {
    if (next) {
      document.documentElement.dataset.immersive = "true";
    } else {
      delete document.documentElement.dataset.immersive;
    }
    setActive(next);
  }, []);

  const enter = useCallback(async () => {
    syncDom(true);
    const el = document.documentElement as FullscreenEl;
    try {
      if (!nativeFullscreenElement()) {
        if (typeof el.requestFullscreen === "function") {
          await el.requestFullscreen();
          enteredNativeRef.current = true;
        } else if (typeof el.webkitRequestFullscreen === "function") {
          await el.webkitRequestFullscreen();
          enteredNativeRef.current = true;
        }
      }
    } catch {
      enteredNativeRef.current = false;
    }
    toast("已进入沉浸全屏浏览", { description: "点击右上角退出按钮或按 Esc 返回", duration: 2200 });
  }, [syncDom]);

  const exit = useCallback(async () => {
    enteredNativeRef.current = false;
    syncDom(false);
    const doc = document as FullscreenDoc;
    try {
      if (nativeFullscreenElement()) {
        if (typeof doc.exitFullscreen === "function") {
          await doc.exitFullscreen();
        } else if (typeof doc.webkitExitFullscreen === "function") {
          await doc.webkitExitFullscreen();
        }
      }
    } catch { /* ignore */ }
  }, [syncDom]);

  const toggle = useCallback(() => {
    if (active) void exit();
    else void enter();
  }, [active, enter, exit]);

  useEffect(() => {
    const onFsChange = () => {
      if (!nativeFullscreenElement() && enteredNativeRef.current) {
        enteredNativeRef.current = false;
        syncDom(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !active) return;
      // Don't hijack Escape when a modal dialog or stage screen is open
      if (document.querySelector('[role="dialog"]')) return;
      void exit();
    };
    document.addEventListener("fullscreenchange", onFsChange);
    document.addEventListener("webkitfullscreenchange", onFsChange as EventListener);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("fullscreenchange", onFsChange);
      document.removeEventListener("webkitfullscreenchange", onFsChange as EventListener);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [active, exit, syncDom]);

  useEffect(() => () => {
    delete document.documentElement.dataset.immersive;
  }, []);

  return { active, enter, exit, toggle };
}

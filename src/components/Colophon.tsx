import { ArrowUpRightIcon, FlameIcon, KeyRoundIcon, PlusIcon } from "lucide-react";
import { navigate, setParams } from "@/src/lib/router";

export function Colophon({
  note,
  onCreate,
}: {
  note: string;
  onCreate?: () => void;
}) {
  return (
    <footer className="g-colophon">
      <div className="g-colophon-grid">
        <div className="g-colophon-col">
          <span className="g-mono-label">
            <span className="g-en-only">01 / COLOPHON</span>
            <span className="g-cn-mobile">01 / 相册说明</span>
          </span>
          <p>{note}</p>
        </div>

        <div className="g-colophon-col">
          <span className="g-mono-label">
            <span className="g-en-only">02 / NAVIGATION</span>
            <span className="g-cn-mobile">02 / 快捷入口</span>
          </span>
          <div className="g-colophon-links">
            <button type="button" onClick={() => navigate("/")}>
              公开活动广场 <ArrowUpRightIcon />
            </button>
            <button type="button" onClick={() => setParams({ gate: "1" })}>
              <KeyRoundIcon /> 口令进私密房
            </button>
            {onCreate ? (
              <button type="button" onClick={onCreate}>
                <PlusIcon /> 创建实时相册
              </button>
            ) : null}
          </div>
        </div>

        <div className="g-colophon-col">
          <span className="g-mono-label">
            <span className="g-en-only">03 / EDITION</span>
            <span className="g-cn-mobile">03 / 原图与投屏</span>
          </span>
          <p>
            支持手机相册直传、最高 60 MB 原图留存与批量保存，晚宴或活动现场可开启 16:9 投影大屏轮播放榜。
          </p>
          {import.meta.env.DEV ? (
            <span className="g-local" style={{ marginTop: 8 }}>
              <FlameIcon /> 本地预览 · <a href="/__local/">测试控制台</a>
            </span>
          ) : null}
        </div>
      </div>

      <div className="g-colophon-wordmark" aria-hidden="true">
        <span translate="no">iMoments</span>
        <em>拾光画廊 · 实时共创相册</em>
      </div>
    </footer>
  );
}

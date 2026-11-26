import { ArrowUpRightIcon, FlameIcon, ImageIcon, KeyRoundIcon, PlusIcon } from "lucide-react";
import { navigate, setParams } from "@/src/lib/router";

export function Colophon({
  note,
  onCreate,
  showCredits = false,
}: {
  note: string;
  onCreate?: () => void;
  showCredits?: boolean;
}) {
  return (
    <footer className="g-colophon">
      <div className="g-colophon-grid">
        <div className="g-colophon-col">
          <span className="g-mono-label">01 / COLOPHON</span>
          <p>{note}</p>
        </div>

        <div className="g-colophon-col">
          <span className="g-mono-label">02 / NAVIGATION</span>
          <div className="g-colophon-links">
            <button type="button" onClick={() => navigate("/")}>
              公开探索广场 <ArrowUpRightIcon />
            </button>
            <button type="button" onClick={() => setParams({ gate: "1" })}>
              <KeyRoundIcon /> 口令进私密房
            </button>
            {onCreate ? (
              <button type="button" onClick={onCreate}>
                <PlusIcon /> 创办拾光活动
              </button>
            ) : null}
            {showCredits ? (
              <button type="button" onClick={() => setParams({ credits: "1" })}>
                <ImageIcon /> 示例图来源说明
              </button>
            ) : null}
          </div>
        </div>

        <div className="g-colophon-col">
          <span className="g-mono-label">03 / EDITION</span>
          <p>
            Collective Photography Monograph · 支持最高 60 MB 原片画质留存、16:9 现场流光展映与多模态视觉策展手记。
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
        <em>拾光画廊 · ARCHIVE</em>
      </div>
    </footer>
  );
}

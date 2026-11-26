import { useMemo } from "react";
import { CopyIcon, DownloadIcon, KeyRoundIcon, QrCodeIcon } from "lucide-react";
import { toast } from "sonner";
import type { Room } from "@/src/api";
import { MODES } from "@/src/config/theme";
import { DialogShell } from "@/src/dialogs/DialogShell";
import { copyText, shareLink } from "@/src/lib/copy";
import { drawQrToCanvas, encodeQrMatrix } from "@/src/lib/qr";

export function QrCodeSvg({ value, size = 188, dark = "#121211", light = "#ffffff" }: {
  value: string; size?: number; dark?: string; light?: string;
}) {
  const matrix = useMemo(() => encodeQrMatrix(value), [value]);
  const quiet = 3;
  const total = matrix.length + quiet * 2;

  return (
    <svg
      viewBox={`0 0 ${total} ${total}`}
      width={size}
      height={size}
      role="img"
      aria-label="房间扫码直达二维码"
      style={{ borderRadius: 12, background: light, display: "block", border: "1px solid rgba(18,18,17,0.08)" }}
    >
      <rect width={total} height={total} fill={light} />
      {matrix.map((row, r) =>
        row.map((on, c) =>
          on ? <rect key={`${r}-${c}`} x={c + quiet} y={r + quiet} width={1.03} height={1.03} fill={dark} /> : null
        )
      )}
    </svg>
  );
}

export function QrDialog({ room, onClose }: { room: Room; onClose: () => void }) {
  const link = shareLink(room.slug, room.code);

  const saveQrCard = () => {
    const canvas = document.createElement("canvas");
    const W = 840, H = 1080;
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.fillStyle = "#f8f7f4";
    ctx.fillRect(0, 0, W, H);

    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.roundRect(56, 56, W - 112, H - 112, 28);
    ctx.fill();
    ctx.strokeStyle = "rgba(18,18,17,0.1)";
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = "#6e6c67";
    ctx.font = "600 22px -apple-system, 'PingFang SC', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(`iMoments 拾光画廊 · ${MODES[room.mode].name}`, W / 2, 136);

    ctx.fillStyle = "#121211";
    ctx.font = "700 42px 'PingFang SC', 'Songti SC', serif";
    ctx.fillText(room.title.slice(0, 16), W / 2, 202);

    ctx.fillStyle = "#6e6c67";
    ctx.font = "400 23px -apple-system, 'PingFang SC', sans-serif";
    ctx.fillText(room.tagline.slice(0, 26), W / 2, 252);

    drawQrToCanvas(ctx, link, (W - 460) / 2, 304, 460, "#121211", "#f8f7f4");

    ctx.fillStyle = "#121211";
    ctx.font = "600 26px -apple-system, 'PingFang SC', sans-serif";
    ctx.fillText(
      room.visibility === "private" && room.code
        ? `微信扫一扫自动解锁 · 或输入口令 ${room.code}`
        : "微信扫一扫 · 查看全部照片与参与投票",
      W / 2,
      842
    );

    ctx.fillStyle = "#8d8b85";
    ctx.font = "400 20px -apple-system, 'PingFang SC', sans-serif";
    ctx.fillText(`策展人：${room.creator_name} · 长按或扫码即可进入当前活动`, W / 2, 890);

    const a = document.createElement("a");
    a.href = canvas.toDataURL("image/png");
    a.download = `iMoments-${room.slug}-进房二维码.png`;
    a.click();
    toast.success("进房二维码卡片已保存");
  };

  return (
    <DialogShell
      onClose={onClose}
      size="sm"
      theme={room.theme}
      icon={<QrCodeIcon />}
      title="活动进房二维码"
      description="朋友用手机或微信扫一扫即可直达当前照片墙与投票榜。"
      footer={<>
        <button
          type="button"
          className="g-btn g-btn-quiet"
          onClick={async () => toast[await copyText(link) ? "success" : "error"]("进房链接已复制")}
        >
          <CopyIcon />复制链接
        </button>
        <span className="g-spacer" />
        <button type="button" className="g-btn g-btn-primary" onClick={saveQrCard}>
          <DownloadIcon />保存二维码卡片
        </button>
      </>}
    >
      <div className="g-qr-sheet">
        <div className="g-qr-frame">
          <QrCodeSvg value={link} size={210} />
        </div>
        <h4>{room.title}</h4>
        <p>{MODES[room.mode].name} · 扫码直接查看照片墙与实时投票</p>
        {room.visibility === "private" && room.code ? (
          <button
            type="button"
            className="g-code-pill"
            onClick={async () => toast[await copyText(room.code ?? "") ? "success" : "error"]("口令已复制")}
          >
            <KeyRoundIcon />房间口令 {room.code}<CopyIcon />
          </button>
        ) : null}
      </div>
    </DialogShell>
  );
}

import { useCallback, useEffect, useRef, useState } from "react";
import { DownloadIcon, RefreshCwIcon, ScrollTextIcon, SparklesIcon } from "lucide-react";
import { toast } from "sonner";
import { api, message, type Moment, type PersonalReport, type Room } from "@/src/api";
import { DialogShell } from "@/src/dialogs/DialogShell";
import { Spinner } from "@/src/components/bits";
import { drawQrToCanvas } from "@/src/lib/qr";
import { shareLink } from "@/src/lib/copy";
import { celebrate } from "@/src/lib/celebrate";

/**
 * Personal "拾光报告": after the event every participant gets a portrait card with an AI-written
 * persona of how they see, their best photos, stats and a QR back to the room — made to be shared.
 */

const W = 1080, H = 1920;
const SERIF = '"Songti SC", "Noto Serif SC", "Source Han Serif SC", "STSong", serif';
const SANS = '-apple-system, "PingFang SC", "Microsoft YaHei", system-ui, sans-serif';
const INK = "#111111", MUTED = "#6b6b70", ACCENT = "#111111";

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("img_load_failed"));
    img.src = url;
  });
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number) {
  const lines: string[] = [];
  let line = "";
  for (const ch of Array.from(text)) {
    if (ctx.measureText(line + ch).width > maxWidth && line) {
      lines.push(line); line = ch;
      if (lines.length === maxLines) { lines[maxLines - 1] = lines[maxLines - 1].slice(0, -1) + "…"; return lines; }
    } else line += ch;
  }
  if (line) lines.push(line);
  return lines;
}

function cover(ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, w: number, h: number, r: number) {
  ctx.save();
  ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.clip();
  const s = Math.max(w / img.naturalWidth, h / img.naturalHeight);
  ctx.drawImage(img, x + (w - img.naturalWidth * s) / 2, y + (h - img.naturalHeight * s) / 2, img.naturalWidth * s, img.naturalHeight * s);
  ctx.restore();
}

export function ReportDialog({ room, moments, code, accountName, onClose }: {
  room: Room; moments: Moment[]; code: string | null; accountName: string; onClose: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const momentsRef = useRef(moments);
  momentsRef.current = moments;
  const [report, setReport] = useState<PersonalReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rendering, setRendering] = useState(false);
  const [png, setPng] = useState<string | null>(null);

  const render = useCallback(async (data: PersonalReport) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    setRendering(true);
    const byId = new Map(momentsRef.current.map(m => [m.id, m]));
    const picks = data.moment_ids.map(id => byId.get(id)).filter((m): m is Moment => Boolean(m?.thumb_url || m?.image_url)).slice(0, 4);
    const images = (await Promise.all(picks.map(m => loadImage(m.image_url || m.thumb_url!).catch(() => null)))).filter((img): img is HTMLImageElement => img !== null);

    // paper
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, "#ffffff"); bg.addColorStop(1, "#f2f2f3");
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = "rgba(17, 17, 17, .12)"; ctx.lineWidth = 2;
    ctx.strokeRect(40, 40, W - 80, H - 80);

    // header
    ctx.textBaseline = "alphabetic"; ctx.textAlign = "left";
    ctx.fillStyle = MUTED; ctx.font = `600 26px ${SANS}`;
    ctx.fillText("i M O M E N T S  ·  拾 光 报 告", 96, 150);
    ctx.fillStyle = MUTED; ctx.font = `400 28px ${SANS}`;
    ctx.fillText(`《${room.title}》`, 96, 200);
    ctx.textAlign = "right";
    ctx.fillText(new Date().toLocaleDateString("zh-CN", { year: "numeric", month: "long", day: "numeric" }), W - 96, 150);

    // persona
    ctx.textAlign = "left";
    ctx.fillStyle = MUTED; ctx.font = `500 30px ${SANS}`;
    ctx.fillText(`${accountName} 的摄影人格`, 96, 300);
    // Long AI titles shrink to fit the card width instead of running off the edge.
    let titleSize = 104;
    ctx.font = `800 ${titleSize}px ${SERIF}`;
    while (titleSize > 56 && ctx.measureText(data.persona.title).width > W - 192) {
      titleSize -= 4;
      ctx.font = `800 ${titleSize}px ${SERIF}`;
    }
    ctx.fillStyle = INK;
    ctx.fillText(data.persona.title, 92, 420);
    ctx.fillStyle = ACCENT; ctx.fillRect(96, 456, 120, 6);

    // photos
    const top = 520, gap = 20, gw = W - 192;
    if (images.length === 1) cover(ctx, images[0], 96, top, gw, 640, 28);
    else if (images.length === 2) { const w = (gw - gap) / 2; images.forEach((img, i) => cover(ctx, img, 96 + i * (w + gap), top, w, 640, 28)); }
    else if (images.length === 3) {
      const w = (gw - gap) / 2;
      cover(ctx, images[0], 96, top, w, 640, 28);
      cover(ctx, images[1], 96 + w + gap, top, w, 310, 28);
      cover(ctx, images[2], 96 + w + gap, top + 330, w, 310, 28);
    } else if (images.length >= 4) {
      const w = (gw - gap) / 2, h = (640 - gap) / 2;
      images.slice(0, 4).forEach((img, i) => cover(ctx, img, 96 + (i % 2) * (w + gap), top + Math.floor(i / 2) * (h + gap), w, h, 24));
    }

    // AI note
    let y = top + 640 + 90;
    ctx.fillStyle = INK; ctx.font = `500 40px ${SERIF}`;
    for (const line of wrap(ctx, data.persona.text, gw, 4)) { ctx.fillText(line, 96, y); y += 62; }

    // keywords
    y += 14;
    let x = 96;
    ctx.font = `600 28px ${SANS}`;
    for (const k of data.persona.keywords) {
      const w = ctx.measureText(k).width + 48;
      ctx.fillStyle = "rgba(17, 17, 17, .06)"; ctx.beginPath(); ctx.roundRect(x, y - 40, w, 56, 28); ctx.fill();
      ctx.fillStyle = INK; ctx.fillText(k, x + 24, y - 2);
      x += w + 16;
    }

    // stats
    const s = data.stats;
    const cells: [string, string][] = [
      [String(s.photos), "张照片"],
      [String(s.likes), "次喜欢"],
      s.best_score !== null ? [String(s.best_score), "挑战最高分"] : s.votes !== null ? [String(s.votes), "张选票"] : [String(s.places || 1), "个地点"],
      [`${Math.max(1, Math.round((s.photos / Math.max(1, s.room_photos)) * 100))}%`, "拼图贡献"],
    ];
    y += 70;
    const cw = gw / cells.length;
    cells.forEach(([num, label], i) => {
      const cx = 96 + i * cw;
      ctx.fillStyle = INK; ctx.font = `800 64px ${SERIF}`; ctx.fillText(num, cx, y + 60);
      ctx.fillStyle = MUTED; ctx.font = `500 26px ${SANS}`; ctx.fillText(label, cx, y + 104);
    });

    // palette
    y += 160;
    const palette = data.colors.length ? data.colors : ["#d4d4d8"];
    const pw = gw / palette.length;
    palette.forEach((c, i) => { ctx.fillStyle = c; ctx.fillRect(96 + i * pw, y, Math.ceil(pw), 22); });
    ctx.fillStyle = MUTED; ctx.font = `500 22px ${SANS}`; ctx.fillText("你的照片色谱", 96, y + 58);

    // footer with QR
    const qr = 170, qy = H - 96 - qr;
    drawQrToCanvas(ctx, shareLink(room.slug, room.code), W - 96 - qr, qy, qr, INK, "#ffffff");
    ctx.fillStyle = INK; ctx.font = `700 34px ${SERIF}`; ctx.fillText("iMoments · 拾光画廊", 96, qy + 70);
    ctx.fillStyle = MUTED; ctx.font = `400 26px ${SANS}`;
    ctx.fillText("让一群人的此刻，拼成一件作品", 96, qy + 116);
    ctx.fillText("扫码进入这间相册 →", 96, qy + 156);

    setPng(canvas.toDataURL("image/png"));
    setRendering(false);
  }, [room.title, room.slug, room.code, accountName]);

  const load = useCallback(async () => {
    setError(null); setReport(null); setPng(null);
    try {
      const data = await api.myReport(room.slug, code);
      setReport(data);
      await render(data);
      celebrate({ pieces: 80 });
    } catch (caught) {
      setError(message(caught));
    }
  }, [room.slug, code, render]);

  useEffect(() => { void load(); }, [load]);

  const download = () => {
    if (!png) return;
    const a = document.createElement("a");
    a.href = png; a.download = `${accountName}-拾光报告.png`; a.click();
    toast.success("报告已保存，可以发朋友圈啦");
  };

  return (
    <DialogShell
      onClose={onClose} size="md" theme={room.theme} icon={<ScrollTextIcon />}
      title="我的拾光报告" description={`AI 看完你在《${room.title}》拍的照片后写给你的`}
      footer={<>
        <span className="g-dlg-foot-note">{report ? (report.persona.engine === "cloud-llm" ? "由 AI 摄影老师撰写" : "未接入 AI，已按照片色彩生成") : "AI 正在看你的照片…"}</span>
        <span className="g-spacer" />
        <button type="button" className="g-btn g-btn-ghost" disabled={!report || rendering} onClick={() => void load()}><RefreshCwIcon />重新生成</button>
        <button type="button" className="g-btn g-btn-primary" disabled={!png} onClick={download}><DownloadIcon />保存图片</button>
      </>}
    >
      <div className="g-report">
        <canvas ref={canvasRef} className="g-report-canvas" style={{ display: png ? "none" : "block", opacity: 0 }} aria-hidden="true" />
        {png ? (
          <img className="g-report-img" src={png} alt={`${accountName} 的拾光报告：${report?.persona.title ?? ""}`} />
        ) : (
          <div className="g-report-loading">
            {error ? (
              <><b>{error}</b><button type="button" className="g-btn g-btn-sm g-btn-quiet" onClick={() => void load()}>重试</button></>
            ) : (
              <><Spinner size={22} /><b>AI 正在看你拍的每一张照片</b><span><SparklesIcon />总结你的摄影人格</span></>
            )}
          </div>
        )}
      </div>
    </DialogShell>
  );
}

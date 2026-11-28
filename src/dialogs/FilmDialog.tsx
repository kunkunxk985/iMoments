import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ClapperboardIcon, DownloadIcon, MonitorIcon, PauseIcon, PlayIcon, RefreshCwIcon, SmartphoneIcon, SparklesIcon, VideoIcon } from "lucide-react";
import { toast } from "sonner";
import { api, message, type FilmScript, type Moment, type Room } from "@/src/api";
import { DialogShell } from "@/src/dialogs/DialogShell";
import { Spinner } from "@/src/components/bits";

/**
 * AI one-click film: the AI decides shot order and writes a caption per photo; the browser renders
 * a Ken Burns slideshow with a generated ambient soundtrack and records it to a video file.
 * No server-side transcoding — canvas.captureStream + MediaRecorder do all the work.
 */

type Format = "landscape" | "portrait";
type Shot = { moment: Moment; line: string; img: HTMLImageElement };
type Segment = { kind: "open" | "shot" | "close"; start: number; duration: number; shot?: Shot; index: number };

const SIZES: Record<Format, [number, number]> = { landscape: [1280, 720], portrait: [720, 1280] };
const OPEN_MS = 3200, SHOT_MS = 3600, CLOSE_MS = 4200, FADE_MS = 800;
const SERIF = '"Songti SC", "Noto Serif SC", "Source Han Serif SC", "STSong", serif';
const SANS = '-apple-system, "PingFang SC", "Microsoft YaHei", system-ui, sans-serif';

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("img_load_failed"));
    img.src = url;
  });
}

function pickMime(): string {
  const options = ["video/mp4;codecs=avc1.42E01E,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"];
  return options.find(type => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(type)) ?? "";
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number) {
  const lines: string[] = [];
  let line = "";
  for (const ch of Array.from(text)) {
    if (ctx.measureText(line + ch).width > maxWidth && line) {
      lines.push(line); line = ch;
      if (lines.length === maxLines) break;
    } else line += ch;
  }
  if (line && lines.length < maxLines) lines.push(line);
  return lines;
}

const ease = (t: number) => t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
const clamp01 = (t: number) => Math.max(0, Math.min(1, t));

function buildTimeline(shots: Shot[]): { segments: Segment[]; total: number } {
  const segments: Segment[] = [];
  let cursor = 0;
  const push = (kind: Segment["kind"], duration: number, shot?: Shot, index = 0) => {
    segments.push({ kind, start: cursor, duration, shot, index });
    cursor += duration - FADE_MS;
  };
  push("open", OPEN_MS);
  shots.forEach((shot, index) => push("shot", SHOT_MS, shot, index));
  push("close", CLOSE_MS);
  return { segments, total: cursor + FADE_MS };
}

/** Soft ambient pad (four slow chords) — generated, so there is no music licensing to worry about. */
function startAmbient(audio: AudioContext, seconds: number, outputs: AudioNode[]) {
  const master = audio.createGain();
  master.gain.setValueAtTime(0.0001, audio.currentTime);
  master.gain.exponentialRampToValueAtTime(0.16, audio.currentTime + 2);
  master.gain.setValueAtTime(0.16, audio.currentTime + Math.max(2.5, seconds - 2.5));
  master.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + seconds);
  const filter = audio.createBiquadFilter();
  filter.type = "lowpass"; filter.frequency.value = 1400;
  master.connect(filter);
  outputs.forEach(node => filter.connect(node));
  const chords = [[261.63, 329.63, 392.0, 493.88], [220.0, 261.63, 329.63, 392.0], [174.61, 220.0, 261.63, 329.63], [196.0, 246.94, 293.66, 392.0]];
  const span = 4;
  const oscillators: OscillatorNode[] = [];
  for (let t = 0, i = 0; t < seconds; t += span, i++) {
    for (const freq of chords[i % chords.length]) {
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.type = "sine";
      osc.frequency.value = freq / 2;
      const at = audio.currentTime + t;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.18, at + 1.2);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + span + 1.4);
      osc.connect(gain); gain.connect(master);
      osc.start(at); osc.stop(at + span + 1.5);
      oscillators.push(osc);
    }
  }
  return () => {
    oscillators.forEach(osc => { try { osc.stop(); } catch { /* already stopped */ } });
    master.disconnect();
  };
}

export function FilmDialog({ room, moments, code, onClose }: { room: Room; moments: Moment[]; code: string | null; onClose: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const frameRef = useRef(0);
  const playRef = useRef<{ startedAt: number; offset: number } | null>(null);
  const stopAudioRef = useRef<(() => void) | null>(null);
  const audioRef = useRef<AudioContext | null>(null);
  const [script, setScript] = useState<FilmScript | null>(null);
  const [shots, setShots] = useState<Shot[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [format, setFormat] = useState<Format>("landscape");
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [recording, setRecording] = useState(false);
  const [video, setVideo] = useState<{ url: string; ext: string } | null>(null);

  const timeline = useMemo(() => shots ? buildTimeline(shots) : null, [shots]);
  const stats = useMemo(() => ({
    photos: shots?.length ?? 0,
    people: new Set((shots ?? []).map(s => s.moment.author_name)).size,
  }), [shots]);

  // The room polls in the background; read the latest photos without re-running the storyboard on every poll.
  const momentsRef = useRef(moments);
  momentsRef.current = moments;

  // 1. AI storyboard, 2. load the full-size photos in that order
  const prepare = useCallback(async () => {
    setError(null); setScript(null); setShots(null); setVideo(null);
    try {
      const next = await api.filmScript(room.slug, code);
      const byId = new Map(momentsRef.current.map(m => [m.id, m]));
      const loaded = await Promise.all(next.shots.map(async item => {
        const m = byId.get(item.id);
        const url = m?.image_url || m?.thumb_url;
        if (!m || !url) return null;
        try { return { moment: m, line: item.line, img: await loadImage(url) }; } catch { return null; }
      }));
      const ready = loaded.filter((item): item is Shot => item !== null);
      if (ready.length < 2) throw new Error("not_enough_images");
      setScript(next); setShots(ready);
    } catch (caught) {
      setError(caught instanceof Error && caught.message === "not_enough_images" ? "照片加载失败，请稍后重试。" : message(caught));
    }
  }, [room.slug, code]);

  useEffect(() => { void prepare(); }, [prepare]);

  const draw = useCallback((t: number) => {
    const canvas = canvasRef.current;
    if (!canvas || !timeline || !script) return;
    const [W, H] = SIZES[format];
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "#0b0a09";
    ctx.fillRect(0, 0, W, H);
    const unit = Math.min(W, H) / 720;

    for (const seg of timeline.segments) {
      const local = t - seg.start;
      if (local < 0 || local > seg.duration) continue;
      const fadeIn = seg.index === 0 && seg.kind === "open" ? 1 : clamp01(local / FADE_MS);
      const fadeOut = seg.kind === "close" ? 1 : clamp01((seg.duration - local) / FADE_MS);
      ctx.save();
      ctx.globalAlpha = Math.min(fadeIn, fadeOut);
      const p = local / seg.duration;

      if (seg.kind === "shot" && seg.shot) {
        const { img, moment, line } = seg.shot;
        // blurred backdrop
        ctx.save();
        ctx.filter = `blur(${Math.round(36 * unit)}px) brightness(0.55)`;
        const bs = Math.max(W / img.naturalWidth, H / img.naturalHeight) * 1.15;
        ctx.drawImage(img, (W - img.naturalWidth * bs) / 2, (H - img.naturalHeight * bs) / 2, img.naturalWidth * bs, img.naturalHeight * bs);
        ctx.restore();
        // Ken Burns on the contained photo: alternate push-in / pull-out and drift direction
        const zoomIn = seg.index % 2 === 0;
        const z = zoomIn ? 1 + 0.08 * ease(p) : 1.08 - 0.08 * ease(p);
        const fit = Math.min((W * 0.92) / img.naturalWidth, (H * 0.84) / img.naturalHeight) * z;
        const dw = img.naturalWidth * fit, dh = img.naturalHeight * fit;
        const drift = (seg.index % 3 - 1) * 18 * unit * (p - 0.5);
        const x = (W - dw) / 2 + drift, y = (H - dh) / 2 - 20 * unit;
        ctx.shadowColor = "rgba(0,0,0,0.45)"; ctx.shadowBlur = 40 * unit;
        ctx.drawImage(img, x, y, dw, dh);
        ctx.shadowBlur = 0;
        // caption
        const capAlpha = clamp01((local - 350) / 600) * Math.min(fadeIn, fadeOut);
        ctx.globalAlpha = capAlpha;
        const band = ctx.createLinearGradient(0, H * 0.62, 0, H);
        band.addColorStop(0, "rgba(0,0,0,0)"); band.addColorStop(1, "rgba(0,0,0,0.72)");
        ctx.fillStyle = band; ctx.fillRect(0, H * 0.62, W, H * 0.38);
        ctx.textAlign = "center"; ctx.textBaseline = "alphabetic";
        ctx.fillStyle = "#fffaf2";
        ctx.font = `600 ${Math.round(34 * unit)}px ${SERIF}`;
        const lines = wrap(ctx, line, W * 0.84, 2);
        lines.forEach((text, i) => ctx.fillText(text, W / 2, H - (72 + (lines.length - 1 - i) * 46) * unit));
        ctx.font = `500 ${Math.round(17 * unit)}px ${SANS}`;
        ctx.fillStyle = "rgba(255,250,242,0.72)";
        ctx.fillText(`${moment.author_name}${moment.place ? ` · ${moment.place}` : ""}`, W / 2, H - 36 * unit);
      } else {
        // opening / closing cards over the first or last photo, heavily blurred
        const img = seg.kind === "open" ? shots?.[0]?.img : shots?.[shots.length - 1]?.img;
        if (img) {
          ctx.save();
          ctx.filter = `blur(${Math.round(42 * unit)}px) brightness(0.42)`;
          const s = Math.max(W / img.naturalWidth, H / img.naturalHeight) * (1.15 + 0.05 * p);
          ctx.drawImage(img, (W - img.naturalWidth * s) / 2, (H - img.naturalHeight * s) / 2, img.naturalWidth * s, img.naturalHeight * s);
          ctx.restore();
        }
        ctx.textAlign = "center"; ctx.textBaseline = "middle";
        const rise = (1 - ease(clamp01(local / 1200))) * 18 * unit;
        if (seg.kind === "open") {
          ctx.fillStyle = "rgba(255,250,242,0.7)";
          ctx.font = `600 ${Math.round(15 * unit)}px ${SANS}`;
          ctx.fillText("i M O M E N T S  ·  拾 光 画 廊", W / 2, H / 2 - 92 * unit + rise);
          ctx.fillStyle = "#fffaf2";
          ctx.font = `700 ${Math.round(58 * unit)}px ${SERIF}`;
          wrap(ctx, script.title, W * 0.86, 2).forEach((text, i) => ctx.fillText(text, W / 2, H / 2 - 18 * unit + i * 66 * unit + rise));
          ctx.font = `400 ${Math.round(22 * unit)}px ${SERIF}`;
          ctx.fillStyle = "rgba(255,250,242,0.82)";
          wrap(ctx, script.opening, W * 0.8, 2).forEach((text, i) => ctx.fillText(text, W / 2, H / 2 + 64 * unit + i * 32 * unit + rise));
        } else {
          ctx.fillStyle = "#fffaf2";
          ctx.font = `600 ${Math.round(32 * unit)}px ${SERIF}`;
          wrap(ctx, script.closing, W * 0.82, 3).forEach((text, i) => ctx.fillText(text, W / 2, H / 2 - 40 * unit + i * 44 * unit + rise));
          ctx.font = `500 ${Math.round(18 * unit)}px ${SANS}`;
          ctx.fillStyle = "rgba(255,250,242,0.7)";
          ctx.fillText(`《${room.title}》 · ${stats.photos} 幅作品 · ${stats.people} 位拍摄者`, W / 2, H / 2 + 72 * unit);
          ctx.fillText("iMoments · 拾光画廊", W / 2, H / 2 + 104 * unit);
        }
      }
      ctx.restore();
    }
    // vignette
    const v = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
    v.addColorStop(0, "rgba(0,0,0,0)"); v.addColorStop(1, "rgba(0,0,0,0.38)");
    ctx.fillStyle = v; ctx.fillRect(0, 0, W, H);
  }, [timeline, script, format, shots, room.title, stats]);

  // Static poster frame whenever content or format changes
  useEffect(() => { if (!playRef.current) draw(Math.min(OPEN_MS - FADE_MS, position || 1500)); }, [draw]); // eslint-disable-line react-hooks/exhaustive-deps

  const stopPlayback = useCallback(() => {
    cancelAnimationFrame(frameRef.current);
    stopAudioRef.current?.(); stopAudioRef.current = null;
    playRef.current = null;
    setPlaying(false);
  }, []);
  useEffect(() => () => { stopPlayback(); void audioRef.current?.close(); }, [stopPlayback]);

  const audioContext = () => {
    if (!audioRef.current || audioRef.current.state === "closed") audioRef.current = new AudioContext();
    void audioRef.current.resume();
    return audioRef.current;
  };

  /** Plays from `from` ms; resolves when the film ends (used by both preview and export). */
  const run = useCallback((from: number, extraAudioOut?: AudioNode) => new Promise<void>(resolve => {
    if (!timeline) { resolve(); return; }
    const audio = audioContext();
    stopAudioRef.current?.();
    stopAudioRef.current = startAmbient(audio, (timeline.total - from) / 1000, extraAudioOut ? [audio.destination, extraAudioOut] : [audio.destination]);
    playRef.current = { startedAt: performance.now(), offset: from };
    setPlaying(true);
    const tick = () => {
      const state = playRef.current;
      if (!state) { resolve(); return; }
      const t = state.offset + performance.now() - state.startedAt;
      draw(Math.min(t, timeline.total));
      setPosition(t);
      if (t >= timeline.total) { stopPlayback(); setPosition(0); resolve(); return; }
      frameRef.current = requestAnimationFrame(tick);
    };
    frameRef.current = requestAnimationFrame(tick);
  }), [timeline, draw, stopPlayback]); // eslint-disable-line react-hooks/exhaustive-deps

  const togglePlay = () => {
    if (recording) return;
    if (playing) { const t = position; stopPlayback(); setPosition(t); return; }
    void run(position >= (timeline?.total ?? 0) ? 0 : position);
  };

  const exportVideo = async () => {
    const canvas = canvasRef.current;
    if (!canvas || !timeline || recording) return;
    const mime = pickMime();
    if (!mime || typeof canvas.captureStream !== "function") { toast.error("当前浏览器不支持导出视频，请用最新版 Chrome / Edge / Safari。"); return; }
    stopPlayback();
    setVideo(null);
    setRecording(true);
    try {
      const audio = audioContext();
      const audioOut = audio.createMediaStreamDestination();
      const stream = canvas.captureStream(30);
      audioOut.stream.getAudioTracks().forEach(track => stream.addTrack(track));
      const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6_000_000 });
      const chunks: Blob[] = [];
      recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      const stopped = new Promise<void>(resolve => { recorder.onstop = () => resolve(); });
      recorder.start(500);
      await run(0, audioOut);
      recorder.stop();
      await stopped;
      stream.getTracks().forEach(track => track.stop());
      const blob = new Blob(chunks, { type: mime.split(";")[0] });
      setVideo({ url: URL.createObjectURL(blob), ext: mime.startsWith("video/mp4") ? "mp4" : "webm" });
      toast.success("短片已生成，可以下载分享了");
    } catch {
      toast.error("视频导出失败，请重试。");
    } finally {
      setRecording(false);
    }
  };

  useEffect(() => () => { if (video) URL.revokeObjectURL(video.url); }, [video]);

  const total = timeline?.total ?? 1;
  const seconds = Math.round(total / 1000);

  return (
    <DialogShell
      onClose={() => { if (!recording) onClose(); }} size="lg" theme={room.theme} icon={<ClapperboardIcon />}
      title="AI 一键成片" description={`把《${room.title}》的 ${moments.length} 幅作品剪成一支光影短片`}
      footer={<>
        <span className="g-dlg-foot-note">
          {script ? `${script.engine === "cloud-llm" ? "AI 导演编排" : "按色彩自动编排"} · ${shots?.length ?? 0} 个镜头 · 约 ${seconds} 秒 · 配乐为实时合成` : "AI 正在看片、排顺序、写字幕…"}
        </span>
        <span className="g-spacer" />
        {video ? (
          <a className="g-btn g-btn-theme g-btn-lg" href={video.url} download={`${room.title}-光影短片.${video.ext}`}><DownloadIcon />下载短片</a>
        ) : (
          <button type="button" className="g-btn g-btn-theme g-btn-lg" disabled={!shots || recording} onClick={() => void exportVideo()}>
            {recording ? <Spinner /> : <VideoIcon />}{recording ? `正在录制 ${Math.round((position / total) * 100)}%` : "生成视频"}
          </button>
        )}
      </>}
    >
      <div className="g-film">
        <div className="g-film-toolbar">
          <div className="g-ch-minutes" role="group" aria-label="画幅">
            <button type="button" aria-pressed={format === "landscape"} disabled={recording} onClick={() => { setFormat("landscape"); setVideo(null); }}><MonitorIcon />横屏 16:9</button>
            <button type="button" aria-pressed={format === "portrait"} disabled={recording} onClick={() => { setFormat("portrait"); setVideo(null); }}><SmartphoneIcon />竖屏 9:16</button>
          </div>
          <span className="g-spacer" />
          <button type="button" className="g-btn g-btn-sm g-btn-ghost" disabled={recording || (!shots && !error)} onClick={() => { stopPlayback(); setPosition(0); void prepare(); }}>
            <RefreshCwIcon />重新编排
          </button>
        </div>

        <div className="g-film-stage" data-format={format}>
          {video ? (
            <video src={video.url} controls autoPlay playsInline className="g-film-canvas" />
          ) : (
            <canvas ref={canvasRef} className="g-film-canvas" onClick={togglePlay} />
          )}
          {!shots ? (
            <div className="g-film-loading">
              {error ? <><b>{error}</b><button type="button" className="g-btn g-btn-sm g-btn-quiet" onClick={() => void prepare()}>重试</button></>
                : <><Spinner size={22} /><b>AI 导演正在看片</b><span>决定出场顺序、为每个镜头写字幕</span></>}
            </div>
          ) : null}
        </div>

        {shots && !video ? (
          <div className="g-film-transport">
            <button type="button" className="g-btn g-btn-sm g-btn-quiet" disabled={recording} onClick={togglePlay}>
              {playing ? <PauseIcon /> : <PlayIcon />}{playing ? "暂停" : "预览"}
            </button>
            <div className="g-film-progress"><i style={{ width: `${(position / total) * 100}%` }} /></div>
            <span className="g-film-time">{Math.floor(position / 1000)}s / {seconds}s</span>
          </div>
        ) : null}

        {script && shots ? (
          <ol className="g-film-script">
            <li><span>开场</span><p>{script.title}：{script.opening}</p></li>
            {shots.map((shot, index) => (
              <li key={shot.moment.id}>
                {shot.moment.thumb_url ? <img src={shot.moment.thumb_url} alt="" /> : <span>{index + 1}</span>}
                <p>{shot.line}</p>
              </li>
            ))}
            <li><span>结尾</span><p>{script.closing}</p></li>
          </ol>
        ) : null}
        {script?.engine === "rules" ? (
          <p className="g-film-note"><SparklesIcon />当前未接入云端 AI，已按照片色彩从暖到冷自动编排；配置智谱 Key 后由 AI 导演排序并撰写字幕。</p>
        ) : null}
      </div>
    </DialogShell>
  );
}

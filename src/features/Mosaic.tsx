import { useEffect, useMemo, useRef, useState } from "react";
import { PuzzleIcon, SparklesIcon } from "lucide-react";
import type { Moment } from "@/src/api";
import { celebrate } from "@/src/lib/celebrate";

/**
 * Live photo mosaic: every photo in the room claims the cells of a target picture whose colour it
 * matches best, so the crowd's photos assemble into one big image. New uploads fly into place.
 */

type RGB = [number, number, number];
type Tile = { id: string; author: string; url: string | null; rgb: RGB };
type Flight = { start: number; fromX: number; fromY: number };

const DEFAULT_GOAL = 24;
const FLIGHT_MS = 950;

function hexToRgb(hex: string | null): RGB | null {
  const m = hex ? /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex) : null;
  return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : null;
}
// "Redmean" weighted distance: cheap and close enough to perceptual for tile matching.
function distance(a: RGB, b: RGB) {
  const rm = (a[0] + b[0]) / 2, dr = a[0] - b[0], dg = a[1] - b[1], db = a[2] - b[2];
  return (2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db;
}
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("img_load_failed"));
    img.src = url;
  });
}

/** Reads the target picture as a grid of average colours; falls back to a gradient built from the photos. */
async function sampleTarget(url: string | null, cols: number, rows: number, tiles: Tile[]): Promise<{ cells: RGB[]; image: HTMLImageElement | null }> {
  if (url) {
    try {
      const image = await loadImage(url);
      const canvas = document.createElement("canvas");
      canvas.width = cols; canvas.height = rows;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (ctx) {
        const scale = Math.max(cols / image.naturalWidth, rows / image.naturalHeight);
        const w = image.naturalWidth * scale, h = image.naturalHeight * scale;
        ctx.drawImage(image, (cols - w) / 2, (rows - h) / 2, w, h);
        const data = ctx.getImageData(0, 0, cols, rows).data; // throws if the image is cross-origin tainted
        const cells: RGB[] = [];
        for (let i = 0; i < data.length; i += 4) cells.push([data[i], data[i + 1], data[i + 2]]);
        return { cells, image };
      }
    } catch { /* fall through */ }
  }
  const palette = tiles.length ? tiles.map(t => t.rgb) : [[202, 133, 97], [90, 55, 26]] as RGB[];
  const sorted = [...palette].sort((a, b) => (b[0] + b[1] + b[2]) - (a[0] + a[1] + a[2]));
  const cells: RGB[] = [];
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const t = Math.min(0.999, (y / rows) * 0.75 + (x / cols) * 0.25) * (sorted.length - 1);
    const a = sorted[Math.floor(t)], b = sorted[Math.min(sorted.length - 1, Math.floor(t) + 1)], f = t - Math.floor(t);
    cells.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f]);
  }
  return { cells, image: null };
}

/** Greedy, order-stable assignment: earlier photos keep their cells when new ones arrive. */
function assign(cells: RGB[], tiles: Tile[], goal: number): Int32Array {
  const owner = new Int32Array(cells.length).fill(-1);
  const perTile = Math.max(1, Math.floor(cells.length / Math.max(goal, tiles.length)));
  tiles.forEach((tile, t) => {
    const ranked: [number, number][] = [];
    for (let c = 0; c < cells.length; c++) if (owner[c] === -1) ranked.push([distance(tile.rgb, cells[c]), c]);
    ranked.sort((a, b) => a[0] - b[0]);
    for (let i = 0; i < Math.min(perTile, ranked.length); i++) owner[ranked[i][1]] = t;
  });
  return owner;
}

export function Mosaic({ moments, targetUrl, variant = "room", goal = DEFAULT_GOAL, onOpen }: {
  moments: Moment[];
  targetUrl: string | null;
  variant?: "room" | "stage";
  goal?: number;
  onOpen?: (id: string) => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imagesRef = useRef(new Map<string, HTMLImageElement>());
  const flightsRef = useRef(new Map<number, Flight>());
  const seenRef = useRef<Set<string> | null>(null);
  const frameRef = useRef(0);
  const [target, setTarget] = useState<{ cells: RGB[]; image: HTMLImageElement | null; aspect: number } | null>(null);
  const [width, setWidth] = useState(0);
  const [arrival, setArrival] = useState<string | null>(null);

  const cols = variant === "stage" ? 46 : 32;
  const tiles = useMemo<Tile[]>(() => [...moments]
    .sort((a, b) => (a.created_at < b.created_at ? -1 : 1))
    .map(m => ({ id: m.id, author: m.author_name, url: m.thumb_url, rgb: hexToRgb(m.color) ?? [128, 128, 128] as RGB })), [moments]);
  const tileKey = tiles.map(t => t.id).join(",");

  const aspect = target?.aspect ?? 3 / 2;
  const rows = Math.max(8, Math.round(cols / aspect));

  // Target picture → colour grid (re-sampled when the target or the grid changes)
  useEffect(() => {
    let alive = true;
    void (async () => {
      let ratio = 3 / 2;
      if (targetUrl) {
        try { const probe = await loadImage(targetUrl); ratio = probe.naturalWidth / probe.naturalHeight || ratio; } catch { /* keep default */ }
      }
      ratio = Math.min(2, Math.max(1.2, ratio));
      const r = Math.max(8, Math.round(cols / ratio));
      const sampled = await sampleTarget(targetUrl, cols, r, tiles);
      if (alive) setTarget({ ...sampled, aspect: ratio });
    })();
    return () => { alive = false; };
    // tiles only matter for the synthetic fallback; avoid re-sampling on every poll
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetUrl, cols]);

  const owner = useMemo(() => target ? assign(target.cells, tiles, goal) : null, [target, tileKey, goal]); // eslint-disable-line react-hooks/exhaustive-deps
  const lit = owner ? owner.reduce((sum, value) => sum + (value >= 0 ? 1 : 0), 0) : 0;
  const total = owner?.length ?? cols * rows;
  const remaining = Math.max(0, goal - tiles.length);
  const lastRemaining = useRef(remaining);
  useEffect(() => {
    if (lastRemaining.current > 0 && remaining === 0) celebrate({ pieces: 160 });
    lastRemaining.current = remaining;
  }, [remaining]);

  // Responsive width
  useEffect(() => {
    const node = wrapRef.current;
    if (!node) return;
    const observer = new ResizeObserver(entries => setWidth(Math.round(entries[0].contentRect.width)));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  // Load tile thumbnails
  useEffect(() => {
    let alive = true;
    for (const tile of tiles) {
      if (!tile.url || imagesRef.current.has(tile.id)) continue;
      void loadImage(tile.url).then(img => { if (alive) { imagesRef.current.set(tile.id, img); draw(); } }).catch(() => {});
    }
    return () => { alive = false; };
  }, [tileKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Schedule fly-in animations for tiles we have not seen yet (all of them on first paint)
  useEffect(() => {
    if (!owner || !width) return;
    const first = seenRef.current === null;
    const seen = seenRef.current ?? new Set<string>();
    const fresh = tiles.map((tile, index) => ({ tile, index })).filter(({ tile }) => !seen.has(tile.id));
    if (!fresh.length) { draw(); return; }
    const now = performance.now();
    const cellW = width / cols;
    const height = cellW * rows;
    fresh.forEach(({ index }, order) => {
      const delay = first ? order * Math.min(260, 2400 / fresh.length) : order * 220;
      let n = 0;
      for (let c = 0; c < owner.length; c++) {
        if (owner[c] !== index) continue;
        flightsRef.current.set(c, { start: now + delay + (n++ % 12) * 18, fromX: width / 2 - cellW / 2, fromY: height + cellW });
      }
      seen.add(tiles[index].id);
    });
    seenRef.current = seen;
    if (!first) {
      const latest = fresh[fresh.length - 1].tile;
      setArrival(latest.author);
      window.setTimeout(() => setArrival(current => current === latest.author ? null : current), 4200);
    }
    animate();
  }, [owner, width]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => cancelAnimationFrame(frameRef.current), []);

  function animate() {
    cancelAnimationFrame(frameRef.current);
    const step = () => {
      const busy = draw();
      if (busy) frameRef.current = requestAnimationFrame(step);
    };
    frameRef.current = requestAnimationFrame(step);
  }

  /** Paints one frame; returns true while any tile is still in flight. */
  function draw(): boolean {
    const canvas = canvasRef.current;
    if (!canvas || !target || !owner || !width) return false;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cellW = width / cols;
    const height = Math.round(cellW * rows);
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr);
      canvas.style.height = `${height}px`;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return false;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#0e0d0c";
    ctx.fillRect(0, 0, width, height);

    // Ghost of the target picture
    ctx.globalAlpha = 0.34;
    if (target.image) {
      const img = target.image;
      const scale = Math.max(width / img.naturalWidth, height / img.naturalHeight);
      ctx.drawImage(img, (width - img.naturalWidth * scale) / 2, (height - img.naturalHeight * scale) / 2, img.naturalWidth * scale, img.naturalHeight * scale);
    } else {
      target.cells.forEach((rgb, c) => { ctx.fillStyle = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`; ctx.fillRect((c % cols) * cellW, Math.floor(c / cols) * cellW, cellW, cellW); });
    }
    ctx.globalAlpha = 1;

    const now = performance.now();
    let busy = false;
    const gap = cellW > 14 ? 1 : 0.5;
    for (let c = 0; c < owner.length; c++) {
      const t = owner[c];
      if (t < 0) continue;
      let x = (c % cols) * cellW, y = Math.floor(c / cols) * cellW, size = cellW, alpha = 1;
      const flight = flightsRef.current.get(c);
      if (flight) {
        const p = (now - flight.start) / FLIGHT_MS;
        if (p < 0) { busy = true; continue; }
        if (p < 1) {
          const e = easeOut(p);
          x = flight.fromX + (x - flight.fromX) * e;
          y = flight.fromY + (y - flight.fromY) * e;
          size = cellW * (2.4 - 1.4 * e);
          alpha = Math.min(1, p * 2.2);
          busy = true;
        } else flightsRef.current.delete(c);
      }
      const tile = tiles[t];
      const rgb = target.cells[c];
      ctx.globalAlpha = alpha;
      const img = imagesRef.current.get(tile.id);
      if (img) {
        const s = Math.min(img.naturalWidth, img.naturalHeight);
        ctx.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, x + gap / 2, y + gap / 2, size - gap, size - gap);
      } else {
        ctx.fillStyle = `rgb(${tile.rgb[0]},${tile.rgb[1]},${tile.rgb[2]})`;
        ctx.fillRect(x + gap / 2, y + gap / 2, size - gap, size - gap);
      }
      // Tint toward the target colour so the big picture reads clearly from a distance
      ctx.globalAlpha = alpha * 0.42;
      ctx.fillStyle = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
      ctx.fillRect(x + gap / 2, y + gap / 2, size - gap, size - gap);
    }
    ctx.globalAlpha = 1;
    return busy;
  }

  useEffect(() => { draw(); }); // repaint after every render (cheap when nothing is moving)

  const onClick = (event: React.MouseEvent<HTMLCanvasElement>) => {
    if (!onOpen || !owner || !width) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const cellW = rect.width / cols;
    const c = Math.floor((event.clientY - rect.top) / cellW) * cols + Math.floor((event.clientX - rect.left) / cellW);
    const t = owner[c];
    if (t !== undefined && t >= 0) onOpen(tiles[t].id);
  };

  return (
    <div className="g-mosaic" data-variant={variant} ref={wrapRef}>
      <canvas
        ref={canvasRef}
        className="g-mosaic-canvas"
        onClick={onClick}
        style={{ cursor: onOpen ? "pointer" : "default" }}
        role="img"
        aria-label={`照片马赛克：${tiles.length} 张照片拼出的主题画，已点亮 ${lit} / ${total} 块`}
      />
      <div className="g-mosaic-hud">
        <span className="g-mosaic-chip"><PuzzleIcon />已点亮 <b>{lit}</b> / {total} 块</span>
        <span className="g-mosaic-chip">
          {remaining > 0 ? <>再来 <b>{remaining}</b> 张照片拼满</> : <><SparklesIcon />拼图完成！</>}
        </span>
      </div>
      <div className="g-mosaic-bar" aria-hidden="true"><i style={{ width: `${Math.round((lit / Math.max(1, total)) * 100)}%` }} /></div>
      {arrival ? <div className="g-mosaic-arrival" key={arrival}><SparklesIcon /><b>{arrival}</b> 的照片拼进来了</div> : null}
    </div>
  );
}

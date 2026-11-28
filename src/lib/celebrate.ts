// Lightweight confetti burst (no dependencies): ~90 coloured pieces animated with the Web Animations API.
const COLORS = ["#ff8a3d", "#ff5a7e", "#ff4f8b", "#ffb547", "#8b5cf6", "#22b8cf", "#ffffff"];

export function celebrate(options: { x?: number; y?: number; pieces?: number } = {}) {
  if (typeof document === "undefined") return;
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  const layer = document.createElement("div");
  layer.className = "g-confetti";
  layer.setAttribute("aria-hidden", "true");
  document.body.appendChild(layer);
  const originX = options.x ?? window.innerWidth / 2;
  const originY = options.y ?? window.innerHeight * 0.35;
  const count = options.pieces ?? 90;
  let longest = 0;
  for (let i = 0; i < count; i++) {
    const piece = document.createElement("i");
    piece.style.background = COLORS[i % COLORS.length];
    if (i % 3 === 0) { piece.style.borderRadius = "50%"; piece.style.width = piece.style.height = "8px"; }
    layer.appendChild(piece);
    const angle = Math.random() * Math.PI * 2;
    const power = 180 + Math.random() * 320;
    const dx = Math.cos(angle) * power;
    const dy = Math.sin(angle) * power * 0.7 - 160;
    const spin = (Math.random() - 0.5) * 900;
    const duration = 1400 + Math.random() * 1100;
    longest = Math.max(longest, duration);
    piece.animate([
      { transform: `translate(${originX}px, ${originY}px) rotate(0deg)`, opacity: 1 },
      { transform: `translate(${originX + dx}px, ${originY + dy}px) rotate(${spin / 2}deg)`, opacity: 1, offset: 0.45 },
      { transform: `translate(${originX + dx * 1.2}px, ${originY + dy + 520}px) rotate(${spin}deg)`, opacity: 0 },
    ], { duration, easing: "cubic-bezier(.2,.7,.3,1)", fill: "forwards" });
  }
  window.setTimeout(() => layer.remove(), longest + 100);
}

// Pure TypeScript ISO/IEC 18004 QR Code Matrix Generator (Byte mode, ECC Level L, Versions 1–6).
// Zero external dependencies; generates standard scannable QR matrices for room URLs & Stage Screen.

type VersionSpec = {
  version: number;
  size: number;
  totalDataBytes: number;
  ecBytesPerBlock: number;
  blocks: number;
  align: number[];
};

const VERSIONS: VersionSpec[] = [
  { version: 1, size: 21, totalDataBytes: 19, ecBytesPerBlock: 7, blocks: 1, align: [] },
  { version: 2, size: 25, totalDataBytes: 34, ecBytesPerBlock: 10, blocks: 1, align: [6, 18] },
  { version: 3, size: 29, totalDataBytes: 55, ecBytesPerBlock: 15, blocks: 1, align: [6, 22] },
  { version: 4, size: 33, totalDataBytes: 80, ecBytesPerBlock: 20, blocks: 1, align: [6, 26] },
  { version: 5, size: 37, totalDataBytes: 108, ecBytesPerBlock: 26, blocks: 1, align: [6, 30] },
  { version: 6, size: 41, totalDataBytes: 136, ecBytesPerBlock: 18, blocks: 2, align: [6, 34] },
];

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const root = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return poly;
}

function rsEncode(data: Uint8Array, ecLen: number): Uint8Array {
  const gen = rsGeneratorPoly(ecLen);
  const rem = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    rem.copyWithin(0, 1);
    rem[ecLen - 1] = 0;
    for (let j = 0; j < ecLen; j++) {
      rem[j] ^= gfMul(gen[j + 1], factor);
    }
  }
  return rem;
}

function formatBits(ecLevelBits: number, mask: number): number {
  const data = (ecLevelBits << 3) | mask;
  let rem = data << 10;
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

export function encodeQrMatrix(text: string): boolean[][] {
  const utf8 = new TextEncoder().encode(text);
  const spec = VERSIONS.find(v => utf8.length + 2 <= v.totalDataBytes) ?? VERSIONS[VERSIONS.length - 1];
  const payload = utf8.length + 2 <= spec.totalDataBytes ? utf8 : utf8.slice(0, spec.totalDataBytes - 2);

  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  pushBits(0b0100, 4);
  pushBits(payload.length, 8);
  for (const byte of payload) pushBits(byte, 8);

  const maxBits = spec.totalDataBytes * 8;
  const term = Math.min(4, maxBits - bits.length);
  pushBits(0, term);
  while (bits.length % 8 !== 0) bits.push(0);

  const dataBytes = new Uint8Array(spec.totalDataBytes);
  for (let i = 0; i < bits.length / 8; i++) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i * 8 + j];
    dataBytes[i] = b;
  }
  let padToggle = true;
  for (let i = bits.length / 8; i < spec.totalDataBytes; i++) {
    dataBytes[i] = padToggle ? 0xec : 0x11;
    padToggle = !padToggle;
  }

  const blockDataLen = spec.totalDataBytes / spec.blocks;
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  for (let b = 0; b < spec.blocks; b++) {
    const slice = dataBytes.slice(b * blockDataLen, (b + 1) * blockDataLen);
    dataBlocks.push(slice);
    ecBlocks.push(rsEncode(slice, spec.ecBytesPerBlock));
  }

  const codewords: number[] = [];
  for (let i = 0; i < blockDataLen; i++) {
    for (let b = 0; b < spec.blocks; b++) codewords.push(dataBlocks[b][i]);
  }
  for (let i = 0; i < spec.ecBytesPerBlock; i++) {
    for (let b = 0; b < spec.blocks; b++) codewords.push(ecBlocks[b][i]);
  }

  const N = spec.size;
  const modules: boolean[][] = Array.from({ length: N }, () => Array<boolean>(N).fill(false));
  const isFunc: boolean[][] = Array.from({ length: N }, () => Array<boolean>(N).fill(false));

  const setFunc = (r: number, c: number, dark: boolean) => {
    if (r < 0 || r >= N || c < 0 || c >= N) return;
    modules[r][c] = dark;
    isFunc[r][c] = true;
  };

  const placeFinder = (top: number, left: number) => {
    for (let dy = -1; dy <= 7; dy++) {
      for (let dx = -1; dx <= 7; dx++) {
        const inOuter = dx >= 0 && dx <= 6 && dy >= 0 && dy <= 6;
        const onRing = dx === 0 || dx === 6 || dy === 0 || dy === 6;
        const inCore = dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4;
        setFunc(top + dy, left + dx, inOuter && (onRing || inCore));
      }
    }
  };
  placeFinder(0, 0);
  placeFinder(0, N - 7);
  placeFinder(N - 7, 0);

  for (let i = 8; i < N - 8; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  for (const cy of spec.align) {
    for (const cx of spec.align) {
      if ((cx === 6 && cy === 6) || (cx === 6 && cy === N - 7) || (cx === N - 7 && cy === 6)) continue;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const dist = Math.max(Math.abs(dx), Math.abs(dy));
          setFunc(cy + dy, cx + dx, dist !== 1);
        }
      }
    }
  }

  for (let i = 0; i <= 8; i++) {
    if (!isFunc[8][i]) setFunc(8, i, false);
    if (!isFunc[i][8]) setFunc(i, 8, false);
  }
  for (let i = 0; i < 8; i++) {
    setFunc(8, N - 1 - i, false);
    setFunc(N - 1 - i, 8, false);
  }
  setFunc(N - 8, 8, true);

  const mask = 0;
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let upward = true;
  for (let right = N - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < N; vert++) {
      const r = upward ? N - 1 - vert : vert;
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        if (isFunc[r][c]) continue;
        let dark = false;
        if (bitIdx < totalBits) {
          dark = ((codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1) === 1;
          bitIdx++;
        }
        if ((r + c) % 2 === 0) dark = !dark;
        modules[r][c] = dark;
      }
    }
    upward = !upward;
  }

  // Write Format Information per ISO/IEC 18004 Fig. 25 (MSB = bit 14, LSB = bit 0)
  const fmt = formatBits(0b01, mask);
  const fbit = (pos: number) => ((fmt >>> pos) & 1) === 1;
  const tlCoords: [number, number][] = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  ];
  for (let i = 0; i < 15; i++) setFunc(tlCoords[i][0], tlCoords[i][1], fbit(14 - i));
  for (let i = 0; i < 7; i++) setFunc(N - 1 - i, 8, fbit(14 - i));
  for (let i = 0; i < 8; i++) setFunc(8, N - 8 + i, fbit(7 - i));

  return modules;
}

export function drawQrToCanvas(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  size: number,
  fg = "#121211",
  bg = "#ffffff"
) {
  const matrix = encodeQrMatrix(text);
  const quiet = 3;
  const count = matrix.length + quiet * 2;
  const cell = size / count;
  ctx.save();
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.roundRect(x, y, size, size, Math.max(8, size * 0.08));
  ctx.fill();
  ctx.fillStyle = fg;
  for (let r = 0; r < matrix.length; r++) {
    for (let c = 0; c < matrix.length; c++) {
      if (matrix[r][c]) {
        ctx.fillRect(
          x + (c + quiet) * cell,
          y + (r + quiet) * cell,
          Math.ceil(cell * 1.02),
          Math.ceil(cell * 1.02)
        );
      }
    }
  }
  ctx.restore();
}

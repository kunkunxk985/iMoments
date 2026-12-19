// 2D Canvas 邀请海报绘制与图片转换工具（所有颜色均取自 icons.js 的 posterPalette，零字面量色值）。

const MODE_LABELS = { gentle: '温柔共赏', ballot: '稀缺选票冲榜', blind: '盲盒开奖' };

function roundRectPath(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

function wrapCanvasText(ctx, text, maxWidth, maxLines) {
  const chars = Array.from(String(text || '').replace(/\s+/g, ' ').trim());
  const lines = [];
  let line = '';
  for (const ch of chars) {
    const next = line + ch;
    if (ctx.measureText(next).width > maxWidth && line) {
      lines.push(line);
      line = ch;
      if (lines.length === maxLines) break;
    } else {
      line = next;
    }
  }
  if (lines.length < maxLines && line) lines.push(line);
  if (lines.length === maxLines) {
    const consumed = lines.join('').length;
    if (consumed < chars.length) {
      let last = lines[maxLines - 1];
      while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) last = last.slice(0, -1);
      lines[maxLines - 1] = `${last}…`;
    }
  }
  return lines;
}

function drawInvitePoster(ctx, W, H, { room, roomDate, stats, palette: p, qr, qrImg }) {
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, p.bgStart);
  bg.addColorStop(1, p.bgEnd);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const glowA = ctx.createRadialGradient(W * 0.12, H * 0.06, 10, W * 0.12, H * 0.06, W * 0.8);
  glowA.addColorStop(0, p.glow);
  glowA.addColorStop(1, p.clear);
  ctx.fillStyle = glowA;
  ctx.fillRect(0, 0, W, H);

  const glowB = ctx.createRadialGradient(W * 0.92, H * 0.94, 10, W * 0.92, H * 0.94, W * 0.75);
  glowB.addColorStop(0, p.glow);
  glowB.addColorStop(1, p.clear);
  ctx.fillStyle = glowB;
  ctx.fillRect(0, 0, W, H);

  const cardX = 48;
  const cardY = 48;
  const cardW = W - 96;
  const cardH = H - 96;
  ctx.save();
  ctx.shadowColor = p.shadow;
  ctx.shadowBlur = 36;
  ctx.shadowOffsetY = 14;
  roundRectPath(ctx, cardX, cardY, cardW, cardH, 56);
  ctx.fillStyle = p.card;
  ctx.fill();
  ctx.restore();
  roundRectPath(ctx, cardX, cardY, cardW, cardH, 56);
  ctx.lineWidth = 2;
  ctx.strokeStyle = p.cardEdge;
  ctx.stroke();

  const padX = cardX + 30;
  const rightX = cardX + cardW - 30;
  const contentW = rightX - padX;

  ctx.font = '600 24px sans-serif';
  const badgeText = '拾光相册 · 实时相册';
  const badgeW = ctx.measureText(badgeText).width + 44;
  roundRectPath(ctx, padX, 104, badgeW, 50, 25);
  ctx.fillStyle = p.tintGold;
  ctx.fill();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = p.gold;
  ctx.fillText(badgeText, padX + 22, 130);

  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = p.ink;
  ctx.font = '700 56px sans-serif';
  const titleLines = wrapCanvasText(ctx, room.title || '拾光相册', contentW, 2);
  let y = 240;
  for (const line of titleLines) {
    ctx.fillText(line, padX, y);
    y += 70;
  }

  ctx.font = '400 26px sans-serif';
  ctx.fillStyle = p.inkSoft;
  const tagLines = wrapCanvasText(ctx, room.tagline || '实时收集现场照片，投票选出今天最动人的瞬间', contentW, 2);
  y = titleLines.length > 1 ? 372 : 306;
  for (const line of tagLines) {
    ctx.fillText(line, padX, y);
    y += 40;
  }

  const metaY = Math.max(436, y + 36);
  ctx.font = '600 26px sans-serif';
  ctx.fillStyle = p.ink;
  ctx.fillText(`${roomDate || ''} · ${Number(stats?.moments ?? room.moment_count ?? 0)} 张照片`, padX, metaY);
  ctx.textAlign = 'right';
  ctx.fillStyle = p.gold;
  ctx.fillText(MODE_LABELS[room.mode] || '实时相册', rightX, metaY);
  ctx.textAlign = 'left';

  const dividerY = metaY + 26;
  ctx.strokeStyle = p.line;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(padX, dividerY);
  ctx.lineTo(rightX, dividerY);
  ctx.stroke();

  const codeLabelY = dividerY + 52;
  if (room.code) {
    const codeText = String(room.code);
    ctx.font = '500 24px sans-serif';
    ctx.fillStyle = p.inkSoft;
    ctx.fillText('活动口令', padX, codeLabelY);
    ctx.font = codeText.length > 5 ? '700 46px sans-serif' : '700 62px sans-serif';
    ctx.fillStyle = p.gold;
    ctx.fillText(codeText, padX, codeLabelY + 68);
    ctx.textAlign = 'right';
    ctx.font = '400 23px sans-serif';
    ctx.fillStyle = p.inkSoft;
    ctx.fillText('扫码或输入口令', rightX, codeLabelY + 34);
    ctx.fillText('即可加入实时相册', rightX, codeLabelY + 68);
    ctx.textAlign = 'left';
  } else {
    ctx.font = '500 24px sans-serif';
    ctx.fillStyle = p.inkSoft;
    ctx.fillText('公开活动', padX, codeLabelY);
    ctx.font = '700 40px sans-serif';
    ctx.fillStyle = p.gold;
    ctx.fillText('扫码直达活动相册', padX, codeLabelY + 58);
  }

  const frameW = 448;
  const frameX = (W - frameW) / 2;
  const frameY = Math.max(636, dividerY + 158);
  const frameH = 398;
  roundRectPath(ctx, frameX, frameY, frameW, frameH, 36);
  ctx.fillStyle = p.qrBg;
  ctx.fill();
  ctx.strokeStyle = p.line;
  ctx.lineWidth = 2;
  ctx.stroke();

  const qrSize = 256;
  const qrX = (W - qrSize) / 2;
  const qrY = frameY + 26;
  if (qrImg) {
    ctx.drawImage(qrImg, qrX, qrY, qrSize, qrSize);
  } else {
    roundRectPath(ctx, qrX, qrY, qrSize, qrSize, 28);
    ctx.fillStyle = p.qrPlaceholderBg;
    ctx.fill();
    ctx.strokeStyle = p.line;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.fillStyle = p.qrInk;
    ctx.font = '700 34px sans-serif';
    ctx.fillText('小程序码', W / 2, qrY + 110);
    ctx.fillStyle = p.qrSoft;
    ctx.font = '400 22px sans-serif';
    ctx.fillText(qr && qr.mode === 'fallback' ? '开发模式 · 扫码直达' : '扫码直达活动相册', W / 2, qrY + 152);
    ctx.font = '400 19px sans-serif';
    ctx.fillText(String((qr && qr.scene) || room.slug || '').slice(0, 22), W / 2, qrY + 188);
    ctx.textAlign = 'left';
  }
  ctx.textAlign = 'center';
  ctx.font = '500 22px sans-serif';
  ctx.fillStyle = p.qrSoft;
  ctx.fillText('长按识别小程序码 · 直达活动相册', W / 2, frameY + frameH - 28);
  ctx.textAlign = 'left';

  ctx.font = '600 24px sans-serif';
  ctx.fillStyle = p.gold;
  ctx.fillText('拾光相册 · iMoments', padX, 1112);
  ctx.textAlign = 'right';
  ctx.font = '400 22px sans-serif';
  ctx.fillStyle = p.inkSoft;
  ctx.fillText('邀请你一起收集高光瞬间', rightX, 1112);
  ctx.textAlign = 'left';
}

function loadCanvasImage(canvas, src) {
  return new Promise(resolve => {
    if (!canvas || typeof canvas.createImage !== 'function' || !src) { resolve(null); return; }
    try {
      const img = canvas.createImage();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    } catch { resolve(null); }
  });
}

function dataUrlToFile(dataUrl, name) {
  const match = /^data:image\/(?:png|jpe?g);base64,(.+)$/i.exec(String(dataUrl || ''));
  if (!match) return Promise.resolve('');
  return new Promise(resolve => {
    try {
      const fs = wx.getFileSystemManager();
      const filePath = `${wx.env.USER_DATA_PATH}/${name}`;
      fs.writeFile({
        filePath, data: match[1], encoding: 'base64',
        success: () => resolve(filePath),
        fail: () => resolve(''),
      });
    } catch { resolve(''); }
  });
}

module.exports = {
  MODE_LABELS,
  roundRectPath,
  wrapCanvasText,
  drawInvitePoster,
  loadCanvasImage,
  dataUrlToFile,
};

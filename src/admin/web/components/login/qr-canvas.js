// 二维码画布组件：把服务端二维码图片重绘为圆角深色模块，隐藏定位图案与中心 Logo 区域。
import { $ } from '../../core/shared.js';

export function clearQrCanvas() {
  const canvas = $('#qrCanvas'); if (canvas) { const ctx = canvas.getContext('2d'); ctx && ctx.clearRect(0, 0, canvas.width, canvas.height); canvas.classList.add('hidden'); }
  const logo = $('#qrLogo'); if (logo) logo.classList.add('hidden');
}
export function renderQrCanvas(img) {
  const canvas = $('#qrCanvas'), logo = $('#qrLogo');
  if (!canvas || !img || !img.naturalWidth) return;
  const sw = img.naturalWidth, sh = img.naturalHeight;
  const tmp = document.createElement('canvas'); tmp.width = sw; tmp.height = sh;
  const tctx = tmp.getContext('2d', { willReadFrequently: true }); tctx.drawImage(img, 0, 0);
  let data;
  try { data = tctx.getImageData(0, 0, sw, sh).data; } catch { return; }
  const darkAt = (x, y) => { const i = (y * sw + x) * 4; return data[i] + data[i + 1] + data[i + 2] < 384; };
  let minX = sw, minY = sh, maxX = -1, maxY = -1;
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) if (darkAt(x, y)) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  if (maxX < 0) return;
  let run = 0; while (minX + run <= maxX && darkAt(minX + run, minY)) run++;
  const moduleEst = run / 7;
  const bboxW = maxX - minX + 1, bboxH = maxY - minY + 1;
  const N = Math.round(bboxW / moduleEst);
  if (N < 21 || N > 177 || Math.abs(N - bboxW / moduleEst) > 1.5) return;
  const cellX = bboxW / N, cellY = bboxH / N;
  const mat = Array.from({ length: N }, () => new Uint8Array(N));
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
    const x = Math.min(sw - 1, Math.max(0, Math.floor(minX + (c + 0.5) * cellX)));
    const y = Math.min(sh - 1, Math.max(0, Math.floor(minY + (r + 0.5) * cellY)));
    mat[r][c] = darkAt(x, y) ? 1 : 0;
  }
  const pad = 3, total = N + pad * 2, size = 720;
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, size, size);
  const cell = size / total, ox = pad * cell, oy = pad * cell;
  const inFinder = (r, c) => (r < 7 && c < 7) || (r < 7 && c >= N - 7) || (r >= N - 7 && c < 7);
  const logoR = Math.max(2, Math.floor(N * 0.11));
  const logoC = Math.floor((N - 1) / 2);
  const inLogo = (r, c) => Math.abs(r - logoC) <= logoR && Math.abs(c - logoC) <= logoR;
  ctx.fillStyle = '#0f172a';
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
    if (!mat[r][c] || inFinder(r, c) || inLogo(r, c)) continue;
    const x = ox + c * cell, y = oy + r * cell, padDot = cell * 0.07, w = cell - padDot * 2;
    ctx.beginPath(); ctx.roundRect(x + padDot, y + padDot, w, w, w * 0.44); ctx.fill();
  }
  const drawFinder = (r0, c0) => {
    const x = ox + c0 * cell, y = oy + r0 * cell, s = 7 * cell;
    ctx.fillStyle = '#0f172a'; ctx.beginPath(); ctx.roundRect(x, y, s, s, cell * 2.1); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.roundRect(x + cell, y + cell, s - 2 * cell, s - 2 * cell, cell * 1.4); ctx.fill();
    ctx.fillStyle = '#0f172a'; ctx.beginPath(); ctx.roundRect(x + 2 * cell, y + 2 * cell, s - 4 * cell, s - 4 * cell, cell * 0.75); ctx.fill();
  };
  drawFinder(0, 0); drawFinder(0, N - 7); drawFinder(N - 7, 0);
  canvas.classList.remove('hidden');
  logo.classList.remove('hidden');
}

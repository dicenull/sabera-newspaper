import { W, H, type TextElement } from './glass/vendor.ts';
import { SCREEN_LEVELS, type Screen } from './glass/screen-capture.ts';
import type { Metrics, Page } from './layout.ts';

type Box = Omit<TextElement, 'id'>;

function drawText(ctx: CanvasRenderingContext2D, e: Box, scale: number, color: string, { font, line }: Metrics) {
  const cols = Math.max(1, Math.floor(e.w / font)), chars = Array.from(e.text);
  ctx.fillStyle = color;
  ctx.font = `${font * scale * 0.92}px sans-serif`;
  ctx.textBaseline = 'top';
  for (let i = 0, row = 0; i < chars.length && (row + 1) * line <= e.h; i += cols, row++) {
    chars.slice(i, i + cols).forEach((ch, c) => ctx.fillText(ch, (e.x + c * font) * scale, (e.y + row * line) * scale));
  }
}

export function drawGlass(ctx: CanvasRenderingContext2D, elements: TextElement[], m: Metrics) {
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  for (const e of elements) {
    ctx.strokeStyle = '#2ecc40';
    ctx.strokeRect(e.x + 0.5, e.y + 0.5, e.w - 1, e.h - 1);
    drawText(ctx, e, 1, '#7dff8a', m);
  }
}

export function drawPage(canvas: HTMLCanvasElement, page: Page, scale: number, color: string, m: Metrics) {
  canvas.width = page.width * scale;
  canvas.height = page.height * scale;
  const ctx = canvas.getContext('2d')!;
  for (const a of page.items) {
    a.lines.forEach((ln, i) => drawText(ctx, { x: a.x, y: a.y + i * m.line, w: a.cols * m.font, h: m.line, text: ln.join('') }, scale, color, m));
  }
}

export function drawMap(ctx: CanvasRenderingContext2D, base: HTMLCanvasElement, vx: number, vy: number, scale: number, color: string) {
  ctx.canvas.width = base.width;
  ctx.canvas.height = base.height;
  ctx.drawImage(base, 0, 0);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.strokeRect(vx * scale, vy * scale, W * scale, H * scale);
}

export function drawScreen(canvas: HTMLCanvasElement, { width, height, levels }: Screen) {
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!, img = ctx.createImageData(width, height);
  levels.forEach((v, i) => img.data.set([0, Math.round((v * 255) / (SCREEN_LEVELS - 1)), 0, 255], i * 4));
  ctx.putImageData(img, 0, 0);
}

import { W, H, MAX_ELEMENTS, MAX_TEXT_BYTES, type TextElement } from './glass/vendor.ts';

export type Article = { title: string; body: string };
export type PageItem = { x: number; y: number; cols: number; lines: string[][] };
export type Page = { items: PageItem[]; width: number; height: number };
export type Metrics = { font: number; line: number };

const enc = new TextEncoder();

// shortcut: 全角1文字=1桁として扱う。半角を混ぜると折り返し位置がグラスとずれるので、本文は全角で書く
export function wrap(text: string, cols: number): string[][] {
  const lines: string[][] = [];
  for (const para of text.split('\n')) {
    const chars = Array.from(para);
    if (!chars.length) lines.push([]);
    for (let i = 0; i < chars.length; i += cols) lines.push(chars.slice(i, i + cols));
  }
  return lines;
}

export function layoutGrid(articles: Article[], { font, line }: Metrics, { cols = 34, perCol = 8, gapCols = 2 } = {}): Page {
  const n = Math.ceil(articles.length / perCol);
  const items: PageItem[] = [];
  let height = 0;
  for (let c = 0; c < n; c++) {
    let y = 0;
    for (const a of articles.slice(c * perCol, (c + 1) * perCol)) {
      const lines = wrap(`${a.title}　${a.body}`, cols);
      items.push({ x: c * (cols + gapCols) * font, y, cols, lines });
      y += (lines.length + 1) * line;
    }
    height = Math.max(height, y - line);
  }
  return { items, width: (n * (cols + gapCols) - gapCols) * font, height };
}

type Chunk = { x: number; y: number; w: number; h: number; text: string; bytes: number };

// 仕様の上限は 178 バイトだが、1 回の BLE 書き込みに収まれば実機は受け付ける
export function viewElements(page: Page, vx: number, vy: number, { font, line, maxBytes = MAX_TEXT_BYTES }: Metrics & { maxBytes?: number }): TextElement[] {
  const chunks: Chunk[] = [];
  for (const a of page.items) {
    const c0 = Math.max(0, Math.ceil((vx - a.x) / font));
    const c1 = Math.min(a.cols, Math.floor((vx + W - a.x) / font));
    if (c1 <= c0) continue;
    let cur: Chunk | null = null;
    a.lines.forEach((ln, i) => {
      const y = a.y + i * line - vy;
      const seg = ln.slice(c0, c1).join('');
      if (y < 0 || y + line > H || !seg) return void (cur = null);
      const bytes = enc.encode(seg).length;
      if (!cur || cur.bytes + bytes > maxBytes) {
        const x = a.x + c0 * font - vx;
        // 半文字分の余白: 実際の文字幅がわずかに大きくても1文字手前で折り返さないように
        cur = { x, y, w: Math.min(W - x, (c1 - c0) * font + (font >> 1)), h: 0, text: '', bytes: 0 };
        chunks.push(cur);
      }
      cur.text += seg;
      cur.bytes += bytes;
      cur.h += line;
      if (Array.from(seg).length < c1 - c0) cur = null;
    });
  }
  const dist = (c: Chunk) => Math.hypot(c.x + c.w / 2 - W / 2, c.y + c.h / 2 - H / 2);
  return chunks
    .sort((a, b) => dist(a) - dist(b))
    .slice(0, MAX_ELEMENTS)
    // 下に 1/4 行の余白: グラスの文字は行の高さより下へはみ出して描かれ、最終行の下端が切れるため
    .map(({ x, y, w, h, text }, id) => ({ id, x, y, w, h: Math.min(H - y, h + (line >> 2)), text }));
}

export const calibrationElements = ({ font, line }: Metrics): TextElement[] => [
  { id: 0, x: 0, y: 0, w: 10 * font + (font >> 1), h: 3 * line, text: '１２３４５６７８９０'.repeat(3) },
  { id: 1, x: 10 * font, y: 0, w: 6 * font + (font >> 1), h: 3 * line, text: 'ＡＢＣＤＥＦ'.repeat(3) },
  { id: 2, x: 0, y: 3 * line, w: 16 * font + (font >> 1), h: line, text: '４行目はここ　ＡＢＣＤＥＦ' },
];

export function diff(prev: TextElement[], next: TextElement[]): TextElement[] {
  const key = (e: TextElement) => `${e.x},${e.y},${e.w},${e.h},${e.text}`;
  const changed = next.filter(e => !prev[e.id] || key(prev[e.id]) !== key(e));
  const removed = prev.slice(next.length).map(e => ({ id: e.id, x: 0, y: 0, w: 0, h: 0, text: '' }));
  return [...changed, ...removed];
}

import assert from 'node:assert/strict';
import test from 'node:test';
import { canvasPackets, W, H, MAX_ELEMENTS, MAX_TEXT_BYTES } from '../src/glass/vendor.ts';
import { layoutGrid, viewElements, diff } from '../src/layout.ts';
import { ARTICLES, MAX_ARTICLE_BYTES } from '../src/news.ts';

const opts = { font: 24, line: 30, maxBytes: MAX_ARTICLE_BYTES };
const page = layoutGrid(ARTICLES, opts);
const enc = new TextEncoder();

test('紙面のどこを見ても、1 記事 1 要素で、画面内・8 個以内・上限バイト以内に収まる', () => {
  for (let vx = 0; vx <= page.width - W; vx += 37) {
    for (let vy = 0; vy <= page.height - H; vy += 23) {
      const els = viewElements(page, vx, vy, opts);
      const visible = page.items.filter(it => it.lines.some((ln, i) => {
        const y = it.y + i * 30 - vy;
        const c0 = Math.max(0, Math.ceil((vx - it.x) / 24)), c1 = Math.min(ln.length, Math.floor((vx + W - it.x) / 24));
        return y >= 0 && y + 30 <= H && c1 > c0;
      }));
      assert.equal(els.length, visible.length, `vx=${vx} vy=${vy}`);
      assert.ok(els.length <= MAX_ELEMENTS);
      for (const e of els) {
        assert.ok(e.x >= 0 && e.y >= 0 && e.x + e.w <= W && e.y + e.h <= H, JSON.stringify(e));
        assert.ok(enc.encode(e.text).length <= MAX_ARTICLE_BYTES);
      }
      for (const p of canvasPackets(els)) assert.ok(p.length - 5 <= Math.max(190, 3 + 9 + MAX_ARTICLE_BYTES));
    }
  }
});

test('8 本ずつ積んだ段が 3 段: 幅は (34×3 + 2×2) 桁、高さはいちばん長い段（記事の行と間の 7 行）', () => {
  assert.equal(page.items.length, 24);
  assert.equal(new Set(page.items.map(i => i.x)).size, 3);
  assert.equal(page.width, 106 * 24);
  const rows = [0, 8, 16].map(i => page.items.slice(i, i + 8).reduce((n, it) => n + it.lines.length, 7));
  assert.equal(page.height, Math.max(...rows) * 30);
});

test('どの記事も 1 要素（上限バイト）に収まり、全角だけで書かれている', () => {
  for (const it of page.items) {
    const text = it.lines.map(l => l.join('')).join('');
    assert.ok(enc.encode(text).length <= MAX_ARTICLE_BYTES, text);
    assert.ok(!/[\x00-\x7f]/.test(text), text);
  }
});

test('左上を見ると題字が先頭から出る', () => {
  assert.ok(viewElements(page, 0, 0, opts).some(e => e.text.startsWith('■日刊')));
});

test('上限を上げると、長い記事も 1 要素・1 パケットで送る', () => {
  const long = layoutGrid([{ title: '■長い記事', body: 'あ'.repeat(120) }], opts, { cols: 20 });
  const els = viewElements(long, 0, 0, { ...opts, maxBytes: 400 });
  assert.equal(els.length, 1);
  assert.ok(viewElements(long, 0, 0, { ...opts, maxBytes: MAX_TEXT_BYTES }).length > 1);
  const pkts = canvasPackets(els);
  assert.equal(pkts.length, 1);
  assert.equal(pkts[0].length, 5 + 3 + 9 + enc.encode(els[0].text).length);
});

test('差分: 変わらなければ送らず、減った ID は空テキストで消す', () => {
  const a = viewElements(page, 0, 0, opts);
  assert.deepEqual(diff(a, a), []);
  const removed = diff(a, a.slice(0, 1));
  assert.equal(removed.length, a.length - 1);
  assert.ok(removed.every(e => e.text === ''));
});

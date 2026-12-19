import assert from 'node:assert/strict';
import test from 'node:test';
import { screenCaptureRequest, decodeScreen, screenCapturer, LOG_CMD } from '../src/glass/screen-capture.ts';

function scap(w: number, h: number, px: number[], seqStart: number, seqEnd: number): number[] {
  const body: number[] = [];
  for (let i = 0; i < px.length; ) {
    let j = i;
    while (j < px.length && px[j] === px[i]) j++;
    for (let run = j - i; run > 0; ) {
      if (run <= 31) { body.push((px[i] << 5) | run); break; }
      const n = Math.min(run, 0xffff);
      body.push(px[i] << 5, n & 0xff, n >> 8);
      run -= n;
    }
    i = j;
  }
  const le = (n: number, k: number) => Array.from({ length: k }, (_, i) => (n >> (8 * i)) & 0xff);
  const str = (s: string) => [...s].map(c => c.charCodeAt(0));
  return [...str('SCAP'), 1, 1, ...le(w, 2), ...le(h, 2), ...le(seqStart, 4), 0, 0, ...body, ...str('SEND'), ...le(seqEnd, 4)];
}

const logPacket = (cmd: number, data: number[]) => {
  const payload = data.length ? [0x10, data.length & 0xff, data.length >> 8, ...data] : [];
  return [0x1d, cmd, 0x81, payload.length & 0xff, payload.length >> 8, ...payload];
};

function wire(shot: number[]): number[] {
  const out: number[] = [];
  for (let o = 0; o < shot.length; o += 100) out.push(...logPacket(LOG_CMD.TX, shot.slice(o, o + 100)));
  return [...out, ...logPacket(LOG_CMD.TX_END, [])];
}

const px = Array.from({ length: 64 * 48 }, (_, i) => (i < 1000 ? 0 : i % 7 === 0 ? 7 : 3));

function fakeGlass(responses: number[][]) {
  const sent: number[][] = [];
  const cap = screenCapturer(async p => {
    sent.push([...p]);
    const bytes = responses.shift() ?? [];
    setTimeout(() => { for (let o = 0; o < bytes.length; o += 20) cap.onLog(bytes.slice(o, o + 20)); });
  }, { timeoutMs: 50 });
  return { cap, sent };
}

test('要求はログサービスへの console code 0x30', () => {
  assert.deepEqual([...screenCaptureRequest()], [0x1d, 0x10, 0x81, 0x05, 0x00, 0x00, 0x02, 0x00, 0x30, 0x00]);
});

test('通知の切れ目がパケットとずれていても、画面を元どおりに組み立てる', async () => {
  const { cap, sent } = fakeGlass([wire(scap(64, 48, px, 4, 4))]);
  const shot = await cap.capture();
  assert.deepEqual([shot.width, shot.height, shot.torn], [64, 48, false]);
  assert.deepEqual([...shot.levels], px);
  assert.deepEqual(sent, [[...screenCaptureRequest()]]);
});

test('読んでいる途中で書き換わった画面は撮り直す', async () => {
  const { cap, sent } = fakeGlass([wire(scap(64, 48, px, 4, 6)), wire(scap(64, 48, px, 5, 5)), wire(scap(64, 48, px, 8, 8))]);
  const shot = await cap.capture();
  assert.equal(shot.torn, false);
  assert.equal(sent.length, 3);
});

test('応答がなければエラーにする', async () => {
  const { cap } = fakeGlass([]);
  await assert.rejects(cap.capture(), /応答がありません/);
});

test('途中が欠けた画面はエラーにする', () => {
  const shot = scap(64, 48, px, 4, 4);
  assert.throws(() => decodeScreen(Uint8Array.from([...shot.slice(0, 40), ...shot.slice(-8)])), /画素が足りません/);
});

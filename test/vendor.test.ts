import assert from 'node:assert/strict';
import test from 'node:test';
import { canvasPackets, imuStart, parse } from '../src/glass/vendor.ts';

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');

test('公式ドキュメントのサンプルと同じバイト列を作る', () => {
  assert.equal(hex(canvasPackets([{ id: 0, x: 16, y: 8, w: 240, h: 40, text: 'Hello' }])[0]), '011b801100020e000010000800f000280048656c6c6f');
  assert.equal(hex(imuStart()), '01198005000102000100');
});

test('1 回の通知に続けて入った IMU とキー操作を読み取る', () => {
  const imu = [0x01, 0x89, 0x80, 0x17, 0x00, 0x01, 0x14, 0x00, 0xe8, 0x03, 0, 0, ...Array(12).fill(0), 0x9c, 0xff, 0x2c, 0x01];
  const key = [0x01, 0x82, 0x80, 0x04, 0x00, 0x01, 0x01, 0x00, 0x01];
  assert.deepEqual(parse(Uint8Array.from([...imu, ...key])), [
    { type: 'imu', t: 1000, pitch: -10, yaw: 30 },
    { type: 'key', key: 1 },
  ]);
});

test('190 バイトに収まる要素はまとめ、超える要素は 1 個だけでパケットにする', () => {
  const el = (id: number, n: number) => ({ id, x: 0, y: 0, w: 10, h: 10, text: 'あ'.repeat(n) });
  assert.equal(canvasPackets([el(0, 20), el(1, 20)]).length, 1);
  const big = canvasPackets([el(0, 100), el(1, 20)]);
  assert.equal(big.length, 2);
  assert.equal(big[0].length, 5 + 3 + 9 + 300);
});

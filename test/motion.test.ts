import assert from 'node:assert/strict';
import test from 'node:test';
import { trackPose, ease, angleDiff, driftRate, recalibrate, driftOffset, NO_DRIFT } from '../src/motion.ts';

const po = { tau: 0.05, leadMs: 100, deadDeg: 0.5 };

test('静止時の ±0.3° の揺れでは出力が動かない', () => {
  let s = trackPose(null, 10, 0, po);
  for (let i = 0; i < 200; i++) s = trackPose(s, 10 + (i % 2 ? 0.3 : -0.3), 0.02, po);
  assert.equal(s.predicted, 10);
});

test('30°/s で 1 秒回すと、生の角度より「先読み − 平滑化の遅れ − 遊び」= 1° 先にいる', () => {
  let s = trackPose(null, 10, 0, po);
  for (let i = 1; i <= 50; i++) s = trackPose(s, 10 + i * 0.6, 0.02, po);
  assert.ok(Math.abs(s.predicted - 41) < 0.5, String(s.predicted));
});

test('180° をまたいでも飛ばない', () => {
  let w = trackPose(null, 179, 0, po);
  for (let i = 1; i <= 10; i++) w = trackPose(w, ((179 + i + 180) % 360) - 180, 0.02, po);
  assert.ok(Math.abs(angleDiff(w.predicted, 189)) < 3, String(w.predicted));
});

const drifting = Array.from({ length: 150 }, (_, i) => ({ t: i * 20, a: angleDiff(179.5 + 0.2 * i * 0.02 + (i % 2 ? 0.1 : -0.1), 0) }));

test('ドリフト: 静止データから流れる速さを求め、途中で首を動かすと誤差が大きく出る', () => {
  const dr = driftRate(drifting);
  assert.ok(Math.abs(dr.rate - 0.2) < 0.02, String(dr.rate));
  assert.ok(dr.maxErr < 0.2);
  assert.ok(driftRate(drifting.map((s, i) => (i > 75 ? { ...s, a: s.a + 5 } : s))).maxErr > 1);
});

test('ドリフト補正: 測った速さを足し、切り替えた瞬間の補正量は変えない。動いていたら null', () => {
  const samples = drifting.map(s => ({ t: s.t, yaw: s.a, pitch: 0 }));
  const d = recalibrate(NO_DRIFT, samples, 3000, 1.5);
  assert.ok(d);
  assert.ok(Math.abs(d.rate.yaw - 0.2) < 0.02);
  assert.equal(driftOffset(d, 'yaw', 3000), driftOffset(NO_DRIFT, 'yaw', 3000));
  const moved = samples.map((s, i) => (i > 75 ? { ...s, yaw: s.yaw + 5 } : s));
  assert.equal(recalibrate(NO_DRIFT, moved, 3000, 1.5), null);
});

test('表示位置は目標へ近づき、0.5px 未満で止まる', () => {
  let x = 0;
  for (let i = 0; i < 100; i++) x = ease(x, 100, 1 / 60, 0.08);
  assert.equal(x, 100);
});

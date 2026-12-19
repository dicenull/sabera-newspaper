export type Pose = { raw: number; angle: number; vel: number; predicted: number };
export type PoseOpts = { tau: number; leadMs: number; deadDeg: number };

export const angleDiff = (a: number, b: number) => ((a - b + 540) % 360) - 180;
export const still = (a: number): Pose => ({ raw: a, angle: a, vel: 0, predicted: a });

export function trackPose(s: Pose | null, raw: number, dt: number, { tau, leadMs, deadDeg }: PoseOpts): Pose {
  if (!s) return still(raw);
  if (!(dt > 0)) return s;
  const k = 1 - Math.exp(-dt / tau);
  const angle = s.angle + angleDiff(raw, s.angle) * k;
  // 角速度は生値の差分だと揺れで暴れ、先読みで増幅されるので、平滑化後の角度からさらに遅く求める
  const vel = s.vel + ((angle - s.angle) / dt - s.vel) * (1 - Math.exp(-dt / (3 * tau)));
  const d = angleDiff(angle + (vel * leadMs) / 1000, s.predicted);
  const predicted = Math.abs(d) <= deadDeg ? s.predicted : s.predicted + d - Math.sign(d) * deadDeg;
  return { raw, angle, vel, predicted };
}

export function driftRate(samples: { t: number; a: number }[]): { rate: number; maxErr: number } {
  const xs: number[] = [], ys: number[] = [];
  let y = samples[0].a;
  samples.forEach((s, i) => {
    if (i) y += angleDiff(s.a, samples[i - 1].a);
    xs.push((s.t - samples[0].t) / 1000);
    ys.push(y);
  });
  const n = xs.length, mx = xs.reduce((p, v) => p + v) / n, my = ys.reduce((p, v) => p + v) / n;
  let sxy = 0, sxx = 0;
  xs.forEach((x, i) => { sxy += (x - mx) * (ys[i] - my); sxx += (x - mx) ** 2; });
  const rate = sxx ? sxy / sxx : 0;
  const maxErr = Math.max(...xs.map((x, i) => Math.abs(ys[i] - (my + rate * (x - mx)))));
  return { rate, maxErr };
}

type Axes = { yaw: number; pitch: number };
export type Drift = { t0: number; off: Axes; rate: Axes };
export const NO_DRIFT: Drift = { t0: 0, off: { yaw: 0, pitch: 0 }, rate: { yaw: 0, pitch: 0 } };

export const driftOffset = (d: Drift, k: keyof Axes, t: number) => d.off[k] + (d.rate[k] * (t - d.t0)) / 1000;

export function recalibrate(d: Drift, samples: ({ t: number } & Axes)[], t: number, maxErr: number): Drift | null {
  const fit = (k: keyof Axes) => driftRate(samples.map(s => ({ t: s.t, a: s[k] })));
  const y = fit('yaw'), p = fit('pitch');
  if (Math.max(y.maxErr, p.maxErr) > maxErr) return null;
  return {
    t0: t,
    off: { yaw: driftOffset(d, 'yaw', t), pitch: driftOffset(d, 'pitch', t) },
    rate: { yaw: d.rate.yaw + y.rate, pitch: d.rate.pitch + p.rate },
  };
}

export function ease(cur: number, target: number, dt: number, tau: number): number {
  const next = cur + (target - cur) * (1 - Math.exp(-dt / tau));
  return Math.abs(target - next) < 0.5 ? target : next;
}

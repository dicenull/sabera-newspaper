import { W, H, KEY, imuStart, imuStop, canvasClear, canvasClose, canvasPackets, parse, type TextElement } from './glass/vendor.ts';
import { screenCapturer, type ScreenCapturer } from './glass/screen-capture.ts';
import { layoutGrid, viewElements, calibrationElements, diff, type Page } from './layout.ts';
import { angleDiff, trackPose, still, ease, driftOffset, recalibrate, NO_DRIFT, type Pose, type Drift } from './motion.ts';
import { drawGlass, drawPage, drawMap, drawScreen } from './preview.ts';
import { connectGlass, type GlassLink } from './ble.ts';
import { ARTICLES } from './news.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const input = (id: string) => $<HTMLInputElement>(id);
const button = (id: string) => $<HTMLButtonElement>(id);
const cssVar = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const message = (err: unknown) => (err instanceof Error ? err.message : String(err));
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const setStatus = (s: string) => ($('status').textContent = s);
const setNotice = (s: string) => ($('notice').textContent = s);

const MAP_MAX_W = 1100, CAL_MS = 3000, CAL_MAX_ERR = 1.5, KEY_STEP_DEG = 2;
const glassCtx = $<HTMLCanvasElement>('glass').getContext('2d')!;
const mapCtx = $<HTMLCanvasElement>('map').getContext('2d')!;
const mapBase = document.createElement('canvas');

function readInputs() {
  const num = (id: string) => +input(id).value;
  return {
    font: num('font'), line: num('line'), maxBytes: num('maxBytes'), ppd: num('ppd'),
    sx: input('invX').checked ? -1 : 1, sy: input('invY').checked ? 1 : -1,
    leadMs: num('lead'), tau: num('tau') / 1000, deadDeg: num('dead'), gapMs: num('gap'),
    calib: input('calib').checked,
  };
}

type Point = { x: number; y: number };
type Angles = { yaw: number; pitch: number };

let opts = readInputs(), page: Page, mapScale = 1;
let elements: TextElement[] = [], dirty = true, shown: Point | null = null;
let poseYaw: Pose | null = null, posePitch: Pose | null = null, ref: Angles | null = null, lastImuT: number | null = null;
let drift: Drift = NO_DRIFT, calSamples: ({ t: number } & Angles)[] | null = null;
let link: GlassLink | null = null, capturer: ScreenCapturer | null = null;
let sent: TextElement[] = [], sending = false, frameMs = 0;

function applyOpts() {
  opts = readInputs();
  page = layoutGrid(ARTICLES, opts);
  mapScale = Math.min(0.35, MAP_MAX_W / page.width);
  drawPage(mapBase, page, mapScale, cssVar('--color-on-surface-variant'), opts);
  $('calibHelp').hidden = !opts.calib;
  dirty = true;
}

function target(): Point {
  const d = ref && poseYaw && posePitch ? { yaw: angleDiff(poseYaw.predicted, ref.yaw), pitch: posePitch.predicted - ref.pitch } : { yaw: 0, pitch: 0 };
  const axis = (max: number, deg: number) => (max < 0 ? max / 2 : clamp(max / 2 + deg * opts.ppd, 0, max));
  return { x: axis(page.width - W, opts.sx * d.yaw), y: axis(page.height - H, opts.sy * d.pitch) };
}

function render(view: Point) {
  const vx = Math.round(view.x), vy = Math.round(view.y);
  elements = opts.calib ? calibrationElements(opts) : viewElements(page, vx, vy, opts);
  drawGlass(glassCtx, elements, opts);
  drawMap(mapCtx, mapBase, vx, vy, mapScale, cssVar('--color-primary'));
  flush();
}

let lastFrame = performance.now();
function tick(now: number) {
  const dt = (now - lastFrame) / 1000;
  lastFrame = now;
  const t = target(), prev = shown;
  const next = prev ? { x: ease(prev.x, t.x, dt, opts.tau), y: ease(prev.y, t.y, dt, opts.tau) } : t;
  shown = next;
  if (dirty || !prev || Math.round(prev.x) !== Math.round(next.x) || Math.round(prev.y) !== Math.round(next.y)) {
    dirty = false;
    render(next);
  }
  requestAnimationFrame(tick);
}

async function flush() {
  if (!link || sending) return;
  sending = true;
  try {
    for (let d; link && (d = diff(sent, elements)).length;) {
      const next = elements, t0 = performance.now();
      for (const p of canvasPackets(d)) await link.write(p);
      sent = next;
      const took = performance.now() - t0;
      frameMs += (took - frameMs) * 0.2;
      // グラスの描画は BLE の書き込み完了より遅い。間を空けずに送ると表示待ちが溜まって遅れが広がる
      await new Promise(r => setTimeout(r, Math.max(0, opts.gapMs - took)));
    }
  } catch (err) {
    setStatus(`送信エラー: ${message(err)}`);
  } finally {
    sending = false;
  }
}

function recenter() {
  ref = poseYaw && posePitch ? { yaw: poseYaw.predicted, pitch: posePitch.predicted } : null;
}

function startCalibration() {
  if (!link) return setNotice('グラスに接続してから実行してください');
  calSamples = [];
  setNotice('ドリフト補正中: 3秒間、頭を動かさないでください…');
}

function finishCalibration(samples: ({ t: number } & Angles)[], t: number) {
  calSamples = null;
  const next = recalibrate(drift, samples, t, CAL_MAX_ERR);
  if (!next) return setNotice('途中で頭が動いたようです。もう一度ドリフト補正をしてください');
  drift = next;
  recenter();
  setNotice(`ドリフト補正済み: yaw ${(drift.rate.yaw * 60).toFixed(1)}°/分、pitch ${(drift.rate.pitch * 60).toFixed(1)}°/分 を差し引いています`);
}

function onImu(m: { t: number; yaw: number; pitch: number }) {
  const yaw = m.yaw - driftOffset(drift, 'yaw', m.t), pitch = m.pitch - driftOffset(drift, 'pitch', m.t);
  if (calSamples) {
    calSamples.push({ t: m.t, yaw, pitch });
    if (m.t - calSamples[0].t >= CAL_MS) finishCalibration(calSamples, m.t);
  }
  const dt = lastImuT === null ? 0 : (m.t - lastImuT) / 1000;
  lastImuT = m.t;
  poseYaw = trackPose(poseYaw, yaw, dt, opts);
  posePitch = trackPose(posePitch, pitch, dt, opts);
  if (!ref) recenter();
  setStatus(`接続中　yaw ${m.yaw.toFixed(1)}°　pitch ${m.pitch.toFixed(1)}°　1フレームの送信 ${Math.round(frameMs)}ms`);
}

function onVendor(bytes: Uint8Array) {
  for (const m of parse(bytes)) {
    if (m.type === 'imu') onImu(m);
    else if (m.type === 'key' && m.key === KEY.TAP) recenter();
    else if (m.type === 'key' && m.key === KEY.DOUBLE_TAP) startCalibration();
  }
}

async function connect() {
  if (!navigator.bluetooth) return setStatus('このブラウザは Web Bluetooth に対応していません（Android の Chrome などで開いてください）');
  try {
    setStatus('グラスを選んでください');
    link = await connectGlass({
      onSelected: () => setStatus('接続しています…'),
      onVendor,
      onLog: bytes => capturer?.onLog(bytes),
      onDisconnect: onDisconnected,
    });
    capturer = link.writeLog && screenCapturer(link.writeLog);
    sent = [];
    poseYaw = posePitch = ref = lastImuT = calSamples = null;
    drift = NO_DRIFT;
    await link.write(canvasClear());
    await link.write(imuStart());
    button('connect').disabled = true;
    button('disconnect').disabled = false;
    button('capture').disabled = !capturer;
    setStatus('接続しました。IMU を待っています…');
    dirty = true;
  } catch (err) {
    link = null;
    setStatus(`接続できませんでした: ${message(err)}`);
  }
}

async function disconnect() {
  try {
    await link?.write(imuStop());
    await link?.write(canvasClose());
  } finally {
    link?.disconnect();
  }
}

function onDisconnected() {
  capturer?.abort(new Error('切断しました'));
  link = capturer = null;
  button('connect').disabled = false;
  button('disconnect').disabled = true;
  button('capture').disabled = true;
  setStatus('切断しました');
}

async function captureScreen() {
  if (!capturer) return;
  button('capture').disabled = true;
  setNotice('画面を撮っています…');
  try {
    const shot = await capturer.capture();
    const canvas = $<HTMLCanvasElement>('shotCanvas'), save = $<HTMLAnchorElement>('shotSave');
    drawScreen(canvas, shot);
    save.href = canvas.toDataURL('image/png');
    save.download = `sabera-${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}.png`;
    $<HTMLDialogElement>('shot').showModal();
    setNotice(shot.torn ? '撮っている間に画面が動き続けました。止まった画面で撮り直してください' : `画面を撮りました（${shot.width}×${shot.height}）`);
  } catch (err) {
    setNotice(`画面を撮れませんでした: ${message(err)}`);
  } finally {
    button('capture').disabled = !capturer;
  }
}

const root = document.documentElement;
const themeLabel = () => ($('theme').textContent = root.dataset.theme === 'dark' ? 'ライトにする' : 'ダークにする');
$('theme').onclick = () => {
  root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
  localStorage.setItem('theme', root.dataset.theme);
  themeLabel();
  applyOpts();
};

function turn(dx: number, dy: number) {
  if (!poseYaw || !posePitch) {
    poseYaw = posePitch = still(0);
    ref = { yaw: 0, pitch: 0 };
  }
  poseYaw = still(poseYaw.predicted + dx * opts.sx);
  posePitch = still(posePitch.predicted + dy * opts.sy);
}
const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-KEY_STEP_DEG, 0], ArrowRight: [KEY_STEP_DEG, 0], ArrowUp: [0, -KEY_STEP_DEG], ArrowDown: [0, KEY_STEP_DEG],
};
addEventListener('keydown', e => {
  const d = ARROWS[e.key];
  if (!d || (e.target as HTMLElement).tagName === 'INPUT') return;
  e.preventDefault();
  turn(...d);
});
$('glass').addEventListener('pointermove', e => {
  if (e.buttons) turn(-e.movementX / opts.ppd, -e.movementY / opts.ppd);
});

button('connect').onclick = connect;
button('disconnect').onclick = disconnect;
button('recenter').onclick = recenter;
button('drift').onclick = startCalibration;
button('capture').onclick = captureScreen;
for (const id of ['font', 'line', 'maxBytes', 'ppd', 'invX', 'invY', 'lead', 'tau', 'dead', 'gap', 'calib']) input(id).oninput = applyOpts;

themeLabel();
applyOpts();
requestAnimationFrame(tick);

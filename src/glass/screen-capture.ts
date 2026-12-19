import type { Bytes } from './vendor.ts';

export const LOG_SERVICE = 'e49a4001-f69a-11e8-8eb2-f2801f1b9fd1';
export const LOG_RX = 'e49a4002-f69a-11e8-8eb2-f2801f1b9fd1';
export const LOG_TX = 'e49a4003-f69a-11e8-8eb2-f2801f1b9fd1';
export const LOG_CMD = { TX: 0xf0, TX_END: 0xf1 } as const;
export const SCREEN_LEVELS = 8;
const LOG_SVC = 0x1d, LOG_PARAM = 0x81, LOG_MAX_PARAM = 512, LOG_TLV_SCREEN = 0x10;

export type Screen = { width: number; height: number; levels: Uint8Array; torn: boolean };
export type LogPacket = { cmd: number; payload: number[] };

export const screenCaptureRequest = (): Bytes => Uint8Array.from([LOG_SVC, 0x10, LOG_PARAM, 0x05, 0x00, 0x00, 0x02, 0x00, 0x30, 0x00]);

export function logParser(): (bytes: ArrayLike<number>) => LogPacket[] {
  let buf: number[] = [];
  return bytes => {
    buf.push(...Array.from(bytes));
    const out: LogPacket[] = [];
    for (;;) {
      while (buf.length >= 3 && !(buf[0] === LOG_SVC && buf[2] === LOG_PARAM)) buf.shift();
      if (buf.length < 5) break;
      const n = buf[3] | (buf[4] << 8);
      if (n > LOG_MAX_PARAM) { buf.shift(); continue; }
      if (buf.length < 5 + n) break;
      out.push({ cmd: buf[1], payload: buf.slice(5, 5 + n) });
      buf = buf.slice(5 + n);
    }
    return out;
  };
}

export function screenChunks(payload: number[]): number[] {
  const out: number[] = [];
  for (let o = 0; o + 3 <= payload.length; ) {
    const n = payload[o + 1] | (payload[o + 2] << 8);
    if (payload[o] === LOG_TLV_SCREEN) out.push(...payload.slice(o + 3, o + 3 + n));
    o += 3 + n;
  }
  return out;
}

const ascii = (b: Uint8Array, o: number) => String.fromCharCode(...b.slice(o, o + 4));
const le16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const le32 = (b: Uint8Array, o: number) => (le16(b, o) | (le16(b, o + 2) << 16)) >>> 0;

export function decodeScreen(b: Uint8Array): Screen {
  if (b.length < 24 || ascii(b, 0) !== 'SCAP') throw new Error('先頭が SCAP ではありません');
  if (b[4] !== 1 || b[5] !== 1) throw new Error(`知らない形式です（ver=${b[4]} fmt=${b[5]}）`);
  if (ascii(b, b.length - 8) !== 'SEND') throw new Error('末尾が欠けています');
  const width = le16(b, 6), height = le16(b, 8), seqStart = le32(b, 10), seqEnd = le32(b, b.length - 4);
  const levels = new Uint8Array(width * height);
  let pos = 0;
  for (let i = 16, end = b.length - 8; i < end; ) {
    const level = b[i] >> 5;
    let run = b[i++] & 0x1f;
    if (run === 0) {
      if (i + 2 > end) throw new Error('長い連長の途中で切れています');
      run = le16(b, i);
      i += 2;
    }
    if (pos + run > levels.length) throw new Error('画素が多すぎます');
    levels.fill(level, pos, pos + run);
    pos += run;
  }
  if (pos !== levels.length) throw new Error(`画素が足りません（${pos} / ${levels.length}）`);
  return { width, height, levels, torn: seqStart !== seqEnd || (seqStart & 1) === 1 };
}

export type ScreenCapturer = {
  onLog(bytes: ArrayLike<number>): void;
  abort(err: Error): void;
  capture(): Promise<Screen>;
};

export function screenCapturer(
  writeLog: (p: Bytes) => Promise<void>,
  { timeoutMs = 30000, tries = 3 } = {},
): ScreenCapturer {
  const feed = logParser();
  let buf: number[] = [];
  let wait: { done: () => void; fail: (err: Error) => void } | null = null;

  async function once(): Promise<Screen> {
    buf = [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await new Promise<void>((done, fail) => {
        wait = { done, fail };
        timer = setTimeout(() => fail(new Error('応答がありません（画面キャプチャは開発用ファームウェアでだけ使えます）')), timeoutMs);
        writeLog(screenCaptureRequest()).catch(fail);
      });
    } finally {
      clearTimeout(timer);
      wait = null;
    }
    return decodeScreen(Uint8Array.from(buf));
  }

  return {
    onLog(bytes) {
      for (const m of feed(bytes)) {
        if (m.cmd === LOG_CMD.TX) buf.push(...screenChunks(m.payload));
        else if (m.cmd === LOG_CMD.TX_END) wait?.done();
      }
    },
    abort: err => wait?.fail(err),
    async capture() {
      let shot = await once();
      for (let i = 1; i < tries && shot.torn; i++) shot = await once();
      return shot;
    },
  };
}

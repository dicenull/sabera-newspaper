// https://sdk.sabera.glass/bluetooth-commands.html
export const SERVICE = 'f48a23c0-f69a-11e8-8eb2-f2801f1b9fd1';
export const TX = 'f48a24c1-f69a-11e8-8eb2-f2801f1b9fd1';
export const RX = 'f48a25c2-f69a-11e8-8eb2-f2801f1b9fd1';
export const W = 576, H = 360, MAX_ELEMENTS = 8, MAX_TEXT_BYTES = 178, MAX_PAYLOAD = 190;
export const KEY = { TAP: 1, DOUBLE_TAP: 2, HOLD: 3 } as const;

export type Bytes = Uint8Array<ArrayBuffer>;
export type TextElement = { id: number; x: number; y: number; w: number; h: number; text: string };
export type GlassMessage =
  | { type: 'imu'; t: number; pitch: number; yaw: number }
  | { type: 'key'; key: number }
  | { type: 'other'; cmd: number };

const enc = new TextEncoder();
const u16 = (n: number) => [n & 0xff, (n >> 8) & 0xff];
const tlv = (type: number, bytes: ArrayLike<number>) => [type, ...u16(bytes.length), ...Array.from(bytes)];
const packet = (cmd: number, payload: number[]): Bytes => Uint8Array.from([0x01, cmd, 0x80, ...u16(payload.length), ...payload]);

export const imuStart = () => packet(0x19, tlv(1, u16(1)));
export const imuStop = () => packet(0x19, tlv(1, u16(0)));
export const canvasClose = () => packet(0x1b, tlv(1, u16(0)));
export const canvasClear = () => packet(0x1b, tlv(1, u16(1)));

const textTlv = ({ id, x, y, w, h, text }: TextElement) =>
  tlv(2, [id, ...u16(x), ...u16(y), ...u16(w), ...u16(h), ...enc.encode(text)]);

export function canvasPackets(elements: TextElement[]): Bytes[] {
  const out: Bytes[] = [];
  let cur: number[] = [];
  for (const e of elements) {
    const t = textTlv(e);
    if (cur.length && cur.length + t.length > MAX_PAYLOAD) {
      out.push(packet(0x1b, cur));
      cur = [];
    }
    cur.push(...t);
  }
  if (cur.length) out.push(packet(0x1b, cur));
  return out;
}

export function parse(bytes: Uint8Array): GlassMessage[] {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: GlassMessage[] = [];
  for (let o = 0; o + 5 <= bytes.length && bytes[o] === 0x01;) {
    const cmd = bytes[o + 1], len = dv.getUint16(o + 3, true), v = o + 8;
    if (cmd === 0x89 && len >= 23) {
      out.push({ type: 'imu', t: dv.getUint32(v, true), pitch: dv.getInt16(v + 16, true) / 10, yaw: dv.getInt16(v + 18, true) / 10 });
    } else if (cmd === 0x82 && len >= 4) {
      out.push({ type: 'key', key: bytes[v] });
    } else {
      out.push({ type: 'other', cmd });
    }
    o += 5 + len;
  }
  return out;
}

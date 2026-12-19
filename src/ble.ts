import { SERVICE, TX, RX, type Bytes } from './glass/vendor.ts';
import { LOG_SERVICE, LOG_RX, LOG_TX } from './glass/screen-capture.ts';

export type GlassLink = {
  write(p: Bytes): Promise<void>;
  writeLog: ((p: Bytes) => Promise<void>) | null;
  disconnect(): void;
};

type Handlers = {
  onSelected(): void;
  onVendor(bytes: Uint8Array): void;
  onLog(bytes: Uint8Array): void;
  onDisconnect(): void;
};

async function subscribe(ch: BluetoothRemoteGATTCharacteristic, on: (bytes: Uint8Array) => void) {
  ch.addEventListener('characteristicvaluechanged', () => {
    const v = ch.value!;
    on(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
  });
  await ch.startNotifications();
}

async function connectLog(server: BluetoothRemoteGATTServer, onLog: Handlers['onLog']) {
  try {
    const svc = await server.getPrimaryService(LOG_SERVICE);
    const rx = await svc.getCharacteristic(LOG_RX);
    await subscribe(await svc.getCharacteristic(LOG_TX), onLog);
    return (p: Bytes) => rx.writeValueWithResponse(p);
  } catch {
    return null;
  }
}

export async function connectGlass(h: Handlers): Promise<GlassLink> {
  const device = await navigator.bluetooth.requestDevice({ filters: [{ namePrefix: 'SABERA_H5' }], optionalServices: [SERVICE, LOG_SERVICE] });
  device.addEventListener('gattserverdisconnected', h.onDisconnect);
  h.onSelected();
  const server = await device.gatt!.connect();
  const svc = await server.getPrimaryService(SERVICE);
  const tx = await svc.getCharacteristic(TX);
  await subscribe(await svc.getCharacteristic(RX), h.onVendor);
  return {
    write: p => (tx.properties.write ? tx.writeValueWithResponse(p) : tx.writeValueWithoutResponse(p)),
    writeLog: await connectLog(server, h.onLog),
    disconnect: () => device.gatt!.disconnect(),
  };
}

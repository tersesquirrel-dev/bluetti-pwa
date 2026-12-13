/**
 * The GATT link over Web Bluetooth: requests are written to FF02, responses arrive as
 * notifications on FF01 (as the Android app's GattTransport). Web Bluetooth queues
 * GATT operations itself and negotiates the MTU on its own.
 */
import { StationError, type StationTransport } from "../protocol/client";

export const SERVICE_UUID = 0xff00;
export const NOTIFY_UUID = "0000ff01-0000-1000-8000-00805f9b34fb";
export const WRITE_UUID = "0000ff02-0000-1000-8000-00805f9b34fb";

/** Name prefixes of every supported model, for the browser's station chooser. */
export const NAME_PREFIXES = ["AC", "AP", "EB", "EL", "EP", "PR", "E200", "Elite", "Handsfree"];

export class WebBluetoothTransport implements StationTransport {
  private notifyChar: BluetoothRemoteGATTCharacteristic | null = null;
  private writeChar: BluetoothRemoteGATTCharacteristic | null = null;
  private onValue: ((e: Event) => void) | null = null;
  private onGone: (() => void) | null = null;

  constructor(private readonly device: BluetoothDevice) {}

  get isConnected(): boolean {
    return !!this.device.gatt?.connected && this.writeChar !== null;
  }

  async open(onNotify: (d: Uint8Array) => void, onDisconnect: () => void): Promise<void> {
    const gatt = this.device.gatt;
    if (!gatt) throw new StationError("Cannot connect: no GATT server");
    const server = await withTimeout(gatt.connect(), 20_000, "Cannot connect: the station did not answer");
    try {
      const service = await server.getPrimaryService(SERVICE_UUID);
      this.notifyChar = await service.getCharacteristic(NOTIFY_UUID);
      this.writeChar = await service.getCharacteristic(WRITE_UUID);
    } catch {
      server.disconnect();
      throw new StationError("Not a Bluetti station, or it refused notifications");
    }
    this.onValue = (e) => {
      const v = (e.target as BluetoothRemoteGATTCharacteristic).value;
      if (v) onNotify(new Uint8Array(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength)));
    };
    this.onGone = () => {
      this.detach();
      onDisconnect();
    };
    this.notifyChar.addEventListener("characteristicvaluechanged", this.onValue);
    this.device.addEventListener("gattserverdisconnected", this.onGone);
    try {
      await this.notifyChar.startNotifications();
    } catch {
      await this.close();
      throw new StationError("Not a Bluetti station, or it refused notifications");
    }
  }

  async write(data: Uint8Array): Promise<void> {
    const c = this.writeChar;
    if (!c || !this.device.gatt?.connected) throw new StationError("Not connected");
    await c.writeValueWithResponse(data);
  }

  async close(): Promise<void> {
    this.detach();
    if (this.device.gatt?.connected) this.device.gatt.disconnect();
  }

  private detach() {
    if (this.onValue) this.notifyChar?.removeEventListener("characteristicvaluechanged", this.onValue);
    if (this.onGone) this.device.removeEventListener("gattserverdisconnected", this.onGone);
    this.onValue = null;
    this.onGone = null;
    this.writeChar = null;
    this.notifyChar = null;
  }
}

function withTimeout<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise((res, rej) => {
    const t = setTimeout(() => rej(new StationError(message)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        res(v);
      },
      (e) => {
        clearTimeout(t);
        rej(e);
      },
    );
  });
}

/** Whether this browser has Web Bluetooth at all. */
export function hasWebBluetooth(): boolean {
  return typeof navigator !== "undefined" && "bluetooth" in navigator;
}

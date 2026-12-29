export interface DataTarget {
  pos?: number;
  output?: number;
  key: string;
  invalid?: boolean;
}

export function dataTarget(keys: string[], count: number): DataTarget | null {
  if (!keys.length) { return null; }
  const key = keys[0];
  if (keys.length !== 1) { return { key: '', invalid: true }; }
  if (key === 'all') { return { key }; }
  const match = /^([1-9]\d{0,8})(?::(0|[1-9]\d{0,8}))?$/.exec(key);
  if (!match || Number(match[1]) >= count) { return { key, invalid: true }; }
  return { key, pos: Number(match[1]), output: match[2] === undefined ? undefined : Number(match[2]) };
}

export function dataBand(size: number): number {
  if (!Number.isSafeInteger(size) || size < 0) { return -1; }
  return size === 0 ? 0 : size < 256 ? 1 : size < 512 ? 2 : 3;
}

// A marker locates a candidate only. File and commitment checks are opt-in.
export function nftMarker(packet: unknown): boolean {
  return typeof packet === 'string' && packet.length > 10 && packet.length <= 2097152 &&
    packet.length % 2 === 0 && /^0363617453/i.test(packet) && !/[^a-f0-9]/i.test(packet);
}

// Only link a contiguous suffix. Multiple push chunks have no single body range.
export function contentStart(packet: string, file: string, base: number): number | null {
  if (!Number.isSafeInteger(base) || base < 0 || !nftMarker(packet) || !file || file.length % 2 ||
      !packet.endsWith(file) || file.length >= packet.length || !Number.isSafeInteger(base + packet.length / 2)) {
    return null;
  }
  return base + (packet.length - file.length) / 2;
}

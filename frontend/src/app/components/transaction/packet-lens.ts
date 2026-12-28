// Only accept a contiguous, unencoded CAT NFT body. Offsets are relative to the first data byte.
export interface Slice {
  start: number;
  size: number;
}

export interface ImageSlices {
  meta: Slice;
  mime: Slice;
  body: Slice;
  type: string;
}

export function imageSlices(packet: string): ImageSlices | null {
  if (!packet || packet.length > 2097152 || packet.length % 2 || !/^[0-9a-f]+$/i.test(packet)) { return null; }
  const data = packet.toLowerCase();
  if (!data.startsWith('0363617453')) { return null; }
  const size = data.length / 2;
  let at = 5;
  const read = (): number => {
    const pos = at++ * 2;
    return parseInt(data.slice(pos, pos + 2), 16);
  };
  const push = (tag: number): Slice | null => {
    if (at + 2 > size || read() !== tag) { return null; }
    const code = read();
    if (code < 1 || code > 78) { return null; }
    let length = code;
    if (code >= 76) {
      const width = 2 ** (code - 76);
      if (at + width > size) { return null; }
      length = 0;
      for (let i = 0; i < width; i++) { length += read() * 256 ** i; }
    }
    if (!length || at + length > size) { return null; }
    const slice = { start: at, size: length };
    at += length;
    return slice;
  };
  const meta = push(0x55);
  const mime = push(0x51);
  const body = push(0);
  if (!meta || !mime || !body || at !== size) { return null; }
  const text = data.slice(mime.start * 2, (mime.start + mime.size) * 2);
  const type = text === '696d6167652f6a706567' ? 'image/jpeg'
    : text === '696d6167652f77656270' ? 'image/webp'
    : text === '696d6167652f706e67' ? 'image/png' : null;
  return type ? { meta, mime, body, type } : null;
}

// Locate the contentDataHash in a canonical open-mint state, after its variable length localId.
export function commitmentStart(state: string, digest: string): number | null {
  if (state.length > 512 || !/^[a-f0-9]{64}$/.test(digest) || !/^[a-f0-9]+$/.test(state)) { return null; }
  const start = 4 + parseInt(state.slice(0, 2), 16) + parseInt(state.slice(2, 4), 16) * 256;
  if (state.length !== (start + 32 + 20) * 2 || state.slice(start * 2 - 4, start * 2) !== '2000') { return null; }
  return state.slice(start * 2, start * 2 + 64) === digest ? start : null;
}

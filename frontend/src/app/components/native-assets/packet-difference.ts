type Difference = { size: number; first: number; last: number; changed: number; same: number };

// Compare aligned bytes of validated, lower-case envelopes. A missing tail counts once per offset.
export function packetDifference(left: string, right: string): Difference {
  const size = Math.max(left.length, right.length) / 2;
  let changed = 0;
  let first = -1;
  let last = -1;
  for (let i = 0; i < size; i++) {
    const n = i * 2;
    if (left[n] !== right[n] || left[n + 1] !== right[n + 1]) {
      if (first < 0) { first = i; }
      last = i;
      changed++;
    }
  }
  return { size, first, last, changed, same: size - changed };
}

// Only label the boundary when a single complete file push ends the packet.
export function fileStart(packet: string, file: string): number | null {
  if (!file || file.length % 2 || packet.length % 2 || /[^a-f0-9]/i.test(packet) || !packet.endsWith(file)) { return null; }
  const size = file.length / 2;
  const offset = (packet.length - file.length) / 2;
  const len = size < 76 ? 1 : size <= 255 ? 2 : size <= 65535 ? 3 : 5;
  const prefix = len === 1 ? '' : len === 2 ? '4c' : len === 3 ? '4d' : '4e';
  const encoded = size.toString(16).padStart((len === 1 ? 1 : len - 1) * 2, '0').match(/../g).reverse().join('');
  const marker = '00' + prefix + encoded;
  return packet.slice(0,offset * 2).endsWith(marker) ? offset : null;
}

// Restrict attribution to a unique, canonical CBOR map found both by the SDK and in the packet.
export function readTrait(packet: string, attributes: unknown): { at: number; value: string } | undefined {
  if (!Array.isArray(attributes)) { return; }
  const fields = attributes.filter(entry => entry?.trait_type === 'Trait Hash');
  const value = fields[0]?.value;
  if (fields.length !== 1 || typeof value !== 'string' || !/^[a-f0-9]{64}$/i.test(value)) { return; }
  // { "trait_type": "Trait Hash", "value": <64 ASCII characters> }
  const marker = 'a26a74726169745f747970656a547261697420486173686576616c75657840';
  const raw = packet.toLowerCase();
  const index = raw.indexOf(marker);
  if (index < 0 || index % 2 || raw.lastIndexOf(marker) !== index) { return; }
  const at = (index + marker.length) / 2;
  const encoded = Array.from(value, ch => ch.charCodeAt(0).toString(16)).join('');
  return raw.startsWith(encoded, at * 2) ? { at, value } : undefined;
}

// Both inputs are the reader's validated, lower-case hex. Never wrap at a boundary.
export function nextChange(a: string, b: string, at: number, step: -1 | 1): number {
  const size = Math.max(a.length, b.length) / 2;
  for (let pos = at + step; pos >= 0 && pos < size; pos += step) {
    const i = pos * 2;
    if (a[i] !== b[i] || a[i + 1] !== b[i + 1]) { return pos; }
  }
  return -1;
}

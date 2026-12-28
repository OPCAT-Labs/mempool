// Offsets in this module are bytes, relative to the verified output data.
export function assemble(packet: string, image: string, reversed: boolean, changed = false): string {
  if (!packet || !image || packet.length <= image.length || packet.length % 2 || image.length % 2 ||
      !/^[0-9a-f]+$/i.test(packet) || !packet.endsWith(image)) {
    throw new RangeError('Expected a complete envelope ending with a whole file');
  }
  const head = packet.slice(0, packet.length - image.length);
  if (changed && image.slice(0, 2).toLowerCase() !== 'ff') {
    throw new RangeError('Expected the JPEG start marker');
  }
  const body = changed ? 'fe' + image.slice(2) : image;
  return reversed ? body + head : head + body;
}

export function jointBytes(bytes: string, split: number): [string, string] {
  if (!Number.isSafeInteger(split) || split < 4 || split * 2 + 8 > bytes.length ||
      bytes.length % 2 !== 0 || !/^[a-f0-9]+$/i.test(bytes)) {
    throw new RangeError('Expected four whole bytes on each side of the join');
  }
  const hex = (i: number): string => bytes.slice(i, i + 8).match(/../g).join(' ').toUpperCase();
  return [hex(split * 2 - 8), hex(split * 2)];
}

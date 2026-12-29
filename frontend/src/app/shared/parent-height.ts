/**
 * Read the BIP34 height claimed in a parent coinbase scriptSig. Different
 * AuxPoW jobs can target the same height. This does not establish that a
 * parent block was mined or included in Bitcoin's active chain.
 * https://bips.dev/34/
 */
export function parentHeight(script: string | null | undefined): number | null {
  if (typeof script !== 'string' || script.length < 4 || script.length > 200 ||
      script.length % 2 || /[^0-9a-f]/i.test(script)) {
    return null;
  }
  const byte = (i: number) => parseInt(script.slice(2 * i, 2 * i + 2), 16);
  const push = byte(0);
  if (push >= 0x51 && push <= 0x60) return push - 0x50; // OP_1 .. OP_16
  if (push < 1 || push > 4 || script.length < (push + 1) * 2) return null;

  // Positive, minimally encoded, little-endian CScriptNum. A trailing zero
  // byte is needed only if the previous byte would otherwise imply a minus sign.
  const high = byte(push);
  if (high & 0x80) return null;
  if (high === 0 && (push === 1 || !(byte(push - 1) & 0x80))) return null;

  let height = 0;
  for (let i = push; i > 0; i--) height = height * 256 + byte(i);
  return height > 16 ? height : null;
}

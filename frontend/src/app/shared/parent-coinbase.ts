interface CoinbaseSource {
  auxpowCoinbase?: string;
  extras?: { coinbaseRaw?: string };
}

// Live blocks expose the parent script directly. BlocksRepository persists it
// as coinbaseRaw, which may also hold an ordinary coinbase. Only label a stored
// script if it has an aligned merged-mining header, root, tree size and nonce.
// This is a display hint, not proof verification.
// https://en.bitcoin.it/wiki/Merged_mining_specification
export function parentCoinbase(block: CoinbaseSource): string | null {
  if (block.auxpowCoinbase) return block.auxpowCoinbase;
  const script = block.extras?.coinbaseRaw;
  if (!script || script.length % 2 || !/^[0-9a-f]+$/i.test(script)) return null;
  const offset = script.toLowerCase().indexOf('fabe6d6d');
  if (offset < 0 || offset % 2 || script.length - offset < 88) return null;
  const bytes = script.slice(offset + 72, offset + 80).match(/../g);
  const size = parseInt(bytes.reverse().join(''), 16);
  return size > 0 && (size & (size - 1)) === 0 ? script : null;
}

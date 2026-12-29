import type { Transaction } from '@app/interfaces/electrs.interface';

export const avatarTx = '6d49d3eb1794fe4917017b2bf6e0f94e4898792fb4ce6eca7209cd1255ccdb6e';
export const avatarBlock = '2776b8e69f910dc4c3c9b2a54878b40a824dd7861af6fbf68133bc1c0b417617';

export function avatarOutput(tx: Transaction): string | null {
  const out = tx?.vout?.[0];
  if (tx?.txid !== avatarTx || tx.status?.confirmed !== true || tx.status.block_height !== 445019 ||
    tx.status.block_hash !== avatarBlock || tx.status.block_time !== 1797771861 || out?.value !== 1 ||
    typeof out.data !== 'string' || out.data.length !== 24776 || !/^[a-f0-9]+$/i.test(out.data)) {
    return null;
  }
  return out.data.toLowerCase();
}

// Static envelope prefix of the pinned transaction. No media is loaded until expanded.
export const prefixBytes = [3, 99, 97, 116, 83, 85, 1, 160, 81, 10, 105, 109, 97, 103, 101, 47, 106, 112, 101, 103, 0, 77, 76, 48];

export const avatarMint = 'dbbf3aa245e373492ddb1d137353c64b909254a77948e684e52e2e869229be83';

export function spendsBoth(source: Transaction, mint: Transaction): boolean {
  return !!avatarOutput(source) && mint?.txid === avatarMint && mint.status?.confirmed === true &&
    mint.status.block_height === 445019 && mint.status.block_hash === avatarBlock &&
    mint.status.block_time === source.status.block_time &&
    Array.isArray(mint.vin) && mint.vin.length === 3 &&
    mint.vin.every(input => input?.is_coinbase === false) && mint.vin[0].txid !== avatarTx &&
    mint.vin[0].prevout?.value === 1 && source.vout[1]?.value === 9026 &&
    [0, 1].every(index => {
      const output = source.vout[index];
      const input = mint.vin?.[index + 1];
      return !!output?.scriptpubkey && !!output.data && input?.txid === avatarTx && input.vout === index &&
        input.prevout?.value === output.value && input.prevout.scriptpubkey === output.scriptpubkey &&
        input.prevout.data === output.data;
    });
}

import type { Transaction } from '@interfaces/electrs.interface';
import type { BlockSpend, JointSpend } from './spend-runs';

export interface Ribbon {
  file: BlockSpend;
  state: BlockSpend;
}

// Only use the links accepted by jointSpends. Neither vin order nor the number
// of other inputs is fixed by the envelope format.
export function ribbonLinks(pair: JointSpend, pos: number, source: Transaction, child: Transaction): Ribbon | null {
  if (!pair || !source || !child || pair.from !== pos || pair.to <= pos || child.txid === source.txid) { return null; }
  const find = (vout: number): BlockSpend | null => {
    const lanes = pair.lanes.filter(lane => lane.vout === vout);
    if (lanes.length !== 1) { return null; }
    const lane = lanes[0];
    const out = source.vout[vout];
    const vin = child.vin[lane.vin];
    if (lane.from !== pos || lane.to !== pair.to || !out?.data || lane.out !== out ||
        !vin?.prevout || vin.is_coinbase || vin.txid !== source.txid || vin.vout !== vout ||
        vin.prevout.value !== out.value || vin.prevout.scriptpubkey?.toLowerCase() !== out.scriptpubkey?.toLowerCase() ||
        vin.prevout.data?.toLowerCase() !== out.data.toLowerCase() ||
        child.vin.filter(i => i.txid === source.txid && i.vout === vout).length !== 1) { return null; }
    return lane;
  };
  const file = find(0);
  const state = find(1);
  return file && state ? { file, state } : null;
}

export type RibbonPart = 'prefix' | 'image' | 'commitment';

export interface RibbonSpan {
  vout: number;
  start: number;
  end: number;
  offset: number;
}

export function ribbonSpan(part: RibbonPart, packet: number, state: number, header: number,
  imageLength: number, hashOffset: number): RibbonSpan | null {
  if (![packet, state, header, imageLength, hashOffset].every(n => Number.isSafeInteger(n) && n > 0)
      || packet + header + imageLength > state) { return null; }
  const commitment = part === 'commitment';
  const start = commitment ? state + hashOffset : part === 'image' ? packet + header : packet;
  const size = commitment ? 32 : part === 'image' ? imageLength : header;
  const end = start + size - 1;
  return Number.isSafeInteger(end) ? { vout: commitment ? 1 : 0, start, end, offset: start - (commitment ? state : packet) } : null;
}

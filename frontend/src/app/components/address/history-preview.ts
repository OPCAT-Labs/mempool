import type { Address } from '@interfaces/electrs.interface';

export interface HistoryLink {
  txid: string;
  height: number;
}

// /txs/summary returns the entire history, even when only three links are shown.
function withinBudget(count: number): boolean {
  return Number.isSafeInteger(count) && count >= 50 && count <= 5000;
}

export function canPreviewHistory(address: Pick<Address, 'electrum' | 'is_pubkey'>, contract: boolean,
  confirmed: number, pending: number): boolean {
  return address?.electrum === true && !address.is_pubkey && !contract && pending === 0 && withinBudget(confirmed);
}

// A partial or out-of-order snapshot cannot establish the newest three transactions.
// The Electrum summary value is unreliable. Never pass it to balance or ledger views.
export function previewHistory(rows: unknown, expected: number): HistoryLink[] {
  if (!withinBudget(expected) || !Array.isArray(rows) || rows.length !== expected) { return []; }
  const seen = new Set<string>();
  const links: HistoryLink[] = [];
  let lastHeight = 0x7fffffff;
  for (const row of rows) {
    if (typeof row?.txid !== 'string' || !/^[a-f0-9]{64}$/i.test(row.txid) ||
        !Number.isSafeInteger(row.height) || row.height <= 0 || row.height > lastHeight) {
      return [];
    }
    const txid = row.txid.toLowerCase();
    if (seen.has(txid)) { return []; }
    seen.add(txid);
    lastHeight = row.height;
    if (links.length < 3) { links.push({ txid, height: row.height }); }
  }
  return links;
}

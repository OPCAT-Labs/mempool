interface BlockCount {
  tx_count: number;
}

// Both the OP_CAT summary and paginated list include a system record at
// position zero. Keep their raw length intact for indexing and integrity checks.
export function recordCount(block: BlockCount): number | null {
  return Number.isSafeInteger(block?.tx_count) && block.tx_count > 0 ? block.tx_count : null;
}

export function userTxCount(block: BlockCount): number | null {
  const records = recordCount(block);
  return records === null ? null : records - 1;
}

export function blockFees(block?: { extras?: { totalFees?: number } } | null): number | null {
  const fees = block?.extras?.totalFees;
  return typeof fees === 'number' && Number.isSafeInteger(fees) && fees >= 0 ? fees : null;
}

// A page total is meaningful only if every entry and the sum are exact.
export function blockMetricTotal(values: readonly (number | null)[]): number | null {
  if (!values?.length) { return null; }
  let total = 0;
  for (const value of values) {
    if (value === null || !Number.isSafeInteger(value) || value < 0) { return null; }
    total += value;
    if (!Number.isSafeInteger(total)) { return null; }
  }
  return total;
}

export function blockTotal(blocks: readonly BlockCount[], includeSystem = false): number | null {
  return blockMetricTotal(blocks?.map(includeSystem ? recordCount : userTxCount));
}

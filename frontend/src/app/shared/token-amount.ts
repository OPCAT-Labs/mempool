// CAT20 base units can exceed the range of safe JavaScript integers.
export function formatTokenAmount(amount: string | number | undefined, decimals: number | undefined): string {
  if (typeof amount !== 'string' && (typeof amount !== 'number' || !Number.isSafeInteger(amount))) { return '—'; }
  const raw = String(amount);
  if (!/^\d+$/.test(raw) || !Number.isInteger(decimals) || decimals < 0 || decimals > 255) {
    return '—';
  }
  const digits = String(raw).padStart(decimals + 1, '0');
  const split = digits.length - decimals;
  const fraction = digits.slice(split).replace(/0+$/, '');
  return BigInt(digits.slice(0, split)).toLocaleString('en-US') + (fraction ? '.' + fraction : '');
}

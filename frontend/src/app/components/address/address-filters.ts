interface AssetKeys { name: string; symbol: string; id: string; hash: string }

const folded = (s: string): string => s.normalize('NFKC').trim().toLowerCase();

export function filterHoldings<T extends AssetKeys>(items: T[], query: string): T[] {
  const input = folded(query);
  // A pasted ID must not match another collection's name or symbol.
  const id = /^(?:(?:(?:token|collection|asset)\s*id|(?:资产|代币|合集)\s*id)\s*:\s*)?([a-f0-9]{64}_\d{1,10})$/.exec(input);
  if (id) { return items.filter(item => item.id === id[1]); }
  const script = /^(?:(?:script\s*hash|contract|合约|脚本哈希)\s*:\s*)?(?:0x)?([a-f0-9]{64})$/.exec(input);
  if (script) {
    return items.filter(item => item.hash === script[1] || (input === script[1] && item.id.startsWith(script[1] + '_')));
  }
  const short = /^([a-f0-9]{4,32})\.{3}([a-f0-9_]{4,32})$/.exec(input);
  if (short) {
    return items.filter(item => [item.id, item.hash].some(value => value.startsWith(short[1]) && value.endsWith(short[2])));
  }
  const terms = input.split(/\s+/).filter(Boolean);
  if (!terms.length) { return items; }
  return items.filter(item => {
    const fields = [folded(item.name), folded(item.symbol), item.id, item.hash];
    return terms.every(term => term.length > 1 && term.startsWith('$')
      ? fields[1] === term.slice(1) : fields.some(value => value.includes(term)));
  });
}

export interface JournalFilter {
  search: string;
  low?: number;
  high?: number;
}

export function journalFilter(value: string): JournalFilter {
  const term = folded(value);
  const range = /^#(\d{1,10})(?:\s*(?:-|–|—|~|至)\s*#?(\d{1,10}))?$/.exec(term);
  if (range) {
    const a = +range[1];
    const b = +(range[2] || range[1]);
    return { search: term, low: Math.min(a, b), high: Math.max(a, b) };
  }
  // Recognize a pasted label only at the start of a transaction reference.
  const search = term.replace(/^(?:txid|交易\s*id|交易哈希)\s*:\s*(?=[0-9a-f])/, '')
    .replace(/^0x(?=[a-f0-9]{64}(?:$|\s*:))/, '')
    .replace(/^([a-f0-9]{64})\s*:\s*0*(\d{1,10})$/, (_, id, index) => id + ':' + Number(index));
  return { search };
}

export function ageBounds(min: string, max: string, oldest: number): [string, string] | null {
  const a = folded(min) || '0';
  const b = folded(max) || String(oldest);
  const valid = (v: string): boolean => /^\d+$/.test(v) && Number.isSafeInteger(Number(v));
  return valid(a) && valid(b) && +a <= +b ? [a, b] : null;
}

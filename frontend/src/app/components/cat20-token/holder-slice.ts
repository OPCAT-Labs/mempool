import type { TokenHolder } from '@app/services/tracker.service';

// A script hash is hex. Base58 addresses are case sensitive, even for a substring.
export function holderMatches(address: string, text: string): boolean {
  const hash = /^[a-f0-9]{64}$/i.test(address);
  const value = hash ? address.toLowerCase() : address;
  const query = hash ? text.toLowerCase() : text;
  const sides = query.split(/…|\.{3}/);
  if (sides.length === 1) { return value.includes(query); }
  const [left, right] = sides;
  return sides.length === 2 && !!left && !!right && left.length + right.length <= value.length &&
    value.startsWith(left) && value.endsWith(right);
}

export function holderSlice(rows: TokenHolder[], input: string, first: number, last: number, only: boolean): {
  selected: TokenHolder[];
  visible: TokenHolder[];
  share: number | null;
  missing: boolean;
  invalid: boolean;
  raw: string;
  repeated: number;
} {
  const query = input.trim().replace(/[０-９＃－]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
  let invalid = false;
  let repeated = 0;
  let selected: TokenHolder[];
  if (!query) {
    selected = rows.slice(first - 1, last);
  } else if (/[,，、;；]/.test(query)) {
    // Reject incomplete ranges as a whole. Do not create an apparently valid
    // subtotal from the portion that happened to load first.
    const intervals = query.split(/[,，、;；]/).map(item => {
      const ranks = /^#?(\d+)(?:\s*[-–—]\s*#?(\d+))?$/.exec(item.trim());
      const start = Number(ranks?.[1]);
      const end = Number(ranks?.[2] ?? ranks?.[1]);
      if (!(start > 0 && end >= start && end <= rows.length)) { invalid = true; }
      return {start, end};
    });
    let endRank = 0;
    selected = [];
    if (!invalid) {
      for (const interval of intervals.sort((a,b) => a.start - b.start)) {
        const start = Math.max(endRank + 1, interval.start);
        const end = interval.end;
        repeated += Math.min(start, end + 1) - interval.start;
        for (let i = start; i <= end; i++) { selected.push(rows[i - 1]); }
        endRank = Math.max(endRank, end);
      }
    }
  } else if (/^#|^\d{1,10}(?:$|\s*[-–—])/.test(query)) {
    const ranks = /^#?(\d+)(?:\s*[-–—]\s*#?(\d+))?$/.exec(query);
    const start = Number(ranks?.[1]);
    const end = Number(ranks?.[2] ?? ranks?.[1]);
    invalid = !(start > 0 && end >= start && end <= rows.length);
    selected = invalid ? [] : rows.slice(start - 1, end);
  } else {
    selected = rows.filter(row => holderMatches(row.address, query));
  }
  const raw = selected.reduce((sum, row) => sum + BigInt(row.balance), BigInt(0));
  const sum = selected.reduce((total, row) => total + row.percentage, 0);
  const missing = selected.some(row => !Number.isFinite(row.percentage));
  const share = !selected.length || missing || sum > 100.0001 ? null : Math.min(100, sum);
  return {
    selected, share, missing, invalid, repeated, raw: raw.toString(),
    visible: only || query ? selected : rows,
  };
}

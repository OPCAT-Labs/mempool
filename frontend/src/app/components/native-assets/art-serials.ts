export const batchSize = 6;

export function serials(start: number): number[] {
  if (!Number.isSafeInteger(start) || start < 0) { return []; }
  return Array.from({ length: batchSize }, (_, i) => start + i).filter(Number.isSafeInteger);
}

export function serial(text: string): number | null {
  return /^(?:0|[1-9]\d{0,15})$/.test(text) && Number.isSafeInteger(+text) ? +text : null;
}

export function validPeer(primary: string, other: string): boolean {
  return /^[a-f0-9]{64}_(?:0|[1-9]\d{0,8})$/.test(other) && primary !== other;
}

// Only normalize hand-entered labels. URLs and index responses must stay canonical.
export function enteredSerial(text: string): number | null {
  return serial(text.trim().replace(/[０-９]/g, n => String(n.charCodeAt(0) - 0xff10))
    .replace(/^(?:NFT\s*)?[#＃]\s*/i, ''));
}

type Range = { first: number; last: number };

export interface HoldingReview {
  ids: string[] | null;
  error?: 'long' | 'order' | 'format';
  position?: number;
  requested?: string;
  repeated?: string;
  omitted?: string;
  gaps?: string[];
}

export function pastedIds(text: string): string {
  return text.trim().replace(/[\r\n\t]+/g, ', ');
}

function span({ first, last }: Range): bigint {
  return BigInt(last) - BigInt(first) + BigInt(1);
}

// Work with the inclusive ranges, never enumerate requested IDs. The safe
// interval [0, MAX_SAFE_INTEGER] itself contains more than MAX_SAFE_INTEGER IDs.
export function holdingReview(ids: string[], query: string, reverse = false): HoldingReview {
  if (!query.trim()) { return { ids: reverse ? ids.slice().reverse() : ids }; }
  if (query.length > 2048) { return { ids: null, error: 'long' }; }
  const parts = query.split(/[,，、;；\n]/);
  const ranges: Range[] = [];
  let entered = BigInt(0);
  for (const [i, part] of parts.entries()) {
    const ends = part.split(/[-–—－~～至]/).map(enteredSerial);
    if (ends.length > 2 || ends.includes(null)) { return { ids: null, error: 'format', position: i + 1 }; }
    const [first, last = first] = ends;
    if (first > last) { return { ids: null, error: 'order', position: i + 1 }; }
    ranges.push({ first, last });
    entered += span({first, last});
  }
  const union: Range[] = [];
  for (const range of ranges.sort((a,b) => a.first - b.first)) {
    const prev = union[union.length - 1];
    if (prev && range.first - prev.last <= 1) {
      prev.last = Math.max(prev.last, range.last);
    } else { union.push(range); }
  }
  const requested = union.reduce((count, range) => count + span(range), BigInt(0));
  // The index subscriber supplies sorted, unique local IDs. Each actual ID
  // is visited at most once, including when a query covers several intervals.
  const matches: string[] = [];
  const gaps: string[] = [];
  function gap(first: number, last: number): void {
    if (first <= last) { gaps.push(first === last ? '#' + first : '#' + first + '–#' + last); }
  }
  let i = 0;
  for (const range of union) {
    while (i < ids.length && +ids[i] < range.first) { i++; }
    let start = range.first;
    while (i < ids.length && +ids[i] <= range.last) {
      gap(start, +ids[i] - 1);
      matches.push(ids[i]);
      start = +ids[i++] + 1;
    }
    gap(start, range.last);
  }
  return {
    ids: reverse ? matches.reverse() : matches,
    requested: String(requested), repeated: String(entered - requested),
    omitted: String(requested - BigInt(matches.length)), gaps,
  };
}

export function holdingIds(ids: string[], query: string): string[] | null {
  return holdingReview(ids, query).ids;
}

export function linkSerial(url: URL, collection: string): string | null {
  const p = url.searchParams;
  if (p.getAll('id').length !== 1 || p.get('id') !== collection || p.getAll('nft').length !== 1 ||
      p.has('gallery') || p.has('peer')) { return null; }
  return serial(p.get('nft')) === null ? null : p.get('nft');
}

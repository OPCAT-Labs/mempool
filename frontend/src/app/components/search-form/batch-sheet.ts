import type { SearchItem } from './explorer-search.service';

export const groupSize = 6;
export const lineLimit = 30;
export const batchLength = 8192;

export interface SheetRow {
  index: number;
  text: string;
  item?: SearchItem;
  duplicateOf?: number;
  issue?: string;
  choices?: string[];
}

export interface BatchSheet {
  rows: SheetRow[];
  duplicates: number;
  skipped: number;
  first: number;
  count: number;
}

export function splitRows(value: string): string[] {
  return value.split(/[\r\n\t;；]+/).map(s => s.trim()).filter(Boolean);
}

// Spreadsheet exports and block details can label an input or output on
// either side of an ID. Never change the case of a base58 address.
export function batchLabel(value: string): string {
  const position = /^(vin|vout|input|output|输入|输出|入力|出力)\s*[:：]\s*([a-f\d]{64})\s*[:：#]\s*(0|[1-9]\d{0,8})$/i.exec(value);
  if (position) {
    const [, kind, id, n] = position;
    return /^(vin|input|输入|入力)$/i.test(kind) ? n + ':' + id : id + ':' + n;
  }
  const address = /^(?:address|地址|アドレス)\s*[:：]\s*([a-z\d]+)$/i.exec(value);
  if (address && !/^[a-f\d]{64}$|^\d+$/i.test(address[1])) { return address[1]; }
  const height = /^block:\s*(#?\s*\d[\d, ]{0,11})$/i.exec(value.normalize('NFKC'));
  if (height) { return height[1]; }
  return value.replace(/^([a-f\d]{64}|0|[1-9]\d{0,8})\s*：\s*(?=[a-f\d])/i, '$1:');
}

export function prepareSheet(parts: string[], resolve: (text: string) => Pick<SheetRow, 'item'|'issue'|'choices'>):
  {items: SearchItem[]; batch: BatchSheet} {
  const items: SearchItem[] = [];
  let duplicates = 0, skipped = 0;
  const seen = new Map<string,SearchItem>();
  const rows = parts.map((text, i): SheetRow => {
    const index = i + 1;
    const { item, issue, choices } = resolve(text);
    if (!item?.id) {
      skipped++;
      return { text, index, issue, choices };
    }
    const key = JSON.stringify([item.route, item.id, item.fragment ?? '']);
    const match = seen.get(key);
    if (match) {
      match.sourceRows.push(index);
      duplicates++;
      return { text, index, item: match, duplicateOf: match.sourceRows[0] };
    }
    const unique = { ...item, sourceRows:[index] };
    seen.set(key, unique);
    items.push(unique);
    return { text, index, item: unique };
  });
  return {items, batch: {rows, duplicates, skipped, first:0, count: items.length}};
}

export function sheetPage(batch: BatchSheet, items: SearchItem[], offset: number): {items: SearchItem[]; batch: BatchSheet} {
  const count = items.length;
  const last = Math.max(0, Math.floor((count - 1) / groupSize) * groupSize);
  const first = Math.max(0, Math.min(last, Math.floor(offset / groupSize) * groupSize));
  return {items:items.slice(first, first + groupSize), batch: {...batch, first, count}};
}

export type SheetEdit = 'unique' | 'valid' | number;
export function reviseRows(batch: BatchSheet, edit: SheetEdit): string {
  const kept = batch.rows.filter(r => edit === 'unique' ? !r.duplicateOf : edit === 'valid' ? !!r.item : r.index !== edit);
  // Even a single remaining item stays in local batch mode.
  return kept.map(r => r.text).join(';') + (kept.length === 1 ? ';' : '');
}

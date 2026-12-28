import type { HoldingOrder, HoldingScope } from './holding-review';

// A compact bookmark on one browser history entry. Never persist a balance or
// a result set: the index may have changed before the user comes back.
export interface HoldingsView {
  network: string;
  owner: string;
  tab: 'cat20' | 'cat721';
  query: string;
  page: number;
  baseUnits: boolean;
  selected: string;
  contract: boolean;
  order?: HoldingOrder;
  scope?: HoldingScope;
}

export function readHoldingsView(input: unknown, network: string, owner: string, tab: string): HoldingsView | null {
  if (!input || typeof input !== 'object' || Array.isArray(input) || (tab !== 'cat20' && tab !== 'cat721')) {
    return null;
  }
  const view = input as Partial<HoldingsView>;
  if (view.network !== network || view.owner !== owner || view.tab !== tab ||
      typeof view.query !== 'string' || view.query.length > 128 ||
      !Number.isSafeInteger(view.page) || view.page < 1 ||
      typeof view.baseUnits !== 'boolean' || typeof view.contract !== 'boolean' ||
      typeof view.selected !== 'string' || !/^[a-f0-9]{64}_(0|[1-9]\d{0,9})$/.test(view.selected) ||
      Number(view.selected.slice(65)) > 0xffffffff) {
    return null;
  }
  return {
    network, owner, tab, query: view.query, page: view.page,
    ...(['largest', 'smallest', 'name'].includes(view.order) ? { order: view.order } : {}),
    ...(['positive', 'zero', 'similar'].includes(view.scope) ? { scope: view.scope } : {}),
    baseUnits: tab === 'cat20' && view.baseUnits, selected: view.selected, contract: view.contract,
  };
}

export function holdingsPosition(items: { id: string }[], view: HoldingsView, pageSize: number): { page: number; row: number; contract: boolean } {
  const index = items.findIndex(item => item.id === view.selected);
  if (index >= 0) {
    return { page: Math.floor(index / pageSize) + 1, row: index % pageSize, contract: view.contract };
  }
  // The old asset no longer matches. Land on the nearest valid page and
  // focus its first result, never a different contract at the same index.
  const page = Math.max(1, Math.min(view.page, Math.ceil(items.length / pageSize)));
  return { page, row: items.length ? 0 : -1, contract: false };
}

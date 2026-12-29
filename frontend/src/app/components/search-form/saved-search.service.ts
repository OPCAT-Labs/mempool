import { blockFees, userTxCount } from '@app/shared/block-count';
import { parentHeight } from '@app/shared/parent-height';
import { parentCoinbase } from '@app/shared/parent-coinbase';
import { Injectable } from '@angular/core';
import { StateService } from '@app/services/state.service';
import type { SearchItem } from './explorer-search.service';

export interface SavedSearch extends SearchItem {
  note?: string;
  reviewed?: boolean;
  asset?: { symbol: string; decimals: number; height?: number };
  summary?: { height: number; candidate: number | null; pool?: string; count: number | null; fees?: number };
}

interface PinView {
  table: string;
  fees: boolean;
  kind: string;
  pending: boolean;
  candidate?: number;
}

@Injectable({ providedIn: 'root' })
export class SavedSearchService {
  readonly limit = 6;
  private readonly groups = new Map<string, SavedSearch[]>();

  constructor(private state: StateService) {}

  get entries(): SavedSearch[] {
    return this.groups.get(this.state.network) ?? [];
  }

  prioritize(item: SavedSearch): void {
    if (this.entries.includes(item)) {
      this.groups.set(this.state.network, [item, ...this.entries.filter(row => row !== item)]);
      this.revision++;
    }
  }

  exchange(first: SavedSearch, second?: SavedSearch): void {
    const entries = this.entries.slice();
    const i = entries.indexOf(first);
    const j = entries.indexOf(second);
    if (i >= 0 && j >= 0) {
      [entries[i], entries[j]] = [entries[j], entries[i]];
      this.groups.set(this.state.network, entries);
      this.revision++;
    }
  }

  get tokens(): SavedSearch[] {
    return this.entries.filter(item => item.asset);
  }

  get blocks(): SavedSearch[] {
    return this.entries.filter(item => item.summary);
  }

  find(item: SearchItem): SavedSearch | undefined {
    return this.entries.find(record => item.id === record.id && item.route === record.route && item.fragment === record.fragment);
  }

  private readonly references = new WeakSet<SavedSearch>();

  get reference(): SavedSearch | undefined {
    return this.blocks.find(item => this.references.has(item));
  }

  set reference(target: SavedSearch | undefined) {
    for (const item of this.blocks) {
      if (item === target) {
        this.references.add(item);
      } else {
        this.references.delete(item);
      }
    }
  }

  private readonly views = new Map<string, PinView>();

  get view(): PinView {
    if (!this.views.has(this.state.network)) {
      this.views.set(this.state.network, { table: '', fees: false, kind: '', pending: false });
    }
    return this.views.get(this.state.network);
  }

  revision = 0;

  reset(): () => void {
    const network = this.state.network;
    const previous = this.entries;
    this.revision++;
    this.groups.delete(network);
    const view = this.view;
    this.views.delete(network);
    return () => {
      if (network === this.state.network && !this.entries.length) {
        this.groups.set(network, previous);
        this.views.set(network, view);
      }
    };
  }

  get network(): string {
    return this.state.network || 'mainnet';
  }

  get report(): string {
    const ids = this.publicRows();
    if (!ids.length || !ids.every(Boolean)) {
      return '';
    }
    const index = this.entries.findIndex(pin => pin.summary && pin.summary.candidate === this.view.candidate);
    return JSON.stringify({
      format: 'opcat-checklist-v1', network: this.network, ids,
      done: this.entries.map(pin => !!pin.reviewed),
      base: this.reference ? this.entries.indexOf(this.reference) : undefined,
      metric: this.view.fees ? 'fees' : 'txs',
      scope: index < 0 ? undefined : index,
    }, null, 2);
  }

  publicRows(items: SearchItem[] = this.entries): string[] {
    return items.map(item => {
      const { route, id, fragment } = item;
      if (fragment?.startsWith('position?')) {
        const path = route === '/' || route === '/collections' ? route : route + '/' + id;
        const query = fragment.slice(9).replace(/%3A/g, ':');
        const anchor = route === '/tx' ? (new URLSearchParams(query).has('join') ? '#join' : '#bytes') : '';
        return path + '?' + query + anchor;
      }
      if (route === '/tx') {
        if (fragment?.startsWith('trace=')) {
          return 'trace:' + fragment.slice(6) + ':' + id;
        }
        if (/^vin=\d+$/.test(fragment)) {
          return fragment.slice(4) + ':' + id;
        }
        return /^vout=\d+$/.test(fragment) ? id + ':' + fragment.slice(5) : 'tx:' + id;
      }
      if (route === '/' && fragment?.startsWith('fees=')) {
        const band = fragment.slice(5);
        return 'fees:' + id + (band ? ':' + band : '');
      }
      if (route === '/block') {
        return (/^\d{1,9}$/.test(id) ? '#' : 'block:') + id;
      }
      if (route === '/address' && fragment?.startsWith('audit=')) {
        return 'audit:' + fragment.slice(6) + ':' + id;
      }
      if (route === '/address') {
        return (/^[a-f\d]{64}$/i.test(id) ? 'script:' : '') + id;
      }
      if (route === '/collections' && fragment?.startsWith('nft=')) {
        return 'nft:' + id + ':' + fragment.slice(4);
      }
      return route === '/cat20' ? 'cat20:' + id : route === '/collections' ? 'cat721:' + id : null;
    });
  }

  publicList(): string | null {
    const rows = this.publicRows();
    return rows.length > 1 && rows.every(Boolean) ? rows.join('\n') : null;
  }

  additions(items: SearchItem[]): number {
    return items.filter(item => item.id && !this.find(item)).length;
  }

  pinGroup(items: SearchItem[]): void {
    if (this.entries.length + this.additions(items) > this.limit) {
      return;
    }
    for (const item of [...items].reverse()) {
      if (item.id && !this.find(item)) {
        this.toggle(item);
      }
    }
  }

  toggle(item: SearchItem): void {
    this.revision++;
    const match = this.find(item);
    const current = this.entries;
    if (match) {
      this.groups.set(this.state.network, current.filter(entry => entry !== match));
      if (!this.blocks.some(pin => pin.summary.candidate === this.view.candidate)) {
        this.view.candidate = undefined;
      }
      if (!this.entries.length) {
        this.views.delete(this.state.network);
      } else if (!this.entries.some(entry => entry.label === this.view.kind)) {
        this.view.kind = '';
      }
    } else if (current.length < this.limit && item.id) {
      const { route, id, title, label, fragment } = item;
      // Keep only the information needed to reopen the result. No token artwork or raw block data.
      const saved: SavedSearch = { route, id, title, label, fragment };
      if (item.token) {
        const { deployHeight, symbol, decimals } = item.token;
        saved.asset = {
          symbol, decimals,
          height: deployHeight >= 0 && deployHeight < 2147483647 ? deployHeight : undefined,
        };
      }
      if (item.block) {
        saved.summary = {
          candidate: this.state.isAnyTestnet() ? null : parentHeight(parentCoinbase(item.block)),
          height: item.block.height, pool: item.block.extras?.pool?.name,
          count: userTxCount(item.block), fees: blockFees(item.block) ?? undefined,
        };
      }
      this.groups.set(this.state.network, [saved, ...current]);
    }
  }
}

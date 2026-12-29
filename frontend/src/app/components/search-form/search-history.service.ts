import { Injectable } from '@angular/core';
import { StateService } from '@app/services/state.service';
import type { SearchItem } from './explorer-search.service';

@Injectable({ providedIn: 'root' })
export class SearchHistoryService {
  // In-memory only. No raw queries, encoded token metadata or block data.
  paused = false;
  private readonly byNetwork = new Map<string, SearchItem[]>();

  constructor(private state: StateService) {}

  get entries(): SearchItem[] {
    return this.byNetwork.get(this.state.network) ?? [];
  }

  forget(entry?: SearchItem): void {
    if (entry) {
      this.byNetwork.set(this.state.network, this.entries.filter(item => item !== entry));
    } else {
      this.byNetwork.delete(this.state.network);
    }
  }

  remember({ route, id, title, label, fragment }: SearchItem): void {
    if (this.paused) {
      return;
    }
    const previous = this.entries.filter(entry =>
      entry.route !== route || entry.id !== id || entry.fragment !== fragment
    );
    this.byNetwork.set(this.state.network, [{ route, id, title, label, fragment }, ...previous].slice(0, 5));
  }
}

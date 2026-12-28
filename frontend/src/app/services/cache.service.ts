import { Injectable } from '@angular/core';
import { firstValueFrom, Subject } from 'rxjs';
import { feedWindow } from '@app/shared/block-feed';
import { Transaction } from '@interfaces/electrs.interface';
import { BlockExtended } from '@interfaces/node-api.interface';
import { StateService } from '@app/services/state.service';
import { ApiService } from '@app/services/api.service';

const BLOCK_CACHE_SIZE = 500;
const KEEP_RECENT_BLOCKS = 50;

@Injectable({
  providedIn: 'root'
})
export class CacheService {
  loadedBlocks$ = new Subject<BlockExtended>();
  tip: number = 0;

  txCache: { [txid: string]: Transaction } = {};

  network: string;
  blockHashCache: { [hash: string]: BlockExtended } = {};
  blockCache: { [height: number]: BlockExtended } = {};
  blockLoading: { [height: number]: boolean } = {};
  private readonly blockPriorities = new Set<number>();

  constructor(
    private stateService: StateService,
    private apiService: ApiService,
  ) {
    this.stateService.blocks$.subscribe((blocks) => {
      for (const block of blocks) {
        this.addBlockToCache(block);
      }
      this.clearBlocks();
    });
    this.stateService.chainTip$.subscribe((height) => {
      this.tip = height;
    });
    this.stateService.networkChanged$.subscribe((network) => {
      this.network = network;
      this.resetBlockCache();
      this.txCache = {};
    });
  }

  setTxCache(transactions: Transaction[]): void {
    this.txCache = {};
    transactions.forEach(tx => {
      this.txCache[tx.txid] = tx;
    });
  }

  getTxFromCache(txid: string): Transaction | null {
    if (this.txCache && this.txCache[txid]) {
      return this.txCache[txid];
    } else {
      return null;
    }
  }

  addBlockToCache(block: BlockExtended): void {
    if (!this.blockHashCache[block.id]) {
      const previous = this.blockCache[block.height];
      if (previous) { delete this.blockHashCache[previous.id]; }
      this.blockHashCache[block.id] = block;
      this.blockCache[block.height] = block;
      this.bumpBlockPriority(block.height);
    }
  }

  async loadBlock(height: number): Promise<void> {
    if (!Number.isSafeInteger(height) || height < 0) { return; }
    if (!this.blockCache[height] && !this.blockLoading[height]) {
      const loading = this.blockLoading;
      const chunkSize = 10;
      const maxHeight = Math.ceil(height / chunkSize) * chunkSize;
      for (let i = 0; i < chunkSize && i <= maxHeight; i++) {
        this.blockLoading[maxHeight - i] = true;
      }
      let result: BlockExtended[] | null = null;
      try {
        const rows = await firstValueFrom(this.apiService.getBlocks$(maxHeight));
        result = feedWindow(rows, height);
      } catch {
        // A failed prefetch must release the chunk for the next visit.
      }
      // A reset owns a different pending table, even after switching back.
      // Never clear its requests or let late HTTP data replace a live block.
      if (loading !== this.blockLoading) { return; }
      if (result && result[0].height <= maxHeight && result[result.length - 1].height <= height) {
        result.forEach(block => {
          if (block.height > maxHeight - chunkSize && !this.blockCache[block.height] && !this.blockHashCache[block.id]) {
            this.addBlockToCache(block);
            this.loadedBlocks$.next(block);
          }
        });
      }
      for (let i = 0; i < chunkSize && i <= maxHeight; i++) {
        delete this.blockLoading[maxHeight - i];
      }
      this.clearBlocks();
    } else if (this.blockCache[height]) {
      this.bumpBlockPriority(height);
    }
  }

  // Refresh insertion order without allocating an entry per cache hit.
  private bumpBlockPriority(height: number): void {
    this.blockPriorities.delete(height);
    this.blockPriorities.add(height);
  }

  // remove lowest priority blocks from the cache
  clearBlocks(): void {
    for (const height of this.blockPriorities) {
      if (this.blockPriorities.size <= BLOCK_CACHE_SIZE + KEEP_RECENT_BLOCKS) { break; }
      if (height <= this.tip && this.tip - height < KEEP_RECENT_BLOCKS) { continue; }
      const block = this.blockCache[height];
      delete this.blockCache[height];
      delete this.blockHashCache[block.id];
      this.blockPriorities.delete(height);
    }
  }

  // remove all blocks from the cache
  resetBlockCache(): void {
    this.blockHashCache = {};
    this.blockCache = {};
    this.apiService.blockAuditLoaded = {};
    this.blockLoading = {};
    this.blockPriorities.clear();
  }

  getCachedBlock(height: number): BlockExtended | undefined {
    return this.blockCache[height];
  }
}

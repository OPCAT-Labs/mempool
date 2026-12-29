import { Injectable } from '@angular/core';
import { webSocket, WebSocketSubject } from 'rxjs/webSocket';
import { WebsocketResponse } from '@interfaces/websocket.interface';
import { MaterialChange, MaterialFeed } from '@app/dashboard/mempool-material';
import { StateService } from '@app/services/state.service';
import { Transaction } from '@interfaces/electrs.interface';
import { BehaviorSubject, firstValueFrom, Observable, share, Subject, Subscription } from 'rxjs';
import { ApiService } from '@app/services/api.service';
import { take } from 'rxjs/operators';
import { TransferState, makeStateKey } from '@angular/core';
import { CacheService } from '@app/services/cache.service';
import { feedNext, feedSnapshot, usablePool } from '@app/shared/block-feed';
import { uncompressDeltaChange, uncompressTx } from '@app/shared/common.utils';

const BLOCK_INIT_TIMEOUT_MS = 25000;
const OFFLINE_RETRY_AFTER_MS = 2000;
const OFFLINE_PING_CHECK_AFTER_MS = 30000;
const EXPECT_PING_RESPONSE_AFTER_MS = 5000;

const initData = makeStateKey('/api/v1/init-data');

@Injectable({
  providedIn: 'root'
})
export class WebsocketService {
  private webSocketProtocol = (document.location.protocol === 'https:') ? 'wss:' : 'ws:';
  private webSocketUrl = this.webSocketProtocol + '//' + document.location.host + this.stateService.networkPrefix + '{network}/api/v1/ws';

  private websocketSubject: WebSocketSubject<WebsocketResponse>;
  private goneOffline = false;
  private lastWant: string | null = null;
  private isTrackingTx = false;
  private trackingTxId: string;
  private socketTxId?: string;
  private sharedTxSocket = false;
  private isTrackingMempoolBlock = false;
  private isTrackingRbf: 'all' | 'fullRbf' | false = false;
  private isTrackingRbfSummary = false;
  private isTrackingAddress: string | false = false;
  private isTrackingAddresses: string[] | false = false;
  private isTrackingAccelerations: boolean = false;
  private isTrackingWallet: boolean = false;
  private trackingWalletName: string;
  private isTrackingStratum: string | number | false = false;
  private trackingMempoolBlock: number;
  private trackingMempoolBlockNetwork: string;
  private stoppingTrackMempoolBlock: any | null = null;
  private latestGitCommit = '';
  // Progress and pong messages prove transport liveness, not that this
  // connection has supplied the blocks still visible from a previous one.
  private readonly blockFeedReady = new BehaviorSubject(false);
  private snapshotHeight = -1;
  private resyncPending = false;
  readonly blockFeedReady$ = this.blockFeedReady.asObservable();
  private readonly mempoolReady = new BehaviorSubject(false);
  readonly mempoolReady$ = this.mempoolReady.asObservable();
  // A fee quote from the previous connection must not reappear in a live
  // estimate if the new connection has only supplied a block summary.
  private readonly currentMinimumFee = new BehaviorSubject<number | null>(null);
  readonly currentMinimumFee$ = this.currentMinimumFee.asObservable();
  private initialBlocksTimeout?: number;
  private reconnectTimeout?: number;
  private onlineCheckTimeout: number;
  private onlineCheckTimeoutTwo: number;
  private subscription: Subscription;
  private network = '';

  constructor(
    private stateService: StateService,
    private apiService: ApiService,
    private transferState: TransferState,
    private cacheService: CacheService,
  ) {
    if (!this.stateService.isBrowser) {
      // @ts-ignore
      this.websocketSubject = { next: () => {}};
      this.stateService.isLoadingWebSocket$.next(false);
      this.apiService.getInitData$()
        .pipe(take(1))
        .subscribe((response) => this.handleResponse(response));
    } else {
      this.network = this.stateService.network === this.stateService.env.ROOT_NETWORK ? '' : this.stateService.network;
      this.websocketSubject = webSocket<WebsocketResponse>(this.webSocketUrl.replace('{network}', this.network ? '/' + this.network : ''));

      const { response: theInitData } = this.transferState.get<any>(initData, null) || {};
      if (theInitData) {
        this.stateService.backend$.next(theInitData.backend);
        this.stateService.isLoadingWebSocket$.next(false);
        this.handleResponse(theInitData.body);
        this.startSubscription(false, true);
      } else {
        this.startSubscription();
      }

      this.stateService.networkChanged$.subscribe((network) => {
        if (network === this.network || (this.network === '' && network === this.stateService.env.ROOT_NETWORK)) {
          return;
        }
        this.network = network === this.stateService.env.ROOT_NETWORK ? '' : network;
        this.snapshotHeight = -1;
        this.stateService.resetChainTip();

        this.reconnectWebsocket();
      });
    }
  }

  reconnectWebsocket(retrying = false, hasInitData = false): void {
    console.log('reconnecting websocket');
    clearTimeout(this.reconnectTimeout);
    this.reconnectTimeout = undefined;
    this.stopSubscription();
    this.websocketSubject = webSocket<WebsocketResponse>(
      this.webSocketUrl.replace('{network}', this.network ? '/' + this.network : '')
    );

    this.startSubscription(retrying, hasInitData);
  }

  startSubscription(retrying = false, hasInitData = false): void {
    this.socketTxId = undefined;
    this.sharedTxSocket = false;
    this.blockFeedReady.next(false);
    this.resyncPending = false;
    this.initialBlocksTimeout = window.setTimeout(() => this.goOffline(), BLOCK_INIT_TIMEOUT_MS);
    if (!hasInitData) {
      this.stateService.isLoadingWebSocket$.next(true);
      this.websocketSubject.next({'action': 'init'});
    } else {
      this.websocketSubject.next({'refresh-blocks': true});
    }
    if (retrying) {
      this.stateService.connectionState$.next(1);
    }
    this.subscription = this.websocketSubject
      .subscribe((response: WebsocketResponse) => {
        this.stateService.isLoadingWebSocket$.next(false);
        const installed = this.handleResponse(response);
        if (installed) {
          this.resyncPending = false;
          clearTimeout(this.initialBlocksTimeout);
          if (!this.blockFeedReady.value) { this.blockFeedReady.next(true); }
        }

        if (this.goneOffline === true) {
          this.goneOffline = false;
          if (this.lastWant) {
            this.want(JSON.parse(this.lastWant), true);
          }
          if (this.isTrackingTx) {
            this.startMultiTrackTransaction(this.trackingTxId);
          }
          if (this.isTrackingMempoolBlock) {
            this.startTrackMempoolBlock(this.trackingMempoolBlock, true);
          }
          if (this.isTrackingRbf) {
            this.startTrackRbf(this.isTrackingRbf);
          }
          if (this.isTrackingRbfSummary) {
            this.startTrackRbfSummary();
          }
          if (this.isTrackingAddress) {
            this.startTrackAddress(this.isTrackingAddress);
          }
          if (this.isTrackingAddresses) {
            this.startTrackAddresses(this.isTrackingAddresses);
          }
          if (this.isTrackingAccelerations) {
            this.startTrackAccelerations();
          }
          if (this.isTrackingWallet) {
            this.startTrackingWallet(this.trackingWalletName);
          }
          if (this.isTrackingStratum !== false) {
            this.startTrackStratum(this.isTrackingStratum);
          }
          this.stateService.connectionState$.next(2);
        }

        if (this.stateService.connectionState$.value !== 2) {
          this.stateService.connectionState$.next(2);
        }

        this.startOnlineCheck();
      },
      (err: Error) => {
        console.log(err);
        console.log(`WebSocket error`);
        this.goOffline();
      },
      // A server-initiated clean close completes the stream without an error.
      () => this.goOffline());
  }

  private recordTxSubscription(txId: string): void {
    // utxoSpent carries output indexes but no source transaction ID. Once
    // this connection has tracked two IDs an old frame can describe either.
    this.sharedTxSocket ||= !!this.socketTxId && this.socketTxId !== txId;
    this.socketTxId = txId;
    this.isTrackingTx = true;
    this.trackingTxId = txId;
  }

  startTrackTransaction(txId: string) {
    if (this.isTrackingTx) {
      return;
    }
    this.websocketSubject.next({ 'track-tx': txId });
    this.recordTxSubscription(txId);
  }

  startMultiTrackTransaction(txId: string) {
    this.websocketSubject.next({ 'track-tx': txId, 'watch-mempool': true });
    this.recordTxSubscription(txId);
  }

  stopTrackingTransaction() {
    if (!this.isTrackingTx) {
      return;
    }
    this.websocketSubject.next({ 'track-tx': 'stop' });
    this.isTrackingTx = false;
  }

  startTrackAddress(address: string) {
    this.websocketSubject.next({ 'track-address': address });
    this.isTrackingAddress = address;
  }

  stopTrackingAddress() {
    this.websocketSubject.next({ 'track-address': 'stop' });
    this.isTrackingAddress = false;
  }

  startTrackAddresses(addresses: string[]) {
    this.websocketSubject.next({ 'track-addresses': addresses });
    this.isTrackingAddresses = addresses;
  }

  stopTrackingAddresses() {
    this.websocketSubject.next({ 'track-addresses': [] });
    this.isTrackingAddresses = false;
  }

  startTrackingWallet(walletName: string) {
    this.websocketSubject.next({ 'track-wallet': walletName });
    this.isTrackingWallet = true;
    this.trackingWalletName = walletName;
  }

  stopTrackingWallet() {
    this.websocketSubject.next({ 'track-wallet': 'stop' });
    this.isTrackingWallet = false;
    this.trackingWalletName = '';
  }

  startTrackAsset(asset: string) {
    this.websocketSubject.next({ 'track-asset': asset });
  }

  stopTrackingAsset() {
    this.websocketSubject.next({ 'track-asset': 'stop' });
  }

  private readonly mempoolIds = new Subject<MaterialChange>();
  private materialFeed?: MaterialFeed;

  // Only the visible assembly station needs the full stream of IDs. This does
  // not download inputs, scripts or the contents of each transaction.
  readonly mempoolIds$ = new Observable<MaterialChange>(subscriber => {
    this.materialFeed = new MaterialFeed();
    this.mempoolIds.subscribe(subscriber);
    this.websocketSubject.next({ 'track-mempool-txids': true });
    return (): void => {
      this.materialFeed = undefined;
      this.websocketSubject.next({ 'track-mempool-txids': false });
    };
  }).pipe(share());

  startTrackMempoolBlock(block: number, force: boolean = false): boolean {
    if (this.stoppingTrackMempoolBlock) {
      clearTimeout(this.stoppingTrackMempoolBlock);
    }
    // skip duplicate tracking requests
    if (force || !this.isTrackingMempoolBlock || this.trackingMempoolBlock !== block || this.network !== this.trackingMempoolBlockNetwork) {
      this.stateService.resetProjection();
      this.websocketSubject.next({ 'track-mempool-block': block });
      this.isTrackingMempoolBlock = true;
      this.trackingMempoolBlock = block;
      this.trackingMempoolBlockNetwork = this.network;
      return true;
    }
    return false;
  }

  stopTrackMempoolBlock(): void {
    if (this.stoppingTrackMempoolBlock) {
      clearTimeout(this.stoppingTrackMempoolBlock);
    }
    this.isTrackingMempoolBlock = false;
    this.stoppingTrackMempoolBlock = setTimeout(() => {
      this.stoppingTrackMempoolBlock = null;
      this.websocketSubject.next({ 'track-mempool-block': -1 });
      this.trackingMempoolBlock = null;
      this.stateService.resetProjection();
    }, 2000);
  }

  startTrackRbf(mode: 'all' | 'fullRbf') {
    this.websocketSubject.next({ 'track-rbf': mode });
    this.isTrackingRbf = mode;
  }

  stopTrackRbf() {
    this.websocketSubject.next({ 'track-rbf': 'stop' });
    this.isTrackingRbf = false;
  }

  startTrackRbfSummary() {
    this.initRbfSummary();
    this.websocketSubject.next({ 'track-rbf-summary': true });
    this.isTrackingRbfSummary = true;
  }

  stopTrackRbfSummary() {
    this.websocketSubject.next({ 'track-rbf-summary': false });
    this.isTrackingRbfSummary = false;
  }

  startTrackAccelerations() {
    this.websocketSubject.next({ 'track-accelerations': true });
    this.isTrackingAccelerations = true;
  }

  stopTrackAccelerations() {
    if (this.isTrackingAccelerations) {
      this.websocketSubject.next({ 'track-accelerations': false });
      this.isTrackingAccelerations = false;
    }
  }

  ensureTrackAccelerations() {
    if (!this.isTrackingAccelerations) {
      this.startTrackAccelerations();
    }
  }

  startTrackStratum(pool: number | string) {
    this.websocketSubject.next({ 'track-stratum': pool });
    this.isTrackingStratum = pool;
  }

  stopTrackStratum() {
    if (this.isTrackingStratum) {
      this.websocketSubject.next({ 'track-stratum': null });
      this.isTrackingStratum = false;
    }
  }

  fetchStatistics(historicalDate: string) {
    this.websocketSubject.next({ historicalDate });
  }

  want(data: string[], force = false) {
    if (!this.stateService.isBrowser) {
      return;
    }
    if (JSON.stringify(data) === this.lastWant && !force) {
      return;
    }
    this.websocketSubject.next({action: 'want', data: data});
    this.lastWant = JSON.stringify(data);
  }

  private stopSubscription(): void {
    this.mempoolReady.next(false);
    this.currentMinimumFee.next(null);
    this.stateService.resetProjection();
    clearTimeout(this.initialBlocksTimeout);
    clearTimeout(this.onlineCheckTimeout);
    clearTimeout(this.onlineCheckTimeoutTwo);
    this.subscription?.unsubscribe();
  }

  goOffline(): void {
    if (this.reconnectTimeout !== undefined) {
      return;
    }
    this.stopSubscription();
    const retryDelay = OFFLINE_RETRY_AFTER_MS * (1 + Math.random());
    this.reconnectTimeout = window.setTimeout(() => this.reconnectWebsocket(true), retryDelay);
    this.goneOffline = true;
    this.stateService.connectionState$.next(0);
    this.blockFeedReady.next(false);
  }

  startOnlineCheck(): void {
    clearTimeout(this.onlineCheckTimeout);
    clearTimeout(this.onlineCheckTimeoutTwo);

    this.onlineCheckTimeout = window.setTimeout(() => {
      this.websocketSubject.next({action: 'ping'});
      this.onlineCheckTimeoutTwo = window.setTimeout(() => {
        if (!this.goneOffline) {
          console.log('WebSocket response timeout, force closing');
          this.goOffline();
        }
      }, EXPECT_PING_RESPONSE_AFTER_MS);
    }, OFFLINE_PING_CHECK_AFTER_MS);
  }

  // HTTP progress must not advance the socket tip. Doing so would skip the
  // actual block notification and its confirmation event.
  acceptSnapshot(data: WebsocketResponse, network: string): WebsocketResponse | null {
    if (network !== this.stateService.network) { return null; }
    const snapshot = feedSnapshot(data, Math.max(this.stateService.latestBlockHeight, this.snapshotHeight), this.stateService.blocks);
    if (snapshot) { this.snapshotHeight = snapshot.blocks[0].height; }
    return snapshot;
  }

  private resyncBlocks(): void {
    // Allow a single repair request per gap, even if the source keeps
    // returning a stale batch. The connection watchdog handles silence.
    if (!this.stateService.isBrowser || this.resyncPending) { return; }
    this.resyncPending = true;
    if (this.blockFeedReady.value) {
      this.blockFeedReady.next(false);
      this.initialBlocksTimeout = window.setTimeout(() => this.goOffline(), BLOCK_INIT_TIMEOUT_MS);
    }
    this.websocketSubject.next({ action: 'init' });
  }

  handleResponse(response: WebsocketResponse): boolean {
    if (!response || typeof response !== 'object') { return false; }
    const tracked = this.isTrackingTx ? this.trackingTxId : null;
    // Validate the whole header update before publishing any portion of it,
    // including a snapshot bundled with a single block or a transaction.
    const floor = Math.max(this.stateService.latestBlockHeight, this.snapshotHeight);
    const snapshot = response.blocks !== undefined ? feedSnapshot(response, floor, this.stateService.blocks) : null;
    if (response.blocks !== undefined && !snapshot) {
      this.resyncBlocks();
      return false;
    }
    const current = snapshot?.blocks ?? this.stateService.blocks;
    const height = current[0]?.height ?? -1;
    if (!snapshot && response.block && Number.isSafeInteger(response.block.height) &&
        response.block.height < height && response.block.height >= Math.max(0, this.snapshotHeight)) { return false; }
    const next = response.block ? feedNext(response.block, current) : null;
    if (response.block && (!next || next.height < this.snapshotHeight)) {
      this.resyncBlocks();
      return false;
    }
    if (snapshot) {
      this.stateService.resetBlocks(snapshot.blocks);
      this.stateService.updateChainTip(snapshot.blocks[0].height);
    }
    if (response.backend) {
      this.stateService.backend$.next(response.backend);
    }

    if (response.tx) {
      this.stateService.mempoolTransactions$.next(response.tx);
    }

    if (response['txPosition']) {
      this.stateService.mempoolTxPosition$.next(response['txPosition']);
    }

    if (next && next.height === height + 1) {
      this.stateService.updateChainTip(next.height);
      this.stateService.addBlock(next);
      // Complete the old subscription before observers can renew it.
      if (response.txConfirmed && response.txConfirmed === this.trackingTxId) { this.isTrackingTx = false; }
      this.stateService.txConfirmed$.next([response.txConfirmed, next]);
    }

    if (response.conversions) {
      this.stateService.conversions$.next(response.conversions);
    }

    if (response.rbfTransaction) {
      this.stateService.txReplaced$.next(response.rbfTransaction);
    }

    if (response.rbfInfo) {
      this.stateService.txRbfInfo$.next(response.rbfInfo);
    }

    if (response.rbfLatest) {
      this.stateService.rbfLatest$.next(response.rbfLatest);
    }

    if (response.rbfLatestSummary !== undefined) {
      this.stateService.rbfLatestSummary$.next(response.rbfLatestSummary || []);
    }

    if (response.txReplaced) {
      this.stateService.txReplaced$.next(response.txReplaced);
    }

    if (Array.isArray(response['mempool-blocks'])) {
      this.stateService.mempoolBlocks$.next(response['mempool-blocks']);
      if (!this.mempoolReady.value) { this.mempoolReady.next(true); }
    }

    if (response.transactions) {
      this.stateService.transactions$.next(response.transactions.slice(0, 6));
    }

    if (response['bsq-price']) {
      this.stateService.bsqPrice$.next(response['bsq-price']);
    }

    if (response.utxoSpent && tracked && tracked === this.socketTxId) {
      this.stateService.utxoSpent$.next({
        network: this.stateService.network,
        source: tracked,
        changes: this.sharedTxSocket ? null : response.utxoSpent,
      });
    }

    if (response.da) {
      this.stateService.difficultyAdjustment$.next(response.da);
    }

    if (response.fees) {
      this.currentMinimumFee.next(response.fees.minimumFee ?? null);
      this.stateService.recommendedFees$.next(response.fees);
    }

    if (response.backendInfo) {
      this.stateService.backendInfo$.next(response.backendInfo);

      if (!this.latestGitCommit) {
        this.latestGitCommit = response.backendInfo.gitCommit;
      } else {
        if (this.latestGitCommit !== response.backendInfo.gitCommit) {
          setTimeout(() => {
            window.location.reload();
          }, Math.floor(Math.random() * 60000) + 60000);
        }
      }
    }

    if (response['address-transactions']) {
      response['address-transactions'].forEach((addressTransaction: Transaction) => {
        this.stateService.mempoolTransactions$.next(addressTransaction);
      });
    }

    if (response['address-removed-transactions']) {
      response['address-removed-transactions'].forEach((addressTransaction: Transaction) => {
        this.stateService.mempoolRemovedTransactions$.next(addressTransaction);
      });
    }

    if (response['multi-address-transactions']) {
      this.stateService.multiAddressTransactions$.next(response['multi-address-transactions']);
    }

    if (response['block-transactions']) {
      response['block-transactions'].forEach((addressTransaction: Transaction) => {
        this.stateService.blockTransactions$.next(addressTransaction);
      });
    }

    const projection = response['projected-block-transactions'];
    if (projection && this.isTrackingMempoolBlock && projection.index === this.trackingMempoolBlock) {
      const block = this.trackingMempoolBlock;
      if (Array.isArray(projection.blockTransactions)) {
        this.stateService.mempoolSequence = projection.sequence;
        this.stateService.mempoolBlockUpdate$.next({
          block, transactions: projection.blockTransactions.map(uncompressTx),
        });
      } else if (projection.delta && this.stateService.mempoolBlockState?.block === block) {
        const sequence = this.stateService.mempoolSequence;
        // Sequence zero is a valid snapshot. After a gap the next valid
        // baseline must arrive before another delta can affect either view.
        if (sequence != null && projection.sequence !== sequence + 1) {
          this.startTrackMempoolBlock(block, true);
        } else {
          this.stateService.mempoolSequence = projection.sequence;
          this.stateService.mempoolBlockUpdate$.next(uncompressDeltaChange(block, projection.delta));
        }
      }
    }

    if (response['wallet-transactions']) {
      this.stateService.walletTransactions$.next(response['wallet-transactions']);
    }

    if (response['accelerations']) {
      if (response['accelerations'].accelerations) {
        this.stateService.accelerations$.next({
          added: response['accelerations'].accelerations,
          removed: [],
          reset: true,
        });
      } else {
        this.stateService.accelerations$.next(response['accelerations']);
      }
    }

    if (response['live-2h-chart']) {
      this.stateService.live2Chart$.next(response['live-2h-chart']);
    }

    if (response.loadingIndicators) {
      this.stateService.loadingIndicators$.next(response.loadingIndicators);
      if (response.loadingIndicators.mempool != null && response.loadingIndicators.mempool < 100) {
        this.stateService.isLoadingMempool$.next(true);
      } else {
        this.stateService.isLoadingMempool$.next(false);
      }
    }

    // A stale delta must not empty the building by replaying its old totals.
    // A newer frame can update the totals even if all its IDs are already known.
    const delta = response['mempool-txids'];
    const feed = this.materialFeed;
    if (delta && feed) {
      const change = feed.accept(delta);
      if (change) { this.mempoolIds.next(change); }
    }
    if (usablePool(response.mempoolInfo) && (!feed || feed.acceptTotals(delta))) {
      this.stateService.mempoolInfo$.next(response.mempoolInfo);
    }

    if (response.vBytesPerSecond !== undefined) {
      this.stateService.vbytesPerSecond$.next(response.vBytesPerSecond);
    }

    if (response.previousRetarget !== undefined) {
      this.stateService.previousRetarget$.next(response.previousRetarget);
    }

    if (response.stratumJobs) {
      this.stateService.stratumJobUpdate$.next({ state: response.stratumJobs });
    }

    if (response.stratumJob) {
      this.stateService.stratumJobUpdate$.next({ job: response.stratumJob });
    }

    if (response['tomahawk']) {
      this.stateService.serverHealth$.next(response['tomahawk']);
    }

    if (response['git-commit']) {
      this.stateService.backendInfo$.next(response['git-commit']);
    }

    return !!response.blocks;
  }

  async initRbfSummary(): Promise<void> {
    if (!this.stateService.isBrowser) {
      const rbfList = await firstValueFrom(this.apiService.getRbfList$(false));
      if (rbfList) {
        const rbfSummary = rbfList.slice(0, 6).map(rbfTree => {
          let oldFee = 0;
          let oldVsize = 0;
          for (const replaced of rbfTree.replaces) {
            oldFee += replaced.tx.fee;
            oldVsize += replaced.tx.vsize;
          }
          return {
            txid: rbfTree.tx.txid,
            mined: !!rbfTree.tx.mined,
            fullRbf: !!rbfTree.tx.fullRbf,
            oldFee,
            oldVsize,
            newFee: rbfTree.tx.fee,
            newVsize: rbfTree.tx.vsize,
          };
        });
        this.stateService.rbfLatestSummary$.next(rbfSummary);
      }
    }
  }
}

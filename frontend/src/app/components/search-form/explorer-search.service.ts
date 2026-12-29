import { batchLabel, BatchSheet, lineLimit, prepareSheet, splitRows } from './batch-sheet';
import { dateQuery, foldedHash } from './search-tools';
import { blockFees, blockMetricTotal, blockTotal, userTxCount } from '@app/shared/block-count';
import { mainExplorer, previewPeer, testExplorer } from '@app/shared/explorer-network';
import { parentHeight } from '@app/shared/parent-height';
import { parentCoinbase } from '@app/shared/parent-coinbase';
import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, catchError, combineLatest, forkJoin, map, of, shareReplay, startWith, switchMap, tap, timeout } from 'rxjs';
import { ApiService } from '@app/services/api.service';
import { ElectrsApiService } from '@app/services/electrs-api.service';
import { StateService } from '@app/services/state.service';
import { CollectionInfo, TokenInfo, TrackerService } from '@app/services/tracker.service';
import { RelativeUrlPipe } from '@app/shared/pipes/relative-url/relative-url.pipe';
import { ADDRESS_REGEXES, getRegex } from '@app/shared/regex.utils';
import { isHash, isIndexedHeight } from '@app/shared/asset-index';
import { isAssetId } from '../native-assets/catalog-page';
import { SearchPool, matchingPools, poolIndex, prefixAddresses, sharedTokenLabels } from './suggestion-list';
import { networkLink } from './network-link';
import { positionLink } from './position-link';
import { Point, PointReceipt, receipt, pairPoints } from './point-receipt';
import { Status, Transaction } from '@interfaces/electrs.interface';
import { BlockExtended } from '@interfaces/node-api.interface';

export interface SearchItem {
  label: string;
  route: string;
  id: string;
  title?: string;
  href?: string;
  localNote?: string;
  exampleAction?: string;
  sourceRows?: number[];
  token?: TokenInfo;
  fullTokenId?: boolean;
  links?: SearchItem[];
  deployment?: number;
  block?: BlockExtended;
  fragment?: string;
  status?: Status;
  confirmations?: number;
}

export interface SearchResponse {
  items: SearchItem[];
  message?: string;
  partialHash?: boolean;
  timestamp?: number;
  invalidDate?: boolean;
  retry?: boolean;
  pending?: boolean;
  waitingOn?: string[];
  unavailable?: string[];
  noMatches?: boolean;
  retrySuggestions?: () => Observable<SearchResponse>;
  suggestion?: { query: string; label: string };
  choose?: boolean;
  help?: boolean;
  samples?: boolean;
  jobs?: { height: number; count: number }[];
  job?: { feePeak: number; peak: number; height: number; bytes: number; count: number | null; fees: number | null };
  interval?: { high: number; low: number; count: number | null; fees: number | null };
  batch?: BatchSheet;
}

const BLOCK = $localize`Block`;
const TRANSACTION = $localize`Transaction`;
const ADDRESS = $localize`Address`;
const SCRIPT = $localize`Script hash`;
const assetId: (value: unknown) => boolean = isAssetId;

// Normalize copied number labels only. Never fold the contents of an address or an asset name.
function heightLabel(text: string): string {
  const value = text.normalize('NFKC').replace(/^#\s*/, '');
  return /^\d{1,3}(?:[, ]\d{3}){1,2}$/.test(value) ? value.replace(/[, ]/g, '') : value;
}

function searchPrefix(text: string): string {
  return text.replace(/^(?:txid|transaction id|交易(?:哈希|id)|取引id)\s*[:：]\s*(?=[a-f\d])/i, 'tx:')
    .replace(/^(?:height|block height|区块高度|ブロック高)\s*[:：]\s*(?=[#＃0-9０-９])/i, 'block:')
    .replace(/^(block|tx|pool|token|cat20|cat721|fees|nft|script|audit|trace|btc)\s*：/i, '$1:');
}

function associated(script: string, minter: string, deploy: string): SearchItem[] {
  return [
    { label: $localize`:@@wave.search.contract:Contract`, route: '/address', id: script },
    { label: $localize`:@@wave.search.minter:Mint contract`, route: '/address', id: minter },
    { label: $localize`:@@wave.search.deploy:Deployment TX`, route: '/tx', id: deploy },
  ].filter(item => isHash(item.id));
}

function assetTitle({ name, symbol }: TokenInfo | CollectionInfo): string {
  if (typeof (name ?? '') !== 'string' || typeof (symbol ?? '') !== 'string') {
    throw new Error('Invalid asset label');
  }
  const title = name?.trim();
  const ticker = symbol?.trim();
  return title && ticker && ticker !== title ? `${title} (${ticker})` : title || ticker;
}

function collectionItem(collection: CollectionInfo): SearchItem {
  return {
    label: 'CAT721', route: '/collections', id: collection.collectionId,
    deployment: isIndexedHeight(collection.deployHeight) ? collection.deployHeight : undefined,
    title: assetTitle(collection),
    links: associated(collection.collectionScriptHash, collection.minterScriptHash, collection.deployTxid),
  };
}

function tokenItem(token: TokenInfo): SearchItem {
  const precision = token.decimals ?? 0;
  if (!Number.isInteger(precision) || precision < 0 || precision > 255) {
    throw new Error('Invalid token precision');
  }
  return {
    label: 'CAT20', route: '/cat20', id: token.tokenId,
    title: assetTitle(token),
    token: isIndexedHeight(token.deployHeight) ? token : { ...token, deployHeight: null },
    links: associated(token.tokenScriptHash, token.minterScriptHash, token.deployTxid),
  };
}

@Injectable()
export class ExplorerSearchService {
  private pools: SearchPool[];

  constructor(
    private api: ApiService,
    private electrs: ElectrsApiService,
    private tracker: TrackerService,
    private http: HttpClient,
    private relativeUrl: RelativeUrlPipe,
    private state: StateService
  ) {}

  readPoints(points: Point[]): Observable<PointReceipt[]> {
    const ids = Array.from(new Set(points.map(point => point.txid)));
    return forkJoin(ids.map(id => forkJoin({
      tx: this.http.get<Transaction>(this.relativeUrl.transform('/api/tx/' + id))
        .pipe(timeout(9000), catchError(() => of(null))),
      spends: points.some(point => point.txid === id && !point.input)
        ? this.electrs.getOutspends$(id).pipe(timeout(9000), catchError(() => of(null))) : of(null),
    }))).pipe(map(rows => {
      const byPoint = points.map(point => rows[ids.indexOf(point.txid)]);
      const entries = byPoint.map((row, i) => receipt(points[i], row.tx, row.spends));
      return pairPoints(entries, byPoint.map(row => row.tx));
    }));
  }

  private traceItem(id: string, trace: string): SearchItem {
    return {
      id: id.toLowerCase(), label: TRANSACTION, route: '/tx',
      title: 'UTXO · ' + trace, fragment: 'trace=' + trace,
    };
  }

  batchItem(text: string): SearchItem | null {
    if (text.startsWith('/')) {
      const item = this.recordLink(text).items[0];
      return item?.fragment?.startsWith('position?') ? item : null;
    }
    if (/^[a-f\d]{64}$/i.test(text)) {
      const id = text.toLowerCase();
      const block = this.state.blocks.find(entry => entry.id === id);
      const tx = this.state.transactions$.value?.find(entry => entry.txid === id);
      if (block && !tx) {
        return { id, label: BLOCK, route: '/block', block, title: '#' + block.height };
      }
      return !block && tx ? { id, label: TRANSACTION, route: '/tx', title: tx.fee + ' sat · ' + tx.vsize + ' B' } : null;
    }
    const trace = /^trace:(ledger|(?:ledger-)?v(?:in|out)-(?:0|[1-9]\d{0,7})):([a-f\d]{64})$/i.exec(text);
    if (trace) {
      return this.traceItem(trace[2], trace[1].toLowerCase());
    }
    const relative = /^tip(?:-(\d{1,9}))?$/i.exec(text);
    const copiedHeight = heightLabel(text);
    if (relative || /^\d{1,9}$/.test(copiedHeight)) {
      const height = relative ? this.state.latestBlockHeight - Number(relative[1] || 0) : Number(copiedHeight);
      if (height < 0 || this.state.latestBlockHeight < height) {
        return null;
      }
      const block = this.state.blocks.find(row => row.height === height);
      return { label: BLOCK, route: '/block', id: block?.id ?? String(height), title: '#' + height, block };
    }
    const fees = /^fees:(0|[1-9]\d{0,8})(?::(low|mid|high))?$/.exec(text);
    if (fees) {
      const bands = { low: '0–1 sat', mid: '2–4 sat', high: '≥5 sat' };
      return { route: '/', label: $localize`:@@record700.fees:TX lookup`, id: fees[1], fragment: 'fees=' + (fees[2] || ''),
        title: '#' + fees[1] + (fees[2] ? ' · ' + bands[fees[2]] : '') };
    }
    const audit = /^audit:(outputs|0|[1-9]\d{0,9}):([a-z\d]+)$/i.exec(text);
    if (audit) {
      const id = audit[2];
      const target = this.state.isAnyTestnet() ? 'testnet' : 'mainnet';
      const script = /^[a-f\d]{64}$/i.test(id);
      if (!script && !ADDRESS_REGEXES.some(([regex, network]) => network === target && regex.test(id))) {
        return null;
      }
      const point = audit[1].toLowerCase();
      return { route: '/address', id: script ? id.toLowerCase() : id, label: script ? SCRIPT : ADDRESS,
        fragment: 'audit=' + point, title: $localize`:@@record700.audit:Reconcile` + (point === 'outputs' ? '' : ' #' + point) };
    }
    const nft = /^nft:([a-f\d]{64}_(?:0|[1-9]\d{0,8})):(0|[1-9]\d{0,15})$/i.exec(text);
    if (nft && Number.isSafeInteger(+nft[2])) {
      return { route: '/collections', id: nft[1].toLowerCase(), fragment: 'nft=' + nft[2], label: 'CAT721', title: 'NFT #' + nft[2] };
    }
    const asset = /^(cat20|cat721|script):\s*(\S+)$/i.exec(text);
    if (asset) {
      const id = asset[2].toLowerCase();
      const label = asset[1].toUpperCase();
      if (label === 'SCRIPT') {
        return /^[a-f\d]{64}$/.test(id) ? { id, label: SCRIPT, route: '/address' } : null;
      }
      return assetId(id) || (label === 'CAT20' && isHash(id))
        ? { id, label, route: label === 'CAT20' ? '/cat20' : '/collections' } : null;
    }
    const target = this.state.isAnyTestnet() ? 'testnet' : 'mainnet';
    if (ADDRESS_REGEXES.some(([regex, network]) => network === target && regex.test(text))) {
      return { route: '/address', id: text, label: ADDRESS };
    }
    const directed = /^(tx|block):\s*([a-f\d]{64})$/i.exec(text);
    if (directed) {
      const id = directed[2].toLowerCase();
      if (directed[1].toLowerCase() === 'block') {
        const block = this.state.blocks.find(row => row.id === id);
        return { route: '/block', label: BLOCK, id, title: block ? '#' + block.height : undefined, block };
      }
      return { route: '/tx', label: TRANSACTION, id };
    }
    const output = /^([a-f\d]{64}):(0|[1-9]\d{0,8})$/i.exec(text);
    const input = /^(0|[1-9]\d{0,8}):([a-f\d]{64})$/i.exec(text);
    if (output || input) {
      const index = output ? output[2] : input[1];
      const id = (output ? output[1] : input[2]).toLowerCase();
      const name = output ? $localize`:@@night.search.output:Output` : $localize`:@@night.search.input:Input`;
      return { route: '/tx', label: TRANSACTION, id, title: name + ' #' + index, fragment: (output ? 'vout=' : 'vin=') + index };
    }
    return null;
  }

  // Parse a typed, local destination first, including when a link appears in a batch.
  private recordLink(text: string): SearchResponse {
    const invalid = { items: [], message: $localize`:@@night.search.badLink:Paste an OP_CAT explorer record link or its ID.` };
    const one = (ref: string): SearchResponse => {
      const row = this.batchItem(ref);
      return row ? { items: [row] } : invalid;
    };
    const targetNetwork = this.state.isAnyTestnet() ? 'testnet' : 'mainnet';
    const current = this.state.isBrowser ? location.origin : undefined;
    const record = networkLink(text, targetNetwork, {
      mainnet: mainExplorer, testnet: testExplorer, current,
      root: this.state.env.OPCAT_DEFAULT_NETWORK,
      peer: previewPeer(current, this.state.env.OPCAT_PEER_PORT),
    });
    if (!record) { return invalid; }
    if (record.network !== targetNetwork) {
      return { items: [], message: $localize`:@@night.search.network:This link belongs to another network. Switch networks first.` };
    }
    const { link, path } = record;
    const params = link.searchParams;
    const position = positionLink(path, params, link.hash, id =>
      ADDRESS_REGEXES.some(([regex, network]) => network === targetNetwork && regex.test(id)));
    if (position === null) {
      return { items: [], message: $localize`:@@link900.invalid:Invalid or conflicting position. Copy the link again from the tool.` };
    }
    if (path === '/' && params.get('view') === 'print' && targetNetwork === 'mainnet') {
      return { items: [{ route: '/', id: '', label: $localize`:@@wave.search.page:Page`, title: $localize`:@@wave.search.home:Overview` }] };
    }
    if (position) {
      const labels = {
        compare: $localize`:@@section.compare:Compare blocks`,
        city: $localize`:@@wave.sky.city:Block city`,
        jointBlock: $localize`:@@print1000.group:Spent together`,
        gallery: $localize`:@@print1000.sheet:CAT721 gallery`,
        jointInput: $localize`:@@print1000.input:Shared input origin`,
        split: $localize`:@@unified.block.visualize:Transaction visualization`,
        pair: $localize`:@@link900.pair:NFT pair`,
        origin: $localize`:@@link900.origin:NFT origin`,
        fold: $localize`:@@link900.fold:CAT20 grouping`,
        sources: $localize`:@@link900.sources:Balance sources`,
        blockData: $localize`:@@link900.blockData:Block data`,
        spend: $localize`:@@link900.spend:Same-block spends`,
        payload: $localize`:@@link900.payload:Output data`,
        byte: $localize`:@@link900.byte:Byte offset`,
      };
      const { id, route, kind, caption, query } = position;
      if (kind === 'compare' || kind === 'city') {
        const tip = this.state.latestBlockHeight;
        if (tip >= 0 && Number(query.at ?? id) > tip) {
          return { items: [], message: $localize`The latest known block is #${tip}.` };
        }
        // A rolling window may have moved past a selection since the link was copied.
        if (kind === 'compare' && query.at === undefined && tip - Number(id) >= 6) { query.at = id; }
      }
      let title = caption;
      if (kind === 'compare') {
        const target = id === 'latest' ? $localize`:@@section.latest:Latest` : caption;
        const metric = query.metric === 'fees' ? $localize`:@@section.fees:Fees`
          : query.metric === 'bytes' ? $localize`:@@section.bytes:Block size`
          : query.metric === 'records' ? $localize`:@@opcat.records:Records` : $localize`:@@opcat.userTxs:User txs`;
        title = target + ' · ' + metric;
      }
      return { items: [{ id, route, title, label: labels[kind], fragment: 'position?' + new URLSearchParams(query).toString() }] };
    }
    if (path === '/' && params.get('view') === 'fees') {
      const band = params.has('band') ? ':' + params.get('band') : '';
      return ['view', 'at', 'band'].some(key => params.getAll(key).length > 1) || params.has('compare') || params.has('sky')
        ? invalid : one('fees:' + params.get('at') + band);
    }
    const [, type, value] = /^\/(block|tx|address|cat20|collections)(?:\/([\w:]+))?\/?$/.exec(path) || [];
    if (type === 'collections') {
      const id = params.get('id');
      if (value || params.getAll('id').length !== 1 || !assetId(id) || params.getAll('nft').length > 1) {
        return invalid;
      }
      return params.has('nft') ? one('nft:' + id + ':' + params.get('nft')) : one('cat721:' + id);
    }
    if (!value) { return invalid; }
    if (type === 'cat20') { return one('cat20:' + value); }
    if (type === 'block') { return one((getRegex('blockheight').test(value) ? '#' : 'block:') + value); }
    if (type === 'address') {
      if (!/^[a-z0-9]+$/i.test(value)) { return invalid; }
      if (params.has('audit')) {
        return params.getAll('audit').length === 1 ? one('audit:' + params.get('audit') + ':' + value) : invalid;
      }
      return /^[a-f\d]{64}$/i.test(value) ? one('script:' + value)
        : ADDRESS_REGEXES.some(([regex]) => regex.test(value)) ? one(value) : invalid;
    }
    if (type !== 'tx' || !getRegex('transaction').test(value)) { return invalid; }
    const anchor = new URLSearchParams(link.hash.slice(1));
    const index = anchor.get('vout') ?? anchor.get('vin');
    const trace = params.get('trace');
    if (trace !== null) {
      return value.length !== 64 || params.getAll('trace').length !== 1 || params.getAll('showFlow').length > 1 ||
          (params.has('showFlow') && params.get('showFlow') !== 'true') || index !== null
        ? invalid : one('trace:' + trace + ':' + value);
    }
    if (index !== null) {
      if (value.length !== 64 || anchor.getAll('vin').length + anchor.getAll('vout').length !== 1 ||
          !getRegex('blockheight').test(index)) {
        return {
          items: [],
          message: $localize`:@@locate500.badIndex:Use one valid input or output index.`,
          suggestion: { query: 'tx:' + value.slice(0, 64), label: $localize`:@@locate500.onlyTx:View transaction only` },
        };
      }
      return one(anchor.has('vout') ? value + ':' + index : index + ':' + value);
    }
    return one(value.length === 64 ? 'tx:' + value : value);
  }

  private candidate(text: string): SearchResponse {
    if (this.state.isAnyTestnet()) {
      return { items: [], message: $localize`:@@pulse.search.noJobs:No mining jobs available in the current block sample.` };
    }
    if (text.toLowerCase() === 'btc:') {
      const byHeight = new Map<number, number>();
      for (const block of this.state.blocks) {
        const height = parentHeight(parentCoinbase(block));
        if (height !== null) {
          byHeight.set(height, (byHeight.get(height) ?? 0) + 1);
        }
      }
      const jobs = Array.from(byHeight, ([height, count]) => ({ height, count })).sort((a, b) => b.height - a.height);
      return { items: [], jobs, message: jobs.length ? undefined
        : $localize`:@@pulse.search.noJobs:No mining jobs available in the current block sample.` };
    }
    const suggestion = { query: 'btc:', label: $localize`:@@pulse.search.recentJobs:BTC candidate heights` };
    const requested = /^btc:\s*#?([1-9]\d{0,8})$/i.exec(text);
    if (!requested) {
      return { items: [], suggestion, message: $localize`:@@pulse.search.btcHelp:Enter the candidate height after btc:.` };
    }
    const height = Number(requested[1]);
    const items = this.state.blocks
      .filter(block => parentHeight(parentCoinbase(block)) === height)
      .sort((a, b) => b.height - a.height)
      .map(block => ({ label: BLOCK, route: '/block', id: block.id, title: '#' + block.height, block }));
    const count = blockTotal(items.map(item => item.block));
    const bytes = items.reduce((sum, item) => sum + item.block.size, 0);
    const fees = blockMetricTotal(items.map(item => blockFees(item.block)));
    const peak = Math.max(1, ...items.map(item => userTxCount(item.block) ?? 0));
    const feePeak = Math.max(0, ...items.map(item => blockFees(item.block) ?? 0));
    return items.length ? { job: { feePeak, peak, height, count, bytes, fees }, items, choose: true }
      : { items, suggestion, message: $localize`:@@pulse.search.noJob:No candidate at this height among loaded blocks.` };
  }

  private recentTransactions(matches: (id: string) => boolean): SearchItem[] {
    const items = new Map<string, SearchItem>();
    for (const tx of this.state.transactions$.value ?? []) {
      if (!isHash(tx?.txid)) { continue; }
      const id = tx.txid.toLowerCase();
      if (!matches(id) || items.has(id)) { continue; }
      const fee = Number.isSafeInteger(tx.fee) && tx.fee >= 0 ? tx.fee : '—';
      const bytes = Number.isSafeInteger(tx.vsize) && tx.vsize > 0 ? tx.vsize : '—';
      items.set(id, { label: TRANSACTION, route: '/tx', id, title: fee + ' sat · ' + bytes + ' B' });
    }
    return [...items.values()];
  }

  private sheet(text: string): SearchResponse {
    const parts = splitRows(text);
    if (parts.length > lineLimit) {
      return { items: [], message: $localize`:@@polish27.search.limit:Too many rows` + ' · ' + parts.length + ' / ' + lineLimit };
    }
    const page = prepareSheet(parts, raw => {
      const part = batchLabel(searchPrefix(raw));
      if (/^(?:https?:\/\/|\/)/i.test(part)) {
        const result = this.recordLink(part);
        return { item: result.items[0], issue: result.message };
      }
      const item = this.batchItem(part);
      if (item) { return { item }; }
      const choices = assetId(part) ? ['cat20', 'cat721'] : /^[a-f\d]{64}$/i.test(part) ? ['tx', 'block', 'script'] : [];
      if (choices.length) { return { choices, issue: $localize`:@@polish27.search.kind:Select a type` }; }
      const height = heightLabel(part);
      if (/^\d{1,9}$/.test(height) && this.state.latestBlockHeight >= 0 && +height > this.state.latestBlockHeight) {
        return { issue: $localize`:@@polish27.search.ahead:Above current tip` + ' #' + this.state.latestBlockHeight };
      }
      const target = this.state.isAnyTestnet() ? 'testnet' : 'mainnet';
      if (ADDRESS_REGEXES.some(([re, net]) => net !== target && re.test(part))) {
        return { issue: $localize`:@@polish27.search.wrong:Address on another network` };
      }
      return { issue: $localize`:@@polish27.search.bad:Check format` };
    });
    return { ...page, choose: true };
  }

  lookup(text: string): Observable<SearchResponse> {
    // Accept labels copied from the comparison view, without folding addresses or token names.
    if (/[;；]/.test(text)) { return of(this.sheet(text)); }
    text = searchPrefix(text);
    const label = text.normalize('NFKC');
    const candidate = /^(?:btc\s*(?:#|:\s*#?)|₿\s*#?)\s*(\d{1,9}|\d{1,3}(?:[, ]\d{3}){1,2})$/i.exec(label);
    if (candidate) {
      return of(this.candidate('btc:' + candidate[1].replace(/[, ]/g, '')));
    }
    if (/^btc:/i.test(text) && !/[;；]/.test(text)) {
      return of(this.candidate(text));
    }
    if (/^(?:trace|nft|audit|fees):/i.test(text)) {
      const row = this.batchItem(text);
      return of({ items: row ? [row] : [] });
    }
    if (/^bitcoin:/i.test(text)) {
      const recipient = text.slice(8).split(/[?#]/)[0];
      if (!ADDRESS_REGEXES.some(([regex]) => regex.test(recipient))) {
        return of({ items: [], message: $localize`:@@wave.search.recipient:No readable address in this payment link.` });
      }
      text = recipient;
    }
    if (text === '?') {
      return of({ items: [], help: true });
    }
    if (text.startsWith('>>') && !this.state.isAnyTestnet()) {
      // Public examples stay on mainnet. Reuse the same validation as user-supplied links.
      const term = text.slice(2).trim().toLowerCase();
      const examples = [
        { url: '/block/2da8c36ad50ae2940f6b1e72104e990824171eb71a0d09335b1941d907f55686?data=4',
          action: $localize`:@@link900.dataDemo:Read output data`, terms: 'block data 区块数据 输出' },
        { url: '/tx/6d49d3eb1794fe4917017b2bf6e0f94e4898792fb4ce6eca7209cd1255ccdb6e?byte=214#bytes',
          action: $localize`:@@link900.byteDemo:Inspect serialized bytes`, terms: 'bytes 交易字节' },
        { url: '/collections?id=86b1e0ea11e7621c4ba9340b194f7e4f9ec79728c9f1ab4d77e9bbcc15cef77f_0&nft=0&pair=1',
          action: $localize`:@@link900.pairDemo:Compare two NFTs`, terms: 'cat721 nft 对照' },
        { url: '/cat20/763aa5bea9d4a8bfeca06eefd86f1d060e4409079cb7b75726380898101a005d_0?fold=1',
          action: $localize`:@@link900.foldDemo:Follow token transfers`, terms: 'cat20 fold 归并' },
        { url: '/address/15vqdQUQczkxE9knRBkzggwsDgq8U6FxAB?sources=5ff1b02a577d951251aa56a88e68e2835132c2ee9ae31b29befb59aae5a5d819:2',
          action: $localize`:@@link900.utxoDemo:Trace an unspent output`, terms: 'utxo address 地址 余额来源' },
        { url: '/block/2da8c36ad50ae2940f6b1e72104e990824171eb71a0d09335b1941d907f55686?view=split&slot=4',
          action: $localize`:@@link900.spaceDemo:Compare transaction sizes`, terms: 'block space split 区块占用' },
      ];
      const items: SearchItem[] = [];
      for (const { url, action, terms } of examples) {
        const item = this.recordLink(url).items[0];
        if (item && (terms + ' ' + action + ' ' + item.label).toLowerCase().includes(term)) {
          items.push({ ...item, exampleAction: action });
        }
      }
      return of(items.length ? { samples: true, choose: items.length > 1 || !term, items } : {
        items, message: $localize`:@@link900.noTool:No matching tool.`,
        suggestion: { query: '>>', label: $localize`:@@link900.all:All tools` },
      });
    }
    if (text.startsWith('>')) {
      return of(this.destinations(text.slice(1).trim().toLowerCase()));
    }
    const compact = foldedHash(text);
    if (compact) {
      const matches = (id: string): boolean => id.startsWith(compact.head) && id.endsWith(compact.tail);
      const items: SearchItem[] = compact.scope === 'block' ? [] : this.recentTransactions(matches);
      if (compact.scope !== 'tx') {
        for (const block of this.state.blocks) {
          if (!isHash(block?.id) || !matches(block.id.toLowerCase())) { continue; }
          items.push({ label: BLOCK, id: block.id.toLowerCase(), title: '#' + block.height, route: '/block', block });
        }
      }
      return of({ items, choose: true, partialHash: true,
        message: items.length ? $localize`:@@polish16.search.partial:Recent matches only. Check the full ID before opening.`
          : $localize`:@@polish16.search.missing:Not in recent data. Paste the complete 64-character ID.` });
    }
    const endpoint = /^([a-f\d]{64})#(vin|vout)=(0|[1-9]\d{0,8})$/i.exec(text);
    if (endpoint) {
      text = endpoint[2].toLowerCase() === 'vin' ? endpoint[3] + ':' + endpoint[1] : endpoint[1] + ':' + endpoint[3];
    } else if (/^(?:tx:)?[a-f\d]{64}[:：]\d+$|^\d+：[a-f\d]{64}$/i.test(text)) {
      text = text.replace(/^tx:/i, '').replace('：', ':');
    }
    const nft = /^cat721:\s*(.*)$/i.exec(text);
    if (nft) {
      if (!assetId(nft[1]) && !/^[0-9a-f]{64}$/i.test(nft[1])) {
        return of({ items: [], message: $localize`:@@wave.search.nft:Enter a collection ID or contract hash.` });
      }
      return this.tracker.getCollectionInfo(nft[1].toLowerCase()).pipe(
        map(collection => ({ items: collection ? [collectionItem(collection)] : [] }))
      );
    }
    const directed = /^(block|tx):\s*([a-f0-9]{64})$/i.exec(text);
    if (directed) {
      const id = directed[2].toLowerCase();
      if (directed[1].toLowerCase() === 'block') {
        const block = this.state.blocks.find(entry => entry.id === id);
        return of({ items: [{ route: '/block', label: BLOCK, id, block, title: block ? '#' + block.height : undefined }] });
      }
      return of({ items: [{ route: '/tx', label: TRANSACTION, id }] });
    }
    const recentTx = /^tx:\s*([a-f0-9]{6,63})$/i.exec(text);
    if (recentTx) {
      const items = this.recentTransactions(id => id.startsWith(recentTx[1].toLowerCase()));
      return of({ items, choose: items.length > 1, message: items.length ? undefined
        : $localize`:@@wave.search.noTx:No match in recent transactions. Try the full ID.` });
    }
    const ends = label.split(/\s*(?:\.\.|–|—|〜|~)\s*/);
    if (ends.length === 2 && ends.every(end => /^(?:tip(?:-\d{1,9})?|#?(?:\d{1,9}|\d{1,3}(?:[, ]\d{3}){1,2}))$/i.test(end))) {
      const heights = ends.map(value => /^tip/i.test(value)
        ? this.state.latestBlockHeight - Number(value.split('-')[1] || 0)
        : Number(value.replace(/[# ,]/g, '')));
      const low = Math.min(...heights);
      const high = Math.max(...heights);
      const items = this.state.blocks.filter(block => block.height >= low && block.height <= high)
        .sort((a, b) => b.height - a.height)
        .map(block => ({ label: BLOCK, route: '/block', id: block.id, title: '#' + block.height, block }));
      if (items.length !== high - low + 1 || items.some((row, i) => row.block.height !== high - i)) {
        const tip = this.state.latestBlockHeight;
        const heights = new Set(this.state.blocks.map(row => row.height));
        let span = 0;
        while (span < 6 && heights.has(tip - span)) {
          span++;
        }
        const suggestion = span >= 2
          ? { query: 'tip-' + (span - 1) + '..tip', label: '#' + (tip - span + 1) + '–' + tip }
          : undefined;
        return of({ items: [], suggestion, message: $localize`:@@locate500.gap:This range is not fully loaded.` });
      }
      const count = blockTotal(items.map(row => row.block));
      const fees = blockMetricTotal(items.map(row => blockFees(row.block)));
      return of({ items, choose: items.length > 1, interval: items.length > 1 ? { high, low, count, fees } : undefined });
    }
    const recentBlock = /^block:\s*([a-f0-9]{6,63})$/i.exec(text);
    if (recentBlock) {
      const items = this.state.blocks.filter(block => block.id.startsWith(recentBlock[1].toLowerCase()))
        .map(block => ({ label: BLOCK, id: block.id, title: '#' + block.height, route: '/block', block }));
      if (!items.length && /^[1-9]\d{5,8}$/.test(recentBlock[1]) && Number(recentBlock[1]) <= this.state.latestBlockHeight) {
        return this.lookup(recentBlock[1]);
      }
      return of({ items, choose: items.length > 1, message: items.length ? undefined
        : $localize`:@@wave.search.noBlocks:No match in recent blocks. Try the full hash.` });
    }
    if (/^block:/i.test(text)) {
      const value = text.slice(6).trim();
      const height = heightLabel(value);
      if (/^\d{1,9}$/.test(height)) {
        return this.lookup(height);
      }
      return of({ items: [], message: $localize`:@@polish.search.blockHint:Enter a block height or a recent hash prefix (6+ characters).` });
    }
    if (/^tx:/i.test(text)) {
      return of({ items: [], message: $localize`:@@wave.search.hashHint:Enter a recent hash prefix (6+ characters) or a full ID.` });
    }
    if (/^(pool|token|cat20):$/i.test(text)) {
      return of({ items: [], message: $localize`:@@wave.search.nameHint:Type a name or symbol after the colon.` });
    }
    const timestamp = dateQuery(text);
    if (!this.state.isLiquid() && timestamp !== undefined) {
      if (!Number.isSafeInteger(timestamp) || timestamp < 0 || timestamp > Date.now() / 1000) {
        return of({ items: [], invalidDate: true, message: $localize`Enter a valid date in the past.` });
      }
      return this.api.getBlockDataFromTimestamp$(timestamp).pipe(
        map(data => {
          if (data === null) { return { items: [], timestamp, message: $localize`:@@polish16.search.noTime:No block found at this time.` }; }
          if (!isHash(data?.hash) || !Number.isSafeInteger(data.height) || data.height < 0) {
            throw new Error('Missing block reference');
          }
          return { timestamp, items: [{ label: BLOCK, route: '/block', id: data.hash.toLowerCase(),
            title: '#' + data.height }] };
        })
      );
    }

    if (!/^(?:https?:\/\/|\/)/i.test(text) && /[/?\\]|:\/\//.test(text)) {
      return of({ items: [], message: $localize`:@@night.search.badLink:Paste an OP_CAT explorer record link or its ID.` });
    }
    const scoped = /^(token|cat20|pool):\s*(.+)$/i.exec(text);
    if (scoped && scoped[1].toLowerCase() !== 'pool'
        && (assetId(scoped[2]) || /^[0-9a-f]{64}$/i.test(scoped[2]))) {
      return this.tracker.getTokenInfo(scoped[2].toLowerCase()).pipe(
        map(token => ({ items: token ? [tokenItem(token)] : [] }))
      );
    }
    if (scoped) {
      return this.suggestions(scoped[2], scoped[1].toLowerCase() === 'pool' ? 'pool' : 'token');
    }
    if (/^(?:https?:\/\/|\/)/i.test(text)) {
      const parsed = this.recordLink(text);
      const first = parsed.items[0];
      if (first?.route === '/cat20' && !first.fragment) { return this.lookup('cat20:' + first.id); }
      if (first?.route === '/collections' && !first.fragment) { return this.lookup('cat721:' + first.id); }
      return of(parsed);
    }
    // A copied dashboard height can contain locale separators or full-width digits.
    let height = heightLabel(text);
    const relative = /^tip(?:-(\d{1,9}))?$/i.exec(text);
    if (relative) {
      const value = this.state.latestBlockHeight - Number(relative[1] || 0);
      if (value < 0) {
        return of({items: [], message: $localize`:@@night.search.range:Block outside the known chain. Check the offset or wait for sync.`});
      }
      height = String(value);
    }
    if (getRegex('blockheight').test(height)) {
      const tip = this.state.latestBlockHeight;
      if (tip >= 0 && +height > tip) {
        return of({ items: [], message: $localize`The latest known block is #${tip}.`,
          suggestion: { query: 'tip', label: $localize`:@@polish.search.tip:Latest block` } });
      }
      const block = this.state.blocks.find(entry => entry.height === Number(height));
      return of({ items: [{ label: BLOCK, route: '/block', id: block?.id ?? height, title: '#' + height, block }] });
    }

    if (assetId(text)) {
      return this.resolveAsset(text.toLowerCase()).pipe(
        map(item => ({ items: item ? [item] : [] }))
      );
    }

    const output = /^([a-f\d]{64}):(0|[1-9]\d{0,8})$/i.exec(text);
    const input = /^(0|[1-9]\d{0,8}):([a-f\d]{64})$/i.exec(text);
    if (output || input) {
      const index = output ? output[2] : input[1];
      const id = (output ? output[1] : input[2]).toLowerCase();
      const field = output ? $localize`:@@night.search.output:Output` : $localize`:@@night.search.input:Input`;
      return of({ items: [{
        label: TRANSACTION, route: '/tx', id, title: `${field} #${index}`,
        fragment: (output ? 'vout=' : 'vin=') + index,
      }] });
    }
    if (getRegex('transaction').test(text)) {
      return this.resolveHash(text.toLowerCase());
    }

    if (ADDRESS_REGEXES.some(([regex]) => regex.test(text))) {
      if (!this.state.isLiquid()) {
        const target = this.state.isAnyTestnet() ? 'testnet' : 'mainnet';
        if (!ADDRESS_REGEXES.some(([regex, network]) => network === target && regex.test(text))) {
          const message = target === 'mainnet'
            ? $localize`:@@wave.search.testAddress:Not a Mainnet address. Check the address or switch to Testnet.`
            : $localize`:@@wave.search.mainAddress:Not a Testnet address. Check the address or switch to Mainnet.`;
          return of({ items: [], message });
        }
      }
      return of({ items: [{ label: ADDRESS, route: '/address', id: text }] });
    }

    if (/^[a-z][a-z\d+.-]*:/i.test(text)) {
      return of({ items: [], message: $localize`:@@night.search.badLink:Paste an OP_CAT explorer record link or its ID.` });
    }
    return this.suggestions(text);
  }

  private destinations(term: string): SearchResponse {
    const shortcuts = [
      ['/', $localize`:@@wave.search.home:Overview`],
      ['/blocks', $localize`:@@wave.search.blocks:Blocks`],
      ['/tokens', $localize`:@@wave.search.tokens:CAT20 tokens`],
      ['/collections', $localize`:@@wave.search.collections:CAT721 collections`],
      ['/mining', $localize`:@@wave.search.mining:Mining`],
      ['/graphs', $localize`:@@wave.search.charts:Charts`],
      ['/mempool-block/0', $localize`:@@wave.search.mempool:Mempool visualizer`],
      ['/docs/api/rest', $localize`:@@wave.search.api:Explorer API`],
    ];
    const items = shortcuts.filter(([route, title]) =>
      (route !== '/mining' || this.state.env.MINING_DASHBOARD) && (route + ' ' + title.toLowerCase()).includes(term)
    ).map(([route, title]) => ({ label: $localize`:@@wave.search.page:Page`, route, id: '', title }));
    return { items, choose: items.length > 1, message: items.length ? undefined
      : $localize`:@@wave.search.noPage:No matching page. Type > to see all pages.`,
      suggestion: items.length ? undefined : { query: '>', label: $localize`:@@wave.search.jump:Go to a page` } };
  }

  private resolveAsset(id: string): Observable<SearchItem | null> {
    // CAT20 and CAT721 IDs share the txid_output format. Both
    // indexes also support lookups by locking script hash.
    return this.tracker.getTokenInfo(id).pipe(
      switchMap(token => token ? of(tokenItem(token)) : this.tracker.getCollectionInfo(id).pipe(
        map(collection => collection ? collectionItem(collection) : null)
      ))
    );
  }

  private resolveHash(hash: string): Observable<SearchResponse> {
    // AuxPoW block IDs have no fixed zero prefix. A 32-byte value can also
    // identify a transaction or the locking script of an OP_CAT contract.
    const tx = { label: TRANSACTION, route: '/tx', id: hash };
    const block = { label: BLOCK, route: '/block', id: hash };
    const script = { label: SCRIPT, route: '/address', id: hash };
    const cached = this.state.blocks.find(entry => entry.id === hash);
    if (cached) {
      return of({ items: [{ ...block, title: `#${cached.height}`, block: cached }] });
    }
    const recent = this.state.transactions$.value?.some(entry => entry.txid === hash);
    const blockLookup = this.api.getBlock$(hash).pipe(
      map(data => {
        if (data?.id !== hash) {
          throw new Error('Unexpected block ID');
        }
        return { items: [{ ...block, title: `#${data.height}`, block: data }] };
      })
    );

    if (this.state.isLiquid()) {
      return this.electrs.getAsset$(hash).pipe(
        map(() => ({ items: [{ label: $localize`Liquid asset`, route: '/assets/asset', id: hash }] })),
        catchError(() => blockLookup.pipe(catchError(() => of({ items: [tx] }))))
      );
    }

    // The block endpoint returns HTTP 500 for ordinary txids, so check the
    // lightweight transaction status first instead of downloading a full tx.
    return this.http.get<Status>(this.relativeUrl.transform(`/api/tx/${hash}/status`)).pipe(
      timeout(4500),
      catchError(() => of(null)),
      switchMap(status => {
        if (typeof status?.confirmed === 'boolean') {
          const tip = this.state.latestBlockHeight;
          if (status.confirmed && status.block_height !== undefined && status.block_height !== null &&
            (!Number.isSafeInteger(status.block_height) || status.block_height < 0)) {
            throw new Error('Invalid confirmation height');
          }
          const confirmations = status.confirmed && Number.isSafeInteger(status.block_height) && status.block_height <= tip
            ? tip - status.block_height + 1 : undefined;
          return of({ items: [{ ...tx, status, confirmations }] });
        }
        if (recent) {
          return of({ items: [tx] });
        }
        return this.electrs.getScriptHash(hash).pipe(
          timeout(3000),
          catchError(() => of(null)),
          switchMap(record => {
            if (record?.scripthash !== undefined && (!isHash(record.scripthash) || record.scripthash.toLowerCase() !== hash)) {
              throw new Error('Unexpected script hash');
            }
            if (record?.chain_stats?.tx_count || record?.mempool_stats?.tx_count) {
              return this.resolveAsset(hash).pipe(
                timeout(3000),
                map(item => ({ items: item ? [item, script] : [script] })),
                // A verified script is still useful, but do not auto-open it
                // when an asset lookup failed or returned a different key.
                catchError(() => of({
                  items: [script], retry: true, message: $localize`Some search results are unavailable.`,
                }))
              );
            }
            return blockLookup;
          })
        );
      }),
      timeout(10000),
      catchError(() => of({
        items: [tx, block, script],
        message: $localize`Could not verify this hash. Choose a record to open or retry.`,
        retry: true,
      }))
    );
  }

  private suggestions(text: string, scope = ''): Observable<SearchResponse> {
    const query = text.toLowerCase();
    const requests: Observable<SearchItem[]>[] = [];
    const sources: string[] = [];
    if (!scope && /^[a-z0-9]+$/i.test(text)) {
      const target = this.state.isAnyTestnet() ? 'testnet' : 'mainnet';
      sources.push(ADDRESS);
      requests.push(this.electrs.getAddressesByPrefix$(text).pipe(
        map(rows => prefixAddresses(rows, text, id => ADDRESS_REGEXES.some(([regex, network]) =>
          (this.state.isLiquid() || network === target) && regex.test(id)))),
        map(ids => ids.map(id => ({ label: ADDRESS, route: '/address', id })))
      ));
    }
    if (scope !== 'pool' && !this.state.isLiquid()) {
      sources.push('CAT20');
      requests.push(this.tracker.searchTokens(text, 0, 8).pipe(map(rows => {
        const shared = sharedTokenLabels(rows);
        return rows.map(token => ({ ...tokenItem(token), fullTokenId: shared.has(token.tokenId) }));
      })));
    }
    if (scope !== 'token' && this.state.env.MINING_DASHBOARD) {
      sources.push($localize`Mining pool`);
      requests.push(this.getMiningPools().pipe(
        map(rows => matchingPools(rows, query, scope === 'pool').map(pool => ({
          label: $localize`Mining pool`, route: '/mining/pool', title: pool.name, id: pool.slug,
        })))
      ));
    }
    if (!scope && this.state.networkSupportsLightning()) {
      sources.push('Lightning');
      requests.push(this.api.lightningSearch$(text).pipe(map(results => [
        ...results.nodes.map(node => ({
          label: $localize`Lightning node`, route: '/lightning/node', id: node.public_key, title: node.alias,
        })),
        ...results.channels.map(channel => ({
          label: $localize`Lightning channel`, route: '/lightning/channel', id: channel.id, title: channel.short_id,
        })),
      ])));
    }
    if (!requests.length) { return of({ items: [] }); }

    // Only completed sources survive a retry of this specific query. An error
    // resets shareReplay, and typing a new query releases all subscriptions.
    type Part = { items: SearchItem[]; pending?: boolean; failed?: boolean };
    const parts: Observable<Part>[] = requests.map(request => request.pipe(
      timeout(6000),
      shareReplay({ bufferSize: 1, refCount: true }),
      map(items => ({ items })),
      catchError(() => of({ items: [], failed: true })),
      startWith({ items: [], pending: true })
    ));
    const rank = (item: SearchItem): number => {
      if (item.token) {
        return [item.token.name, item.token.symbol].some(value => value.toLowerCase() === query) ? 0 : 3;
      }
      if (item.route === '/address') { return 1; }
      if (item.route === '/mining/pool') { return item.title.toLowerCase() === query ? 2 : 4; }
      return 5;
    };
    const search = (): Observable<SearchResponse> => combineLatest(parts).pipe(
      map(groups => {
        const items = groups.flatMap(group => group.items).sort((a, b) => rank(a) - rank(b));
        const waitingOn = sources.filter((_, index) => groups[index].pending);
        if (waitingOn.length) { return { items, pending: true, waitingOn }; }
        const unavailable = sources.filter((_, index) => groups[index].failed);
        const sameName = items.filter(item => rank(item) === 0).length;
        if (unavailable.length) {
          return { items, unavailable, retry: true, retrySuggestions: search, message: items.length
            ? $localize`Some search results are unavailable.`
            : $localize`Search is unavailable. Please try again.` };
        }
        if (!items.length) {
          const message = scope === 'pool' ? $localize`:@@polish.search.emptyPool:No matching pool. Try a name or pool slug.`
            : scope === 'token' ? $localize`:@@polish.search.emptyToken:No CAT20 matches. Try a token name, symbol or ID.`
            : undefined;
          return { items, noMatches: true, message };
        }
        if (sameName > 1) {
          return { items, message: $localize`Multiple tokens match. Choose one by its token ID.` };
        }
        return { items, choose: items.length > 1 && !sameName };
      })
    );
    return search();
  }

  private getMiningPools(): Observable<SearchPool[]> {
    if (this.pools) { return of(this.pools); }
    // Matching names only needs the directory, not a year of mining history.
    return this.api.listPools$(undefined).pipe(
      map(response => poolIndex(response.body)),
      tap(pools => this.pools = pools)
    );
  }
}

import { validEndpoint } from '@app/shared/trace-link';
import { tokenUnits } from '@app/shared/asset-index';
import { isAssetId } from '../../native-assets/catalog-page';
import { payloadLength, validSat } from '../trace-values';
import { feePerByte, isSystemRecord, userFee } from '@app/shared/transaction-fee';
import { formatTokenAmount } from '@app/shared/token-amount';
import { Component, OnChanges, Input, ChangeDetectionStrategy, Output, EventEmitter } from '@angular/core';
import { Transaction, Vout } from '@interfaces/electrs.interface';
import { Acceleration, CpfpInfo } from '@interfaces/node-api.interface';
import { Pool, TxAuditStatus } from '@components/transaction/transaction.component';
import { Observable } from 'rxjs';
import { ETA } from '@app/services/eta.service';
import { MiningStats } from '@app/services/mining.service';
import { Filter } from '@app/shared/filters.utils';

@Component({
  selector: 'app-transaction-details',
  templateUrl: './transaction-details.component.html',
  styleUrls: ['./transaction-details.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class TransactionDetailsComponent implements OnChanges {
  @Input() network: string;
  @Input() tx: Transaction;
  @Input() isLoadingTx: boolean;
  @Input() isMobile: boolean;
  @Input() transactionTime: number;
  @Input() isLoadingFirstSeen: boolean;
  @Input() featuresEnabled: boolean;
  @Input() auditStatus: TxAuditStatus;
  @Input() filters: Filter[];
  @Input() miningStats: MiningStats;
  @Input() pool: Pool | null;
  @Input() isAcceleration: boolean;
  @Input() hasEffectiveFeeRate: boolean;
  @Input() cpfpInfo: CpfpInfo;
  @Input() hasCpfp: boolean;
  @Input() accelerationInfo: Acceleration;
  @Input() acceleratorAvailable: boolean;
  @Input() accelerateCtaType: string;
  @Input() notAcceleratedOnLoad: boolean;
  @Input() showAccelerationSummary: boolean;
  @Input() eligibleForAcceleration: boolean;
  @Input() replaced: boolean;
  @Input() isCached: boolean;
  @Input() ETA$: Observable<ETA>;
  @Input() unbroadcasted: boolean;

  @Output() accelerateClicked = new EventEmitter<boolean>();
  @Output() toggleCpfp$ = new EventEmitter<void>();

  readonly validSat = validSat;
  readonly validEndpoint = validEndpoint;
  invalidData: number[] = [];
  longAmounts = false;
  systemRecord = false;
  fee: number | null = null;
  rate: number | null = null;
  totals?: {inputs: number; outputs: number; fee: number};

  private calculateTotals(tx: Transaction): typeof this.totals {
    if (!tx.vin.length || tx.vin.some(i => i.is_coinbase || !i.prevout)) {return;}
    const values = [...tx.vin.map(i => i.prevout.value), ...tx.vout.map(o => o.value)];
    if (values.some(v => !Number.isSafeInteger(v) || v < 0)) {return;}
    const inputs = tx.vin.reduce((n, i) => n + i.prevout.value, 0);
    const outputs = tx.vout.reduce((n, o) => n + o.value, 0);
    if (Number.isSafeInteger(inputs) && Number.isSafeInteger(outputs)) {
      return { inputs, outputs, fee: inputs - outputs };
    }
  }

  inspector: 'contracts' | 'data' | 'tokens' | null = null;
  scriptRefs: {output: Vout; index: number; prev?: {txid: string; vout: number}}[] = [];
  showOutpoints = false;
  ownerId: string | null = null;
  private inspectedId: string;
  contractInputs = 0;
  contractOutputs = 0;
  payloads: {index: number; hex: string}[] = [];
  dataOutputs = 0;
  dataBytes = 0;
  tokens = new Map<string, string>();
  sameSymbol = new Set<string>();
  movements: {id: string; incoming: string; outgoing: string; spent: number; created: number; conflict: boolean; partial: boolean}[] = [];

  private collectAmounts(inputs: Vout[], outputs: Vout[]): void {
    const amounts = new Map<string, {sums: (bigint | null)[]; counts: number[]; decimals: number; conflict: boolean}>();
    this.tokens.clear();
    this.sameSymbol.clear();
    const symbols = new Set<string>();
    for (const [side, entries] of [inputs, outputs].entries()) {
      for (const output of entries) {
        const token = output.catInfo?.tokenInfo;
        const info = token?.info;
        if (!isAssetId(info?.tokenId)) { continue; }
        const id = info.tokenId.toLowerCase();
        if (!this.tokens.has(id)) {
          const label = info.symbol || info.name || id;
          this.tokens.set(id, label);
          if (symbols.has(label)) { this.sameSymbol.add(label); }
          symbols.add(label);
        }
        if (output.catInfo.type !== 'cat20') { continue; }
        const amount = tokenUnits(token.cat20State?.amount);
        const row = amounts.get(id) ?? {
          sums: [BigInt(0), BigInt(0)], counts: [0, 0], decimals: info.decimals, conflict: false,
        };
        row.counts[side]++;
        row.conflict ||= row.decimals !== info.decimals;
        row.sums[side] = amount === null || row.sums[side] === null ? null : row.sums[side] + BigInt(amount);
        amounts.set(id, row);
      }
    }
    this.movements = Array.from(amounts, ([id, entry]) => {
      const display = (side: number): string => entry.counts[side] && !entry.conflict
        ? formatTokenAmount(entry.sums[side]?.toString(), entry.decimals) : '—';
      const incoming = display(0);
      const outgoing = display(1);
      return {id, spent: entry.counts[0], created: entry.counts[1], incoming, outgoing, conflict: entry.conflict,
        partial: !!((entry.counts[0] && incoming === '—') || (entry.counts[1] && outgoing === '—'))};
    });
  }

  ngOnChanges(): void {
    this.systemRecord = isSystemRecord(this.tx);
    this.fee = userFee(this.tx);
    this.rate = feePerByte(this.tx);
    this.totals = this.tx ? this.calculateTotals(this.tx) : undefined;
    this.longAmounts = !!this.totals && Math.max(this.totals.inputs, this.totals.outputs) >= 100000;
    if (!this.tx) {return;}
    const inputs = this.tx.vin.map(input => input.prevout).filter(Boolean);
    const outputs = this.tx.vout;
    if (this.inspectedId !== this.tx.txid) {
      this.inspectedId = this.tx.txid;
      this.inspector = null;
      this.ownerId = null;
      this.showOutpoints = false;
    }
    this.scriptRefs = [
      ...this.tx.vin.map((vin, index) => ({output: vin.prevout, index, prev: {txid: vin.txid, vout: vin.vout}})),
      ...outputs.map((output, index) => ({output, index})),
    ].filter(ref => ref.output?.scriptpubkey_type === 'contract');
    this.contractInputs = inputs.filter(output => output.scriptpubkey_type === 'contract').length;
    this.contractOutputs = outputs.filter(output => output.scriptpubkey_type === 'contract').length;
    this.invalidData = [];
    this.payloads = [];
    this.dataBytes = 0;
    outputs.forEach(({data}, index) => {
      const size = payloadLength(data);
      if (size === null) { this.invalidData.push(index); }
      else if (size) {
        this.payloads.push({index, hex: data});
        this.dataBytes += size;
      }
    });
    this.dataOutputs = this.payloads.length;
    this.collectAmounts(inputs, outputs);
  }

  onAccelerateClicked(): void {
    this.accelerateClicked.emit(true);
  }

  toggleCpfp(): void {
    this.toggleCpfp$.emit();
  }
}

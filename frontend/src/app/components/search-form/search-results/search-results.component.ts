import { groupSize, SheetEdit } from '../batch-sheet';
import { calendarSecond, clockFields } from '../search-tools';
import { blockFees, blockMetricTotal, userTxCount } from '@app/shared/block-count';
import { parentHeight } from '@app/shared/parent-height';
import { parentCoinbase } from '@app/shared/parent-coinbase';
import { Point, PointReceipt, pointOf, totals, PointTotals } from '../point-receipt';
import { Subscription } from 'rxjs';
import { ChangeDetectorRef, Component, OnDestroy, ElementRef, EventEmitter, Input, Output, QueryList, ViewChild, ViewChildren } from '@angular/core';
import { StateService } from '@app/services/state.service';
import { SavedSearch, SavedSearchService } from '../saved-search.service';
import { SearchHistoryService } from '../search-history.service';
import { ExplorerSearchService, SearchItem, SearchResponse } from '../explorer-search.service';

@Component({
  selector: 'app-search-results',
  templateUrl: './search-results.component.html',
  styleUrls: ['./search-results.component.scss'],
})
export class SearchResultsComponent implements OnDestroy {
  readonly userTxCount = userTxCount;
  readonly blockFees = blockFees;
  // WebKit may focus the surrounding main element before dispatching click.
  // Keep the popover open for its controls, without affecting Tab or text selection.
  keepSearchFocus(event: MouseEvent): void {
    if (event.button === 0 && event.target instanceof Element && event.target.closest('button, a[href]')) {
      event.preventDefault();
    }
  }

  timeOpen = false;
  local = true;
  day = '';
  clock = '';
  today = '';

  private originalInstant?: number;

  get selectedTime(): number {
    if (this.local && this.originalInstant !== undefined) {
      // Both sides of a daylight-saving fallback can show the same clock time.
      const initial = clockFields(this.originalInstant, true);
      if (initial.day === this.day && initial.clock === this.clock) { return this.originalInstant; }
    }
    return calendarSecond(this.day, this.clock, this.local);
  }

  get timeError(): string {
    const value = this.selectedTime;
    if (!Number.isSafeInteger(value) || value < 0) { return $localize`:@@polish16.search.bad:Check the date and time.`; }
    return value > Date.now() / 1000 ? $localize`:@@polish16.search.future:Choose a time in the past.` : '';
  }

  setInstant(time: number): void {
    this.originalInstant = time;
    const fields = clockFields(time, this.local);
    this.day = fields.day;
    this.clock = fields.clock;
    this.today = clockFields(Math.floor(Date.now() / 1000), this.local).day;
  }

  openTime(time?: number): void {
    const currentSecond = Math.floor(Date.now() / 1000);
    this.setInstant(time ?? this.state.blocks[0]?.timestamp ?? currentSecond);
    this.timeOpen = true;
    this.scrollTop();
    requestAnimationFrame(() => this.panel.nativeElement.querySelector<HTMLElement>('.date-picker')?.focus({ preventScroll: true }));
  }

  preset(hours: number): void {
    this.setInstant(Math.floor(Date.now() / 1000) - hours * 3600);
  }

  zone(local: boolean): void {
    if (this.local === local) { return; }
    const instant = this.selectedTime;
    this.local = local;
    if (Number.isFinite(instant)) { this.setInstant(instant); }
    else { this.originalInstant = undefined; }
  }

  closeTime(): void {
    this.timeOpen = false;
    requestAnimationFrame(() => this.panel.nativeElement.querySelector<HTMLElement>('.edit-time, .time-entry')?.focus({ preventScroll: true }));
  }

  searchTime(): void {
    if (this.timeError) { return; }
    const iso = clockFields(this.selectedTime, false);
    this.timeOpen = false;
    this.example.emit(iso.day + 'T' + iso.clock + 'Z');
  }

  focusLastPick(): void {
    const picks = this.panel.nativeElement.querySelectorAll<HTMLElement>('.recent-open, .quick-heights button, .date-picker button:not(:disabled)');
    picks.item(picks.length - 1)?.focus();
  }

  movePick(event: KeyboardEvent): void {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing ||
        !['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) { return; }
    const choices = Array.from(this.panel.nativeElement.querySelectorAll<HTMLElement>('.recent-open, .quick-heights button'));
    const start = choices.indexOf(event.target as HTMLElement);
    if (start < 0) { return; }
    event.preventDefault();
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? choices.length - 1
      : start + (event.key === 'ArrowDown' ? 1 : -1);
    if (!choices[next]) {
      this.panel.nativeElement.closest('form')?.querySelector<HTMLInputElement>('[role=combobox]')?.focus({ preventScroll: true });
    } else {
      choices[next].focus();
    }
  }

  @Input() choose = false;
  @Input() canUndo = false;
  @Output() pageBatch = new EventEmitter<number>();
  @Output() changeBatch = new EventEmitter<SheetEdit>();
  @Output() undoBatch = new EventEmitter<void>();
  readonly groupSize = groupSize;
  problemsOnly = false;

  openRow(index: number): void {
    const sheet = this.panel.nativeElement.querySelector<HTMLDetailsElement>('.sheet');
    if (sheet) { sheet.open = false; }
    this.focusRow.emit(index);
  }

  readonly removeLine = $localize`:@@polish27.search.remove:Remove row`;
  get canSaveBatch(): boolean {
    const items = this.response.items;
    return !!this.response.batch && !!items.length && items.length <= groupSize && this.saved.publicRows(items)
      .every(id => !!id && id.length <= (id.startsWith('/') ? 260 : 150));
  }

  exportBatch(): void {
    const items = this.response.items;
    if (!this.canSaveBatch) { return; }
    const ids = this.saved.publicRows(items);
    this.downloadReport(JSON.stringify({
      format: 'opcat-checklist-v1', network: this.saved.network, ids, done: items.map(row => !!this.saved.find(row)?.reviewed)
    }, null, 2), 'batch-' + (this.response.batch.first + 1));
  }
  private showEmpty = false;
  @Input() set empty(value: boolean) {
    this.showEmpty = value;
    if (!value) {
      this.reading++;
      this.preview = undefined;
      this.fileError = '';
    }
  }
  get empty(): boolean { return this.showEmpty; }
  @Output() example = new EventEmitter<string>();
  private records: SearchResponse;
  private readRequest?: Subscription;
  points = new Map<SearchItem, Point>();
  receipts = new Map<SearchItem, PointReceipt>();
  fetching = false;
  checkedAt?: number;
  incomplete = false;

  @Input() set response(value: SearchResponse) {
    this.readRequest?.unsubscribe();
    this.fetching = false;
    this.receipts.clear();
    this.checkedAt = undefined;
    this.incomplete = false;
    if (this.records?.batch?.rows !== value.batch?.rows) {
      this.problemsOnly = !!value.batch?.skipped && !!value.items.length;
    }
    this.records = value;
    this.timeOpen = false;
    this.copied = this.manual = this.shared = this.shareFallback = undefined;
    this.points.clear();
    for (const item of value.items) {
      const point = pointOf(item);
      if (point) { this.points.set(item, point); }
    }
  }
  get response(): SearchResponse { return this.records; }

  get amounts(): PointTotals | undefined {
    return this.receipts.size ? totals(this.receipts.values()) : undefined;
  }

  ngOnDestroy(): void {
    this.readRequest?.unsubscribe();
  }

  inspectPoints(): void {
    if (this.fetching || !this.points.size) { return; }
    this.fetching = true;
    this.checkedAt = undefined;
    this.receipts.clear();
    const items = [...this.points.keys()];
    this.readRequest = this.search.readPoints([...this.points.values()]).subscribe(rows => {
      const readable = (row: PointReceipt): boolean => (row.value !== undefined && row.value !== null) || (!!row.system && row.point.input);
      this.incomplete = rows.some(row => row.mismatch || !readable(row) ||
        (!row.point.input && !row.dataOutput && !row.open && !row.spender));
      if (rows.some(readable)) { this.checkedAt = Date.now(); }
      rows.forEach((row, i) => {
        if ((row.peer !== undefined && row.peer !== null)) {
          row.peer = items[row.peer].sourceRows?.[0] ?? row.peer + 1;
        }
        this.receipts.set(items[i], row);
      });
      this.fetching = false;
      this.cd.markForCheck();
    });
  }

  @ViewChild('scroll') panel: ElementRef<HTMLElement>;
  @ViewChild('filters') filters?: ElementRef<HTMLElement>;
  @Input() categories: {label: string; count: number}[];
  @Input() category: string;
  @Input() total = 0;
  @Output() filterBy = new EventEmitter<string>();
  @Input() active: number;
  @Input() loading: boolean;
  @Output() selected = new EventEmitter<SearchItem>();
  @Output() specify = new EventEmitter<{ row: number; type: string }>();
  @Output() focusRow = new EventEmitter<number>();
  @Output() repair = new EventEmitter<number>();
  @Output() retry = new EventEmitter<void>();
  @ViewChildren('option') options: QueryList<ElementRef<HTMLAnchorElement>>;

  constructor(private cd: ChangeDetectorRef, public state: StateService, public history: SearchHistoryService,
    public saved: SavedSearchService, private search: ExplorerSearchService) {}
  @ViewChild('nickname') nickname?: ElementRef<HTMLInputElement>;
  editing?: SavedSearch;
  get compare(): string { return this.saved.view.table; }
  set compare(value: string) { this.saved.view.table = value; }

  get pendingOnly(): boolean { return this.saved.view.pending; }
  set pendingOnly(value: boolean) { this.saved.view.pending = value; }

  get reviewKind(): string { return this.saved.view.kind; }
  set reviewKind(value: string) { this.saved.view.kind = value; }

  get reviewKinds(): { label: string; count: number }[] {
    const counts = new Map<string, number>();
    for (const pin of this.saved.entries) {
      counts.set(pin.label, (counts.get(pin.label) || 0) + 1);
    }
    return Array.from(counts, ([label, count]) => ({ label, count }));
  }

  get reviewGroup(): SavedSearch[] {
    const group = this.saved.entries.filter(entry => entry.label === this.reviewKind);
    return group.length ? group : this.saved.entries;
  }

  get remaining(): SavedSearch[] {
    return this.reviewGroup.filter(pin => !pin.reviewed);
  }

  get reviewRows(): SavedSearch[] {
    if (this.compare !== 'review') {
      return this.saved.entries;
    }
    return this.pendingOnly ? this.remaining : this.reviewGroup;
  }

  preview?: { rows: SearchItem[]; done: boolean[]; network: string; base?: number; fees: boolean; scope?: number };
  fileError: '' | 'network' | 'invalid' = '';
  private reading = 0;

  async previewFile(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    if (!file) {
      return;
    }
    const attempt = ++this.reading;
    input.value = '';
    this.preview = undefined;
    this.fileError = '';
    try {
      if (file.size > 4096) {
        throw new Error();
      }
      const payload = JSON.parse(await file.text());
      if (attempt !== this.reading) {
        return;
      }
      if (payload?.format === 'opcat-checklist-v1' && typeof payload.network === 'string' && payload.network !== this.saved.network) {
        this.fileError = 'network';
        this.cd.markForCheck();
        return;
      }
      if (!payload || payload.format !== 'opcat-checklist-v1' || payload.network !== this.saved.network ||
          Object.keys(payload).some(key => !['format', 'network', 'ids', 'done', 'base', 'metric', 'scope'].includes(key)) ||
          !Array.isArray(payload.ids) || payload.ids.length < 1 || payload.ids.length > this.saved.limit ||
          !Array.isArray(payload.done) || payload.ids.length !== payload.done.length ||
          payload.done.some(value => typeof value !== 'boolean')) {
        throw new Error();
      }
      const rows: SearchItem[] = [];
      for (const id of payload.ids) {
        if (typeof id !== 'string' || id.length > (id.startsWith('/') ? 260 : 150) || /\s|^tip|^[a-f\d]{64}$|^\d+$/i.test(id)) {
          throw new Error();
        }
        const item = this.search.batchItem(id);
        if (!item || rows.some(row => row.route === item.route && row.id === item.id && row.fragment === item.fragment)) {
          throw new Error();
        }
        rows.push(item);
      }
      const { base, metric, scope } = payload;
      if ((scope !== undefined && (!Number.isInteger(scope) || rows[scope]?.route !== '/block')) ||
          (base !== undefined && (!Number.isInteger(base) || rows[base]?.route !== '/block')) ||
          (metric !== undefined && !['fees', 'txs'].includes(metric))) {
        throw new Error();
      }
      this.preview = { rows, done: payload.done, network: payload.network, base, scope, fees: metric === 'fees' };
    } catch {
      if (attempt === this.reading) {
        this.fileError = 'invalid';
      }
    }
    this.cd.markForCheck();
  }

  lastImport?: { added: SavedSearch[]; revision: number; network: string };

  undoImport(): void {
    const batch = this.lastImport;
    if (batch && batch.network === this.saved.network && batch.revision === this.saved.revision) {
      batch.added.forEach(pin => this.saved.toggle(pin));
    }
    this.lastImport = undefined;
  }

  applyPreview(): void {
    const file = this.preview;
    if (!file || file.network !== this.saved.network ||
        this.saved.entries.length + this.saved.additions(file.rows) > this.saved.limit) {
      return;
    }
    const restoreView = !this.saved.entries.length;
    const existing = file.rows.map(item => !!this.saved.find(item));
    this.saved.pinGroup(file.rows);
    file.rows.forEach((item, index) => {
      if (!existing[index]) {
        this.saved.find(item).reviewed = file.done[index];
      }
    });
    if (restoreView) {
      this.saved.view.fees = file.fees;
      if (file.scope !== undefined) {
        this.saved.view.candidate = this.saved.find(file.rows[file.scope]).summary?.candidate ?? undefined;
      }
      if (file.base !== undefined) {
        this.saved.reference = this.saved.find(file.rows[file.base]);
      }
    }
    this.lastImport = {
      added: file.rows.filter((item, index) => !existing[index]).map(item => this.saved.find(item)),
      revision: this.saved.revision, network: this.saved.network,
    };
    this.preview = undefined;
    this.pendingOnly = false;
    this.reviewKind = '';
    this.compare = 'review';
    this.scrollTop();
  }

  exportPoints(): void {
    if (!this.checkedAt || this.fetching) { return; }
    const records = Array.from(this.receipts, ([item, row]) => ({
      rows: item.sourceRows, ...row,
      spend: row.point.input ? undefined : row.spender ? (row.spender.height !== undefined && row.spender.height !== null) ? 'confirmed' : 'pending'
        : row.dataOutput ? 'op_return' : row.open ? 'not_seen' : 'unknown',
    }));
    this.downloadReport(JSON.stringify({
      format: 'opcat-points-v1', network: this.saved.network, unit: 'sat',
      readAt: new Date(this.checkedAt).toISOString(), incomplete: this.incomplete,
      totals: this.amounts, records,
    }, null, 2), 'points');
  }

  downloadReport(content: string, name = 'checklist'): void {
    const link = document.createElement('a');
    const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
    link.href = url;
    link.download = 'opcat-' + this.saved.network + '-' + name + '.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  movePin(event: Event, entry: SavedSearch, by: number): void {
    event.preventDefault();
    const rows = this.reviewRows;
    this.saved.exchange(entry, rows[rows.indexOf(entry) + by]);
    this.cd.detectChanges();
    (event.target as HTMLElement).focus();
  }

  get confirmationHeight(): number | null {
    const status = this.response.items[0]?.status;
    const height = status?.block_height;
    return status?.confirmed && Number.isSafeInteger(height) && height >= 0 ? height : null;
  }

  get traceTarget(): string | null {
    const [item] = this.response.items;
    return item.route === '/tx' && /^v(in|out)=(0|[1-9]\d{0,7})$/.test(item.fragment ?? '')
      ? item.fragment.replace('=', '-') : null;
  }

  get comparisonLink(): { at: number; compare: number } | null {
    const [item] = this.response.items;
    if (this.response.job || item.route !== '/block') {
      return null;
    }
    const height = item.block?.height ?? (/^(?:0|[1-9]\d{0,8})$/.test(item.id) ? Number(item.id) : null);
    return height === null ? null : { at: height, compare: height };
  }

  get tipCandidate(): number | null {
    const [tip] = this.state.blocks;
    return tip && !this.state.isAnyTestnet() ? parentHeight(parentCoinbase(tip)) : null;
  }

  get candidateForHit(): number | null {
    const [item] = this.response.items;
    return !this.state.isAnyTestnet() && !this.response.job && this.response.items.length === 1 && item?.block
      ? parentHeight(parentCoinbase(item.block)) : null;
  }

  jobFees = false;

  jobValue(item: SearchItem): number | null {
    return this.jobFees ? blockFees(item.block) : userTxCount(item.block);
  }

  jobRatio(item: SearchItem): number {
    const job = this.response.job;
    return 100 * (this.jobValue(item) ?? 0) / (this.jobFees ? Math.max(job.feePeak, 1) : job.peak);
  }

  pickPeak(): void {
    let best = -1;
    this.response.items.forEach((row, index) => {
      const value = this.jobValue(row);
      if (Number.isFinite(value) && value > best) {
        this.inspected = row;
        best = value;
        this.panel.nativeElement.querySelectorAll<HTMLElement>('.job-meter button')[index]
          ?.scrollIntoView({ block: 'nearest', inline: 'center' });
      }
    });
  }

  inspected?: SearchItem;
  get jobFocus(): SearchItem {
    return this.response.items.includes(this.inspected) ? this.inspected : this.response.items[0];
  }

  get pinFees(): boolean { return this.saved.view.fees; }
  set pinFees(value: boolean) { this.saved.view.fees = value; }


  private readonly groupColors = ['#ffbf72', '#85dcff', '#b5a4ff', '#81edc4', '#ff99bf', '#ffeb8d'];

  get candidates(): { height: number; count: number; color: string }[] {
    const counts = new Map<number, number>();
    for (const pin of this.saved.blocks) {
      const height = pin.summary.candidate;
      if (height !== null) {
        counts.set(height, (counts.get(height) ?? 0) + 1);
      }
    }
    return Array.from(counts, ([height, count], index) => ({ height, count, color: this.groupColors[index] }));
  }

  candidateColor(pin: SavedSearch): string {
    return this.candidates.find(group => group.height === pin.summary.candidate)?.color ?? '';
  }

  get compared(): SavedSearch[] {
    const height = this.saved.view.candidate;
    const matching = this.saved.blocks.filter(pin => pin.summary.candidate === height);
    return matching.length ? matching : this.saved.blocks;
  }

  expandedHeight?: number;

  expandCandidate(): void {
    this.expandedHeight = this.saved.view.candidate;
    this.example.emit('btc:' + this.expandedHeight);
    this.scrollTop();
  }

  returnToCandidate(): void {
    this.expandedHeight = undefined;
    this.compare = 'blocks';
    this.viewPins.emit();
    this.scrollTop();
  }

  toggleCandidate(height: number): void {
    this.saved.view.candidate = this.saved.view.candidate === height ? undefined : height;
  }

  get pivot(): SavedSearch | undefined {
    const reference = this.saved.reference;
    return this.compared.includes(reference) ? reference : undefined;
  }

  selectPivot(item: SavedSearch): void {
    this.saved.reference = this.pivot === item ? undefined : item;
  }

  pinLabel(item: SavedSearch): string {
    const value = this.pinValue(item);
    const base = this.pivot;
    if (!base || base === item) {
      return String(value ?? '—');
    }
    const reference = this.pinValue(base);
    if (!Number.isFinite(value) || !Number.isFinite(reference)) { return '—'; }
    const diff = value - reference;
    return (diff > 0 ? '+' : diff < 0 ? '−' : '') + Math.abs(diff);
  }

  pinValue(item: SavedSearch): number | null | undefined {
    return this.pinFees ? item.summary.fees : item.summary.count;
  }

  get pinTotal(): number | null {
    return blockMetricTotal(this.compared.map(item => this.pinValue(item) ?? null));
  }

  get pinPeak(): number {
    return Math.max(1, ...this.compared.map(row => this.pinValue(row) ?? 0));
  }

  showPins(): void {
    this.saved.view.candidate = undefined;
    this.compare = this.response.items.some(item => item.block) && this.saved.blocks.length > 1 ? 'blocks' : '';
    this.viewPins.emit();
    this.scrollTop();
  }

  @Output() viewPins = new EventEmitter<void>();

  rename(record: SavedSearch): void {
    this.editing = record;
    this.cd.detectChanges();
    this.nickname?.nativeElement.focus();
    this.nickname?.nativeElement.select();
  }

  finishName(value?: string): void {
    if (this.editing && value !== undefined) {
      this.editing.note = value.trim().slice(0, 32);
    }
    this.editing = undefined;
  }

  undo?: () => void;
  undoNetwork?: string;
  undoAt = -1;

  clearPins(): void {
    this.undoNetwork = this.state.network;
    this.undo = this.saved.reset();
    this.undoAt = this.saved.revision;
    this.editing = undefined;
    this.listState = null;
    this.listContent = '';
    this.scrollTop();
  }

  listState: 'copied' | 'manual' | null = null;
  listContent = '';

  async copyList(content: string): Promise<void> {
    this.listState = null;
    try {
      await navigator.clipboard.writeText(content);
      this.listState = 'copied';
      setTimeout(() => {
        if (this.listState === 'copied') {
          this.listState = null;
          this.cd.markForCheck();
        }
      }, 1600);
    } catch {
      this.listState = 'manual';
    }
    this.listContent = content;
    this.cd.markForCheck();
  }

  copiedRows?: SearchResponse;
  manualRows?: SearchResponse;

  async copyVisible(): Promise<void> {
    const batch = this.response;
    this.copiedRows = this.manualRows = undefined;
    try {
      await navigator.clipboard.writeText(this.saved.publicRows(batch.items).join('\n'));
      if (this.response === batch) {
        this.copiedRows = batch;
        setTimeout(() => {
          if (this.copiedRows === batch) { this.copiedRows = undefined; this.cd.markForCheck(); }
        }, 1800);
      }
    } catch {
      if (this.response === batch) { this.manualRows = batch; }
    }
    this.cd.markForCheck();
  }

  copied?: SearchItem;
  manual?: SearchItem;
  shared?: SearchItem;
  shareFallback?: SearchItem;

  async share(item: SearchItem): Promise<void> {
    this.shareFallback = this.shared = undefined;
    try {
      await navigator.clipboard.writeText(new URL(item.href, location.origin).href);
      this.shared = item;
      setTimeout(() => {
        if (this.shared === item) {
          this.shared = undefined;
          this.cd.markForCheck();
        }
      }, 1800);
    } catch {
      this.shareFallback = item;
    }
    this.cd.markForCheck();
  }

  absoluteLink(item: SearchItem): string {
    return new URL(item.href, location.origin).href;
  }

  follow(event: MouseEvent, item: SearchItem): void {
    if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && event.button === 0) {
      event.preventDefault();
      this.selected.emit(item);
    }
  }

  selectForCopy(event: Event): void {
    const field = event.target as HTMLInputElement | HTMLTextAreaElement;
    field.select();
    // A WebKit tap can reset selection after click dispatch. Leave touch scrolling
    // and native selection handles alone if focus has moved in the meantime.
    requestAnimationFrame(() => {
      if (document.activeElement === field && field.selectionStart === field.selectionEnd) {
        field.setSelectionRange(0, field.value.length);
      }
    });
  }

  private copyAttempt = 0;

  async copy(item: SearchItem): Promise<void> {
    const attempt = ++this.copyAttempt;
    this.copied = this.manual = undefined;
    try {
      await navigator.clipboard.writeText(item.id);
      if (this.copyAttempt !== attempt || !this.response.items.includes(item)) { return; }
      this.copied = item;
      setTimeout(() => {
        if (this.copyAttempt === attempt && this.copied === item) {
          this.copied = undefined;
          this.cd.markForCheck();
        }
      }, 1500);
    } catch {
      if (this.copyAttempt !== attempt || !this.response.items.includes(item)) { return; }
      this.manual = item;
    }
    this.cd.markForCheck();
  }

  focusFirstPick(): void {
    this.panel.nativeElement.querySelector<HTMLElement>('.recent-open, .quick-heights .use-height, .scopes button, .date-picker button')?.focus();
  }

  moveCategory(event: KeyboardEvent): void {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
        !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) { return; }
    const list = this.filters.nativeElement;
    const buttons = Array.from(list.querySelectorAll('button'));
    const current = buttons.indexOf(event.target as HTMLButtonElement);
    if (current < 0) { return; }
    event.preventDefault();
    const step = (event.key === 'ArrowRight') !== (getComputedStyle(list).direction === 'rtl') ? 1 : -1;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
      : (current + step + buttons.length) % buttons.length;
    buttons[next].focus();
    buttons[next].click();
  }

  scrollTop(): void {
    if (this.panel) { this.panel.nativeElement.scrollTop = 0; }
  }

  pageSize(): number {
    const top = this.filters?.nativeElement.offsetHeight ?? 0;
    const height = this.options.first?.nativeElement.offsetHeight || 44;
    return Math.max(1, Math.floor((this.panel.nativeElement.clientHeight - top) / height));
  }

  scrollTo(index: number): void {
    const option = this.options.get(index)?.nativeElement;
    if (!option) {
      return;
    }
    const panel = this.panel.nativeElement;
    const bounds = panel.getBoundingClientRect();
    const top = bounds.top + (this.filters?.nativeElement.offsetHeight ?? 0) + 6;
    const selected = option.getBoundingClientRect();
    if (selected.top < top) {
      panel.scrollTop += selected.top - top;
    } else if (selected.bottom > bounds.bottom - 6) {
      panel.scrollTop += selected.bottom - bounds.bottom + 6;
    }
  }
}

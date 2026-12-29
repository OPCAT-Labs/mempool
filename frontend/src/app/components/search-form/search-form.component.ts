import { batchLength, reviseRows, SheetEdit, sheetPage, splitRows } from './batch-sheet';
import { hasPrivateData } from './search-tools';
import {
  AfterViewInit, ChangeDetectionStrategy, ChangeDetectorRef, Component, DestroyRef, ElementRef,
  EventEmitter, HostListener, Input, OnInit, Output, ViewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup } from '@angular/forms';
import { Location } from '@angular/common';
import { NavigationSkipped, NavigationStart, Router, UrlTree } from '@angular/router';
import { EMPTY, Observable, Subject, catchError, fromEvent, map, merge, of, switchMap, timeout, timer } from 'rxjs';
import { StateService } from '@app/services/state.service';
import { RelativeUrlPipe } from '@app/shared/pipes/relative-url/relative-url.pipe';
import { SearchVisibilityService } from './search-visibility.service';
import { SavedSearchService } from './saved-search.service';
import { SearchHistoryService } from './search-history.service';
import { ExplorerSearchService, SearchItem, SearchResponse } from './explorer-search.service';
import { SearchResultsComponent } from './search-results/search-results.component';

@Component({
  selector: 'app-search-form',
  templateUrl: './search-form.component.html',
  styleUrls: ['./search-form.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [ExplorerSearchService],
})
export class SearchFormComponent implements OnInit, AfterViewInit {
  @Input() hero = false;
  @Output() searchTriggered = new EventEmitter<void>();
  @ViewChild('searchInput') searchInput: ElementRef<HTMLInputElement>;
  @ViewChild('searchResults') searchResults: SearchResultsComponent;

  readonly maxQuery = batchLength;
  undoSheet?: { value: string; network: string };
  private retainUndo = false;
  readonly query = new FormControl('', { nonNullable: true });
  readonly searchForm = new FormGroup({ searchText: this.query });
  response: SearchResponse = { items: [] };
  private matches: SearchItem[] = [];
  get total(): number { return this.matches.length; }
  categories: { label: string; count: number }[] = [];
  category = '';
  active = -1;
  loading = false;
  open = false;
  choose = false;
  private returnFocus?: HTMLElement;
  private submitWhenReady = false;
  private interrupted = false;
  private readonly requests = new Subject<Observable<SearchResponse>>();

  constructor(
    private router: Router,
    private location: Location,
    private state: StateService,
    private relativeUrl: RelativeUrlPipe,
    private host: ElementRef<HTMLElement>,
    private service: ExplorerSearchService,
    private visibility: SearchVisibilityService,
    private history: SearchHistoryService,
    public saved: SavedSearchService,
    private destroyRef: DestroyRef,
    private cd: ChangeDetectorRef
  ) {}

  ngAfterViewInit(): void {
    if (this.hero && this.state.isBrowser) {
      this.visibility.watch(this.host.nativeElement, this.destroyRef);
    }
  }

  private reveal(): void {
    const input = this.searchInput.nativeElement;
    if (this.hero && this.visibility.aboveViewport()) {
      input.scrollIntoView({ block: 'start', behavior: 'instant' });
    }
    input.focus();
    input.select();
    this.show(true);
    this.cd.markForCheck();
  }

  ngOnInit(): void {
    if (this.state.isBrowser && window.visualViewport) {
      merge(fromEvent(window.visualViewport, 'resize'), fromEvent(window.visualViewport, 'scroll')).pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe(() => this.fitPanel());
    }
    this.router.events.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(event => {
      if (event instanceof NavigationStart || event instanceof NavigationSkipped) {
        this.close();
        this.searchInput?.nativeElement.blur();
        if (this.query.value) {
          this.query.reset();
        }
      }
    });
    this.state.searchFocus$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      if (this.hero && this.searchInput) {
        this.reveal();
      } else {
        this.searchInput?.nativeElement.focus();
      }
    });

    const searches = this.query.valueChanges.pipe(
      map(text => text.trim()),
      map((text): Observable<SearchResponse> => {
        if (!this.retainUndo) { this.undoSheet = undefined; }
        this.interrupted = false;
        // Screen recognizable wallet backup formats before publishing a query to any subscriber.
        const unsafe = hasPrivateData(text);
        const hidden = !unsafe && /[\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/.test(text);
        if (unsafe) {
          this.query.reset('', { emitEvent: false });
          text = '';
        }
        const receipt = /opcat-points-v1/i.test(text);
        if (receipt) {
          this.query.reset('', { emitEvent: false });
          text = '';
        }
        const tooLong = !/[;；]/.test(text) && text.length > (/^(?:https?:\/\/|\/)/i.test(text) ? 2048 : 768);
        if (tooLong) {
          this.query.reset('', { emitEvent: false });
          text = '';
        }
        const report = /opcat-checklist-v1/i.test(text);
        if (report) {
          this.query.reset('', { emitEvent: false });
          text = '';
        }
        if (this.searchResults?.expandedHeight && text !== 'btc:' + this.searchResults.expandedHeight) {
          this.searchResults.expandedHeight = undefined;
        }
        const pinned = text.startsWith('*') && !/[;；]/.test(text);
        const scheme = /^[a-z][a-z\d+.-]*\s*[:：]/i.test(text);
        this.state.searchText$.next(hidden || scheme || pinned || text.startsWith('>>') || /[;；/?\\]/.test(text) || /^(?:https?:\/\/|\/|bitcoin:)/i.test(text) ? '' : text);
        this.active = -1;
        this.submitWhenReady = false;
        this.choose = false;
        this.category = '';
        this.categories = [];
        this.matches = [];
        this.response = { items: [] };
        // Keep the quick picks on screen when Backspace removes the last character.
        this.loading = !!text;
        this.open = this.loading || (this.open && this.state.isBrowser && document.activeElement === this.searchInput?.nativeElement);
        this.searchResults?.scrollTop();
        if (hidden) {
          return of({ items: [], message: $localize`:@@polish16.search.invisible:Remove hidden characters and check the ID.` });
        }
        if (receipt) {
          this.open = true;
          this.fitPanel();
          return of({ items: [], message: $localize`:@@record700.json:Use public IDs to search again. This is a local snapshot.` });
        }
        if (tooLong) {
          this.open = true;
          this.fitPanel();
          return of({ items: [], message: $localize`:@@polish27.search.long:Search text is too long. Use one public ID per row.` });
        }
        if (unsafe) {
          this.open = true;
          this.fitPanel();
          return of({ items: [], message: $localize`:@@wave.search.private:Possible private data removed. Only search public records.` });
        }
        if (report) {
          this.open = true;
          this.fitPanel();
          return of({ items: [], message: $localize`:@@orbit.search.paste:Use Preview JSON to load a checklist file locally.` });
        }
        this.fitPanel();
        if (!text) {
          return of(this.response);
        }
        if (pinned) {
          const term = text.slice(1).trim().toLowerCase();
          const items = this.saved.entries.filter(item =>
            [item.note, item.title, item.id, item.label].some(part => part?.toLowerCase().includes(term))
          ).map(item => ({ ...item, localNote: item.note }));
          return of({ items, choose: items.length > 1, message: items.length ? undefined
            : $localize`:@@wave.search.noPins:No matching pins on this network.` });
        }
        const local = /[;；]/.test(text) || text.startsWith('>>') || /^(?:https?:\/\/|\/).*?[?&](?:byte|slot|origin|fold|data|spend|pair|sources)=/i.test(text);
        return timer(local ? 0 : 240).pipe(switchMap(() => this.service.lookup(text)));
      })
    );
    // Edits, retries and closing the panel also cancel the debounce timer.
    merge(searches, this.requests).pipe(
      switchMap(request => request.pipe(
        timeout(11000),
        catchError(() => of<SearchResponse>({
          items: [], retry: true,
          message: $localize`Search is unavailable. Please try again.`,
        }))
      )),
      takeUntilDestroyed(this.destroyRef)
    ).subscribe(response => {
      const selected = this.response.items[this.active];
      this.loading = !!response.pending;
      this.matches = response.items;
      const counts = new Map<string, number>();
      for (const item of this.matches) {
        item.href = this.location.prepareExternalUrl(this.router.serializeUrl(this.destination(item)));
        counts.set(item.label, (counts.get(item.label) ?? 0) + 1);
      }
      this.categories = Array.from(counts, ([label, count]) => ({ label, count }));
      const filtered = this.category ? this.matches.filter(item => item.label === this.category) : this.matches;
      this.response = response.batch ? { ...response, ...sheetPage(response.batch, filtered, 0) } : { ...response, items: filtered };
      const items = this.response.items;
      if (!this.loading && this.query.value.trim() && !response.items.length && !response.message && !response.help && !response.jobs && !response.batch) {
        this.response.noMatches = true;
        this.response.message = $localize`No results. Check the address, hash, height or token name.`;
      }
      // A late exact match can move an already highlighted address down the list.
      // Keep keyboard selection on the same item, never on its former index.
      this.active = items.indexOf(selected);
      if (this.active >= 0) {
        requestAnimationFrame(() => {
          if (this.open && this.response.items[this.active] === selected) {
            this.searchResults?.scrollTo(this.active);
          }
        });
      } else if (!this.loading && items.length && !response.message && !response.choose) {
        this.active = 0;
      }
      if (!this.loading) {
        if (this.category && !counts.has(this.category)) {
          this.category = '';
          this.response = { ...this.response, items: this.matches };
          this.active = -1;
        }
        this.choose = this.submitWhenReady && !!response.choose;
        if (this.submitWhenReady && this.open && this.active >= 0 && !response.retry) {
          this.select(items[this.active]);
        }
        this.submitWhenReady = false;
      }
      this.cd.markForCheck();
    });
  }

  @HostListener('document:pointerdown', ['$event'])
  outside(event: PointerEvent): void {
    if (this.open && !this.host.nativeElement.contains(event.target as Node)) {
      this.close();
    }
  }

  @HostListener('document:keydown', ['$event'])
  shortcut(event: KeyboardEvent): void {
    const source = event.target as HTMLElement;
    const fromInput = source?.closest?.('input, textarea, select, [contenteditable]');
    const slash = event.key === '/' && !event.metaKey && !event.ctrlKey && !fromInput;
    const quick = event.key.toLowerCase() === 'k' && (event.metaKey || event.ctrlKey)
      && (!fromInput || source === this.searchInput?.nativeElement);
    if (!event.defaultPrevented && !event.altKey && !event.isComposing && (slash || quick)) {
      event.preventDefault();
      if (!this.host.nativeElement.contains(source)) {
        this.returnFocus = source;
      }
      this.reveal();
    }
  }

  specify(choice: { row: number; type: string }): void {
    this.repairRow(choice.row);
    const field = this.searchInput.nativeElement;
    const offset = field.selectionStart;
    this.editBatch(field.value.slice(0, offset) + choice.type + ':' + field.value.slice(offset));
  }

  focusRow(row: number): void {
    if (this.response.batch && !this.response.items.some(item => item.sourceRows?.includes(row))) {
      const source = this.matches.findIndex(item => item.sourceRows?.includes(row));
      if (source < 0) { return; }
      this.category = '';
      this.showBatch(source);
      this.cd.detectChanges();
    }
    const index = this.response.items.findIndex(item => item.sourceRows?.includes(row));
    if (index < 0) { return; }
    this.active = index;
    this.choose = false;
    this.searchInput.nativeElement.focus({ preventScroll: true });
    this.searchResults.scrollTo(index);
  }

  repairRow(index: number): void {
    const input = this.searchInput.nativeElement;
    const part = Array.from(input.value.matchAll(/[^;；]+/g)).filter(match => match[0].trim())[index - 1];
    if (part) {
      const start = part.index + part[0].search(/\S/);
      input.focus();
      input.setSelectionRange(start, start + part[0].trim().length);
    }
  }

  pasteBatch(event: ClipboardEvent): void {
    const text = event.clipboardData?.getData('text/plain');
    if (!text) {
      return;
    }
    event.preventDefault();
    const input = this.searchInput.nativeElement;
    const rows = splitRows(text);
    if (!rows.length) { return; }
    const value = input.value.slice(0, input.selectionStart ?? 0) + rows.join('; ')
      + input.value.slice(input.selectionEnd ?? input.value.length);
    if (value.length > input.maxLength || (value.length > 2048 && !/[;；]/.test(value))) {
      // Rejected paste must not erase a query the user was editing or perform a queued navigation.
      this.close();
      this.requests.next(EMPTY);
      this.interrupted = false;
      this.category = '';
      this.categories = [];
      this.matches = [];
      this.active = -1;
      this.choose = false;
      this.open = true;
      this.fitPanel();
      this.response = { items: [], message: $localize`:@@polish27.search.shorten:Paste fewer characters. Your search is unchanged.` };
      return;
    }
    const cursor = (input.selectionStart ?? 0) + rows.join('; ').length;
    this.example(value);
    input.setSelectionRange(cursor, cursor);
  }

  keydown(event: KeyboardEvent): void {
    if (event.isComposing) {
      return;
    }
    if (event.key === 'Escape' && this.searchResults?.timeOpen) {
      event.preventDefault();
      this.searchResults.closeTime();
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      this.dismiss();
      return;
    }
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      const item = this.response.items[this.active];
      if (this.open && item?.href) {
        window.open(item.href, '_blank', 'noopener,noreferrer');
      }
      return;
    }
    // Do not consume native text selection or mobile platform navigation shortcuts.
    if (event.altKey || event.shiftKey || event.metaKey || event.ctrlKey) { return; }
    if (event.key === 'ArrowDown' && !this.query.value.trim() && !this.response.message) {
      event.preventDefault();
      this.show(true);
      this.cd.detectChanges();
      this.searchResults.focusFirstPick();
      return;
    }
    const count = this.response.items.length;
    if (event.key === 'ArrowUp' && !this.query.value.trim() && !this.response.message) {
      event.preventDefault();
      this.show(true);
      this.cd.detectChanges();
      this.searchResults.focusLastPick();
      return;
    }
    if (count && this.open && (event.key === 'PageUp' || event.key === 'PageDown')) {
      event.preventDefault();
      this.submitWhenReady = false;
      const delta = event.key === 'PageDown' ? 1 : -1;
      this.active = this.active < 0 ? (delta > 0 ? 0 : count - 1)
        : Math.max(0, Math.min(count - 1, this.active + delta * this.searchResults.pageSize()));
      this.choose = false;
      this.searchResults.scrollTo(this.active);
      return;
    }
    if (count && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      this.submitWhenReady = false;
      this.choose = false;
      const next = event.key === 'ArrowDown';
      this.active = !this.open || this.active === -1
        ? (next ? 0 : count - 1)
        : (this.active + (next ? 1 : -1) + count) % count;
      this.open = true;
      this.searchResults?.scrollTo(this.active);
    }
  }

  changeBatch(edit: SheetEdit): void {
    const sheet = this.response.batch;
    if (!sheet) { return; }
    const next = reviseRows(sheet, edit);
    if (!next || next === this.query.value) { return; }
    this.editBatch(next);
  }

  private editBatch(value: string): void {
    if (value.length > this.maxQuery) { return; }
    this.undoSheet = { value: this.query.value, network: this.state.network };
    this.retainUndo = true;
    try { this.example(value); } finally { this.retainUndo = false; }
  }

  undoBatch(): void {
    if (!this.undoSheet || this.undoSheet.network !== this.state.network) { return; }
    this.example(this.undoSheet.value);
  }

  showBatch(offset: number): void {
    if (!this.response.batch) { return; }
    const filtered = this.category ? this.matches.filter(item => item.label === this.category) : this.matches;
    this.response = { ...this.response, ...sheetPage(this.response.batch, filtered, offset) };
    this.submitWhenReady = false;
    this.active = -1;
    this.choose = false;
    this.searchResults.scrollTop();
  }

  filterResults(label: string): void {
    this.submitWhenReady = false;
    this.category = label;
    if (this.response.batch) { this.showBatch(0); return; }
    const items = label ? this.matches.filter(item => item.label === label) : this.matches;
    this.response = { ...this.response, items };
    this.active = this.loading || this.response.message || items.length !== 1 ? -1 : 0;
    this.choose = false;
    this.searchResults.scrollTop();
  }

  example(text: string): void {
    this.query.setValue(text);
    this.searchInput.nativeElement.focus();
  }

  show(includeExamples = false): void {
    if (!this.query.value && this.response.message) {
      this.response = { items: [] };
    }
    this.open = includeExamples || !!this.query.value.trim();
    if (this.open && this.interrupted) { this.query.setValue(this.query.value); }
    this.fitPanel();
  }

  private fitPanel(): void {
    if (!this.state.isBrowser || !this.open || !this.searchInput) {
      return;
    }
    const input = this.searchInput.nativeElement;
    const room = (): number => {
      const viewport = window.visualViewport;
      const bottom = (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight);
      return Math.floor(bottom - input.getBoundingClientRect().bottom - 20);
    };
    if (this.hero && room() < 200 && document.activeElement === input) {
      input.scrollIntoView({ block: 'start', behavior: 'instant' });
    }
    this.host.nativeElement.style.setProperty('--search-height', Math.max(100, room()) + 'px');
  }

  onFocusOut(event: FocusEvent): void {
    if (event.relatedTarget && !this.host.nativeElement.contains(event.relatedTarget as Node)) {
      this.close();
    }
  }

  dismiss(): void {
    const origin = this.returnFocus;
    this.close();
    this.searchInput.nativeElement.blur();
    if (origin?.isConnected) {
      origin.focus();
    }
  }

  close(): void {
    this.undoSheet = undefined;
    if (this.searchResults) { this.searchResults.timeOpen = false; }
    this.returnFocus = undefined;
    this.open = false;
    this.submitWhenReady = false;
    if (this.loading) {
      this.requests.next(EMPTY);
      this.interrupted = true;
      this.loading = false;
      this.active = -1;
      this.response = { items: [] };
    }
  }

  openPins(): void {
    this.clear();
    const table = this.searchResults.compare;
    if (table !== 'review' && !(table === 'tokens' && this.saved.tokens.length > 1)) {
      this.searchResults.compare = this.saved.blocks.length > 1 ? 'blocks' : this.saved.tokens.length > 1 ? 'tokens' : '';
    }
    this.searchResults.scrollTop();
  }

  clear(): void {
    this.query.reset();
    this.searchInput.nativeElement.focus();
    this.show(true);
  }

  submit(): void {
    if (!this.query.value.trim()) {
      this.searchInput.nativeElement.focus();
      if (!this.response.message) { this.show(true); }
      return;
    }
    this.open = true;
    if (this.interrupted) { this.query.setValue(this.query.value); }
    if (this.active >= 0) {
      this.select(this.response.items[this.active]);
    } else if (this.loading) {
      this.submitWhenReady = true;
    } else if (this.response.choose) {
      this.choose = true;
    } else if (this.response.retry) {
      this.retry();
    }
  }

  @HostListener('window:online')
  reconnect(): void {
    if (this.open && !this.loading && this.response.retry && !document.hidden) {
      this.retry(false);
    }
  }

  retry(focus = true): void {
    this.submitWhenReady = false;
    if (this.response.retrySuggestions) {
      this.requests.next(this.response.retrySuggestions());
    } else {
      this.query.setValue(this.query.value);
    }
    if (focus) { this.searchInput.nativeElement.focus(); }
  }

  private destination(item: SearchItem): UrlTree {
    const route = this.relativeUrl.transform(item.route);
    if (item.fragment?.startsWith('position?')) {
      const queryParams: Record<string, string> = {};
      new URLSearchParams(item.fragment.slice(9)).forEach((value, key) => queryParams[key] = value);
      const segments = item.route === '/' || item.route === '/collections' ? [route] : [route, item.id];
      return this.router.createUrlTree(segments, { queryParams, fragment: queryParams.byte ? 'bytes' : item.route === '/tx' && queryParams.join ? 'join' : undefined });
    }
    if (!item.id) {
      return this.router.createUrlTree([route]);
    }
    if (item.route === '/tx' && item.fragment?.startsWith('trace=')) {
      return this.router.createUrlTree([route, item.id], {
        queryParams: { showFlow: true, trace: item.fragment.slice(6) }, fragment: 'flow',
      });
    }
    if (item.route === '/' && item.fragment?.startsWith('fees=')) {
      return this.router.createUrlTree([route], { queryParams: { at: item.id, view: 'fees', band: item.fragment.slice(5) || null } });
    }
    if (item.route === '/address' && item.fragment?.startsWith('audit=')) {
      return this.router.createUrlTree([route, item.id], { queryParams: { audit: item.fragment.slice(6) } });
    }
    if (item.route === '/collections' && item.fragment?.startsWith('nft=')) {
      return this.router.createUrlTree([route], { queryParams: { id: item.id, nft: item.fragment.slice(4) } });
    }
    return item.route === '/collections'
      ? this.router.createUrlTree([route], { queryParams: { id: item.id } })
      : this.router.createUrlTree([route, item.id], { fragment: item.fragment });
  }

  select(item: SearchItem): void {
    this.close();
    this.query.reset();
    this.searchInput.nativeElement.blur();
    this.searchTriggered.emit();
    const extras = item.block ? { state: { data: { block: item.block } } } : {};
    this.router.navigateByUrl(this.destination(item), extras).then(success => {
      if (success && item.id) {
        this.history.remember(item);
      }
    });
  }
}

import { durationLabels } from './graph-series';
import { ChangeDetectionStrategy, ChangeDetectorRef, Component, DestroyRef, Input, LOCALE_ID, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { Observable, Subject, of, filter, fromEvent, merge, map } from 'rxjs';
import { MiningService } from '@app/services/mining.service';
import { StorageService } from '@app/services/storage.service';
import { MiningPeriod, miningReads, periodsFrom } from '@app/shared/mining-period';

/** One instance per graph. Embedded dashboard widgets have a fixed period. */
export class MiningChart {
  private readonly route = inject(ActivatedRoute);
  private readonly storage = inject(StorageService);
  private readonly mining = inject(MiningService);
  private readonly cd = inject(ChangeDetectorRef);
  private readonly destroyRef = inject(DestroyRef);
  readonly retry = new Subject<void>();
  readonly periods: string[];
  period = '';
  loading = true;
  failed = false;

  constructor(private first: MiningPeriod) {
    this.periods = periodsFrom(first);
  }

  bind<T>(read: (period: string) => Observable<T>, render: (result: T) => void,
    options: { fixed?: MiningPeriod; tip?: Observable<number> } = {}): void {
    // Capture the initial preference once. Back to a fragment-free URL must
    // restore this interval, even after the user selected another range.
    const initial = options.fixed ?? this.mining.getDefaultTimespan(this.first);
    const online = typeof window === 'undefined' ? of<void>() :
      fromEvent(window, 'online').pipe(filter(() => this.failed));
    miningReads({
      fragment: options.fixed ? of(options.fixed) : this.route.fragment,
      initial, ranges: this.periods, retry: merge(this.retry, online).pipe(map(() => undefined)), tip: options.tip,
    }, read).pipe(takeUntilDestroyed(this.destroyRef)).subscribe(event => {
      if (this.period && this.period !== event.period && !options.fixed) {
        this.storage.setValue('miningWindowPreference', event.period);
      }
      // An ordinary new-block refresh can keep the current interval visible.
      // Changing intervals or retrying a failure must hide the previous data.
      if (event.state === 'loading' && event.period === this.period && !this.failed) { return; }
      this.period = event.period;
      this.loading = event.state === 'loading';
      this.failed = event.state === 'error';
      if (event.state === 'ready') {
        try {
          render(event.result);
        } catch {
          // A malformed success response must not disable range changes.
          this.failed = true;
        }
      }
      this.cd.markForCheck();
    });
  }
}

@Component({
  selector: 'app-mining-periods',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="btn-group btn-group-toggle" role="radiogroup" aria-label="Time range" i18n-aria-label="@@charts.range">
      @for (period of periods; track period) {
        <label class="btn btn-primary btn-sm" [class.active]="selected === period">
          <input type="radio" name="mining-period" [value]="period" [checked]="selected === period"
            [attr.aria-label]="duration[period]" [attr.fragment]="period" [attr.data-cy]="period" (change)="select(period)">
          @if (period === 'all') { <span i18n>All</span> } @else { {{ period | uppercase }} }
        </label>
      }
    </div>
  `
})
export class MiningPeriodsComponent {
  @Input({ required: true }) periods: readonly string[];
  @Input({ required: true }) selected: string;
  readonly duration = durationLabels(inject(LOCALE_ID), periodsFrom('24h'));
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  select(fragment: string): void {
    this.router.navigate([], { relativeTo: this.route, queryParamsHandling: 'preserve', fragment });
  }
}

@Component({
  selector: 'app-mining-error',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="load-error" role="status">
      <span i18n="@@charts.unavailable">Chart data unavailable</span>
      <button type="button" (click)="chart.retry.next()" i18n>Retry</button>
    </div>
  `,
  styles: [`
    .load-error { display:flex; align-items:center; justify-content:center; gap:12px; flex-wrap:wrap;
      color:var(--chart-muted, #a8bad7); padding:32px 12px; }
    button { font:inherit; background:var(--chart-active, #203e68); color:#eff7ff; min-height:40px;
      padding:6px 14px; border:1px solid #4874a8; border-radius:7px; }
  `]
})
export class MiningErrorComponent {
  @Input({ required: true }) chart: MiningChart;
}

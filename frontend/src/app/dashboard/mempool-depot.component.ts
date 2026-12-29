import { ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, inject, Input, NgZone, OnChanges, OnDestroy, SimpleChanges, ViewChild } from '@angular/core';
import { assemblyDuration, MaterialChange, MaterialTransit, settledAmount, towerProfile } from './mempool-material';
import type { MeteorDeliveryComponent } from './meteor-delivery.component';

@Component({
  selector: 'app-mempool-depot',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.hoisting]': 'animating' },
  templateUrl: './mempool-depot.component.html',
  styleUrls: ['./mempool-depot.component.scss'],
})
export class MempoolDepotComponent implements OnChanges, OnDestroy {
  @Input() delivery: MeteorDeliveryComponent | null = null;
  @ViewChild('port', { static: true }) private port: ElementRef<SVGCircleElement>;
  @Input() online = false;
  @Input() dispatch = false;
  @Input() count: number | null = null;
  @Input() bytes: number | null = null;
  @Input() intake: MaterialChange | null = null;

  readonly bays = Array.from({ length: 24 }, (_, i) => ({
    x: 2 + i % 4 * 5, y: -6 - Math.floor(i / 4) * 8, position: Math.floor(i / 4) * 8 + i % 4,
  }));
  occupied = false;
  windows = 0;
  rise = 0;
  clearance = 0;
  shoulder = 0;
  elbow = 0;
  cargo: string[] = [];
  duration = 0;
  get load(): number { return this.cargo.length; }
  private readonly cd = inject(ChangeDetectorRef);
  private readonly transit = new MaterialTransit();
  private readonly zone = inject(NgZone);
  private installedCount = 0;
  private installedBytes = 0;
  get inTransit(): number { return this.transit.flying; }
  get animating(): boolean { return this.online && (this.dispatch || this.load > 0 || this.transit.pending > 0); }
  private timer?: ReturnType<typeof setTimeout>;

  private readonly motion = typeof window === 'undefined' ? null : window.matchMedia('(prefers-reduced-motion: reduce)');
  private readonly suspend = (): void => {
    if (document.hidden || this.motion.matches) {
      this.stop();
      this.position();
      this.cd.markForCheck();
    }
  };

  constructor() {
    if (this.motion) {
      this.motion.addEventListener('change', this.suspend);
      document.addEventListener('visibilitychange', this.suspend);
    }
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (!this.online || !this.motion || document.hidden || this.motion.matches) {
      this.stop();
      this.position();
      return;
    }
    const ready = Number.isSafeInteger(this.count) && this.count > 0;
    if (changes.delivery?.previousValue) { changes.delivery.previousValue.cancel(); }
    if ((changes.intake && !this.intake) || (changes.count?.previousValue > 0 && !ready) ||
        (changes.delivery && !changes.delivery.firstChange)) {
      this.stop();
    }
    if (changes.dispatch && this.dispatch) {
      // Mined IDs can arrive separately from the block. Only cancel the
      // affected flights, and let other arrivals wait while the crane resets.
      clearTimeout(this.timer);
      this.cargo = [];
      this.schedule(1650);
    }
    if ((changes.intake && this.intake) || (ready && changes.count)) {
      const change = changes.intake && this.intake ? this.intake : { added: [], removed: [] };
      if (change.removed.length) {
        this.delivery?.remove(change.removed);
        if (this.cargo.length) {
          const removed = new Set(change.removed);
          this.cargo = this.cargo.filter(id => !removed.has(id));
        }
      }
      const before = changes.bytes ? changes.bytes.previousValue : this.bytes;
      const fresh = this.transit.update(change, (this.bytes || 0) - (before || 0), ready);
      if (fresh.length) {
        if (this.delivery) {
          this.delivery.fly(this.port.nativeElement, fresh, this.impact);
        } else {
          // The fullscreen view and block detail have no sky.
          this.transit.land(fresh);
          if (!this.timer) { this.assemble(); }
        }
      }
    }
    this.position();
  }

  // The flight loop runs outside Angular. While the displayed load is
  // unchanged, only this SVG needs its number of incoming IDs refreshed.
  private readonly impact = (ids: Set<string>): void => {
    if (!ids.size || document.hidden || this.motion.matches) {
      this.stop();
      this.position();
    } else {
      this.transit.land(ids);
      if (this.load) {
        this.cd.detectChanges();
        return;
      }
    }
    this.zone.run(() => {
      if (!this.timer && this.transit.staged) { this.assemble(); }
      this.cd.markForCheck();
    });
  };

  ngOnDestroy(): void {
    if (this.motion) {
      this.motion.removeEventListener('change', this.suspend);
      document.removeEventListener('visibilitychange', this.suspend);
    }
    this.stop();
  }

  private stop(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.delivery?.cancel();
    this.transit.clear();
    this.cargo = [];
  }

  private assemble(): void {
    const batch = this.transit.load();
    this.cargo = [...batch.keys()];
    this.position();
    let volume = 0;
    for (const bytes of batch.values()) { volume += bytes; }
    this.duration = assemblyDuration(this.load, volume);
    if (this.load) {
      this.schedule(this.duration);
    }
  }

  // At most one current and one pending batch, even under a continuous feed.
  // No timer is left running when the last real load finishes.
  private schedule(ms: number): void {
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (this.load) {
        this.cargo = [];
        if (this.transit.staged) {
          this.schedule(this.delivery?.handoffDelay() ?? 50);
        }
      } else if (this.transit.staged) {
        this.assemble();
      }
      this.cd.markForCheck();
    }, ms);
  }

  private position(): void {
    this.installedCount = settledAmount(this.count, this.transit.pending, this.installedCount);
    this.installedBytes = this.installedCount ? settledAmount(this.bytes, this.transit.heldBytes, this.installedBytes) : 0;
    const profile = towerProfile(this.installedCount, this.installedBytes);
    this.occupied = profile.windows > 0;
    this.windows = profile.windows;
    this.rise = profile.rise;
    this.clearance = Math.min(16, 51 - this.rise);

    // Two rigid links pivot at (112, 95). Keep the tool on the right edge of
    // the changing roof (91, 105 - rise), and park it above the empty jig.
    const dx = -21;
    const dy = 10 - (this.rise || 25);
    const distance = Math.hypot(dx, dy);
    const upper = 24;
    const lower = 30;
    this.shoulder = Math.atan2(dy, dx) + Math.acos((upper ** 2 + distance ** 2 - lower ** 2) / (2 * upper * distance));
    this.elbow = -Math.acos((distance ** 2 - upper ** 2 - lower ** 2) / (2 * upper * lower));
  }
}

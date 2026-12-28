import { ChangeDetectionStrategy, Component, ElementRef, inject, Input, NgZone, OnDestroy, ViewChild } from '@angular/core';
import type { SkyCatComponent } from './sky-cat.component';
import { FlightLayout, flightProgress, launchSpacing, Meteor, MeteorSegment, meteorSegment, meteorShower, meteorVisibility } from './meteor-route';

interface Streak {
  star: Meteor;
  node: SVGGElement;
  head: SVGGElement;
  trail: SVGGElement;
  lengths: number[];
  opacity?: number;
  scale?: number;
  route?: MeteorSegment;
  width?: number;
  hit?: number;
}

const trailLengths = [116, 75, 32];

interface Shower {
  // Only queued and visible stars count, including the brief impact fade.
  ids: Set<string>;
  stars: Meteor[];
  start?: number;
  spacing?: number;
  tail?: number;
  next: number;
  visible: Map<string, Streak>;
}

@Component({
  selector: 'app-meteor-delivery',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-hidden': 'true' },
  styles: [`
    :host { position: absolute; inset: 0 0 auto; height: 0; pointer-events: none; z-index: 6; }
    svg { display: block; width: 100%; overflow: hidden; }
    @media (prefers-reduced-motion: reduce) { svg { display: none; } }
  `],
  template: `
    <svg #sky height="0" fill="none" focusable="false">
      <defs>
        <radialGradient id="meteor-glow">
          <stop stop-color="#efffff" stop-opacity=".9"/>
          <stop offset=".33" stop-color="#59edf9" stop-opacity=".5"/>
          <stop offset="1" stop-color="#55cfff" stop-opacity="0"/>
        </radialGradient>
        <g #sprite>
          <g>
            <path stroke="currentColor" opacity=".32" stroke-width="4"/>
            <path stroke="currentColor" stroke-width="2"/>
            <path stroke="#ffffff" stroke-width="1"/>
          </g>
          <g>
            <circle r="16" fill="url(#meteor-glow)"/>
            <path d="M-8 -1H-3V-3H-1V-8H1V-3H3V-1H8V1H3V3H1V8H-1V3H-3V1H-8Z" fill="currentColor"/>
            <circle r="2.7" fill="#fffef0"/>
          </g>
        </g>
      </defs>
      <g #layer></g>
    </svg>
  `,
})
export class MeteorDeliveryComponent implements OnDestroy {
  @Input() cat: SkyCatComponent;
  @Input() lookup: HTMLElement;
  @Input() dashboard: HTMLElement;
  @ViewChild('sky') sky: ElementRef<SVGSVGElement>;
  @ViewChild('sprite') sprite: ElementRef<SVGGElement>;
  @ViewChild('layer') layer: ElementRef<SVGGElement>;
  private readonly zone = inject(NgZone);
  private readonly showers = new Set<Shower>();
  private readonly motion = typeof window === 'undefined' ? null : matchMedia('(prefers-reduced-motion: reduce)');
  private frame = 0;
  private queued?: Shower;
  private nextLaunch = 0;
  private cursor = 0;
  private port: SVGCircleElement;
  private landed: (ids: Set<string>) => void;
  private layout?: FlightLayout;

  fly(port: SVGCircleElement, ids: string[], landed: (ids: Set<string>) => void): void {
    // A second push can start before the first shower lands. Existing IDs
    // keep their nodes, paths and clocks even if other transactions leave.
    if (!ids.length) { return; }
    // Frames arriving before the next repaint must share a launch clock.
    // Keep each ID separate and allow cancellation before its first frame.
    if (!this.queued) {
      this.queued = { ids: new Set(), stars: [], next: 0, visible: new Map() };
      this.showers.add(this.queued);
    }
    for (const id of ids) { this.queued.ids.add(id); }
    if (this.landed) { return; }
    this.port = port;
    this.landed = landed;
    this.layout = undefined;
    this.zone.runOutsideAngular(() => {
      document.addEventListener('visibilitychange', this.suspend);
      this.frame = requestAnimationFrame(this.draw);
    });
  }

  remove(ids: string[]): void {
    this.nextLaunch = 0;
    for (const shower of this.showers) {
      for (const id of ids) {
        if (!shower.ids.delete(id)) { continue; }
        shower.visible.get(id)?.node.remove();
        shower.visible.delete(id);
      }
      if (!shower.ids.size) {
        this.showers.delete(shower);
        if (this.queued === shower) { this.queued = undefined; }
      } else if (shower.start !== undefined) {
        // A new block can clear the scheduled tail while older stars are
        // still flying. Reclaim those slots without moving any survivor.
        while (shower.tail >= 0 && !shower.ids.has(shower.stars[shower.tail].id)) {
          shower.tail--;
        }
        this.nextLaunch = Math.max(this.nextLaunch, shower.start + (shower.tail + 1) * shower.spacing);
      }
    }
    if (!this.showers.size) { this.cancel(); }
  }

  // Allow a short handoff if the tail is about to arrive. A star landing
  // just after the crane starts would otherwise wait a full extra cycle.
  handoffDelay(now = performance.now()): number {
    const reset = 50;
    let last = now;
    for (const wave of this.showers) {
      if (wave.start === undefined || wave.tail < 0) { continue; }
      const tail = wave.stars[wave.tail];
      last = Math.max(last, wave.start + tail.delay + tail.duration);
    }
    const remaining = last - now;
    // Never hold a long or continuous stream for the end of the shower.
    return remaining > 0 && remaining <= 220 ? Math.max(reset, Math.ceil(remaining) + 50) : reset;
  }

  cancel(delivered = false): void {
    if (!this.landed) { return; }
    cancelAnimationFrame(this.frame);
    document.removeEventListener('visibilitychange', this.suspend);
    this.cat.endWatch(delivered);
    this.landed = null;
    this.showers.clear();
    this.queued = undefined;
    this.cursor = this.nextLaunch = 0;
    this.layer.nativeElement.replaceChildren();
    this.sky.nativeElement.setAttribute('height', '0');
  }

  ngOnDestroy(): void {
    this.cancel();
  }

  private readonly suspend = (): void => {
    if (!this.landed) { return; }
    this.zone.run(() => {
      const done = this.landed;
      this.cancel();
      done(new Set());
    });
  };

  // The rail can scroll independently and the crane moves on hover.
  private measure(): FlightLayout {
    const svg = this.sky.nativeElement.getBoundingClientRect();
    const origin = this.cat.eyes();
    const port = this.port.getBoundingClientRect();
    const dashboard = this.dashboard.getBoundingClientRect();
    const search = this.lookup.querySelector('app-search-form').getBoundingClientRect();
    const controls = this.lookup.getBoundingClientRect();
    const compact = search.width > dashboard.width * .8;
    const title = compact ? this.lookup.querySelector('.brand').getBoundingClientRect() : controls;
    return {
      eyeX: origin.x - svg.left, eyeY: origin.y - svg.top,
      titleTop: controls.top - svg.top, titleRight: title.right - svg.left,
      searchRight: search.right - svg.left, searchTop: search.top - svg.top,
      searchBottom: controls.bottom - svg.top,
      dashboardTop: dashboard.top - svg.top,
      portX: port.left + port.width / 2 - svg.left, portY: port.top + port.height / 2 - svg.top,
      compact,
    };
  }

  // Only live stars need DOM nodes. Delayed stars and those already received
  // cost no frame work, no matter how long the incoming list is.
  private spawn(star: Meteor): Streak {
    const node = this.sprite.nativeElement.cloneNode(true) as SVGGElement;
    const head = node.lastElementChild as SVGGElement;
    head.lastElementChild.classList.add('meteor-head');
    head.lastElementChild.setAttribute('data-txid', star.id);
    node.style.color = star.tint;
    this.layer.nativeElement.appendChild(node);
    return { star, node, head, trail: node.firstElementChild as SVGGElement, lengths: [] };
  }

  private readonly draw = (now: number): void => {
    if (!this.landed) { return; }
    if (document.hidden || !this.port.isConnected || this.motion?.matches) {
      this.suspend();
      return;
    }
    const layout = this.measure();
    const previous = this.layout;
    const changed = !previous || (Object.keys(layout) as (keyof FlightLayout)[]).some(key => layout[key] !== previous[key]);
    if (changed) {
      this.layout = layout;
      this.sky.nativeElement.setAttribute('height', String(layout.portY + 26));
    }
    // A long shower can last several seconds. Hand each ID to the crane on
    // its own impact frame, even if later stars have not launched yet.
    const impacts = new Set<string>();
    let following = false;
    let volume = 0;
    for (const wave of this.showers) { volume += wave.ids.size; }
    if (this.queued) {
      const wave = this.queued;
      const spacing = launchSpacing(volume);
      // Advance from the previous launch, not its landing. A second feed
      // does not restart the older IDs or release its stars all at once.
      wave.start = Math.max(now, this.nextLaunch);
      const width = layout.eyeX - (layout.compact ? 24 : 54) - layout.portX;
      wave.stars = meteorShower([...wave.ids], this.cursor, spacing, width);
      wave.spacing = spacing;
      wave.tail = wave.stars.length - 1;
      this.cursor += wave.stars.length;
      this.nextLaunch = wave.start + spacing * wave.stars.length;
      this.queued = undefined;
    }
    for (const shower of this.showers) {
      const elapsed = now - shower.start;
      while (shower.next < shower.stars.length && shower.stars[shower.next].delay <= elapsed) {
        const star = shower.stars[shower.next++];
        if (shower.ids.has(star.id)) { shower.visible.set(star.id, this.spawn(star)); }
      }
      for (const streak of shower.visible.values()) {
        const { star, node, head, trail } = streak;
        if (changed || !streak.route) {
          streak.route = meteorSegment(layout, star);
          streak.width = undefined;
        }
        const age = elapsed - star.delay;
        if (age >= star.duration && streak.hit === undefined) {
          streak.hit = now;
          impacts.add(star.id);
        }
        const remaining = 1 - (now - (streak.hit ?? now)) / 105;
        if (remaining <= 0) {
          node.remove();
          shower.visible.delete(star.id);
          shower.ids.delete(star.id);
          continue;
        }
        const route = streak.route;
        const progress = flightProgress(age, star.duration, star.pace);
        const distance = route.length * progress;
        const x = route.startX + route.dx * progress;
        const y = route.startY + route.dy * progress;
        const visibility = meteorVisibility(layout, x, y);
        const taper = .55 + .45 * visibility;
        // Collapse the impact into the hook rather than stacking large
        // overlapping halos on it for the entire fade.
        const size = star.size * (layout.compact ? .82 : 1) * (.38 + .62 * remaining);
        // Translate the whole sprite. Rotate just the three local tail strokes
        // so that the pixel cross stays upright at every flight angle.
        node.setAttribute('transform', `translate(${x} ${y})`);
        const opacity = visibility * Math.min(1, age / 70, remaining);
        if (streak.opacity !== opacity) {
          node.setAttribute('opacity', String(opacity));
          streak.opacity = opacity;
        }
        if (streak.scale !== size) {
          head.setAttribute('transform', `scale(${size})`);
          streak.scale = size;
        }
        const width = size * taper;
        if (streak.width !== width) {
          trail.setAttribute('transform', `rotate(${route.angle}) scale(${width})`);
          streak.width = width;
        }
        // Clip the local strokes only during launch and landing. In between,
        // changing the taper scales their width and length together.
        const available = Math.min(distance, Math.max(0, layout.portY - y) + 36) / width;
        for (let i = 0; i < trailLengths.length; i++) {
          const length = Math.min(available, trailLengths[i] * remaining);
          if (streak.lengths[i] === length) { continue; }
          trail.children[i].setAttribute('d', `M0 0h${-length}`);
          streak.lengths[i] = length;
        }
        if (!following && streak.hit === undefined) {
          this.cat.followStar(x - layout.eyeX, y - layout.eyeY, volume >= 6);
          following = true;
        }
      }
      // A cancelled tail can extend far past the last real landing. Do not
      // keep measuring an empty sky until those launch times pass.
      if (!shower.ids.size) {
        this.showers.delete(shower);
      }
    }
    if (impacts.size) { this.landed(impacts); }
    if (this.showers.size) {
      this.frame = requestAnimationFrame(this.draw);
    } else {
      this.zone.run(() => this.cancel(true));
    }
  };
}

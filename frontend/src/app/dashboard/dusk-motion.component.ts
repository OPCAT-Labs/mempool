import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, inject, NgZone, OnDestroy } from '@angular/core';

@Component({
  selector: 'app-dusk-motion',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-hidden': 'true' },
  // Match dusk.png's native grid. The scene is cropped differently on each
  // screen, but every light stays on the same façade and off the controls.
  template: `
    <svg viewBox="0 0 1200 180" preserveAspectRatio="none" focusable="false" fill="none">
      <defs>
        <radialGradient id="dusk-corona">
          <stop offset=".32" stop-color="#fff1a1" stop-opacity=".06"/>
          <stop offset=".51" stop-color="#ffdf82" stop-opacity=".22"/>
          <stop offset=".56" stop-color="#ffda7e" stop-opacity=".34"/>
          <stop offset=".72" stop-color="#ffad54" stop-opacity=".13"/>
          <stop offset="1" stop-color="#ffa756" stop-opacity="0"/>
        </radialGradient>
      </defs>
      <circle class="sun" cx="726" cy="74" r="65" fill="url(#dusk-corona)"/>
      <g shape-rendering="crispEdges">
        <g class="cloud">
          <path fill="#373975" d="M608 61h9v-1h6v-2h4v-2h5v-2h6v2h3v2h6v2h7v1h8v1h-54z"/>
          <path fill="#ad75ae" d="M621 61h9v-1h4v-1h6v1h-5v1h-4v1h-10zM650 63h18v1h-18z"/>
        </g>
        <g class="cloud high">
          <path fill="#303577" d="M747 50h8v-1h6v-2h4v-1h4v-2h7v2h5v2h7v1h8v2h-49z"/>
          <path fill="#88589d" d="M752 51h18v-1h5v1h-4v1h-19zM783 53h18v1h-18z"/>
        </g>

        <path class="strip" stroke="#c4edff" d="M627.5 88v17"/>
        <path class="strip east" stroke="#92dbff" d="M787.5 93v15"/>
        <path class="strip far" stroke="#efc9ff" d="M897.5 49v11m0 5v10"/>

        <g class="ripple">
          <path stroke="#fff5b0" d="M719 126h9m1 7h5m-17 5h8m0 9h7m-11 8h5"/>
          <path stroke="#ffa47e" d="M706 130h6m24 10h5m-33 9h5m14 14h6"/>
        </g>
        <g class="ripple swell">
          <path stroke="#ffe294" d="M724 129h7m-13 6h6m-2 7h12m-9 9h8m-15 9h6"/>
          <path stroke="#ff9d9b" d="M739 132h8m-38 8h5m23 12h5m-27 2h5"/>
        </g>
      </g>
    </svg>
  `,
  styles: [`
    :host, svg { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
    :host { display: none; }
    @media (prefers-reduced-motion: no-preference) {
      :host(.visible) { display: block; }
    }
    .sun { animation: radiance 8.5s ease-in-out infinite alternate; }
    .cloud { animation: drift 29s linear -9s infinite; }
    .cloud.high { animation-duration: 39s; animation-delay: -7s; }
    .strip { animation: light 13s ease-in-out -2s infinite; }
    .strip.east { animation-delay: -6s; }
    .strip.far { animation-delay: -10s; }
    .ripple { animation: reflect 3.7s ease-in-out -1.2s infinite; }
    .swell { animation: reflect 4.8s ease-in-out -3s infinite reverse; }
    @keyframes radiance {
      from { opacity: .06; }
      to { opacity: .87; }
    }
    @keyframes drift {
      0% { opacity: 0; transform: translateX(-24px); }
      18%, 78% { opacity: .63; }
      100% { opacity: 0; transform: translateX(32px); }
    }
    @keyframes light {
      0%, 27%, 100% { opacity: 0; }
      8% { opacity: .58; }
      11% { opacity: .24; }
      15% { opacity: .48; }
    }
    @keyframes reflect {
      0%, 100% { opacity: .04; transform: translateX(-2px); }
      32% { opacity: .64; }
      55% { opacity: .28; transform: translateX(3px); }
      74% { opacity: .48; }
    }
  `],
})
export class DuskMotionComponent implements AfterViewInit, OnDestroy {
  private readonly host = inject(ElementRef<HTMLElement>).nativeElement;
  private readonly zone = inject(NgZone);
  private observer?: IntersectionObserver;
  private inView = false;
  private frame = 0;

  ngAfterViewInit(): void {
    if (typeof window === 'undefined') { return; }
    this.zone.runOutsideAngular(() => {
      if (typeof IntersectionObserver === 'function') {
        this.observer = new IntersectionObserver(entries => {
          this.inView = entries[entries.length - 1].isIntersecting;
          this.sync();
        });
        this.observer.observe(this.host.parentElement);
      } else {
        // Older WebViews can still animate the skyline. Measure its parent
        // because the overlay itself has no box while motion is paused.
        window.addEventListener('scroll', this.schedule, { capture: true, passive: true });
        window.addEventListener('resize', this.schedule);
        this.sync();
      }
      document.addEventListener('visibilitychange', this.sync);
    });
  }

  private readonly schedule = (): void => {
    if (this.frame || document.hidden) { return; }
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.sync();
    });
  };

  private readonly sync = (): void => {
    if (!this.observer && !document.hidden) {
      const box = this.host.parentElement.getBoundingClientRect();
      this.inView = box.width > 0 && box.height > 0 && box.bottom > 0 && box.right > 0 &&
        box.top < window.innerHeight && box.left < window.innerWidth;
    }
    this.host.classList.toggle('visible', this.inView && !document.hidden);
  };

  ngOnDestroy(): void {
    if (typeof window === 'undefined') { return; }
    this.observer?.disconnect();
    if (this.frame) { cancelAnimationFrame(this.frame); }
    window.removeEventListener('scroll', this.schedule, true);
    window.removeEventListener('resize', this.schedule);
    document.removeEventListener('visibilitychange', this.sync);
  }
}

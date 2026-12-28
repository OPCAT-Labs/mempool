import {
  AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, inject, Input, NgZone,
  OnChanges, OnDestroy, signal, ViewChild,
} from '@angular/core';
import { drawForeleg, forelegPose, pawDuration, restingPaw } from './cat-foreleg';
import { StateService } from '@app/services/state.service';

const idle = [
  $localize`:@@sky.guide.hint:Mining two chains`,
  $localize`:@@sky.cat.wait:Watching the sky`,
  $localize`:@@sky.cat.meaning:One tx, one star`,
  $localize`:@@sky.cat.wind:Quite a breeze!`,
  $localize`:@@sky.cat.blink:Do stars blink?`,
  $localize`:@@sky.cat.together:Wait with me?`,
];
const watching = [
  $localize`:@@sky.cat.look:Incoming tx!`,
  $localize`:@@sky.cat.wish:Make a wish!`,
  $localize`:@@sky.cat.new:New transaction!`,
  $localize`:@@sky.cat.catch:Heading for the crane!`,
  $localize`:@@sky.cat.bright:So bright!`,
  $localize`:@@sky.cat.saw:Did you see it?`,
];
const replies = {
  purr: $localize`:@@sky.cat.purr:Prrrr…`,
  paw: $localize`:@@sky.cat.paw:High five!`,
  tilt: $localize`:@@sky.cat.again:One more pat?`,
  tickle: $localize`:@@sky.cat.tickles:That tickles!`,
};
type Gesture = keyof typeof replies;
const greetings: Gesture[] = ['purr', 'paw', 'tilt'];
// Supersample the original pixel grid so a head turn can move by a fraction of a pixel.
const scale = 4;
const poseRetryDelays = [600, 1800];

@Component({
  selector: 'app-sky-cat',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.ready]': 'ready()', '[class.watching]': 'watching' },
  template: '<canvas #sprite class="cat-head" [width]="width" [height]="height"></canvas>',
  // Allow six pixels to the left of the whiskers and four above the ears.
  styles: [`
    canvas {
      position: absolute;
      bottom: 0;
      right: 0;
      width: calc(100% * 112 / 106);
      height: 105%;
      image-rendering: auto;
      pointer-events: none;
    }
  `],
})
export class SkyCatComponent implements AfterViewInit, OnChanges, OnDestroy {
  private readonly host = inject(ElementRef<HTMLElement>);
  @Input() online = false;
  @Input() arrival = false;
  @Input() open = false;
  @ViewChild('sprite') private sprite: ElementRef<HTMLCanvasElement>;

  readonly width = 112 * scale;
  readonly height = 84 * scale;
  private readonly idleLines = inject(StateService).isAnyTestnet() ? idle.slice(1) : idle;
  readonly line = signal(this.idleLines[0]);
  readonly reply = signal('');
  private greeting = 0;
  private replyTimer?: ReturnType<typeof setTimeout>;
  readonly ready = signal(false);
  private readonly zone = inject(NgZone);
  private readonly motion = inject(StateService).isBrowser ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  private ctx: CanvasRenderingContext2D | null = null;
  private loading = false;
  private readonly poses: HTMLImageElement[] = [];
  private failures = 0;
  private retryTimer?: ReturnType<typeof setTimeout>;
  private observer?: IntersectionObserver;
  private visible = false;
  private destroyed = false;
  private frame = 0;
  private previous = 0;
  private cat: CatMotion;
  private idleIndex = 0;
  private watchIndex = -1;
  private readonly tracking = signal(false);
  private shower = false;
  private aim = 0;
  private nextLine = 0;
  private lastReply = -Infinity;

  get watching(): boolean {
    // A new block owns the speech bubble, but another transaction may
    // already be crossing the sky before that announcement disappears.
    return this.online && !this.open && this.tracking() && !this.motion?.matches;
  }

  pet(event: MouseEvent): void {
    const bounds = this.host.nativeElement.getBoundingClientRect();
    const x = (event.clientX - bounds.left) / bounds.width;
    const y = (event.clientY - bounds.top) / bounds.height;
    // The bubble, keyboard and centre of the body cycle through greetings.
    // A tap on a paw or the curl of the tail has its own response.
    const gesture: Gesture = event.detail && x > .63 && y > .62 ? 'tickle'
      : event.detail && x < .38 && y > .71 ? 'paw'
      : greetings[this.greeting++ % greetings.length];
    clearTimeout(this.replyTimer);
    this.reply.set(replies[gesture]);
    if (!this.motion?.matches) {
      this.cat?.react(gesture);
    }
    // Leave the underlying transaction dialogue intact. A block always
    // takes priority, even when a new meteor and a pat arrive together.
    this.replyTimer = setTimeout(() => this.reply.set(''), 2100);
  }

  ngOnChanges(): void {
    if (!this.motion) {
      return;
    }
    const now = performance.now();
    if (this.arrival || this.open) {
      clearTimeout(this.replyTimer);
      this.reply.set('');
    }
    if (!this.online || this.arrival || this.open) {
      this.endWatch();
      this.lastReply = -Infinity;
      this.nextLine = now + 8000;
      this.line.set(this.idleLines[0]);
    }
  }

  eyes(): { x: number; y: number } {
    const face = this.host.nativeElement.getBoundingClientRect();
    return { x: face.left + face.width * .235, y: face.top + face.height * .375 };
  }

  // The eyes follow the actual lead meteor, including the turn down towards
  // the inlet. The head and tail still follow with their own inertia.
  followStar(dx: number, dy: number, shower: boolean): void {
    this.aim = Math.max(-.72, Math.min(1, -Math.atan2(dy, Math.abs(dx)) * 1.35));
    if (!this.online || this.open || this.motion?.matches) { return; }
    if (this.tracking() && (!shower || this.shower)) { return; }
    this.shower = shower;
    this.zone.run(() => {
      this.tracking.set(true);
      const now = performance.now();
      // A burst of transactions should never make the dialogue flicker.
      this.nextLine = now + 5600;
      if (shower) {
        this.line.set($localize`:@@sky.cat.shower:A meteor shower!`);
        this.lastReply = now;
      } else {
        // Throttle the rotation of phrases, never the transition from a
        // completed delivery to the next flight.
        if (this.watchIndex < 0 || now - this.lastReply >= 4000) {
          this.watchIndex = (this.watchIndex + 1) % watching.length;
          this.lastReply = now;
        }
        this.line.set(watching[this.watchIndex]);
      }
    });
  }

  endWatch(delivered = false): void {
    if (this.watching) {
      // A long shower may already have passed the next idle line deadline.
      // Leave time to read the receipt after the last transaction lands.
      if (delivered) { this.nextLine = Math.max(this.nextLine, performance.now() + 2450); }
      this.line.set(delivered ? $localize`:@@sky.cat.landed:The crane caught it!` : this.idleLines[0]);
    }
    this.shower = false;
    this.tracking.set(false);
  }

  ngAfterViewInit(): void {
    if (!this.motion) {
      return;
    }
    const canvas = this.sprite.nativeElement;
    this.ctx = canvas.getContext('2d');
    if (!this.ctx) {
      return;
    }
    this.ctx.imageSmoothingEnabled = false;
    this.ctx.scale(scale, scale);
    this.ctx.translate(6, 4);
    this.cat = new CatMotion();
    this.zone.runOutsideAngular(() => {
      this.motion.addEventListener('change', this.sync);
      document.addEventListener('visibilitychange', this.sync);
      window.addEventListener('online', this.reconnect);
      if (typeof IntersectionObserver === 'function') {
        this.observer = new IntersectionObserver(entries => this.setVisible(entries[entries.length - 1].isIntersecting));
        this.observer.observe(canvas);
      } else {
        // Embedded browsers without an observer still pause below the skyline.
        window.addEventListener('scroll', this.measure, { capture: true, passive: true });
        window.addEventListener('resize', this.measure);
        this.measure();
      }
    });
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    clearTimeout(this.replyTimer);
    clearTimeout(this.retryTimer);
    this.observer?.disconnect();
    this.motion?.removeEventListener('change', this.sync);
    if (this.motion) {
      document.removeEventListener('visibilitychange', this.sync);
      window.removeEventListener('online', this.reconnect);
      window.removeEventListener('scroll', this.measure, true);
      window.removeEventListener('resize', this.measure);
      cancelAnimationFrame(this.frame);
    }
  }

  private readonly measure = (): void => {
    const box = this.sprite.nativeElement.getBoundingClientRect();
    this.setVisible(box.width > 0 && box.height > 0 && box.bottom > 0 && box.right > 0 &&
      box.top < window.innerHeight && box.left < window.innerWidth);
  };

  private setVisible(visible: boolean): void {
    if (this.destroyed || this.visible === visible) { return; }
    this.visible = visible;
    this.sync();
  }

  private get active(): boolean {
    return !this.destroyed && this.visible && !document.hidden && !this.motion.matches;
  }

  private readonly reconnect = (): void => {
    if (this.failures && !this.loading && this.active) { this.sync(); }
  };

  private readonly sync = (): void => {
    cancelAnimationFrame(this.frame);
    clearTimeout(this.retryTimer);
    this.failures = 0;
    this.previous = 0;
    if (this.destroyed) {
      return;
    }
    if (this.motion.matches) {
      if (this.ready()) { this.ctx.clearRect(-6, -4, 112, 84); }
      this.lastReply = -Infinity;
      this.zone.run(() => {
        this.ready.set(false);
        this.line.set(this.idleLines[0]);
      });
      return;
    }
    void this.start();
  };

  private async start(): Promise<void> {
    if (!this.active || this.loading) {
      return;
    }
    if (!this.poses[0] || !this.poses[1]) {
      // Keep the static CSS cat until both poses decode. Wait for the slower
      // one too, so a retry never fetches a successful or in-flight pose.
      this.loading = true;
      const results = await Promise.allSettled([0, 4].map(async (id, index) => {
        if (this.poses[index]) { return; }
        const frame = new Image();
        frame.src = `/resources/opcat/lookout-${id}.png`;
        await frame.decode();
        this.poses[index] = frame;
      }));
      this.loading = false;
      if (!this.active) { return; }
      if (results.some(result => result.status === 'rejected')) {
        const delay = poseRetryDelays[this.failures++];
        if (delay !== undefined) {
          this.retryTimer = setTimeout(() => void this.start(), delay);
        }
        return;
      }
    }
    this.failures = 0;
    this.nextLine ||= performance.now() + 8000;
    this.tick(performance.now());
    this.zone.run(() => this.ready.set(true));
  }

  private readonly tick = (now: number): void => {
    // Do not advance a whole tab suspension in the first frame back.
    const dt = this.previous ? Math.min(0.05, Math.max(0, now - this.previous) / 1000) : 0;
    this.previous = now;
    if (this.online && !this.open && !this.arrival && now >= this.nextLine && !this.watching) {
      this.zone.run(() => this.line.set(this.idleLines[++this.idleIndex % this.idleLines.length]));
      this.nextLine = now + 12000;
    }
    this.cat.draw(this.ctx, this.poses, dt, this.watching ? this.aim : null);
    this.frame = requestAnimationFrame(this.tick);
  };
}

// A short attack and a slower release let the ears lead the head and the tail follow.
function pulse(time: number, peak: number, end: number): number {
  if (time <= 0 || time >= end) {
    return 0;
  }
  const phase = time < peak ? time / peak : (end - time) / (end - peak);
  return phase * phase * (3 - 2 * phase);
}

// Each response follows the previous one in seconds, independent of refresh rate.
// A new streak redirects the gaze without resetting the moving head or tail.
function follow(value: number, target: number, dt: number, seconds: number): number {
  return target + (value - target) * Math.exp(-dt / seconds);
}

class CatMotion {
  private readonly head: CanvasRenderingContext2D;
  private time = 0;
  private gaze = 0;
  private attention = 0;
  private pitch = 0;
  private turn = 0;
  private tail = 0;
  private gesture: Gesture = 'purr';
  private touchedAt = -Infinity;
  private pawAge = pawDuration;

  react(gesture: Gesture): void {
    // An extra tap never teleports a raised paw back to the ground.
    if (gesture === 'paw' && this.pawAge >= pawDuration) { this.pawAge = 0; }
    this.gesture = gesture;
    this.touchedAt = performance.now();
  }

  constructor() {
    // Join the ears, eyes and muzzle before rotating. Separately transformed
    // cutouts leave flickering hairline cracks across the middle of the face.
    const layer = document.createElement('canvas');
    layer.width = 59 * scale;
    layer.height = 43 * scale;
    this.head = layer.getContext('2d');
    this.head.scale(scale, scale);
    this.head.imageSmoothingEnabled = false;
  }

  draw(ctx: CanvasRenderingContext2D, [sprite, closed]: HTMLImageElement[], dt: number, aim: number | null): void {
    const time = this.time += dt;
    // Before the first tap the gesture is already at rest. Keep the phase
    // finite because both the head and tail use it as a sine argument.
    const age = Math.min(1.35, (performance.now() - this.touchedAt) / 1000);
    const reaction = pulse(age, .24, 1.35);
    const purr = this.gesture === 'purr' ? reaction : 0;
    const tilt = this.gesture === 'tilt' ? reaction : 0;
    const tickle = this.gesture === 'tickle' ? reaction : 0;
    this.pawAge = Math.min(pawDuration, this.pawAge + dt);
    const paw = this.pawAge < pawDuration ? forelegPose(this.pawAge) : restingPaw;
    const watching = aim !== null;
    const listen = pulse(time % 10.7 - 1.2, 1.1, 3.5);
    const nap = pulse(time % 18.7 - 12, 0.56, 1.19);
    const target = watching ? aim : 0.38 * listen - 0.42 * nap;
    this.gaze = follow(this.gaze, target, dt, 0.055);
    this.attention = follow(this.attention, watching ? 1 : 0, dt, watching ? 0.085 : 0.21);
    this.pitch = follow(this.pitch, this.gaze, dt, 0.16);
    this.turn = follow(this.turn, this.attention, dt, 0.23);
    this.tail = follow(this.tail, this.turn, dt, 0.32);

    ctx.clearRect(-6, -4, 112, 84);
    ctx.drawImage(sprite, 28, 54, 38, 26, 28, 54, 38, 26);
    ctx.drawImage(sprite, 66, 72, 40, 8, 66, 72, 40, 8);
    ctx.save();
    ctx.translate(0, 72);
    const flick = (tickle * .64 + purr * .22) * Math.sin(age * 15);
    ctx.transform(1, 0, -0.105 * Math.sin(time * 1.8) - 0.24 * this.tail + flick, 1, 0, 0);
    ctx.drawImage(sprite, 66, 54, 40, 18, 66, -18, 40, 18);
    ctx.restore();

    // The loose ends of the scarf share the same wind. Displacement grows
    // away from the knot, leaving the collar, medallion and paws anchored.
    ctx.drawImage(sprite, 53, 39, 6, 4, 53, 39, 6, 4);
    ctx.drawImage(sprite, 19, 50, 40, 4, 19, 50, 40, 4);
    drawForeleg(ctx, paw);
    ctx.drawImage(sprite, 0, 43, 59, 7, 0, 43, 59, 7);
    for (let x = 59; x < 102; x++) {
      const u = (x - 59) / 42;
      const height = u * (2.5 * Math.sin(time * 4.2 - 5 * u) + 0.85 * Math.sin(time * 6.4 - 8 * u));
      ctx.drawImage(sprite, x, 32, 1, 22, x, 32 + height, 1, 22);
    }

    const breath = Math.sin(time * 1.73);
    ctx.fillStyle = '#060b20';
    ctx.fillRect(17, 33, 35, 10);
    const blink = (1 - this.attention) * Math.max(nap, pulse(time % 5.1 - 3, 0.095, 0.25));
    this.drawFace(sprite, closed, Math.max(blink, purr, tickle), pulse(this.pawAge - .38, .13, .35));

    // A small movement at the neck supports the turn. Most of the change
    // comes from the facial features shifting relative to the ears.
    ctx.save();
    const nuzzle = purr * Math.sin(age * 8);
    ctx.translate(28 - 1.8 * this.turn - 0.65 * this.pitch + nuzzle + 1.25 * paw.lean, 41 - 1.2 * this.pitch - 0.48 * breath + 3 * purr + 2 * tilt - .7 * paw.lean);
    ctx.rotate(0.088 * this.pitch - 0.013 * this.turn + .115 * nuzzle + .18 * tilt - .08 * tickle);
    ctx.scale(1 - 0.022 * this.turn, 1);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.head.canvas, -28, -41, 59, 43);
    ctx.restore();
    if (purr) {
      // A small pixel heart, separate from the transaction stars in the sky.
      ctx.save();
      ctx.globalAlpha = Math.min(1, 2 * purr);
      ctx.translate(-5, 18 - Math.round(age * 15));
      ctx.fillStyle = '#ff8392';
      ctx.fillRect(1, 0, 3, 2);
      ctx.fillRect(5, 0, 3, 2);
      ctx.fillRect(0, 1, 9, 3);
      for (let i = 1; i <= 4; i++) { ctx.fillRect(i, 3 + i, 9 - 2 * i, 1); }
      ctx.fillStyle = '#ffe6dc';
      ctx.fillRect(1, 1, 2, 1);
      ctx.restore();
    }
  }

  private drawFace(sprite: HTMLImageElement, closed: HTMLImageElement, blink: number, wink: number): void {
    const ctx = this.head;
    ctx.clearRect(0, 0, 59, 43);
    ctx.drawImage(sprite, 0, 13, 59, 26, 0, 13, 59, 26);
    ctx.drawImage(sprite, 0, 39, 53, 4, 0, 39, 53, 4);
    const ear = (x: number, width: number, tilt: number): void => {
      ctx.save();
      ctx.translate(0, 13);
      ctx.transform(1, 0, tilt, 1, 0, 0);
      ctx.drawImage(sprite, x, 0, width, 13, x, -13, width, 13);
      ctx.restore();
    };
    const perk = this.attention - this.turn;
    ear(0, 25, 0.31 * perk + 0.22 * pulse(this.time % 6.7 - 4, 0.15, 0.44));
    ear(25, 34, 0.13 * this.pitch - 0.21 * pulse(this.time % 8.4 - 2, 0.17, 0.5));

    const left = 0.98 * this.turn + 0.25 * this.pitch;
    const up = 0.88 * this.pitch;
    ctx.fillStyle = '#060b20';
    ctx.fillRect(20, 33, 7, 4);
    ctx.drawImage(sprite, 20, 33, 7, 4, 20 - left, 33 - up, 7, 4);
    const eye = (x: number, y: number, w: number): void => {
      ctx.fillRect(x, y, w, 10);
      const lid = x === 12 ? Math.max(blink, wink) : blink;
      const squeeze = lid * 4;
      ctx.drawImage(lid > 0.86 ? closed : sprite, x, y, w, 10,
        x - left * 0.68 - 0.34 * this.attention, y - up - 0.94 * this.gaze + squeeze, w, 10 - 2 * squeeze);
    };
    eye(12, 25, 6);
    eye(31, 24, 8);
  }
}

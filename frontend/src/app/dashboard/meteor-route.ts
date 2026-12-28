// Coordinates relative to the sky, so scrolling the page does not restart a flight.
export interface FlightLayout {
  eyeX: number;
  eyeY: number;
  titleTop: number;
  titleRight: number;
  searchRight: number;
  searchTop: number;
  searchBottom: number;
  dashboardTop: number;
  portX: number;
  portY: number;
  compact: boolean;
}

export interface Meteor {
  id: string;
  delay: number;
  duration: number;
  pace: number;
  spread: number;
  drift: number;
  size: number;
  tint: string;
}

// Horizontal positions in thousandths of the safe sky. Generated offline
// with an overlap penalty on simultaneous flight paths (see lane-fit.cpp).
// The only work per incoming ID is a lookup, never a layout search.
const lanes = [
  [
    754, 5, 961, 175, 995, 501, 5, 927, 245, 997, 5, 421, 995, 571, 5, 925,
    171, 995, 454, 5, 995, 517, 5, 910, 170, 995, 498, 5, 932, 246, 995, 5,
    423, 995, 572, 5, 928, 172, 995, 455, 5, 995, 511, 5, 904, 117, 995, 295,
  ],
  [
    960, 5, 739, 292, 995, 537, 143, 808, 5, 997, 433, 104, 995, 557, 5, 821,
    235, 995, 589, 5, 995, 411, 5, 789, 191, 995, 505, 5, 831, 240, 995, 586,
    5, 995, 416, 5, 808, 210, 995, 575, 5, 995, 407, 5, 785, 191, 995, 502,
    5, 829, 241, 995, 586, 5, 995, 408, 5, 786, 190, 995, 505, 5, 830, 242,
    995, 586, 5, 995, 416, 5, 807, 210, 995, 574, 5, 995, 407, 5, 788, 192,
    995, 504, 5, 830, 239, 995, 589, 5, 995, 426, 5, 805, 248, 995, 545, 125,
  ],
  [
    960, 5, 712, 255, 995, 503, 5, 811, 135, 991, 617, 278, 995, 435, 5, 805,
    108, 992, 636, 211, 995, 463, 5, 772, 278, 995, 569, 79, 812, 397, 985, 5,
    209, 995, 565, 5, 815, 309, 994, 635, 109, 995, 415, 5, 756, 231, 995, 513,
    5, 830, 120, 992, 635, 235, 995, 461, 5, 765, 287, 995, 573, 82, 809, 398,
    981, 5, 218, 995, 561, 5, 817, 313, 995, 635, 115, 995, 423, 5, 754, 242,
    995, 513, 5, 816, 112, 989, 622, 220, 995, 455, 5, 808, 283, 987, 625, 105,
    995, 413, 2, 744, 995, 279, 533, 121, 838, 5, 987, 635, 193, 995, 442, 5,
    757, 275, 995, 567, 79, 808, 399, 984, 5, 209, 995, 566, 5, 818, 311, 993,
    635, 111, 995, 425, 5, 754, 231, 995, 505, 5, 829, 121, 995, 638, 235, 995,
    460, 5, 772, 283, 995, 576, 79, 815, 419, 986, 5, 245, 995, 591, 99, 811,
    330, 989, 5, 648, 995, 423, 59, 771, 237, 995, 509, 5, 821, 119, 993, 624,
    232, 995, 463, 5, 815, 292, 995, 608, 96, 995, 382, 5, 683, 181, 854, 450,
  ],
] as const;

export function launchSpacing(count: number): number {
  return Math.max(10, Math.min(90, 1300 / Math.max(1, count)));
}

export function meteorShower(ids: readonly string[], offset = 0, spacing = launchSpacing(ids.length), fanWidth = Infinity): Meteor[] {
  const profile = lanes[spacing >= 50 ? 0 : spacing >= 21 ? 1 : 2];
  // Freeze the curve at launch. Resizing can move the destination, never the clock.
  const pace = ids.length === 1 && !offset ? -1 :
    (fanWidth < 224 ? 0 : fanWidth < 460 ? 3 : 6) + (spacing >= 40 ? 0 : spacing >= 20 ? 1 : 2);
  const density = Math.max(.48, 1 / (1 + .09 * Math.sqrt(Math.max(0, ids.length - 1))));
  return ids.map((id, i) => {
    const fraction = (start: number): number => parseInt(id.slice(start, start + 4), 16) / 65536;
    const slot = (i + offset) % profile.length;
    // On narrow phones a saturated shower has too little lateral room.
    // A uniform golden-angle sequence separates neighboring launches better.
    const lane = fanWidth < 320 && spacing < 14
      ? (slot === 0 ? .735 : Math.round(1000 * ((.435 + slot * .61803398875) % 1)) / 1000)
      : profile[slot] / 1000;
    const jitter = Math.min(.008, lane, 1 - lane);
    // A quiet sky starts near the cat. In a shower, a small ID-dependent
    // variation keeps each flight recognizable without undoing the spacing.
    const spread = ids.length === 1 && !offset ? .50 + fraction(4) * .46 :
      lane + jitter * (fraction(60) - .5 + .1125 * ((i + offset) % 997) / 997);
    return {
      id,
      delay: i * spacing,
      pace,
      // Limit variation to less than the minimum gap to prevent overtaking.
      duration: 1440 + (fraction(12) - .5) * 4,
      spread,
      drift: .15 + .7 * fraction(16),
      size: i || offset ? (.64 + .42 * fraction(20)) * density : 1,
      tint: fraction(24) < .16 ? '#ffd195' : fraction(24) < .49 ? '#a8bcff' : '#74f7ff',
    };
  });
}

export interface MeteorSegment {
  startX: number;
  startY: number;
  dx: number;
  dy: number;
  length: number;
  angle: number;
}

// The path is one straight segment. Calculate its geometry once instead of
// synchronously querying the SVG renderer for every transaction on every frame.
export function meteorSegment(layout: FlightLayout, star: Meteor): MeteorSegment {
  const { eyeX, eyeY, portX, portY, compact } = layout;
  // Every streak has a single bearing, even when crossing the dashboard.
  // Launch clear of the cat so its gaze follows the first visible star.
  const right = eyeX - (compact ? 24 : 54);
  const startX = portX + (right - portX) * (.17 + .83 * star.spread);
  const startY = Math.max(4, eyeY * (.04 + .13 * star.drift));
  const dx = portX - startX;
  const dy = portY - startY;
  return { startX, startY, dx, dy, length: Math.hypot(dx, dy), angle: Math.atan2(dy, dx) * 180 / Math.PI };
}

// Keep a thin, continuous streak across the controls. Feather both edges of
// each band so the head never winks out, then brighten at the crane intake.
export function meteorVisibility(layout: FlightLayout, x: number, y: number): number {
  const title = Math.min(layout.titleRight - x, y - layout.titleTop, layout.searchBottom - y);
  const search = Math.min(layout.searchRight - x, y - layout.searchTop, layout.searchBottom - y);
  // The first panel changes on phones. Dim through the controls, then
  // light up just above the crane no matter where the stats card sits.
  const dashboard = Math.min(y - layout.dashboardTop, layout.portY - 42 - y);
  const fade = Math.min(1, Math.max(0, (Math.max(title, search, dashboard) + 16) / 31));
  return 1 - .60 * fade * fade * (3 - 2 * fade);
}

// Integrated positive velocity curves. Rows group three launch rates for
// each of three sky widths. See tempo-fit.mjs and apply-tempo.py in the review pack.
const progressCurves = [
  [0.46, 0.371875543, -0.242123023, 0.638619415, -0.228371935],
  [0.46, 0.55153309, -0.5940305, 0.803461729, -0.220964319],
  [0.46, 0.124049241, 0.409721664, 0.078408949, -0.072179854],
  [0.46, 0.345915851, -0.135643117, 0.503538682, -0.173811416],
  [0.480752254, 0.505084286, -0.499483528, 0.670705185, -0.157058197],
  [0.46, 0.370228283, -0.143201252, 0.445717655, -0.132744686],
  [0.493363723, 0.343017992, -0.205404367, 0.518299864, -0.149277212],
  [0.534587043, 0.646311624, -0.940079296, 0.91287555, -0.153694921],
  [0.532745375, 0.696927486, -1.00836849, 0.904973022, -0.126277393],
] as const;

export function flightProgress(age: number, duration: number, pace = -1): number {
  if (age <= 0) { return 0; }
  if (age >= duration) { return 1; }
  const t = age / duration;
  const curve = progressCurves[pace];
  if (!curve) { return t * (.48 + t * (1.24 - .72 * t)); }
  return t * (curve[0] + t * (curve[1] + t * (curve[2] + t * (curve[3] + t * curve[4]))));
}

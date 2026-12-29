// Positions are in the 106 × 80 pixel coordinate system of the sitting cat.
// The near shoulder stays under the scarf. Move each joint around its parent
// so the paw can fold against the chest without stretching the foreleg.
export const pawDuration = 1.32;

function ease(time: number, start: number, end: number): number {
  const t = Math.min(1, Math.max(0, (time - start) / (end - start)));
  return t * t * (3 - 2 * t);
}

interface ForelegPose {
  shoulderX: number;
  shoulderY: number;
  elbowX: number;
  elbowY: number;
  wristX: number;
  wristY: number;
  pawX: number;
  pawY: number;
  lean: number;
  open: number;
}

export function forelegPose(time: number): ForelegPose {
  const phase = (start: number, up: number, down: number, end: number): number =>
    ease(time, start, up) - ease(time, down, end);
  const lean = phase(0, .21, .82, pawDuration);
  const reach = phase(.16, .55, .71, 1.12);
  const lift = phase(.09, .52, .77, 1.23);
  const open = phase(.31, .61, .75, 1.07);
  const tuck = phase(.06, .22, .23, .46);
  // The elbow tucks back before swinging forward. The wrist uncurls last
  // and folds first on the way down. The feet settle before the head.
  const upper = -.12 - .16 * tuck + .63 * reach;
  const lower = .14 + 2.09 * lift;
  const wrist = .46 - .65 * tuck + .67 * lift + 1.25 * open;
  const shoulderX = 23 + .8 * lean;
  const shoulderY = 53 - .45 * lean;
  const elbowX = shoulderX - 8.7 * Math.sin(upper);
  const elbowY = shoulderY + 8.7 * Math.cos(upper);
  const wristX = elbowX - 10.2 * Math.sin(lower);
  const wristY = elbowY + 10.2 * Math.cos(lower);
  const pawX = wristX - 3.6 * Math.sin(wrist);
  const pawY = wristY + 3.6 * Math.cos(wrist);
  return { shoulderX, shoulderY, elbowX, elbowY, wristX, wristY, pawX, pawY, lean, open };
}

export const restingPaw = forelegPose(0);

export function drawForeleg(ctx: CanvasRenderingContext2D, pose: ForelegPose): void {
  const { shoulderX, shoulderY, elbowX, elbowY, wristX, wristY, pawX, pawY, open } = pose;
  ctx.save();
  // Chest and fixed supporting foot behind the near leg.
  ctx.fillStyle = '#060b20';
  ctx.fillRect(17, 50, 4, 6);
  ctx.fillRect(21, 51, 1, 5);
  ctx.fillRect(21, 52, 3, 5);
  ctx.fillRect(21, 53, 7, 6);
  ctx.fillRect(25, 58, 3, 21);
  ctx.fillRect(24, 73, 4, 6);
  ctx.fillStyle = '#253267';
  ctx.fillRect(27, 72, 1, 3);
  ctx.fillRect(25, 74, 2, 1);

  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(shoulderX, shoulderY - 2);
  ctx.lineTo(elbowX, elbowY);
  ctx.lineTo(wristX, wristY);
  ctx.lineTo(pawX, pawY);
  ctx.lineWidth = 8.8;
  ctx.strokeStyle = '#182344';
  ctx.stroke();
  ctx.lineWidth = 7.3;
  ctx.strokeStyle = '#070c21';
  ctx.stroke();

  // Blend the shoulder into the chest behind the scarf.
  ctx.fillStyle = '#070c21';
  ctx.fillRect(19, 50, 10, 5);
  ctx.fillRect(24, 55, 5, 3);
  ctx.fillRect(27, 58, 2, 2);

  // Keep the toes in silhouette against the sunset. Only the pink
  // pads turn into view, without colouring the fur or rotating the floor.
  ctx.translate(pawX, pawY);
  ctx.scale(1, 1 + .42 * open);
  ctx.fillStyle = '#060b20';
  ctx.fillRect(-5, -2, 10, 5);
  ctx.fillRect(-4, -3, 8, 7);
  ctx.fillRect(-3, -4, 6, 2);
  ctx.fillStyle = '#1e2b50';
  ctx.fillRect(-5, -2, 1, 4);
  ctx.fillRect(-4, -3, 1, 1);
  ctx.fillRect(-3, -4, 1, 1);
  if (open > 0) {
    ctx.globalAlpha *= open;
    ctx.fillStyle = '#ff9dbd';
    ctx.fillRect(-3.5, -2, 1.7, 1.5);
    ctx.fillRect(-.85, -2.6, 1.7, 1.5);
    ctx.fillRect(1.8, -2, 1.7, 1.5);
    ctx.fillStyle = '#ff89ae';
    ctx.fillRect(-1.5, 0, 3, 1);
    ctx.fillRect(-2.5, 1, 5, 1.6);
  }
  ctx.restore();
}

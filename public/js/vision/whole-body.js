const BODY = [[5, 6], [5, 7], [7, 9], [6, 8], [8, 10], [5, 11], [6, 12], [11, 12], [11, 13], [12, 14], [13, 15], [14, 16]];
const FEET = [[15, 17], [15, 18], [15, 19], [16, 20], [16, 21], [16, 22]];
const FINGERS = [1, 5, 9, 13, 17].flatMap(base => [[0, base], [base, base + 1], [base + 1, base + 2], [base + 2, base + 3]]);
const BONES = [...BODY, ...FEET, ...[91, 112].flatMap(root => FINGERS.map(([a, b]) => [root + a, root + b]))];

export const WHOLE_BODY_COUNT = 133;
export const visibleWholeBodyPoint = point => point?.score >= .3
  && point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1;

/** Draw COCO-WholeBody landmarks already mapped back to the captured frame. */
export function drawWholeBody(ctx, points, width, height) {
  const at = point => [point.x * width, point.y * height];
  ctx.save();
  ctx.lineWidth = Math.max(1, width / 480);
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#73ffd1';
  ctx.beginPath();
  for (const [a, b] of BONES) {
    if (!visibleWholeBodyPoint(points[a]) || !visibleWholeBodyPoint(points[b])) continue;
    ctx.moveTo(...at(points[a]));
    ctx.lineTo(...at(points[b]));
  }
  ctx.stroke();
  points.forEach((point, index) => {
    if (!visibleWholeBodyPoint(point)) return;
    ctx.fillStyle = index < 17 ? '#73ffd1' : index < 23 ? '#ffdf7b' : index < 91 ? '#a3ceff' : '#ffa9e9';
    ctx.beginPath();
    ctx.arc(...at(point), index < 23 ? Math.max(2.5, width / 320) : Math.max(1.5, width / 570), 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.restore();
}

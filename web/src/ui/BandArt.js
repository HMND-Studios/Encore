// One vector die for the Vault, the stage texture and printed tickets.
const dies = {
  star: 'M0 -45 L11 -14 45 -14 18 6 28 39 0 19 -28 39 -18 6 -45 -14 -11 -14Z',
  bolt: 'M-2 -44 H29 L6 -9 H29 L-23 45 -10 9 H-32 Z',
  wings: 'M-22 -15 Q0 -26 22 -15 Q23 10 0 35 Q-23 10 -22 -15 Z ' +
    'M-25 -14 Q-43 -18 -51 -33 Q-52 -6 -25 -4 Z M-24 0 L-48 -7 Q-42 5 -20 9 Z M-18 13 L-38 9 Q-31 19 -12 22 Z ' +
    'M25 -14 Q43 -18 51 -33 Q52 -6 25 -4 Z M24 0 L48 -7 Q42 5 20 9 Z M18 13 L38 9 Q31 19 12 22 Z',
  flame: 'M0 44 C-45 23 -38 -1 -26 -22 Q-26 -3 -16 -5 Q-2 -17 -7 -46 Q16 -31 13 -9 Q25 -12 26 -26 C44 7 30 28 0 44 Z ' +
    'M0 34 Q-21 20 -9 4 L-6 15 Q4 7 3 -6 Q21 19 0 34 Z',
  crown: 'M-43 -27 L-16 -5 0 -38 16 -5 43 -27 33 19 H-33 Z M-33 25 H33 V34 H-33 Z M0 -15 L-7 0 0 12 7 0 Z',
};

export const houseBand = 'ENCORE HOUSE BAND';

export function drawEmblem(ctx, id, x, y, size, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 108, size / 108);
  const path = new Path2D(Object.hasOwn(dies, id) ? dies[id] : dies.star);
  const enamel = ctx.createLinearGradient(-12, -42, 12, 42);
  enamel.addColorStop(0, '#fff9dc');
  enamel.addColorStop(.48, color);
  enamel.addColorStop(.52, '#946137');
  enamel.addColorStop(.95, color);
  ctx.lineJoin = 'round';
  ctx.lineWidth = 6;
  ctx.strokeStyle = '#190d0a';
  ctx.stroke(path);
  ctx.fillStyle = enamel;
  ctx.fill(path, 'evenodd');
  ctx.strokeStyle = '#fff2bf';
  ctx.lineWidth = 1.6;
  ctx.stroke(path);
  ctx.restore();
}

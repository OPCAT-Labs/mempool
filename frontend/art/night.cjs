// Hand-built pixel layers for the explorer. Run "node art/night.cjs" from frontend.
const fs = require('node:fs');
const { PNG } = require('pngjs');
const out = 'src/resources/opcat/';
let seed = 39547;
const rand = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
const int = (a, b) => Math.floor(a + rand() * (b - a + 1));
const pick = (a) => a[int(0, a.length - 1)];
const clamp = (a) => Math.min(1, Math.max(0, a));
const colors = {};
const rgb = (v) => (Array.isArray(v) ? v : (colors[v] ??= v.match(/../g).map((c) => parseInt(c, 16))));
const mix = (a, b, f) => rgb(a).map((v, i) => Math.round(v + (rgb(b)[i] - v) * clamp(f)));
let img, offset;
function init(width, height, pad = 0) {
  img = new PNG({ width: width + pad * 2, height });
  img.data.fill(0);
  offset = pad;
}
function save(name) {
  fs.writeFileSync(out + name + '.png', PNG.sync.write(img, { deflateLevel: 9 }));
}
function dot(x, y, col) {
  x = Math.floor(x) + offset;
  y = Math.floor(y);
  if (x < 0 || y < 0 || x >= img.width || y >= img.height) return;
  const color = rgb(col);
  const i = (y * img.width + x) * 4;
  for (let n = 0; n < 3; n++) img.data[i + n] = color[n];
  img.data[i + 3] = 255;
}
function box(x, y, w, h, c) {
  for (let i = 0; i < w; i++) for (let j = 0; j < h; j++) dot(x + i, y + j, c);
}
function line(x1, y1, x2, y2, c, width = 1) {
  const count = Math.max(1, Math.abs(x1 - x2), Math.abs(y1 - y2));
  for (let i = 0; i <= count; i++)
    box(Math.round(x1 + ((x2 - x1) * i) / count), Math.round(y1 + ((y2 - y1) * i) / count), width, width, c);
}
function poly(c, coords) {
  const pts = coords.map((p) => p.split(',').map(Number));
  const ys = pts.map((p) => p[1]);
  for (let y = Math.min(...ys); y < Math.max(...ys); y++) {
    const hits = [];
    pts.forEach(([x1, y1], i) => {
      const [x2, y2] = pts[(i + 1) % pts.length];
      if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) hits.push(x1 + ((y - y1) * (x2 - x1)) / (y2 - y1));
    });
    hits.sort((a, b) => a - b);
    for (let i = 0; i < hits.length; i += 2)
      box(Math.round(hits[i]), y, Math.round(hits[i + 1]) - Math.round(hits[i]), 1, c);
  }
}
const shape = (col, s) => poly(col, s.split(' '));
function gradient(stops, value) {
  let i = 1;
  while (i < stops.length - 1 && value > stops[i][0]) i++;
  const [start, from] = stops[i - 1],
    [end, to] = stops[i];
  return mix(from, to, (value - start) / (end - start));
}
function star(x, y, c) {
  const middle = mix(c, '252969', 0.38);
  line(x - 1, y, x + 1, y, middle);
  line(x, y - 2, x, y + 2, middle);
  dot(x, y, c);
}
init(720, 180, 240);
const sx = 486,
  sy = 74,
  r = 35;
const horizon = 123;
for (let x = -240; x < 960; x++)
  for (let y = 0; y < 180; y++) {
    let d = Math.hypot(x - sx, y - sy);
    const spread = Math.hypot((x - sx) / 183, (y - 106) / 80);
    const shade = gradient(
      [
        [0, '0a1026'],
        [28, '121e48'],
        [66, '263f8d'],
        [95, '5255b6'],
        [113, '926ebe'],
        [123, 'e299a7'],
        [126, '313e8a'],
        [155, '152557'],
        [180, '0d1733'],
      ],
      y
    );
    let col = mix(shade, '101942', 0.75 * clamp((Math.abs(x - sx) - 72) / 240));
    if (y < horizon) {
      col = mix(col, 'ff8972', Math.pow(clamp(1.2 - spread), 2) * 0.86);
      col = mix(col, 'ffaf5d', 1.05 * Math.exp(-Math.max(0, d - r) / 15));
      col = mix(col, 'ffcb68', 1.1 * Math.exp(-Math.max(0, d - r) / 3.5));
      if (d < r + 1) col = 'ffefad';
      if (d < r)
        col = gradient(
          [
            [sy - r, 'ffe899'],
            [sy - 14, 'ffc354'],
            [sy + 14, 'ff9332'],
            [sy + r, 'ff6335'],
          ],
          y
        );
      if (d < r && y > sy + 12 && (y - sy) % 5 === 0) col = mix(col, 'ff5145', 0.37);
    } else {
      const streak = Math.abs(x - sx + Math.sin(y * 5) * 5) / (45 - (y - horizon) * 0.4);
      col = mix(col, 'ec7ca4', 0.86 * clamp(1 - streak));
    }
    dot(x, y, col);
  }
// Pixel Bitcoin sign: small stepped serifs and two asymmetric bowls.
const bitcoin = [
  '...##..##.......',
  '...##..##.......',
  '############....',
  '##############..',
  '..###......####.',
  '..###.......###.',
  '..###.......###.',
  '..###......###..',
  '..###########...',
  '..#############.',
  '..###.......####',
  '..###........###',
  '..###........###',
  '..###.......####',
  '###############.',
  '#############...',
  '...##..##.......',
  '...##..##.......',
];
function coin(x, y, col) {
  for (let i = -27; i <= 27; i++)
    for (let j = -27; j <= 27; j++) {
      const a = Math.floor((i * 0.973 + j * 0.23) / 2.07 + 8),
        b = Math.floor((j * 0.973 - i * 0.23) / 2.07 + 9);
      if (bitcoin[b]?.[a] === '#') dot(x + i, y + j, col);
    }
}
coin(sx + 1, sy + 2, 'f5892a');
coin(sx, sy - 1, 'fff7c3');
for (let i = 0; i < 990; i++) {
  let x = int(-225, 955),
    y = int(0, 101);
  if (Math.hypot(x - sx, y - sy) < r + 8 || rand() < y / 130) continue;
  const c = pick(['314689', '3d59a3', '6e82c9', '6587dd', 'a6c4fb', '42548d', '374783', '97bfff', 'f8ca85']);
  if (rand() < 0.037) star(x, y, c);
  else dot(x, y, c);
}
for (const point of [
  [333, 23],
  [397, 61],
  [565, 30],
  [653, 17],
  [530, 20],
  [42, 62],
  [320, 72],
  [126, 16],
])
  star(...point, 'b5eaff');
// Layered cirrus clouds. Broken lit bands around the horizon.
function cloud(x, y, w, h, base, edge) {
  const layers = [];
  for (let i = 0; i < w; i++) {
    let v = Math.sin((Math.PI * i) / w);
    let top = Math.max(
      0,
      Math.round((0.42 + 0.36 * Math.sin(i / 9) + 0.15 * Math.sin(i / 3) + 0.08 * rand()) * v * h)
    );
    const j = Math.floor(1.2 * Math.sin(i / 15) + Math.sin(i / 7));
    layers.push([x + i, y + j, top]);
  }
  for (const [a, b, t] of layers) {
    if (Math.hypot(a - sx, b - sy) < r - 1 && b < sy + 22) continue;
    box(a, b - t, 1, t + 1, base);
    if (t > 1 && rand() > 0.05) dot(a, b, edge);
  }
  for (let i = 0; i < 7; i++)
    box(x + int(-8, w - 8), y + int(2, 6), int(2, Math.max(3, w / 3)), 1, pick([base, edge]));
}
for (let i = 0; i < 36; i++) {
  const x = int(-125, 885),
    y = int(54, 109);
  if ((x > 395 && x < 521) || (x > 355 && x < 462 && y < 93)) continue;
  cloud(
    x,
    y,
    int(18, 94),
    int(3, 21),
    mix('15285d', '73509f', (y - 50) / 71),
    mix('284488', 'ce779f', (y - 55) / 66)
  );
}
cloud(326, 78, 104, 11, '424d9f', '8666bb');
cloud(384, 85, 65, 9, '815ca8', 'd97ba0');
cloud(511, 79, 86, 7, '995fa4', 'eb8c94');
cloud(505, 96, 97, 9, 'e87d80', 'ffb268');
cloud(411, 100, 75, 5, 'ff9262', 'ffc46d');
cloud(510, 49, 124, 11, '303577', '694896');
cloud(419, 102, 44, 4, 'f9896c', 'ffad61');
// Three receding mountain ridges.
for (let j = 0; j < 3; j++) {
  let rough = 0;
  for (let x = -240; x < 960; x++) {
    rough = rough * 0.916 + rand() * 1.5 - 0.74;
    let ht = Math.floor(
      101 +
        j * 6 +
        Math.sin(x * 0.048 + 2 * j) * 6 +
        Math.cos(x * 0.092 + j) * 3 +
        rough +
        Math.max(0, 15 - Math.abs(sx - x) / 3.8)
    );
    const color = mix(
      ['684a94', '493a88', '2d347b'][j],
      ['eb827f', 'b06791', '83558d'][j],
      1 - Math.abs(x - sx) / 110
    );
    box(x, ht, 1, horizon - ht, color);
  }
}
// Waterline, windows and reflected light.
for (let y = horizon; y < 175; y++) {
  for (let i = 0; i < 72; i++) {
    const x = int(280, 700);
    const c =
      Math.abs(x - sx) < int(4, 34)
        ? pick(['ffac6b', 'ffce84', 'ff8374', 'ec7394', '774fa2'])
        : pick(['273d8c', '4e52ad', '7565bc', '192a65', '36479f']);
    box(x, y, int(1, 7), 1, c);
  }
}
function tower(x, y, w, base, level) {
  const brightness = clamp(1 - Math.abs(x - sx) / 107);
  const main = mix(
    ['4648a2', '232e73', '131d48', '0c1431'][level],
    ['c16a91', '713983', '402964', '181342'][level],
    brightness
  );
  const dark = mix(main, '070f2b', 0.46);
  const rim = mix(main, x > sx ? 'e590b3' : '9183fe', 0.17 + brightness * 0.56);
  const ridge = Math.floor(w * pick([0.2, 0.35, 0.53]));
  const windows =
    level < 2
      ? ['ff927a', 'df83b4', '7a7fea', '6386fe', '7185ff']
      : ['ffbd74', 'ff894d', 'fb907b', '4a61bd', '3f77e0', '6d92ff', '3750b2', '91dff9', 'ab74e7', '3751a1'];
  const front = x > sx ? x : x + w - ridge;
  box(x, y, w, base - y, dark);
  box(front, y, ridge, base - y, main);
  box(x, y, w, 1, rim);
  box(x > sx ? x : x + w - 1, y, 1, Math.floor((base - y) * 0.65), rim);
  if (w > 4 && rand() < 0.76) {
    const ht = int(1, Math.ceil(w * 0.4));
    box(x + 1, y - ht, w - 3, ht, main);
    box(x + 1, y - ht, w - 3, 1, rim);
    if (rand() < 0.75) {
      const antenna = int(4, 16),
        xx = x + int(1, w - 2);
      box(xx, y - ht - antenna, 1, antenna, main);
      dot(xx, y - ht - antenna, 'ff696d');
      if (w > 7) box(xx - 2, y - ht - 4, 1, 6, dark);
    }
  }
  const lamp = pick(windows);
  const spacing = level < 2 ? 2 : 3;
  for (let a = x + 1; a < x + w - 1; a += spacing) {
    for (let b = y + 2; b < base - 1; b += spacing) {
      if (rand() > 0.32) continue;
      const c = rand() < 0.52 ? lamp : pick(windows);
      box(a, b, level > 1 && rand() > 0.5 ? 2 : 1, 1, mix(dark, c, rand() * 0.68 + 0.28));
    }
  }
  if (w >= 7) {
    if (rand() < 0.65) box(x + 1, y + int(1, 3), w - 1, 1, lamp);
    if (rand() < 0.52) {
      const col = pick(['e87f97', '4e89ff', '86edff', '9f6bf6']);
      box(x + w - 3, y + 3, 1, Math.floor((base - y) * 0.45), col);
      box(x + w - 4, y + 3, 1, Math.floor((base - y) * 0.45), mix(dark, col, 0.32));
    }
  }
  if (level < 2) {
    for (let j = 0; j < w * 2; j++)
      box(x + int(-1, w), base + int(0, 10), int(1, 2), 1, mix(dark, lamp, rand() * 0.65));
  }
}
for (let l = 0; l < 3; l++) {
  for (let x = -240; x < 960; ) {
    const w = int(2 + l * 2, 7 + l * 5);
    const k = clamp((Math.abs(x - sx) - 17 - l * 18) / 78);
    const h = int(6, 21 + 14 * l) * k;
    if (k > 0.055) tower(x, Math.floor(123 + 9 * l - h), w, 124 + l * 9, l);
    x += w + int(-1, 1);
  }
}
for (const [x, h, w] of [
  [358, 77, 17],
  [399, 91, 7],
  [378, 84, 12],
  [404, 80, 6],
  [425, 95, 10],
  [539, 88, 11],
  [554, 73, 12],
  [624, 70, 20],
  [646, 44, 14],
  [663, 58, 11],
  [699, 82, 24],
  [748, 51, 19],
  [280, 68, 24],
]) {
  tower(x, h, w, 143, 2);
}
for (const x of [350, 398, 615, 686, 710, 754]) tower(x, int(92, 116), int(12, 26), 156, 3);
// Elevated rail, power lines and an observation platform at the water's edge.
for (const [x, end, y, drop] of [
  [623, 780, 73, 28],
  [655, 789, 62, 31],
  [276, 379, 87, 16],
  [267, 380, 88, 22],
]) {
  for (let i = x; i < end; i++) dot(i, y + Math.sin(((i - x) / (end - x)) * Math.PI) * drop, '121939');
}
for (let i = 0; i < 3; i++) {
  box(297, 141 + i * 2, 165, 1, ['2d3775', '7761be', '1a2148'][i]);
  for (let x = 314; x < 455; x += 13) box(x, 140, 1, 9, '171f4e');
}
for (let x = -240; x < 960; ) {
  const w = int(13, 38);
  if (x < 448 || x > 550) tower(x, int(137, 160), w, 180, 3);
  x += w;
}
shape('070e25', '510,143 531,143 531,139 654,139 654,147 714,147 714,180 493,180 493,160 510,160');
box(509, 141, 178, 5, '101b42');
box(509, 141, 174, 1, '6064bc');
box(509, 142, 115, 1, 'aa6087');
for (let x = 516; x < 680; x += 17) box(x, 145, 2, 10, '273b70');
for (let x = 515; x < 682; x += 28) box(x, 146, 20, 1, '293561');
box(506, 154, 171, 2, '111d49');
for (let i = 0; i < 8; i++)
  box(515 + int(1, 146), int(147, 151), int(1, 3), 1, pick(['f57557', '527fc1', '3d5bad']));
save('dusk');

// Lookout sprite. Two eye poses, four wind poses.
function lookout(pose) {
  init(106, 80);
  const shadow = '060b20',
    black = '080f28',
    fur = '121b3a',
    blue = '354e99',
    rim = '6d91ff',
    peach = 'ffb35d',
    red = 'fc5c28';
  // curled tail
  const tail = [
    [54, 70],
    [60, 72],
    [69, 72],
    [75, 69],
    [78, 63],
    [78, 57],
    [75, 54],
    [71, 54],
    [68, 57],
    [69, 59],
  ];
  for (let l = 0; l < 3; l++)
    for (let i = 1; i < tail.length; i++) {
      const [x, y] = tail[i - 1],
        [a, b] = tail[i];
      const thickness = [8, 6, 4][l];
      line(x + l, y + l, a + l, b + l, [blue, fur, shadow][l], thickness);
    }
  box(71, 54, 6, 1, rim);
  box(80, 64, 3, 2, blue);
  box(69, 57, 1, 3, '576ddc');
  // body and hind leg
  shape(blue, '24,41 50,42 55,49 60,58 64,62 66,68 66,76 63,79 24,79 19,76 19,71 21,53');
  shape(shadow, '25,40 48,42 54,51 60,60 64,65 64,75 61,79 21,79 18,75 23,54 20,49');
  shape(fur, '47,48 51,49 59,62 51,61 45,64 41,71 38,70 40,59');
  shape('233573', '56,61 60,61 64,66 64,73 61,74 61,67 53,64 47,66 50,63');
  box(52, 62, 7, 1, blue);
  // Forepaws and orange rim light
  shape(
    'd46956',
    '21,44 23,44 21,53 24,57 23,64 23,72 20,73 20,76 26,76 26,78 16,78 16,74 19,71 19,63 20,59 18,54 17,56 17,50'
  );
  shape('f59750', '20,43 22,45 19,51 17,50');
  shape('4e2948', '22,49 25,52 28,60 27,69 24,75 22,73 22,63 20,60');
  shape('253267', '30,60 32,58 31,71 28,74 29,77 35,77 35,78 25,78 25,73 29,71');
  shape('343171', '40,57 42,59 40,67 40,73 44,77 37,77 39,72');
  box(16, 77, 46, 2, shadow);
  box(24, 72, 2, 1, 'fc804b');
  box(17, 73, 2, 1, peach);
  box(26, 76, 2, 1, 'b97176');
  box(41, 76, 6, 1, '34336a');
  // Windblown scarf ends
  for (let i = 0; i < 2; i++) {
    for (let x = 0; x < 52 - i * 15; x++) {
      let y = Math.floor(
        42 + Math.sin(1 + x * 0.144 + pose * 0.35) * (1 + Math.min(x, 20) * 0.13) - x * 0.138 + i * (x * 0.35)
      );
      let left = 50 + x;
      const h = i ? 5 : 8;
      let color = Math.sin(1 + x * 0.144 + pose * 0.35) > 0.3 ? 'dd3925' : 'ff762c';
      if (x > 44) y += Math.floor((x - 44) * 0.5);
      box(left, y, 1, h, '87203a');
      box(left, y, 1, h - 2, color);
      box(left, y, 1, 1, i ? 'ff8030' : 'ffb338');
      if (x === 29 - i * 6 || x === 31 - i * 6) box(left, y, 1, h - 2, 'ffd57a');
    }
  }
  // neck scarf
  shape('a42726', '16,36 49,33 55,39 53,48 26,53 17,49 15,45');
  shape(red, '16,38 50,36 52,44 31,49 20,48 16,45');
  shape('ff992b', '16,41 26,44 51,39 48,42 26,47 16,44');
  shape('fdc053', '16,41 27,43 24,45 16,44');
  // head silhouette and ears
  shape(
    '304792',
    '9,5 13,5 24,13 38,12 51,2 55,2 56,18 59,26 58,34 60,36 55,36 52,41 42,44 20,44 10,40 5,34 7,30 7,25 10,19'
  );
  shape(
    shadow,
    '10,6 13,6 25,14 38,13 51,3 54,3 54,19 57,24 56,31 58,35 54,35 50,40 40,43 19,43 10,39 5,34 7,30 7,25 10,19'
  );
  shape(fur, '12,10 22,16 32,15 41,14 52,6 52,22 55,28 53,33 49,38 42,40 45,36 45,26 40,20 25,18 12,22');
  shape('613343', '12,10 20,17 12,21');
  shape('653349', '43,16 51,8 50,19');
  line(47, 14, 50, 11, 'd77063');
  line(13, 13, 16, 16, 'e46751');
  line(10, 5, 13, 5, peach);
  line(9, 6, 9, 19, peach);
  line(13, 6, 23, 13, 'ff9750');
  line(24, 13, 37, 12, 'f79076');
  line(38, 12, 51, 2, 'ff986d');
  line(52, 2, 54, 2, 'ffc678');
  line(55, 3, 55, 17, rim);
  line(55, 17, 58, 24, '93b4ff');
  line(57, 26, 57, 30, blue);
  line(9, 19, 6, 25, 'fc824d');
  box(6, 25, 1, 6, 'ff9856');
  line(5, 34, 10, 39, 'd5683c');
  shape('283564', '37,14 46,8 40,15 42,18 36,16 29,15');
  // amber eyes
  for (const [x, y, w] of [
    [12, 25, 6],
    [31, 24, 8],
  ]) {
    if (pose === 4) {
      box(x, y + 4, w, 2, 'fcab47');
      continue;
    }
    box(x, y + 1, w, 7, 'fc9822');
    box(x + 1, y, w - 2, 9, 'ffca3f');
    box(x + 1, y + 1, w - 2, 4, 'fff492');
    box(x + 2, y + 1, 2, 6, '321525');
    dot(x + 2, y + 1, 'fffcea');
    box(x + 1, y + 9, w - 2, 1, '813344');
  }
  box(22, 33, 3, 1, 'f8a77d');
  dot(23, 34, 'cc6c66');
  box(20, 36, 3, 1, '7e6892');
  box(24, 36, 3, 1, '7e6892');
  dot(23, 35, 'ae80a1');
  line(43, 33, 53, 31, '5767a0');
  line(43, 35, 55, 37, '465579');
  line(11, 33, 1, 32, 'ec9270');
  line(11, 35, 3, 37, 'c88183');
  dot(14, 35, 'da7b69');
  dot(37, 35, '794a65');
  // OP_CAT circular pin
  box(32, 46, 8, 10, '172552');
  box(31, 47, 10, 8, '172552');
  box(32, 48, 8, 6, '3776ff');
  box(33, 47, 6, 8, '3776ff');
  for (const [i, j] of [
    [1, 1],
    [2, 0],
    [3, 0],
    [4, 0],
    [5, 1],
    [5, 2],
    [5, 3],
    [4, 4],
    [1, 2],
    [1, 3],
    [1, 4],
    [2, 5],
    [3, 5],
    [4, 5],
  ])
    dot(32 + i, 48 + j, 'b6f0ff');
  save('lookout-' + pose);
}
for (let i = 0; i < 5; i++) lookout(i);

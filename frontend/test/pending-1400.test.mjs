import test from 'node:test';
import assert from 'node:assert/strict';
import { PendingWindow, projectionTotals, wholeAmount } from '../src/app/components/mempool-block/pending-window.ts';
import { drawForeleg, forelegPose, pawDuration } from '../src/app/dashboard/cat-foreleg.ts';

const rows = Array.from({ length: 231 }, (_, i) => ({ txid: i.toString(16).padStart(6, '0').padStart(64, 'a'), time: 900 - i, fee: 1000 + i, vsize: 100 + i }));
const listOf = (input = rows) => { const list = new PendingWindow(); list.update(input); return list; };

test('every pending row remains reachable beyond the first hundred', () => {
  const list = listOf();
  const result = [...list.visible];
  while (list.end < list.total) { list.page(1); result.push(...list.visible); }
  assert.deepEqual(result, rows);
  list.page(-1);
  assert.equal(list.start, 100);
  list.page(0);
  assert.equal(list.start, 0);
});

test('anchors survive arrivals and removals without retaining a stale row', () => {
  const list = listOf();
  list.page(1);
  const fresh = { ...rows[0], txid: 'b'.repeat(64), time: 950 };
  list.update([fresh, ...rows]);
  assert.equal(list.start, 101);
  assert.equal(list.visible[0], rows[100]);
  list.update(rows.filter((_, i) => i !== 100));
  assert.equal(list.visible[0], rows[101]);
  list.update([fresh]);
  assert.deepEqual(list.visible, [fresh]);
  list.update([]);
  assert.deepEqual(list.visible, []);
});

test('whole txid, abbreviated ID and mixed-case ID all match the original', () => {
  const list = listOf(), last = rows.at(-1);
  for (const term of ['TXID： ' + last.txid.toUpperCase(), list.label(last.txid), list.label(last.txid).replace('…', '...')]) {
    list.filter(term);
    assert.deepEqual(list.visible, [last]);
    assert.equal(list.bytes, last.vsize);
    assert.equal(list.fees, last.fee);
  }
  for (const term of ['txid:', 'abz', last.txid+'f', 'abc…', '…aaa']) {
    list.filter(term); assert.equal(list.invalid,true); assert.equal(list.total,0);
  }
  list.filter('dddd'); assert.equal(list.invalid,false); assert.equal(list.total,0);
});

test('sorting uses exact fee ratios and places missing times last in both directions', () => {
  const a = { ...rows[0], fee: Number.MAX_SAFE_INTEGER - 2, vsize: 10000, time: null };
  const b = { ...rows[1], fee: a.fee + 1, vsize: 10000 };
  const list = listOf([a,b]);
  assert.equal(list.visible[1], a); list.sort('time'); assert.equal(list.visible[1], a);
  list.sort('rate'); assert.equal(list.visible[0], b);
  list.sort('rate'); assert.equal(list.visible[0], a);
  list.sort('fee'); assert.equal(list.visible[0], b);
});

test('CSV covers all matches, keeps sort and distinguishes zero fees from unknown timestamps', () => {
  const list = listOf([{ ...rows[0], time: 0, fee: 0 }, ...rows.slice(1)]);
  list.sort('vsize');
  const csv = list.csv().split('\r\n');
  assert.equal(csv.length, 232);
  assert.ok(csv[1].startsWith(rows.at(-1).txid));
  assert.ok(csv.at(-1).endsWith(',100,0,0,'));
  list.filter(rows[104].txid);
  assert.equal(list.csv().split('\r\n').length, 2);
});

test('a matching sum cannot hide an invalid transaction or a duplicate with different case', () => {
  const tx = rows[0];
  assert.deepEqual(projectionTotals([tx]), {bytes:100, fees:1000});
  for (const change of [{fee: -1}, {fee: '1'}, {vsize: 0}, {vsize: 1.4}, {txid:'f'.repeat(63)}, {fee:NaN}]) {
    assert.equal(projectionTotals([{ ...tx, ...change }]), null);
  }
  assert.equal(projectionTotals([tx, {...tx,txid:tx.txid.toUpperCase()}]), null);
});

test('fee calculator accepts grouped whole amounts and rejects unsafe or ambiguous budgets', () => {
  assert.equal(wholeAmount('１，２０３'), 1203);
  assert.equal(wholeAmount('0'), 0);
  for (const value of ['0，5','12,34','2.00','1e4','¹','12345678901234567','9007199254740992', '-1', ' ', '3 2']) {
    assert.equal(wholeAmount(value), null, value);
  }
});

test('pink only appears on the three toe pads and palm as the paw opens, never on either leg', () => {
  let fills = [], strokes = [];
  const ctx = { globalAlpha: 1, save(){}, restore(){}, beginPath(){}, lineTo(){}, moveTo(){}, scale(){}, translate(){},
    stroke(){ strokes.push(this.strokeStyle); }, fillRect(...rect){ fills.push([this.fillStyle,this.globalAlpha,rect]); } };
  for (let n=0; n<=Math.ceil(pawDuration * 120); ++n) {
    const pose = forelegPose(n/120);
    ctx.globalAlpha = 1;
    fills=[]; strokes=[];
    drawForeleg(ctx,pose);
    assert.deepEqual(strokes, ['#182344','#070c21']);
    const pads = fills.filter(([color]) => color.startsWith('#ff'));
    assert.equal(pads.length, pose.open > 0 ? 5 : 0);
    pads.forEach(([color,opacity,[x,y,w,h]],i) => {
      assert.equal(color, i<3 ? '#ff9dbd' : '#ff89ae');
      assert.equal(opacity,pose.open);
      assert.ok(x>=-4 && y>=-3 && x+w<=4 && y+h<=3);
    });
  }
});

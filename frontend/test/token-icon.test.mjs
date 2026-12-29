import test from 'node:test';
import assert from 'node:assert/strict';
import { tokenMark, mayHaveTokenIcon } from '../src/app/components/token-icon/token-icon.ts';

test('a token mark uses the trimmed ticker, then its name and finally a neutral placeholder', () => {
  assert.deepEqual(tokenMark('  mint ', 'Other'), { label:'mint', initial:'M' });
  assert.deepEqual(tokenMark('  ', '  中文 '), { label:'中文', initial:'中' });
  assert.deepEqual(tokenMark(null, {}), { label:'CAT20', initial:'?' });
  assert.equal(tokenMark('\u200B\u200F a', 'X').initial,'A');
});

test('a fallback shows a complete grapheme including modifiers, joiners, flags and accents', () => {
  for (const s of ['🪙', '👩🏽‍💻', '🇯🇵', '猫', '7️⃣']) {
    assert.equal(tokenMark(s+'abc', null).initial, s);
  }
  assert.equal(tokenMark('e\u0301uro', '').initial, 'É');
});

test('a WebView without Segmenter never splits a supplementary character', async () => {
  const saved = Intl.Segmenter;
  try {
    Intl.Segmenter = undefined;
    const legacy = await import('../src/app/components/token-icon/token-icon.ts?legacy');
    assert.equal(legacy.tokenMark('🪙coin', null).initial, '🪙');
  } finally {
    Intl.Segmenter = saved;
  }
});

test('only known CAT metadata without an icon suppresses an image request', () => {
  assert.equal(mayHaveTokenIcon('0363617451554ca1646e616d65614d'), false);
  assert.equal(mayHaveTokenIcon('0363617451554ca16469636F6E4101'), true);
  for (const value of [undefined, null, {}, '', '03636174', '03636174xx', 'bad', '112233']) {
    assert.equal(mayHaveTokenIcon(value), true);
  }
});

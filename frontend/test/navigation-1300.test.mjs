import test from 'node:test';
import assert from 'node:assert/strict';
import {languageText, matchingLanguages} from '../src/app/components/master-page/language-menu.ts';

const choices = ['en English', 'fr Français French', 'es Español Spanish', 'zh 中文 Chinese', 'ja 日本語 Japanese', 'sl Slovenščina'].map(
  text => ({code: text.slice(0,2), aliases: languageText(text)})
);
const matches = s => matchingLanguages(choices, s).map(o => o.code);

test('match exact locale codes without unrelated substring hits', () => {
  assert.deepEqual(matches('  ＥＮ  '), ['en']);
  assert.deepEqual(matches(' JA '), ['ja']);
});
test('regional, script and numeric locale tags resolve to available translations', () => {
  for (const s of ['zh-CN','zh-Hans','zh_Hant_TW']) assert.deepEqual(matches(s),['zh']);
  assert.deepEqual(matches('es-419'),['es']);
  assert.deepEqual(matches('en-US'),['en']);
  assert.deepEqual(matches('en-bogus'),[]);
});
test('name matches tolerate Latin accents and decomposed spelling', () => {
  for(const s of ['français','francais','franc\u0327ais'])assert.deepEqual(matches(s),['fr']);
  assert.deepEqual(matches('espanol'),['es']);
  assert.deepEqual(matches('slovenscina'),['sl']);
  assert.notEqual(languageText('か'),languageText('が'));
  assert.notEqual(languageText('आ'),languageText('अ'));
});
test('blank filter restores original option order without copying items', () => {
  assert.equal(matchingLanguages(choices, '  '),choices);
  assert.equal(matchingLanguages(choices, '中文')[0],choices[3]);
  assert.deepEqual(matches('不存在的语言'),[]);
});

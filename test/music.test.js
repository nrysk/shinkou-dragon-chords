import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { KEYS, parseChord, formatChord, voiceChord, splitIntoBars } from '../js/music.js';

const data = JSON.parse(readFileSync(new URL('../prompt/chords.json', import.meta.url)));
const all = data.sections.flatMap((s) => s.chords);
const D = KEYS.indexOf('D');
const name = (degree, key) => {
  const { root, quality, bass } = formatChord(parseChord(degree), 'name', KEYS.indexOf(key));
  return root + quality + (bass && `/${bass}`);
};

test('度数をコード名に変換する', () => {
  assert.equal(name('VIIm7b5', 'D'), 'C♯m7(♭5)');
  assert.equal(name('II7/#IV', 'D'), 'E7/G♯');
  assert.equal(name('bVI', 'D'), 'B♭');
  assert.equal(name('IIIdim/bVII', 'D'), 'F♯dim/C');
  assert.equal(name('IV', 'F'), 'B♭');
  assert.equal(name('VII', 'F♯'), 'E♯');
  assert.equal(name('bVI', 'D♭'), 'A');
});

test('構成音が正しい', () => {
  const pitches = (d) => [...new Set(voiceChord(parseChord(d), D).map((n) => n % 12))].sort((a, b) => a - b);
  assert.deepEqual(pitches('I'), [2, 6, 9]);
  assert.deepEqual(pitches('II7/#IV'), [2, 4, 8, 11]);
  assert.deepEqual(pitches('#IIdim7'), [2, 5, 8, 11]);
  assert.equal(voiceChord(parseChord('V/VII'), D)[0] % 12, 1);
});

test('全コードが全キーで4オクターブの鍵盤に収まる', () => {
  for (const { degree } of all) {
    for (let key = 0; key < 12; key++) {
      const notes = voiceChord(parseChord(degree), key);
      assert.equal(new Set(notes).size, notes.length);
      assert.ok(notes.slice(1).every((n, i) => n > notes[i] && n <= 83) && notes[0] >= 36, `${degree} ${KEYS[key]} ${notes}`);
    }
  }
});

test('すべての小節が4拍になる', () => {
  const bars = splitIntoBars(data.sections);
  assert.equal(bars.length, data.totalBeats / 4);
  for (const bar of bars) assert.equal(bar.cells.reduce((sum, c) => sum + c.beats, 0), 4);
  assert.equal(new Set(bars.flatMap((b) => b.cells.map((c) => c.index))).size, all.length);
});

test('未対応のコードはエラーになる', () => {
  assert.throws(() => parseChord('Iadd13'));
});

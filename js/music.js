// 度数表記の解析・コード名への変換・ボイシング。DOMにも音声にも依存しない。

export const KEYS = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];

const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const MAJOR_SCALE = [0, 2, 4, 5, 7, 9, 11];
const SHARP_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const NUMERALS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];

const QUALITIES = {
  '': [0, 4, 7],
  m: [0, 3, 7],
  6: [0, 4, 7, 9],
  7: [0, 4, 7, 10],
  m7: [0, 3, 7, 10],
  M7: [0, 4, 7, 11],
  m7b5: [0, 3, 6, 10],
  dim: [0, 3, 6],
  dim7: [0, 3, 6, 9],
  aug: [0, 4, 8],
  sus4: [0, 5, 7],
  '7sus4': [0, 5, 7, 10],
  '7omit5': [0, 4, 10],
};

const mod12 = (n) => ((n % 12) + 12) % 12;

function parseDegree(accidental, numeral) {
  const step = NUMERALS.indexOf(numeral);
  const shift = { b: -1, '': 0, '#': 1 }[accidental];
  return { step, shift, semitones: mod12(MAJOR_SCALE[step] + shift) };
}

/** "II7/#IV" のような度数表記を { root, quality, bass } に分解する */
export function parseChord(text) {
  const m = /^([b#]?)(VII|VI|IV|V|III|II|I)([^/]*)(?:\/([b#]?)(VII|VI|IV|V|III|II|I))?$/.exec(text);
  if (!m || !Object.hasOwn(QUALITIES, m[3])) throw new Error(`未対応のコードです: ${text}`);
  return {
    root: parseDegree(m[1], m[2]),
    quality: m[3],
    bass: m[5] ? parseDegree(m[4], m[5]) : null,
  };
}

const degreeText = ({ step, shift }) => ['♭', '', '♯'][shift + 1] + NUMERALS[step];

function noteText({ step, semitones }, key) {
  const letter = (LETTERS.indexOf(KEYS[key][0]) + step) % 7;
  const pitch = mod12(key + semitones);
  const shift = mod12(pitch - MAJOR_SCALE[letter] + 6) - 6;
  // ダブルシャープ・ダブルフラットは読みやすい異名同音にする
  return Math.abs(shift) > 1 ? SHARP_NAMES[pitch] : LETTERS[letter] + ['♭', '', '♯'][shift + 1];
}

/** 表示用の { root, quality, bass } を返す。notation は 'degree' か 'name' */
export function formatChord(chord, notation, key) {
  const text = notation === 'degree' ? degreeText : (d) => noteText(d, key);
  return {
    root: text(chord.root),
    quality: chord.quality.replace('b5', '(♭5)').replace('omit5', '(omit5)'),
    bass: chord.bass ? text(chord.bass) : '',
  };
}

const BASS_LOWEST = 40; // E2
const UPPER_CENTER = 64; // E4

/** 鳴らすMIDIノート番号。低音1つ + 中央付近に密集させたコードトーン */
export function voiceChord(chord, key) {
  const bassPitch = key + (chord.bass ?? chord.root).semitones;
  const bass = BASS_LOWEST + mod12(bassPitch - BASS_LOWEST);

  const pitches = QUALITIES[chord.quality].map((i) => mod12(key + chord.root.semitones + i));
  const average = (notes) => notes.reduce((a, b) => a + b) / notes.length;
  let best = null;
  for (let i = 0; i < pitches.length; i++) {
    for (const octave of [48, 60]) {
      const notes = [octave + pitches[i]];
      for (let j = 1; j < pitches.length; j++) {
        const previous = notes[j - 1];
        notes.push(previous + mod12(pitches[(i + j) % pitches.length] - previous));
      }
      const distance = Math.abs(average(notes) - UPPER_CENTER);
      if (!best || distance < best.distance) best = { notes, distance };
    }
  }
  return [bass, ...best.notes];
}

/** 全コードを小節ごとに並べる。小節をまたぐコードは分割し、2つ目以降を tied にする */
export function splitIntoBars(sections, beatsPerBar = 4) {
  const bars = [];
  let index = 0;
  for (const section of sections) {
    for (const chord of section.chords) {
      const end = chord.startBeat + chord.beats;
      for (let beat = chord.startBeat; beat < end; ) {
        const bar = Math.floor(beat / beatsPerBar);
        const next = Math.min(end, (bar + 1) * beatsPerBar);
        bars[bar] ??= { name: null, cells: [] };
        if (beat === section.startBeat) bars[bar].name = section.name;
        bars[bar].cells.push({ index, beats: next - beat, tied: beat > chord.startBeat });
        beat = next;
      }
      index++;
    }
  }
  return bars;
}

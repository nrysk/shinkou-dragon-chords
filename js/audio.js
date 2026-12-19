// Web Audio による合成音源。鳴っている音は voices が唯一の情報源。

// partials: 倍音の強さ / detune: 重ねる発振器のずれ(セント)
// filter: 明るさの[開始, 到達]（基音に対する倍率） / attack, decay, release: 時定数(秒)
// sustain: 減衰後に残る音量の割合（0なら自然に消える）
export const INSTRUMENTS = {
  piano: {
    label: 'ピアノ',
    partials: [1, 0.5, 0.28, 0.16, 0.1, 0.06, 0.04, 0.02],
    detune: [0], filter: [8, 2.5], level: 0.16, attack: 0.004, decay: 1.3, sustain: 0, release: 0.04,
  },
  epiano: {
    label: 'エレピ',
    partials: [1, 0.12, 0.04],
    detune: [0, 4], filter: [12, 6], level: 0.085, attack: 0.004, decay: 1.6, sustain: 0, release: 0.06,
    fm: { ratio: 7, depth: 2.5, decay: 0.09 },
  },
  organ: {
    label: 'オルガン',
    partials: [1, 0.8, 0.6, 0.45, 0, 0.25, 0, 0.3],
    detune: [0], filter: [12, 12], level: 0.13, attack: 0.008, decay: 0.1, sustain: 0.9, release: 0.025,
  },
  strings: {
    label: 'ストリングス',
    partials: Array.from({ length: 20 }, (_, i) => 1 / (i + 1)),
    detune: [-9, 0, 8], filter: [3, 6], level: 0.1, attack: 0.07, decay: 0.5, sustain: 0.85, release: 0.1,
  },
  chip: {
    label: '8bit',
    partials: Array.from({ length: 31 }, (_, i) => (i % 2 ? 0 : 1 / (i + 1))), // 矩形波
    detune: [0], filter: [40, 40], level: 0.1, attack: 0.002, decay: 0.15, sustain: 0.6, release: 0.01,
  },
};

let ctx = null;
let output;
let instrument = 'piano';
const waves = new Map();
const voices = new Set();

/** 初回のユーザー操作で呼ぶ（自動再生制限のため） */
export function unlock() {
  if (!ctx) {
    ctx = new AudioContext();
    output = new DynamicsCompressorNode(ctx, { threshold: -14, ratio: 4 });
    output.connect(ctx.destination);
  }
  if (ctx.state !== 'running') ctx.resume();
}

/** 次に鳴らす音から有効になる */
export function setInstrument(name) {
  instrument = name;
}

function waveOf(tone) {
  if (!waves.has(tone)) {
    const harmonics = new Float32Array([0, ...tone.partials]);
    waves.set(tone, ctx.createPeriodicWave(new Float32Array(harmonics.length), harmonics));
  }
  return waves.get(tone);
}

export const now = () => ctx?.currentTime ?? 0;

/** 1音を鳴らす。end を省略すると release() されるまで伸ばす */
export function playNote(midi, { start = now(), end = Infinity } = {}) {
  const tone = INSTRUMENTS[instrument];
  const frequency = 440 * 2 ** ((midi - 69) / 12);
  const level = tone.level * (midi < 52 ? 1.6 : 1); // 低音は聞こえにくいので持ち上げる

  const gain = new GainNode(ctx, { gain: 0 });
  gain.connect(output);
  gain.gain.setTargetAtTime(level, start, tone.attack);
  const decayStart = start + tone.attack * 5;
  if (decayStart < end) gain.gain.setTargetAtTime(level * tone.sustain, decayStart, tone.decay);

  const filter = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: frequency * tone.filter[0], Q: 0.3 });
  filter.frequency.setTargetAtTime(frequency * tone.filter[1], start, 0.35);
  filter.connect(gain);

  const oscillators = tone.detune.map((detune) => {
    const osc = new OscillatorNode(ctx, { frequency, detune });
    osc.setPeriodicWave(waveOf(tone));
    osc.connect(filter);
    return osc;
  });
  if (tone.fm) {
    // 打鍵の瞬間だけ倍音を揺らし、金属的なアタックを作る
    const modulator = new OscillatorNode(ctx, { frequency: frequency * tone.fm.ratio });
    const depth = new GainNode(ctx, { gain: frequency * tone.fm.depth });
    depth.gain.setTargetAtTime(0, start, tone.fm.decay);
    modulator.connect(depth).connect(oscillators[0].frequency);
    oscillators.push(modulator);
  }

  const voice = { midi, start, end, oscillators, gain, fade: tone.release };
  voices.add(voice);
  oscillators[0].onended = () => {
    voices.delete(voice);
    gain.disconnect();
  };
  for (const osc of oscillators) osc.start(start);
  if (end !== Infinity) fadeOut(voice, end);
  return voice;
}

function fadeOut(voice, time) {
  voice.gain.gain.setTargetAtTime(0, time, voice.fade);
  for (const osc of voice.oscillators) osc.stop(time + voice.fade * 7);
}

export function release(voice) {
  if (!voices.has(voice)) return;
  const time = now();
  if (voice.end <= time) return; // すでに余韻に入っている
  voice.end = time;
  voice.gain.gain.cancelScheduledValues(time);
  if (voice.start > time) voices.delete(voice);
  fadeOut(voice, time);
}

/** いま鳴っているMIDIノート番号 */
export function soundingNotes() {
  const time = now();
  const notes = new Set();
  for (const v of voices) if (v.start <= time && time < v.end) notes.add(v.midi);
  return notes;
}

export const hasVoices = () => voices.size > 0;

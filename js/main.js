import { KEYS, parseChord, formatChord, voiceChord, splitIntoBars } from './music.js';
import * as audio from './audio.js';

const $ = (id) => document.getElementById(id);
const KEYBOARD_LOWEST = 36; // C2
const KEYBOARD_KEYS = 48; // 4オクターブ
const PREVIEW_SECONDS = 1.2;

const score = $('score');
const keySelect = $('key');
const playButton = $('play');
const actionBar = document.querySelector('.action-bar');
const player = document.querySelector('.player');

const state = {
  notation: 'degree',
  key: 0,
  cursor: null, // 最後にクリックしたコード（再生の開始位置）
  shown: 0, // フッターに表示中のコード
  sounding: null, // 譜面上で光らせているコード
};
let chords = []; // { chord, beats, cells: HTMLElement[] }
let secondsPerBeat;
const pianoKeys = new Map(); // midi -> HTMLElement

// ---- 表示 ----

function chordHTML({ chord }) {
  const { root, quality, bass } = formatChord(chord, state.notation, state.key);
  const html = `<span class="chord"><b>${root}</b><span class="quality">${quality}</span>${
    bass ? `<span class="bass">/${bass}</span>` : ''}</span>`;
  // ♭♯は全角幅の字形なので、CSSで詰められるように包む
  return html.replace(/[♭♯]/g, '<span class="accidental">$&</span>');
}

function renderScore(bars) {
  bars.forEach((bar, i) => {
    const el = document.createElement('section');
    el.className = 'bar';
    el.setAttribute('aria-label', `${i + 1}小節目`);
    const head = document.createElement('div');
    head.className = 'bar-head';
    head.innerHTML = `<span class="bar-number">${i + 1}</span>`;
    if (bar.name) {
      const name = document.createElement('h2');
      name.textContent = bar.name;
      head.append(name);
    }
    const body = document.createElement('div');
    body.className = 'bar-body';
    body.style.gridTemplateColumns = bar.cells
      .map((c) => `minmax(min-content, ${c.beats * 2}fr)`).join(' ');
    for (const cell of bar.cells) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'cell';
      button.classList.toggle('is-tied', cell.tied);
      button.addEventListener('click', () => selectChord(cell.index));
      chords[cell.index].cells.push(button);
      body.append(button);
    }
    el.append(head, body);
    score.append(el);
  });
}

function renderLabels() {
  for (const c of chords) for (const cell of c.cells) cell.innerHTML = chordHTML(c);
  renderNow();
}

const renderNow = () => { $('now').innerHTML = chordHTML(chords[state.shown]); };

function setSounding(index) {
  if (index === state.sounding) return;
  chords[state.sounding]?.cells.forEach((c) => c.classList.remove('is-sounding'));
  chords[index]?.cells.forEach((c) => c.classList.add('is-sounding'));
  state.sounding = index;
  if (index !== null) {
    state.shown = index;
    renderNow();
  }
}

// ---- 発音と再生 ----

let queue = []; // 発音を予約したコード { index, start, end, voices }
let playback = null; // { next, time, timer }

function scheduleChord(index, start, end) {
  const voices = voiceChord(chords[index].chord, state.key)
    .map((midi) => audio.playNote(midi, { start, end }));
  queue.push({ index, start, end, voices });
  requestFrame();
}

function silence() {
  for (const item of queue) item.voices.forEach(audio.release);
  queue = [];
}

function selectChord(index) {
  audio.unlock();
  chords[state.cursor]?.cells.forEach((c) => c.classList.remove('is-cursor'));
  chords[index].cells.forEach((c) => c.classList.add('is-cursor'));
  state.cursor = index;
  if (playback) {
    startPlayback(index); // 再生中はその位置へ移動
  } else {
    silence();
    const start = audio.now() + 0.01;
    scheduleChord(index, start, start + PREVIEW_SECONDS);
  }
}

function startPlayback(index) {
  stopPlayback();
  audio.unlock();
  playback = { next: index, time: audio.now() + 0.06, timer: setInterval(pump, 25) };
  playButton.classList.add('is-playing');
  $('play-label').textContent = '停止';
  scrollToChord(index, true);
  pump();
}

function stopPlayback() {
  if (playback) clearInterval(playback.timer);
  playback = null;
  silence();
  playButton.classList.remove('is-playing');
  $('play-label').textContent = '再生';
}

/** 少し先までのコードを予約する。裏のタブではタイマーが1秒間隔に落ちるので長めに取る */
function pump() {
  const horizon = audio.now() + (document.hidden ? 2.5 : 0.15);
  while (playback.next < chords.length && playback.time < horizon) {
    const duration = chords[playback.next].beats * secondsPerBeat;
    // 同じ音が続いても弾き直しが分かるよう、わずかに短く切る
    scheduleChord(playback.next, playback.time, playback.time + duration - 0.03);
    playback.time += duration;
    playback.next++;
  }
  if (playback.next >= chords.length && audio.now() >= playback.time) stopPlayback();
}

// ---- 描画ループ（音が残っている間だけ回す） ----

let frame = 0;
let litNotes = new Set();

function requestFrame() {
  frame ||= requestAnimationFrame(drawFrame);
}

function drawFrame() {
  frame = 0;
  const time = audio.now();
  queue = queue.filter((item) => item.end > time);
  const current = queue.find((item) => item.start <= time);
  // コード間のわずかな隙間では前のコードを光らせたままにする
  if (current) {
    const previous = state.sounding;
    setSounding(current.index);
    if (playback && previous !== current.index) scrollToChord(current.index, false, previous);
  } else if (!queue.length && !playback) {
    setSounding(null);
  }

  const notes = audio.soundingNotes();
  for (const midi of litNotes) if (!notes.has(midi)) pianoKeys.get(midi)?.classList.remove('is-lit');
  for (const midi of notes) pianoKeys.get(midi)?.classList.add('is-lit');
  litNotes = notes;

  if (playback || queue.length || audio.hasVoices()) requestFrame();
  else setSounding(null);
}

function isVisible(index) {
  const rect = chords[index].cells[0].getBoundingClientRect();
  return rect.top >= actionBar.getBoundingClientRect().bottom
    && rect.bottom <= player.getBoundingClientRect().top;
}

/** 再生位置を画面内に保つ。ユーザーが自分で別の場所へスクロールしたときは追いかけない */
function scrollToChord(index, force, previous = null) {
  if (isVisible(index)) return;
  if (!force && previous !== null && !isVisible(previous)) return;
  const top = chords[index].cells[0].closest('.bar').getBoundingClientRect().top;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  scrollBy({ top: top - actionBar.offsetHeight - 24, behavior: reduced ? 'auto' : 'smooth' });
}

// ---- 鍵盤 ----

function renderKeyboard() {
  const keyboard = $('keyboard');
  const names = ['ド', 'ド♯', 'レ', 'レ♯', 'ミ', 'ファ', 'ファ♯', 'ソ', 'ソ♯', 'ラ', 'ラ♯', 'シ'];
  let whites = 0;
  for (let i = 0; i < KEYBOARD_KEYS; i++) {
    const midi = KEYBOARD_LOWEST + i;
    const black = names[i % 12].endsWith('♯');
    const key = document.createElement('button');
    key.type = 'button';
    key.className = black ? 'piano-key black' : 'piano-key white';
    key.dataset.midi = midi;
    key.setAttribute('aria-label', `${names[i % 12]}${Math.floor(midi / 12) - 1}`);
    key.style.setProperty('--position', whites);
    if (!black) whites++;
    pianoKeys.set(midi, key);
    keyboard.append(key);
  }
  keyboard.style.setProperty('--whites', whites);

  // 押している間鳴らす。なぞると続けて弾ける。マルチタッチにも対応
  const held = new Map(); // pointerId -> { midi, voice }
  const press = (id, midi) => {
    if (held.get(id)?.midi === midi) return;
    lift(id);
    if (midi === null) {
      held.set(id, { midi, voice: null });
      return;
    }
    audio.unlock();
    held.set(id, { midi, voice: audio.playNote(midi) });
    requestFrame();
  };
  const lift = (id) => {
    const voice = held.get(id)?.voice;
    if (voice) audio.release(voice);
    held.delete(id);
  };
  const midiAt = (event) => {
    const key = document.elementFromPoint(event.clientX, event.clientY)?.closest('.piano-key');
    return key ? Number(key.dataset.midi) : null;
  };
  keyboard.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    keyboard.setPointerCapture(event.pointerId);
    press(event.pointerId, midiAt(event));
  });
  keyboard.addEventListener('pointermove', (event) => {
    if (held.has(event.pointerId)) press(event.pointerId, midiAt(event));
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    keyboard.addEventListener(type, (event) => lift(event.pointerId));
  }
  // キーボード操作・支援技術からのクリック（ポインター由来は detail > 0）
  keyboard.addEventListener('click', (event) => {
    const key = event.target.closest('.piano-key');
    if (!key || event.detail > 0) return;
    audio.unlock();
    audio.playNote(Number(key.dataset.midi), { end: audio.now() + 0.6 });
    requestFrame();
  });
}

// ---- 操作 ----

function setKey(key) {
  state.key = (key + 12) % 12;
  keySelect.value = state.key;
  renderLabels();
}

function bindControls() {
  playButton.addEventListener('click', () => {
    if (playback) stopPlayback();
    else startPlayback(state.cursor ?? 0);
  });
  for (const radio of document.querySelectorAll('[name="notation"]')) {
    radio.addEventListener('change', () => {
      state.notation = radio.value;
      renderLabels();
    });
  }
  const instrumentSelect = $('instrument');
  for (const [name, { label }] of Object.entries(audio.INSTRUMENTS)) {
    instrumentSelect.add(new Option(label, name));
  }
  instrumentSelect.addEventListener('change', () => audio.setInstrument(instrumentSelect.value));
  keySelect.addEventListener('change', () => setKey(Number(keySelect.value)));
  $('key-down').addEventListener('click', () => setKey(state.key - 1));
  $('key-up').addEventListener('click', () => setKey(state.key + 1));
}

async function init() {
  renderKeyboard();
  const response = await fetch('prompt/chords.json');
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data = await response.json();

  secondsPerBeat = 60 / data.bpm;
  chords = data.sections.flatMap((s) => s.chords)
    .map(({ degree, beats }) => ({ chord: parseChord(degree), beats, cells: [] }));
  renderScore(splitIntoBars(data.sections));

  const originalKey = KEYS.indexOf(data.key.split(' ')[0].replace('b', '♭').replace('#', '♯'));
  KEYS.forEach((name, i) => {
    keySelect.add(new Option(i === originalKey ? `${name}（原曲）` : name, i));
  });
  setKey(originalKey);
  // リロード時にブラウザが復元した選択に合わせる
  state.notation = document.querySelector('[name="notation"]:checked').value;
  renderLabels();
  bindControls();
  playButton.disabled = false;
}

init().catch((error) => {
  console.error(error);
  score.innerHTML = '<p class="error">コードデータを読み込めませんでした。ページを再読み込みしてください。</p>';
});

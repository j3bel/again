'use strict';

// Makes a copy of a song with its trim and a gentle fade built in, as a WAV:
// the one format a web page can write by itself.

const FADE_IN = 1;               // seconds
const FADE_OUT = 3;
const LONGEST_FADED = 8 * 60;    // longer songs need too much memory on a phone

function soundLength(sound) {
  return new Promise((resolve, reject) => {
    const probe = new Audio();
    const url = URL.createObjectURL(sound);
    const finish = (action, value) => {
      clearTimeout(timer);
      probe.onloadedmetadata = probe.onerror = null;
      probe.removeAttribute('src');
      URL.revokeObjectURL(url);
      action(value);
    };
    const timer = setTimeout(() => finish(reject, new Error('no answer')), 10000);
    probe.onloadedmetadata = () => finish(resolve, probe.duration);
    probe.onerror = () => finish(reject, new Error('unreadable'));
    probe.preload = 'metadata';
    probe.src = url;
    probe.load();
  });
}

async function fadedCopy(sound, start, end) {
  if (!((await soundLength(sound)) <= LONGEST_FADED)) throw new Error('too long');
  const decoder = new OfflineAudioContext(2, 1, 44100);
  const music = await decoder.decodeAudioData(await sound.arrayBuffer());
  const rate = music.sampleRate;
  const first = Math.min(Math.round(start * rate), music.length);
  const last = end ? Math.min(Math.round(end * rate), music.length) : music.length;
  const frames = last - first;
  if (frames < rate / 2) throw new Error('too short');
  const channels = Math.min(music.numberOfChannels, 2);
  const from = Array.from({ length: channels }, (_, c) => music.getChannelData(c));

  // Very short clips get shorter fades, so there's still a song in the middle.
  const fadeIn = Math.min(FADE_IN * rate, frames / 4);
  const fadeOut = Math.min(FADE_OUT * rate, frames / 4);
  const smooth = (x) => (x >= 1 ? 1 : 0.5 - 0.5 * Math.cos(Math.PI * x));

  const out = new Int16Array(frames * channels);
  for (let i = 0; i < frames; i += 1) {
    const volume = smooth(i / fadeIn) * smooth((frames - 1 - i) / fadeOut);
    for (let c = 0; c < channels; c += 1) {
      out[i * channels + c] = Math.max(-1, Math.min(1, from[c][first + i] * volume)) * 32767;
    }
    // Pause for breath every few seconds of music, so taps stay quick.
    if (i % 262144 === 262143) await new Promise((resolve) => { setTimeout(resolve); });
  }

  const text = (word) => new DataView(new TextEncoder().encode(word).buffer).getUint32(0, true);
  const header = record([[4, text('RIFF')], [4, 36 + out.byteLength], [4, text('WAVE')],
    [4, text('fmt ')], [4, 16], [2, 1], [2, channels], [4, rate], [4, rate * channels * 2],
    [2, channels * 2], [2, 16], [4, text('data')], [4, out.byteLength]]);
  return new Blob([header, out], { type: 'audio/wav' });
}

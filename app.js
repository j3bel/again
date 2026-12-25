'use strict';

const APP_VERSION = 5; // bump together with VERSION in sw.js

const EMOJIS = ['🦄', '🐻', '🚌', '⭐', '🐸', '🌈', '🦁', '🐟', '🚀', '🐰', '🦆', '🌙',
  '❄️', '🦖', '🐝', '👑', '🐶', '🐱', '🍎', '🎈', '🚂', '🦋', '🌻', '💃'];
const COLORS = ['#ff8a78', '#ffd04a', '#6fdc9a', '#6cc8ff', '#c3a1ff', '#ff9fd0', '#ffab5c', '#7fe3dc'];

const $ = (id) => document.getElementById(id);

// ---------- The phone's database ----------
// `songs` holds names and pictures, `audio` the sound itself (same id), so
// renaming a song never rewrites its sound.

let db;

function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('again-music', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('songs', { keyPath: 'id' });
      request.result.createObjectStore('audio');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// Runs `work(songsStore, audioStore)` and waits until it is really saved.
// If `work` returns a request, its result is handed back.
function database(mode, work) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['songs', 'audio'], mode);
    const request = work(tx.objectStore('songs'), tx.objectStore('audio'));
    tx.oncomplete = () => resolve(request && request.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

// ---------- State ----------

let songs = [];             // in the order shown
const urls = new Map();     // song id -> link to its sound, ready before it's tapped
const pictures = new Map(); // song id -> link to its photo
let currentId = localStorage.getItem('again-song');
let repeat = localStorage.getItem('again-repeat') === 'all' ? 'all' : 'one';
let group = localStorage.getItem('again-group') || ''; // '' = all songs
let editing = false;

const audio = new Audio();
audio.preload = 'auto';
let loadedId = null;   // the song `audio` holds now
let retried = false;   // one automatic retry per song start

const currentSong = () => songs.find((s) => s.id === currentId);
const groupsOf = (song) => song.groups || []; // songs from version 1 have none
const allGroups = () => [...new Set(songs.flatMap(groupsOf))].sort((a, b) => a.localeCompare(b));
// The songs on screen, which are also the ones "Next" and "Repeat all" go through.
const playlist = () => (group ? songs.filter((s) => groupsOf(s).includes(group)) : songs);

// ---------- Playing ----------

let startAt = 0; // where to begin once the song is open
// What `audio` holds: which part of that file to play, and how far into the
// original song the file begins (a faded copy begins at the trimmed start).
let loaded = { url: '', start: 0, end: null, offset: 0, trim: '' };

const trimOf = (song) => `${song.start || 0}-${song.end || ''}`;

// The faded copy if it's ready and still matches the trim, else the original.
function sourceOf(song) {
  const copy = faded.get(song.id);
  const trim = trimOf(song);
  if (fadeOn && copy && copy.trim === trim) {
    return { url: copy.url, start: 0, end: null, offset: song.start || 0, trim };
  }
  return { url: urls.get(song.id), start: song.start || 0, end: song.end || null, offset: 0, trim };
}

// `at` is in seconds of the original song.
function load(song, at = song.start || 0) {
  loadedId = song.id;
  loaded = sourceOf(song);
  startAt = Math.max(0, at - loaded.offset);
  audio.src = loaded.url;
  setLoop();
}

// After a trim changed: carry on from the same spot, or from the new start.
function applyTrim() {
  const song = loadedSong();
  if (!song || loaded.trim === trimOf(song)) return;
  const at = audio.currentTime + loaded.offset;
  const from = song.start || 0;
  const wasPlaying = !audio.paused;
  load(song, at < from || (song.end && at > song.end) ? from : at);
  if (wasPlaying) startAudio();
}

// Runs before any sound comes out, so a trimmed start is never heard.
audio.addEventListener('loadedmetadata', () => {
  if (startAt && startAt < audio.duration - 0.5) audio.currentTime = startAt;
});

// Trimmed songs keep their whole file; `start` / `end` (seconds) say what to play.
const loadedSong = () => songs.find((s) => s.id === loadedId);
const startOfSong = () => (loaded.start < audio.duration - 0.5 ? loaded.start : 0);
const endOfSong = () => Math.min(loaded.end || Infinity, audio.duration || Infinity);

function repeating() {
  // With one song there's nothing else to move on to.
  const list = playlist();
  const onlyOne = list.length === 1 && list[0].id === loadedId;
  return !sleepIsUp() && (repeat === 'one' || onlyOne);
}

// The phone's own looping is smoothest, but always plays the whole file:
// trimmed songs go round through songFinished() instead, and so does a song
// whose faded copy has just become ready, to switch over between repeats.
function setLoop() {
  const song = loadedSong();
  audio.loop = !!song && repeating() && !loaded.start && !loaded.end && sourceOf(song).url === loaded.url;
}

function songFinished() {
  if (sleepIsUp()) {
    audio.pause();
    audio.currentTime = startOfSong();
    setSleep(0); // and stay quiet
  } else if (repeating()) {
    const song = loadedSong();
    if (song && sourceOf(song).url !== loaded.url) load(song);
    else audio.currentTime = startOfSong();
    if (audio.paused) startAudio();
  } else step(1);
}

// Stops at a trimmed end. The phone only reports the time about 4 times a
// second, so the last moment is timed exactly.
let endTimer;
function checkEnd() {
  clearTimeout(endTimer);
  const { end } = loaded;
  if (!end || audio.paused || audio.seeking) return;
  const left = end - audio.currentTime;
  if (left <= 0.01) songFinished();
  else if (left < 0.6) endTimer = setTimeout(checkEnd, left * 1000);
}

// Everything here happens straight away, with no waiting on the database:
// iPhone only lets the next song start on the lock screen if there's no gap.
function play(song) {
  // The timer ran out while nothing was playing: it has done its job.
  if (sleepIsUp() && audio.paused) setSleep(0);
  const isNew = song.id !== currentId;
  currentId = song.id;
  localStorage.setItem('again-song', song.id);
  if (loadedId !== song.id) {
    retried = false;
    load(song);
  }
  startAudio();
  if (isNew) markCurrent();
  showOnLockScreen(song);
}

function startAudio() {
  audio.play().catch((error) => {
    // AbortError = another song was tapped before this one began.
    // NotSupportedError also fires the 'error' event, handled below.
    if (error.name === 'NotAllowedError') toast('Tap play to start');
  });
}

function toggle() {
  const list = playlist();
  const song = list.find((s) => s.id === currentId) || list[0];
  if (!song) return;
  if (audio.paused) play(song);
  else audio.pause();
}

function step(by) {
  const list = playlist();
  if (!list.length) return;
  const at = list.findIndex((s) => s.id === currentId);
  const to = at < 0 ? 0 : (at + by + list.length) % list.length; // -1: playing song is in another group
  const song = list[to];
  if (song.id === loadedId) audio.currentTime = startOfSong();
  play(song);
}

audio.addEventListener('ended', () => { // never fires while looping
  if (audio.ended) songFinished(); // false if a trimmed end got there first
});

// After a long time in the background, iPhone can drop its hold on the sound.
// Fetch it again from the database and carry on from the same place.
audio.addEventListener('error', async () => {
  const song = songs.find((s) => s.id === loadedId);
  if (!song) return;
  if (retried) {
    toast(`Couldn't play "${song.name}"`);
    return;
  }
  retried = true;
  const at = (audio.currentTime || startAt) + loaded.offset;
  try {
    await loadSound(song.id);
  } catch {
    toast(`Couldn't play "${song.name}"`);
    return;
  }
  if (loadedId !== song.id) return;
  load(song, at);
  startAudio();
});

for (const type of ['play', 'pause']) {
  audio.addEventListener(type, () => {
    document.body.classList.toggle('playing', !audio.paused);
    $('play').setAttribute('aria-label', audio.paused ? 'Play' : 'Pause');
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = audio.paused ? 'paused' : 'playing';
  });
}

audio.addEventListener('timeupdate', () => {
  const ring = document.querySelector('.current .ring');
  const from = startOfSong();
  if (ring) ring.style.setProperty('--p', audio.duration ? Math.max(0, (audio.currentTime - from) / (endOfSong() - from)) : 0);
  checkSleep();
  checkEnd();
});

// ---------- Sleep timer ----------
// When the time is up the song stops looping, so it plays to its end and the
// 'ended' handler above leaves it quiet. Checked while the sound plays, since
// that keeps going on the lock screen when ordinary timers may not.

const SLEEP_MINUTES = [15, 30, 60];
const LONG_WAIT = 10 * 60; // seconds: don't wait for the end of an hour of rain sounds
let sleepAt = 0;           // the moment the time is up; 0 = timer off

function sleepIsUp() {
  return sleepAt > 0 && Date.now() >= sleepAt;
}

function setSleep(minutes) {
  sleepAt = minutes ? Date.now() + minutes * 60000 : 0;
  setLoop();
  showSleep();
}

function checkSleep() {
  if (!sleepAt) return;
  if (sleepIsUp()) {
    if (audio.paused && !audio.ended) setSleep(0);
    else if (endOfSong() - audio.currentTime > LONG_WAIT) {
      audio.pause();
      setSleep(0);
    } else setLoop();
  }
  showSleep();
}
setInterval(checkSleep, 5000); // keeps the minutes right while paused

function showSleep() {
  const left = Math.ceil((sleepAt - Date.now()) / 60000);
  const text = !sleepAt ? 'Sleep' : left > 0 ? `${left} min` : 'Last song';
  if ($('sleep').textContent !== text) $('sleep').textContent = text;
  $('sleep').setAttribute('aria-label', sleepAt ? `Sleep timer: ${text}` : 'Sleep timer');
  $('sleep').classList.toggle('on', sleepAt > 0);
}

$('sleep-choices').append(...SLEEP_MINUTES.map((minutes) => {
  const button = element('button', 'big', `${minutes} min`);
  button.type = 'button';
  button.addEventListener('click', () => {
    setSleep(minutes);
    $('sleep-sheet').close();
  });
  return button;
}));
$('sleep').addEventListener('click', () => {
  $('sleep-off').disabled = !sleepAt;
  $('sleep-off').hidden = !sleepAt;
  $('sleep-sheet').showModal();
});
$('sleep-off').addEventListener('click', () => { setSleep(0); $('sleep-sheet').close(); });
$('sleep-close').addEventListener('click', () => $('sleep-sheet').close());

// Name and buttons on the lock screen, in the car and on headphones.
function showOnLockScreen(song) {
  if (!('mediaSession' in navigator)) return;
  const icon = { src: new URL('icons/icon-512.png', location.href).href, sizes: '512x512', type: 'image/png' };
  const photo = pictures.get(song.id);
  navigator.mediaSession.metadata = new MediaMetadata({
    title: song.name,
    artist: 'Again!',
    artwork: [photo ? { src: photo, sizes: '512x512', type: 'image/jpeg' } : icon],
  });
}
if ('mediaSession' in navigator) {
  navigator.mediaSession.setActionHandler('play', toggle);
  navigator.mediaSession.setActionHandler('pause', () => audio.pause());
  navigator.mediaSession.setActionHandler('nexttrack', () => step(1));
  navigator.mediaSession.setActionHandler('previoustrack', () => step(-1));
}

function showRepeat() {
  const one = repeat === 'one';
  $('mode').innerHTML = `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="fill:none" aria-hidden="true">
      <path d="M17 2.5l3.5 3.5L17 9.5M3.5 11V9a3 3 0 0 1 3-3h14M7 21.5L3.5 18 7 14.5M20.5 13v2a3 3 0 0 1-3 3h-14"/>
      ${one ? '<path d="M11 10.6l1.3-.8v4.6"/>' : ''}
    </svg>
    <span>${one ? 'Repeat this song' : group ? 'Repeat this group' : 'Repeat all songs'}</span>`;
}

$('mode').addEventListener('click', () => {
  repeat = repeat === 'one' ? 'all' : 'one';
  localStorage.setItem('again-repeat', repeat);
  setLoop();
  showRepeat();
});
$('play').addEventListener('click', toggle);
$('next').addEventListener('click', () => step(1));

// ---------- Drawing the songs ----------

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function disc(song) {
  const node = element('span', 'disc');
  if (pictures.has(song.id)) {
    const img = element('img');
    img.src = pictures.get(song.id);
    img.alt = '';
    node.append(img);
  } else {
    node.textContent = song.emoji;
    node.setAttribute('aria-hidden', 'true');
  }
  return node;
}

function tile(song) {
  const button = element('button', 'tile');
  button.type = 'button';
  button.dataset.id = song.id;
  button.style.setProperty('--color', song.color);
  const ring = element('span', 'ring');
  ring.append(disc(song));
  button.append(ring, element('span', 'name', song.name));
  // Tapping the playing song pauses it; tapping again carries on.
  button.addEventListener('click', () => (song.id === currentId ? toggle() : play(song)));
  return button;
}

function editRow(song, index) {
  const row = element('div', 'row');
  row.style.setProperty('--color', song.color);
  const open = element('button', 'open');
  open.type = 'button';
  const words = element('span', '', song.name);
  const notes = [...groupsOf(song), ...(song.start || song.end ? ['Trimmed'] : [])];
  if (notes.length) words.append(element('small', '', notes.join(', ')));
  open.append(disc(song), words);
  open.addEventListener('click', () => openSheet(song));
  row.append(open);
  for (const [by, arrow, word] of [[-1, '↑', 'up'], [1, '↓', 'down']]) {
    const move = element('button', 'move', arrow);
    move.type = 'button';
    move.setAttribute('aria-label', `Move ${song.name} ${word}`);
    move.disabled = !songs[index + by];
    move.addEventListener('click', () => moveSong(index, by));
    row.append(move);
  }
  return row;
}

function chip(text, on, onTap) {
  const button = element('button', 'chip', text);
  button.type = 'button';
  button.setAttribute('aria-pressed', on);
  button.addEventListener('click', onTap);
  return button;
}

// Switching group never interrupts the song that's playing.
function chooseGroup(name) {
  group = name;
  localStorage.setItem('again-group', name);
  setLoop();
  showRepeat();
  render();
}

function render() {
  if (readyPack) { // something may have changed since it was made
    readyPack = null;
    setShareButton('Share song pack', false);
  }
  const groups = allGroups();
  if (group && !groups.includes(group)) { chooseGroup(''); return; }
  $('groups').hidden = editing || !groups.length;
  $('groups').replaceChildren(...['', ...groups].map((name) => (
    chip(name || 'All', name === group, () => chooseGroup(name)))));
  const none = songs.length === 0;
  if (none) editing = false;
  document.body.classList.toggle('editing', editing);
  $('songs').replaceChildren(...(editing ? songs.map(editRow) : playlist().map(tile)));
  $('sleep').hidden = none || editing;
  $('empty').hidden = !none;
  $('add-area').hidden = !(none || editing);
  $('share-pack').hidden = none;
  $('fade').hidden = none;
  $('player').hidden = none || editing;
  $('edit').hidden = none;
  $('edit').textContent = editing ? 'Done' : 'Edit';
  markCurrent();
}

function markCurrent() {
  for (const node of document.querySelectorAll('.tile')) {
    const on = node.dataset.id === currentId;
    node.classList.toggle('current', on);
    if (on) node.setAttribute('aria-current', 'true');
    else node.removeAttribute('aria-current');
  }
}

let toastTimer;
function toast(text) {
  $('toast').textContent = text;
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), 3500);
}

// ---------- Edit: hold the button, so little fingers don't get in ----------

const HOLD_MS = 700;
let holdTimer;
let heldOpen = false;

$('edit').addEventListener('pointerdown', () => {
  heldOpen = false;
  if (editing) return;
  holdTimer = setTimeout(() => {
    heldOpen = true;
    editing = true;
    render();
  }, HOLD_MS);
});
for (const type of ['pointerup', 'pointercancel', 'pointerleave']) {
  $('edit').addEventListener(type, () => clearTimeout(holdTimer));
}
$('edit').addEventListener('contextmenu', (event) => event.preventDefault());
$('edit').addEventListener('click', (event) => {
  if (heldOpen) { heldOpen = false; return; } // the end of the hold itself
  if (editing || event.detail === 0) {        // detail 0 = keyboard or VoiceOver
    editing = !editing;
    render();
  } else {
    toast('Press and hold Edit');
  }
});

// ---------- Adding songs ----------

const TYPES = { mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', flac: 'audio/flac' };

// Asks the phone whether it can really play this file.
function canPlay(url) {
  return new Promise((resolve) => {
    const probe = new Audio();
    const finish = (answer) => {
      clearTimeout(timer);
      probe.onloadedmetadata = probe.onerror = null;
      probe.removeAttribute('src');
      resolve(answer);
    };
    const timer = setTimeout(() => finish(true), 5000); // no answer: let it in
    probe.onloadedmetadata = () => finish(true);
    probe.onerror = () => finish(false);
    probe.preload = 'metadata';
    probe.src = url;
    probe.load();
  });
}

async function addSong(file) {
  const ending = file.name.split('.').pop().toLowerCase();
  // Copy the bytes: the phone only lends us the picked file.
  const sound = new Blob([await file.arrayBuffer()], { type: file.type || TYPES[ending] || 'audio/mpeg' });
  const url = URL.createObjectURL(sound);
  if (!(await canPlay(url))) {
    URL.revokeObjectURL(url);
    throw new Error('unplayable');
  }
  const used = (key, value) => songs.filter((s) => s[key] === value).length;
  const leastUsed = (key, list) => list.reduce((best, v) => (used(key, v) < used(key, best) ? v : best));
  const song = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: file.name.replace(/\.[^.]+$/, '').replace(/_/g, ' ').trim() || 'Song',
    emoji: leastUsed('emoji', EMOJIS),
    color: leastUsed('color', COLORS),
    photo: null,
    groups: [],
    order: songs.length ? songs[songs.length - 1].order + 1 : 0,
  };
  try {
    await database('readwrite', (songStore, audioStore) => {
      songStore.put(song);
      audioStore.put(sound, song.id);
    });
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
  urls.set(song.id, url);
  songs.push(song);
}

$('add').addEventListener('click', () => $('song-files').click());

$('song-files').addEventListener('change', async () => {
  const files = [...$('song-files').files];
  $('song-files').value = '';
  if (!files.length) return;
  $('add').disabled = true;
  $('add').textContent = 'Adding…';
  const wasEmpty = songs.length === 0;
  const unplayable = [];
  let full = false;
  let failed = 0;
  for (const file of files) {
    try {
      await addSong(file);
      if (!wasEmpty) render();
    } catch (error) {
      if (error.message === 'unplayable') unplayable.push(file.name);
      else if (error.name === 'QuotaExceededError') { full = true; break; }
      else failed += 1;
    }
  }
  $('add').disabled = false;
  $('add').textContent = 'Add songs';
  chooseGroup(''); // so the new songs are on screen
  makeFades();
  if (full) toast('This phone is out of space for songs');
  else if (unplayable.length) toast(`This phone can't play ${unplayable.join(', ')}. MP3 and M4A files work; streaming-service downloads are locked.`);
  else if (failed) toast(`${failed} song${failed > 1 ? 's' : ''} couldn't be saved. Try adding again.`);
  // Ask the phone not to clear the songs when it's short of space.
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
});

// ---------- Song packs: every song, picture and group in one file ----------
// A pack is an ordinary zip: pack.json plus the sounds and photos.

const PACK_NAME = 'Again song pack.zip';
let readyPack = null; // made, but the phone wanted a fresh tap before sharing

async function makePack() {
  const files = [];
  const list = [];
  for (const [i, song] of songs.entries()) {
    const sound = await database('readonly', (_, audioStore) => audioStore.get(song.id));
    if (!sound) throw new Error('missing');
    const ending = Object.keys(TYPES).find((key) => TYPES[key] === sound.type)
      || (/m4a|mp4/.test(sound.type) ? 'm4a' : 'mp3');
    const base = `${String(i + 1).padStart(2, '0')} ${song.name.replace(/[^\p{L}\p{N} '-]/gu, '').trim() || 'Song'}`;
    const entry = { id: song.id, name: song.name, emoji: song.emoji, color: song.color,
      groups: groupsOf(song), start: song.start || 0, end: song.end || null, sound: `songs/${base}.${ending}`, soundType: sound.type };
    files.push({ name: entry.sound, blob: sound });
    if (song.photo) {
      entry.photo = `photos/${base}.jpg`;
      files.push({ name: entry.photo, blob: song.photo });
    }
    list.push(entry);
  }
  const info = JSON.stringify({ app: 'Again!', packFormat: 1, songs: list }, null, 2);
  files.unshift({ name: 'pack.json', blob: new Blob([info]) });
  return new File([await makeZip(files)], PACK_NAME, { type: 'application/zip' });
}

function setShareButton(text, busy) {
  $('share-pack').textContent = text;
  $('share-pack').disabled = busy;
}

$('share-pack').addEventListener('click', async () => {
  let pack = readyPack;
  readyPack = null;
  if (!pack) {
    setShareButton('Getting ready…', true);
    try {
      pack = await makePack();
    } catch {
      setShareButton('Share song pack', false);
      toast("Couldn't make the song pack. Try again.");
      return;
    }
  }
  setShareButton('Share song pack', false);
  if (navigator.canShare && navigator.canShare({ files: [pack] })) {
    try {
      await navigator.share({ files: [pack] });
    } catch (error) {
      if (error.name === 'NotAllowedError') { // took too long since the tap
        readyPack = pack;
        setShareButton('Ready: tap to send', false);
      } else if (error.name !== 'AbortError') { // AbortError = closed the share sheet
        toast("Couldn't share the song pack");
      }
    }
    return;
  }
  const link = element('a'); // computers: save it instead
  link.href = URL.createObjectURL(pack);
  link.download = PACK_NAME;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
});

// Songs already here are updated to match the pack, new ones are added,
// and nothing is ever removed.
async function openPack(file) {
  const files = await readZip(file);
  if (!files.has('pack.json')) throw new Error('not a pack');
  const info = JSON.parse(await (await files.get('pack.json')()).text());
  if (info.app !== 'Again!' || info.packFormat !== 1 || !Array.isArray(info.songs)) throw new Error('not a pack');

  const result = { added: 0, updated: 0, unplayable: 0 };
  const packed = [];
  const sounds = new Map();
  for (const entry of info.songs) {
    const id = String(entry.id);
    const isNew = !songs.some((s) => s.id === id);
    if (isNew) {
      const sound = await files.get(entry.sound)(String(entry.soundType));
      const url = URL.createObjectURL(sound);
      const playable = await canPlay(url);
      URL.revokeObjectURL(url);
      if (!playable) { result.unplayable += 1; continue; }
      sounds.set(id, sound);
    }
    const start = Number(entry.start) > 0 ? Number(entry.start) : 0;
    packed.push({
      start,
      end: Number(entry.end) > start ? Number(entry.end) : null,
      id,
      name: String(entry.name).slice(0, 60),
      emoji: EMOJIS.includes(entry.emoji) ? entry.emoji : EMOJIS[0],
      color: COLORS.includes(entry.color) ? entry.color : COLORS[0],
      photo: entry.photo ? await files.get(entry.photo)('image/jpeg') : null,
      groups: (Array.isArray(entry.groups) ? entry.groups : []).map((g) => String(g).slice(0, 24)),
    });
    result[isNew ? 'added' : 'updated'] += 1;
  }

  const extras = songs.filter((s) => !packed.some((p) => p.id === s.id));
  const all = [...packed, ...extras].map((song, order) => ({ ...song, order }));
  await database('readwrite', (songStore, audioStore) => {
    for (const song of all) songStore.put(song);
    for (const [id, sound] of sounds) audioStore.put(sound, id);
  });
  songs = all;
  for (const [id, sound] of sounds) urls.set(id, URL.createObjectURL(sound));
  songs.forEach(loadPicture);
  applyTrim();
  setLoop();
  makeFades();
  if (!currentSong()) currentId = songs.length ? songs[0].id : null;
  return result;
}

$('open-pack').addEventListener('click', () => $('pack-file').click());
$('pack-file').addEventListener('change', async () => {
  const file = $('pack-file').files[0];
  $('pack-file').value = '';
  if (!file) return;
  $('open-pack').disabled = true;
  $('open-pack').textContent = 'Opening…';
  let message;
  try {
    const { added, updated, unplayable } = await openPack(file);
    message = `Pack opened: ${added} added, ${updated} already here`;
    if (unplayable) message += `, ${unplayable} can't play on this phone`;
  } catch (error) {
    message = error.name === 'QuotaExceededError'
      ? 'This phone is out of space for songs'
      : "That file isn't a complete Again! song pack. Nothing was changed.";
  }
  $('open-pack').disabled = false;
  $('open-pack').textContent = 'Open a song pack';
  readyPack = null;
  setShareButton('Share song pack', false);
  chooseGroup('');
  toast(message);
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
});

// ---------- Gentle fade ----------
// iPhone won't let a web page change the volume, so each song gets a second
// copy with its trim and fades built in (see fade.js). It's made in the
// background; until it's ready the original plays.

const faded = new Map(); // song id -> { url, trim }
let fadeOn = localStorage.getItem('again-fade') !== 'off';
const fadedKey = (id) => `${id}:faded`; // where it's kept, in the `audio` store

function keepFaded(id, { sound, trim }) {
  // The old copy may still be playing: leave it a while before letting go.
  const old = faded.get(id);
  if (old) setTimeout(() => URL.revokeObjectURL(old.url), old.trim === trim ? 0 : 3600000);
  faded.set(id, { url: URL.createObjectURL(sound), trim });
}

// Counts tries, kept on the phone: if a song ever makes the app crash, it is
// left without a fade instead of crashing every time the app opens.
const tries = JSON.parse(localStorage.getItem('again-fade-tries') || '{}');
function countTry(key, count) {
  if (count) tries[key] = count;
  else delete tries[key];
  localStorage.setItem('again-fade-tries', JSON.stringify(tries));
}
const tryKey = (song) => `${song.id} ${trimOf(song)}`;

let makingFades = false;
async function makeFades() {
  if (makingFades) return;
  makingFades = true;
  for (;;) {
    const song = fadeOn && songs.find((s) => urls.has(s.id)
      && (!faded.has(s.id) || faded.get(s.id).trim !== trimOf(s)) && (tries[tryKey(s)] || 0) < 2);
    if (!song) break;
    const trim = trimOf(song);
    const key = tryKey(song);
    countTry(key, (tries[key] || 0) + 1);
    try {
      const original = await database('readonly', (_, audioStore) => audioStore.get(song.id));
      const sound = await fadedCopy(original, song.start || 0, song.end || null);
      if (songs.some((s) => s.id === song.id)) { // not deleted meanwhile
        await database('readwrite', (_, audioStore) => { audioStore.put({ sound, trim }, fadedKey(song.id)); });
        keepFaded(song.id, { sound, trim });
      }
      countTry(key, 0);
      setLoop();
    } catch {
      countTry(key, 2); // too long, or no space: it plays without a fade
    }
  }
  makingFades = false;
}

function showFade() {
  $('fade').textContent = `Gentle fade: ${fadeOn ? 'on' : 'off'}`;
  $('fade').setAttribute('aria-pressed', fadeOn);
}
$('fade').addEventListener('click', () => {
  fadeOn = !fadeOn;
  localStorage.setItem('again-fade', fadeOn ? 'on' : 'off');
  for (const key of Object.keys(tries)) countTry(key, 0); // turning it on tries every song again
  showFade();
  setLoop();
  makeFades();
});
showFade();

// ---------- Changing songs ----------

async function moveSong(index, by) {
  const [a, b] = [songs[index], songs[index + by]];
  [a.order, b.order] = [b.order, a.order];
  songs.sort((x, y) => x.order - y.order);
  render();
  try {
    await database('readwrite', (store) => { store.put(a); store.put(b); });
  } catch {
    toast("Couldn't save the new order");
  }
}

let draft = null; // the song in the sheet, with changes not saved yet
let deleteArmed = false;

function openSheet(song) {
  draft = { ...song };
  deleteArmed = false;
  $('name').value = song.name;
  $('new-group').value = '';
  showDraft();
  openTrim(song);
  $('sheet').showModal();
  $('sheet').scrollTop = 0;
}

function choices(box, list, key, setUp) {
  box.replaceChildren(...list.map((value, i) => {
    const button = element('button');
    button.type = 'button';
    setUp(button, value, i);
    button.setAttribute('aria-pressed', draft[key] === value && !(key === 'emoji' && draft.photo));
    button.addEventListener('click', () => {
      draft[key] = value;
      if (key === 'emoji') draft.photo = null;
      showDraft();
    });
    return button;
  }));
}

function showDraft() {
  const mine = groupsOf(draft);
  $('song-groups').replaceChildren(...allGroups().map((name) => (
    chip(name, mine.includes(name), () => {
      draft.groups = mine.includes(name) ? mine.filter((g) => g !== name) : [...mine, name];
      showDraft();
    }))));
  choices($('emojis'), EMOJIS, 'emoji', (b, value) => { b.textContent = value; });
  choices($('colors'), COLORS, 'color', (b, value, i) => {
    b.style.setProperty('--color', value);
    b.setAttribute('aria-label', `Colour ${i + 1}`);
  });
  $('photo').classList.toggle('chosen', !!draft.photo);
  $('photo').textContent = draft.photo ? 'Photo chosen (tap to change)' : 'Use a photo';
  $('delete').textContent = deleteArmed ? 'Tap again to delete' : 'Delete song';
}

$('photo').addEventListener('click', () => $('photo-file').click());
$('photo-file').addEventListener('change', async () => {
  const file = $('photo-file').files[0];
  $('photo-file').value = '';
  if (!file || !draft) return;
  const target = draft;
  try {
    target.photo = await squarePhoto(file);
    if (draft === target) showDraft();
  } catch {
    toast("Couldn't open that photo");
  }
});

// Crops to a square and shrinks it, so the tiles stay quick to draw.
async function squarePhoto(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 512;
    canvas.getContext('2d').drawImage(img,
      (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, 512, 512);
    return await new Promise((resolve, reject) => {
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('photo'))), 'image/jpeg', 0.85);
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

// ---------- Trim ----------

const SHORTEST = 1;    // seconds a trimmed song must keep
const NUDGE = 0.2;
const HEAR = 4;        // seconds played by "Hear the start / end"
const preview = new Audio(); // its own player, so the main one keeps its place
let previewEnd = 0;
let previewTimer;
let pausedForPreview = false;

const tenths = (seconds) => Math.round(seconds * 10) / 10;

function clock(seconds) {
  const t = Math.round(seconds * 10);
  return `${Math.floor(t / 600)}:${(t % 600 / 10).toFixed(1).padStart(4, '0')}`;
}

function openTrim(song) {
  $('trim').disabled = true; // until the phone knows how long the song is
  $('trim-start-time').textContent = $('trim-end-time').textContent = '';
  preview.preload = 'metadata';
  preview.src = urls.get(song.id);
  preview.load();
}

preview.addEventListener('loadedmetadata', () => {
  if (!draft || !Number.isFinite(preview.duration) || preview.duration <= SHORTEST) return;
  $('trim').disabled = false;
  showTrim();
});

function showTrim() {
  const length = Math.floor(preview.duration * 10) / 10;
  for (const [key, value] of [['start', draft.start || 0], ['end', draft.end || length]]) {
    $(`trim-${key}`).max = length;
    $(`trim-${key}`).value = value;
    $(`trim-${key}-time`).textContent = clock(value);
    $(`trim-${key}`).setAttribute('aria-valuetext', clock(value));
  }
}

function setTrim(key, value) {
  const length = Math.floor(preview.duration * 10) / 10;
  if (key === 'start') {
    draft.start = tenths(Math.max(0, Math.min(value, (draft.end || length) - SHORTEST)));
  } else {
    const end = tenths(Math.max((draft.start || 0) + SHORTEST, value));
    draft.end = end >= length ? null : end; // null = to the very end
  }
  showTrim();
}

for (const key of ['start', 'end']) {
  const slider = $(`trim-${key}`);
  slider.addEventListener('input', () => setTrim(key, Number(slider.value)));
  $(`trim-${key}-less`).addEventListener('click', () => setTrim(key, Number(slider.value) - NUDGE));
  $(`trim-${key}-more`).addEventListener('click', () => setTrim(key, Number(slider.value) + NUDGE));
}
$('trim-reset').addEventListener('click', () => {
  draft.start = 0;
  draft.end = null;
  showTrim();
});

function hear(from, to) {
  if (!audio.paused) {
    pausedForPreview = true;
    audio.pause();
  }
  previewEnd = to;
  preview.currentTime = from;
  preview.play().catch(() => {});
}
$('hear-start').addEventListener('click', () => {
  const start = draft.start || 0;
  hear(start, Math.min(start + HEAR, draft.end || Infinity));
});
$('hear-end').addEventListener('click', () => {
  const end = draft.end || preview.duration || 0;
  hear(Math.max(draft.start || 0, end - HEAR), end);
});

preview.addEventListener('timeupdate', function check() {
  clearTimeout(previewTimer);
  if (preview.paused || preview.seeking) return;
  const left = previewEnd - preview.currentTime;
  if (left <= 0.01) preview.pause();
  else if (left < 0.6) previewTimer = setTimeout(check, left * 1000);
});

// Closed by Save, Cancel or Delete: put the music back as it was.
$('sheet').addEventListener('close', () => {
  preview.pause();
  preview.removeAttribute('src');
  preview.load();
  if (pausedForPreview && loadedId) startAudio();
  pausedForPreview = false;
});

function loadPicture(song) {
  if (pictures.has(song.id)) URL.revokeObjectURL(pictures.get(song.id));
  pictures.delete(song.id);
  if (song.photo) pictures.set(song.id, URL.createObjectURL(song.photo));
}

$('sheet-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const song = { ...draft, name: $('name').value.trim() || draft.name };
  const typed = $('new-group').value.trim();
  if (typed) {
    // "bedtime" joins an existing "Bedtime" instead of making a second one.
    const name = allGroups().find((g) => g.toLowerCase() === typed.toLowerCase()) || typed;
    song.groups = [...new Set([...groupsOf(song), name])];
  }
  try {
    await database('readwrite', (store) => { store.put(song); });
  } catch {
    toast("Couldn't save. Try again.");
    return;
  }
  songs = songs.map((s) => (s.id === song.id ? song : s));
  loadPicture(song);
  if (song.id === loadedId) showOnLockScreen(song);
  applyTrim();
  makeFades();
  $('sheet').close();
  render();
});

$('cancel').addEventListener('click', () => $('sheet').close());

$('delete').addEventListener('click', async () => {
  if (!deleteArmed) {
    deleteArmed = true;
    showDraft();
    return;
  }
  const { id } = draft;
  try {
    await database('readwrite', (songStore, audioStore) => {
      songStore.delete(id);
      audioStore.delete(id);
      audioStore.delete(fadedKey(id));
    });
  } catch {
    toast("Couldn't delete. Try again.");
    return;
  }
  songs = songs.filter((s) => s.id !== id);
  if (loadedId === id) {
    audio.pause();
    loadedId = null;
    audio.removeAttribute('src');
    audio.load();
  }
  if (currentId === id) currentId = songs.length ? songs[0].id : null;
  URL.revokeObjectURL(urls.get(id));
  urls.delete(id);
  if (faded.has(id)) URL.revokeObjectURL(faded.get(id).url);
  faded.delete(id);
  loadPicture({ id, photo: null });
  setLoop();
  $('sheet').close();
  render();
});

// ---------- Start ----------

async function loadSound(id) {
  const sound = await database('readonly', (_, audioStore) => audioStore.get(id));
  if (!sound) throw new Error('missing');
  if (urls.has(id)) URL.revokeObjectURL(urls.get(id));
  urls.set(id, URL.createObjectURL(sound));
  const copy = await database('readonly', (_, audioStore) => audioStore.get(fadedKey(id)));
  if (copy) keepFaded(id, copy);
}

async function start() {
  $('version').textContent = `Version ${APP_VERSION}`;
  showRepeat();
  showSleep();
  try {
    db = await openDb();
    songs = await database('readonly', (store) => store.getAll());
    songs.sort((a, b) => a.order - b.order);
    // Get every sound ready now, so a tap plays at once.
    await Promise.all(songs.map((s) => loadSound(s.id).catch(() => {})));
  } catch {
    toast("Couldn't open the saved songs. Close the app and open it again.");
    return;
  }
  songs.forEach(loadPicture);
  if (!currentSong()) currentId = songs.length ? songs[0].id : null;
  render();
  if (currentSong() && urls.has(currentId)) load(currentSong());
  makeFades();
}
start();

// Lets the app open with no internet connection (see sw.js).
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

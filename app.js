'use strict';

const APP_VERSION = 1; // bump together with VERSION in sw.js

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
let editing = false;

const audio = new Audio();
audio.preload = 'auto';
let loadedId = null;   // the song `audio` holds now
let retried = false;   // one automatic retry per song start

const currentSong = () => songs.find((s) => s.id === currentId);

// ---------- Playing ----------

function load(song) {
  loadedId = song.id;
  audio.src = urls.get(song.id);
  setLoop();
}

function setLoop() {
  // With one song there's nothing else to move on to.
  audio.loop = repeat === 'one' || songs.length === 1;
}

// Everything here happens straight away, with no waiting on the database:
// iPhone only lets the next song start on the lock screen if there's no gap.
function play(song) {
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
  const song = currentSong() || songs[0];
  if (!song) return;
  if (audio.paused) play(song);
  else audio.pause();
}

function step(by) {
  if (!songs.length) return;
  const at = songs.findIndex((s) => s.id === currentId);
  const song = songs[(Math.max(at, 0) + by + songs.length) % songs.length];
  if (song.id === loadedId) audio.currentTime = 0;
  play(song);
}

audio.addEventListener('ended', () => step(1)); // never fires while looping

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
  const at = audio.currentTime;
  try {
    await loadSound(song.id);
  } catch {
    toast(`Couldn't play "${song.name}"`);
    return;
  }
  if (loadedId !== song.id) return;
  load(song);
  if (at) audio.addEventListener('loadedmetadata', () => { audio.currentTime = at; }, { once: true });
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
  if (ring) ring.style.setProperty('--p', audio.duration ? audio.currentTime / audio.duration : 0);
});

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
    <span>${one ? 'Repeat this song' : 'Repeat all songs'}</span>`;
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
  open.append(disc(song), element('span', '', song.name));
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

function render() {
  const none = songs.length === 0;
  if (none) editing = false;
  document.body.classList.toggle('editing', editing);
  $('songs').replaceChildren(...songs.map(editing ? editRow : tile));
  $('empty').hidden = !none;
  $('add-area').hidden = !(none || editing);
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
  setLoop();
  render();
  if (full) toast('This phone is out of space for songs');
  else if (unplayable.length) toast(`This phone can't play ${unplayable.join(', ')}. MP3 and M4A files work; streaming-service downloads are locked.`);
  else if (failed) toast(`${failed} song${failed > 1 ? 's' : ''} couldn't be saved. Try adding again.`);
  // Ask the phone not to clear the songs when it's short of space.
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
});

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
  showDraft();
  $('sheet').showModal();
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

function loadPicture(song) {
  if (pictures.has(song.id)) URL.revokeObjectURL(pictures.get(song.id));
  pictures.delete(song.id);
  if (song.photo) pictures.set(song.id, URL.createObjectURL(song.photo));
}

$('sheet-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const song = { ...draft, name: $('name').value.trim() || draft.name };
  try {
    await database('readwrite', (store) => { store.put(song); });
  } catch {
    toast("Couldn't save. Try again.");
    return;
  }
  songs = songs.map((s) => (s.id === song.id ? song : s));
  loadPicture(song);
  if (song.id === loadedId) showOnLockScreen(song);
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
}

async function start() {
  $('version').textContent = `Version ${APP_VERSION}`;
  showRepeat();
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
}
start();

// Lets the app open with no internet connection (see sw.js).
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

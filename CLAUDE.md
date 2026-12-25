# Again! — project notes

A Home Screen web app (PWA) for iPhone that plays a few songs on repeat for the
owner's young daughter. Same setup as `../barcode-app`: plain HTML/CSS/JS, no build,
no npm; own git repo, meant for GitHub Pages.

The owner is a beginner to app-making: explain steps plainly, keep the code simple.

- **Songs never go in the repo** (it's public; the music is copyrighted). They're
  picked on the phone and kept in IndexedDB `again-music`: store `songs`
  (`id, name, emoji, color, photo, groups, start, end, order`) and store `audio` (the file, by id).
- **Speed / lock screen:** a blob URL for every song is made at start-up, so `play()`
  never waits on the database. Moving on in the background only works on iPhone if the
  `ended` handler starts the next song synchronously; keep it that way.
- iPhone can drop blob URLs after a long suspend; the audio `error` handler re-reads
  the sound once and resumes.
- One `<audio>` element, not Web Audio: Web Audio is muted by the silent switch and
  stops on the lock screen. Repeat one = `audio.loop`, except
  for trimmed songs.
- `Edit` needs a 0.7 s hold so a child doesn't get in (keyboard / VoiceOver: a press).
- **Groups:** a song can be in several (`groups`, missing on v1 songs); a group exists
  while a song has it. The chosen group is what Next / Repeat all go through
  (`playlist()`); switching never interrupts the playing song. Edit lists every song.
- **Sleep timer:** at time up, looping goes off so the song finishes, then `ended`
  stays quiet (pauses at once if over 10 min of the song are left). Checked on
  `timeupdate`, as plain timers may stall on the lock screen. Not kept over a restart.
- **Song packs** (`zip.js` + `openPack` / `makePack`): a plain uncompressed zip with
  `pack.json`, `songs/`, `photos/`, sent by the Share sheet (AirDrop). Opening one makes
  matching ids match the pack (name, picture, colour, groups, order), adds new songs, and
  never removes any. All or nothing. Packs hold the music: never commit or host one.
- **Trim** is only two numbers (`start`, `end` in seconds; missing / 0 / null = whole
  song); the file is never cut. `audio.loop` can't loop part of a file, so trimmed
  originals go round in `songFinished()`, reached from `ended` or `checkEnd()` (on `timeupdate`,
  plus a timer for the last half second). The sheet previews on its own `<audio>`.
- **Gentle fade** (`fade.js`, on by default, one switch for all songs): web pages can't
  be relied on to set the volume on iPhone, and Web Audio stops on the lock screen, so
  each song gets a WAV copy with trim and fades (1 s in, 3 s out) built in. Stored in
  `audio` under `<id>:faded` as `{ sound, trim }` (about 10 MB a minute); rebuilt when
  the trim changes; not in packs. Songs over 8 minutes play without (memory).
  `sourceOf(song)` picks the copy or the original; a newly ready copy is switched to
  between repeats, never mid-song. Two failed tries = left without a fade.
- No volume control, for the same reason.
- **Every published change bumps** `APP_VERSION` in `app.js` and `VERSION` in `sw.js`.
  New files go in `sw.js`'s `FILES`. Cache names need the `again-` prefix: all
  j3bel.github.io apps share one cache area in a normal browser.
- Safari and the Home Screen app have separate storage: add songs in the Home Screen app.
- Testing: headless Chromium over CDP from the scratchpad, with ffmpeg-made tones.

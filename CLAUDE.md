# Again! — project notes

A Home Screen web app (PWA) for iPhone that plays a few songs on repeat for the
owner's young daughter. Same setup as `../barcode-app`: plain HTML/CSS/JS, no build,
no npm; own git repo, meant for GitHub Pages.

The owner is a beginner to app-making: explain steps plainly, keep the code simple.

- **Songs never go in the repo** (it's public; the music is copyrighted). They're
  picked on the phone and kept in IndexedDB `again-music`: store `songs`
  (`id, name, emoji, color, photo, order`) and store `audio` (the file, by id).
- **Speed / lock screen:** a blob URL for every song is made at start-up, so `play()`
  never waits on the database. Moving on in the background only works on iPhone if the
  `ended` handler starts the next song synchronously; keep it that way.
- iPhone can drop blob URLs after a long suspend; the audio `error` handler re-reads
  the sound once and resumes.
- One `<audio>` element, not Web Audio: Web Audio is muted by the silent switch and
  stops on the lock screen. Repeat one = `audio.loop`.
- `Edit` needs a 0.7 s hold so a child doesn't get in (keyboard / VoiceOver: a press).
- iPhone doesn't let web pages set the volume, so there's no volume control.
- **Every published change bumps** `APP_VERSION` in `app.js` and `VERSION` in `sw.js`.
  New files go in `sw.js`'s `FILES`. Cache names need the `again-` prefix: all
  j3bel.github.io apps share one cache area in a normal browser.
- Safari and the Home Screen app have separate storage: add songs in the Home Screen app.
- Testing: headless Chromium over CDP from the scratchpad, with ffmpeg-made tones.

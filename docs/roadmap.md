# Cerno roadmap

Tick items as they land. Design and reasons: `docs/plan.md`.

## Milestone 0: playback

- [x] mp4box demux + WebCodecs decode a GOP at a time, frames cached near the playhead
- [x] Exact frame stepping, J/K/L shuttle, loop range, 23.976 and 24 fps, WebAudio with the frame clock
- [x] Scrub proxy shown while dragging, full frame a moment later
- [x] Exact-frame test: every frame of a frame-numbered chart checked by pixel (Playwright)
- [x] On real hardware: 1080p and UHD ProRes 4444 and high-bitrate H.264 (`scripts/make-hardware-media.mjs`, `src/selftest/hardware.ts`). Mac Studio: a 12 s clip is prepared in 3 to 6 s, color within 5 of 255 in the app; no skipped frames and sound within about 20 ms of the picture in headless WebKit (the screen was locked). Windows (GitHub's machine, no graphics card, in the app): 4 to 16 s a clip, color within 13, no skipped frames, sound within 20 ms
- [ ] The same on a Windows workstation with a graphics card (NVENC, Quick Sync, AMF): Actions > Windows check covers everything else

## 0.1 Review on your own folder

- [x] Open a folder, shot list, versions by name (`_v003`, ` v3`, shot folders)
- [x] Content ids (size + first and last MiB), so renamed files keep their notes
- [x] Review copies with bundled ffmpeg: review.mp4 (GOP 12, no B-frames), scrub.mp4 (all-intra), poster, filmstrip, meta.json; image sequences and stills
- [x] Claim files so one computer makes each copy; online-only files never read
- [x] Player, drawing (pen, arrow, line, rectangle, ellipse, text), frame-pinned notes, replies, edit, delete, resolve
- [x] Signed per-device note files, folder watching, AGENTS.md
- [x] Themes and Quiet mode, every key in one keymap, Keyboard Shortcuts sheet
- [x] Rebinding keys from the Keyboard Shortcuts sheet
- [x] Drawing hold (for N frames, or until the next drawing) and faint ghosts of nearby drawings
- [x] Eraser and move tools, undo and redo, changing the drawing on a saved note
- [x] Full-file hash in the background to confirm content ids
- [x] First release (0.1.0) through the app kit

## 0.2 Compare and approve

- [x] Wipe, side by side, onion skin, difference; frame offset between versions
- [x] Statuses (In review, Needs changes, Approved) and who approved
- [x] Review lists
- [x] Notes from earlier versions shown faded
- [x] Export: CSV for editors, a printable page with each note's frame (a real PDF from 0.2.0)
- [x] Sign-in with the Forme email code (account service run by Atrium's relay)

## 0.3 Live sessions

- [x] Live rooms on the review service, sealed messages, nothing kept
- [x] Driver and followers, clock sync (best of five pings), nudge up to 3% or jump
- [x] Laser pointer, live strokes, ask for and hand over control
- [x] "3 of 4 ready" check, and fetching the session's review copies first

## 0.4 Client links

- [x] Review service: Worker, link boxes (Durable Objects), R2, expiry alarm
- [x] Files sealed (AES-256-GCM) before upload, key in the link's #fragment, optional password
- [x] Browser viewer at review.forme.md/s/<id>: player, drawing, notes, compare, approve or request changes, optional download
- [x] Client notes pulled into `notes/client-<share>.jsonl`; team replies pushed back to the link
- [x] Live sessions with a client, whoever starts and open to the team too: the app listens in on its links' rooms and offers to join
- [x] Deploy the service (R2 bucket, `wrangler deploy` from the Studio, review.forme.md)
- [x] A per-team storage cap: 50 GB for a project's links together, and for one person's; the Share dialog shows what's used and what a new link needs

## 0.5 Suite links

- [x] Cerno's Forme pairing card; `cerno://open/<project>/<media>?frame=<n>` links
- [x] Send a frame to a Locus board (a PNG in `From Cerno/`)
- [x] Leave a note for Atrium (post a frame, an approval, a link or client notes to a channel)
- [x] Leave a note for Limn (a card from a note, with the frame as its image)
- [x] Atrium: handle `from: "cerno"` notes and preview `cerno://` links (atrium repo, 0.6)
- [x] Limn: a note inbox that makes cards from Cerno's notes, on the board you pick (limn repo, 1.2)
- [x] forme.md: `/open/cerno/...` web links that open the app; Copy link to this frame; a link to a folder that isn't here says so

## 0.1.1 Real folders, real lengths

What the first try on the Mac Studio found, with a folder of feature cuts on Google Drive.

- [x] Encoder check without lavfi (the bundled Mac ffmpeg has none, so 0.1.0 prepared nothing); a test on an ffmpeg that refuses lavfi; the release build runs the app's steps on the shipped binary
- [x] Versions: the first version in a name counts, dates aren't part of the shot
- [x] Review copies sized by picture (about 10 Mbit/s at 1080p), no scrub copy past 20 minutes, the strip from seeks, sound also in audio.m4a
- [x] Player reads a copy's index, then a GOP at a time (byte ranges); long items stream their sound
- [x] Online only: teammates' notes and copies found, Download and prepare, Try again after a failure, wait for files that are still changing
- [x] Client links seal and upload a part at a time and open as they download
- [x] Player: a frame the decoder never hands back can't stall the queue; a new item shows as loading at once (keys never step the last one); end-to-end tests pass in WebKit and in Chromium on a Mac
- [x] Client links for feature-length cuts: the service serves a file by byte range and accepts audio.m4a; the browser reads a few megabytes around the playhead and streams the sound (Media Source); links are made in the background, up to 20 GB each. On an 8 Mbit/s line a long cut shows its first frame in about 2 s

## 0.1.2 Smooth scrubbing

Evan, after 0.1.1: scrubbing is a slog; only movies and images belong in the list.

- [x] Dragging shows a new picture every time one is decoded, newest wins (0.1.1 threw away every frame the pointer had already passed, so the picture froze until the pointer stopped); the exact frame follows 90 ms after the pointer rests
- [x] Both copies buffered in memory around the playhead (1 MiB pieces, nearest first, two thirds ahead), shown on the timeline; held arrow keys decode the next GOP early
- [x] A scrub copy for every movie: 384 px past 20 minutes; copies made without one get it from the review copy, and an open item starts using it
- [x] Anamorphic sources (HDV) keep their shape
- [x] The list skips app folders (Premiere previews and auto-saves, Avid MediaFiles, Resolve caches, FCP libraries) and sound-only files, and shows each item's file type
- [x] A scrub benchmark through the real UI (`src/selftest/`): an e2e test, and a selftest build for real folders on a real machine

## 0.1.3 Dragging that never lags

Evan, after 0.1.2: dragging still feels laggy even inside the buffer, and features need a much bigger buffer.

- [x] The playhead, a new handle on it, the frame number and the timecode follow the pointer at once; the picture catches up as frames decode, and the playhead stays where you let go until the exact frame is up
- [x] Mid-drag the screen hears about new frames at most every 33 ms (the picture still paints at once), and the shot list re-renders only when its own props change, so rendering never competes with the pointer
- [x] Mid-drag only the scrub copy's buffer follows the pointer; the full-size buffer stays put until the pointer rests, instead of throwing away what it held and competing for reads
- [x] Buffers: the scrub copy is held whole up to 1 GiB (a 97-minute cut's is 430 MB); the full-size copy reads ahead 128 MiB around the playhead (about 100 s) and keeps what it read up to 512 MiB, so a click doesn't read half a gigabyte from a cloud drive; two reads at a time (cloud drives answer each slowly), and no extra copy of each piece read
- [x] The frame number has a fixed width, so the timeline bar never shifts while dragging
- [x] The benchmark measures how far the playhead and the picture each trail the pointer (`headBehind`, `meanBehind`)

## 0.2.0 UI/UX pass and the SyncSketch gaps

Evan, Dec 21: show preparing progress (not just "waiting to prepare"), resizable panels, list only what can be reviewed, a full UI/UX pass, and the nine features agreed from the SyncSketch comparison.

- [x] Only reviewable files: movies are checked for a picture (ffprobe on the header, four at a time, never online-only files) before they're listed; the verdict is kept on this computer; sound-only, unreadable and failed files fold away under "N files can't be reviewed" with Try again / Check again
- [x] Preparing: a bar with percent and time left on the shot and on the stage, "Preparing X" at the top of the list, the line in order ("Up next", "In line · 2 ahead"), "Prepare this next"; new items go ahead of upgrade jobs (scrub copies, waveforms)
- [x] Resizable shot list and notes panel (drag, double-click for the default, arrow keys), widths personal
- [x] Guides and mattes: 2.39, 2, 1.85, 16:9, 4:3, 1:1, 4:5, 9:16 mattes with their opacity, thirds, title/action safe, center cross (Shift+G)
- [x] Zoom and pan: pinch or Ctrl/⌘-wheel around the pointer, =/−, Z fit, Shift+Z 100%, double-click 200%, drag or two-finger pan; full screen (F, Esc)
- [x] Go to a frame or timecode (G or click the readout): 120, +12, −24, 5s, 01:00:10:12
- [x] Compare any two items, not just versions of one shot ("Another shot" in Compare)
- [x] Play a list through, one after another (Shift+P)
- [x] Waveform under the timeline (`wave.bin`, format 4; older copies get one in the background)
- [x] @mentions: a picker as you type "@", names highlighted (yours more), "For me" in Notes, an "@" on shots with an unread mention, a system notification when one arrives (Settings to turn off). Mentions are only text, so no event change
- [x] One-click PDF summary: a cover with every version's status and open notes, then each note with its frame and drawing
- [x] Frames with drawings as a ZIP (PNG per note, plus notes.csv)
- [x] Polish: the top bar keeps the name and versions readable at narrow widths; clearer empty and waiting states

## 0.3.0 Versions told from different things

Evan, Dec 21: scanning folders and subfolders has to tell a new version of a file from a new and different one, and people should be able to correct it. Rules: "Shots and versions" in `docs/format.md`. Tried on the names of 380 real files, which 0.2.0 sorted into 343 shots and 0.3.0 into 184.

- [x] Versions found across delivery folders; dates, sizes, codecs and "final" aren't part of a shot's name
- [x] Reels, scenes and alternate endings are items of their own, named after the cut ("Cut · Reel 01"); a remark on a version stays a version
- [x] Running times: a one-minute clip isn't a version of a 97-minute cut
- [x] The same file in several folders is listed once ("1 more copy")
- [x] Not sure: kept apart, and asked about at the end of the list (Same shot, Different), once for the whole team
- [x] Edit versions (top bar, right-click, "⋯"): combine with another shot, separate, set the number, back to automatic. Shared through the folder, followed by later versions, and no file is renamed or moved (format 5)
- [x] `x_v001.png`, `x_v002.png`, `x_v003.png` are three versions, not an image sequence

## 0.5 Versions you can see

- [x] A shot opens in the list to show which files are its versions, by their own names
- [x] Files view: every file on its own, nothing grouped
- [x] Drag a shot onto another to stack them, Take out, Undo
- [x] "A version of …?" is asked right under the file

## 0.6 Client links in one place

Evan, Dec 24: is there a way to see which links have been published for clients?

- [x] Client links page (top bar): every link with what's in it, who made it, how long it works, copy, session, take down; ended links kept underneath
- [x] Whether a client has opened it, how often and when, and who has it open now. The service keeps a count and a time, nothing about who
- [x] Clients' notes counted per link and version, one click from there to the version
- [x] Taking a link down says so if the service couldn't be reached, instead of listing it as gone

## Folders as projects

Evan, Dec 24: a teammate can't tell which plain folder to open in which app.

- [x] Opening a folder that isn't set up asks first, with a name for the project; nothing is written until then
- [x] The team's project is offered when it's right above or below the folder picked, and a half-synced one isn't set up twice
- [x] Projects (click the project's name, or File › Projects): by name with a short location, renamed for the whole team with the Rename button on each row (Evan, Dec 24; it used to be only in the right-click menu), folders that moved can be located
- [x] A copied link says what the project is called and where it lives, for people who haven't opened it

## Send files

Evan, Dec 24: give a client a download link for a big file or a folder of EXRs, without a review link and without Google Drive's trouble with big downloads. Sealed by default, a plain link as an option.

- [x] Send files (⋯, or File › Send Files…): pick files, get a link; the upload carries on after a drop or a restart
- [x] The client's page: carries on after a lost connection, a sleeping computer or a closed tab, and checks every piece
- [x] Allow download tools: a plain link with byte ranges, off by default
- [x] Downloaded in full, counted
- [x] Folders and image sequences: written straight into a folder in Chrome and Edge, one zip elsewhere
- [ ] Deliveries on the Client links page, seen by the whole team

## Review lists that make sense

Evan, Dec 26: can't rename a list, a list with one file shows every file, and nobody can tell Shots from Files. Simplify it, and filter files.

- [x] A list shows only what's in it, also files nobody has prepared yet (they were saved with a blank id that matched all of them)
- [x] Rename, duplicate and delete lists; reorder, take out, Undo
- [x] Add files: a dialog with whole folders, search and Shift; drag onto the list, right-click, or A
- [x] Two people changing one list at once both keep their changes (format 8)
- [x] A list says what isn't ready and gets it ready, and says when a newer version is out
- [x] Playing through, ↑↓, sessions, exports and client links follow the list's order
- [x] One list of files instead of Shots and Files, with filters, sorting and folding folders

## 0.8.1 What a TV editor and producer ran into

Evan, Dec 29: review Cerno as a user, on a TV or film production, then correct what's wrong.

- [x] PDF and frame exports keep every note's picture, however far apart the notes are, and say so if one can't be read
- [x] Client links on phones (upright and on their side) and upright tablets: the picture right across, notes and buttons under it
- [x] A note stays on the frame where you started writing, also when you click into the box while it plays
- [x] Notes from earlier versions can be opened, answered and resolved, and count as open on the new one
- [x] Play the list through starts playing
- [x] Notes and the timeline's preview show timecode, search finds notes, Export sits at the top of the notes, and files nobody has judged have no status
- [x] End timecodes in the CSV; the smallest window keeps the file's name and versions

Found in the same review, not started:

- [ ] Notes that follow a recut
- [ ] One page of every open note in an episode, with who does what
- [ ] Watermarks on client links

## 0.9 Notes on the editor's timeline

- [x] Notes as markers for Avid (text), Premiere (Final Cut 7 XML) and Resolve (EDL), with import steps for each: one file for a cut, a ZIP for several
- [x] A 29.97 non-drop file's own timecode is counted as non-drop (it showed 3.6 seconds early at one hour)
- [ ] Tried in the real Avid, Premiere and Resolve

## Later

- Fold Snapback in
- EXR and OCIO color
- Native decode fallback, if WebView2 turns out too slow on modest laptops

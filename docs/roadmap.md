# Cerno roadmap

Tick items as they land. Design and reasons: `docs/plan.md`.

## Milestone 0: playback

- [x] mp4box demux + WebCodecs decode a GOP at a time, frames cached near the playhead
- [x] Exact frame stepping, J/K/L shuttle, loop range, 23.976 and 24 fps, WebAudio with the frame clock
- [x] Scrub proxy shown while dragging, full frame a moment later
- [x] Exact-frame test: every frame of a frame-numbered chart checked by pixel (Playwright)
- [ ] On real hardware: ProRes 4444 and high-bitrate H.264 proxies made on the Mac Studio and a Windows PC (encode speed), played in WKWebView and WebView2 (smoothness at 1080p, color match, audio sync)

## 0.1 Review on your own folder

- [x] Open a folder, shot list, versions by name (`_v003`, ` v3`, shot folders)
- [x] Content ids (size + first and last MiB), so renamed files keep their notes
- [x] Review copies with bundled ffmpeg: review.mp4 (GOP 12, no B-frames), scrub.mp4 (all-intra), poster, filmstrip, meta.json; image sequences and stills
- [x] Claim files so one computer makes each copy; online-only files never read
- [x] Player, drawing (pen, arrow, line, rectangle, ellipse, text), frame-pinned notes, replies, edit, delete, resolve
- [x] Signed per-device note files, folder watching, AGENTS.md
- [x] Themes and Quiet mode, every key in one keymap, Keyboard Shortcuts sheet
- [ ] Rebinding keys from the Keyboard Shortcuts sheet
- [ ] Drawing hold (for N frames, or until the next drawing) and faint ghosts of nearby drawings
- [ ] Eraser and move tools (today: undo a stroke, clear strokes)
- [ ] Full-file hash in the background to confirm content ids
- [ ] First release (0.1.0) through the app kit

## 0.2 Compare and approve

- [x] Wipe, side by side, onion skin, difference; frame offset between versions
- [x] Statuses (In review, Needs changes, Approved) and who approved
- [x] Review lists
- [x] Notes from earlier versions shown faded
- [x] Export: CSV for editors, a printable page with each note's frame (save as PDF)
- [x] Sign-in with the Forme email code (account service run by Atrium's relay)

## 0.3 Live sessions

- [x] Live rooms on the review service, sealed messages, nothing kept
- [x] Driver and followers, clock sync (best of five pings), nudge up to 3% or jump
- [x] Laser pointer, live strokes, ask for and hand over control
- [ ] "3 of 4 ready" check, and fetching the session's review copies first

## 0.4 Client links

- [x] Review service: Worker, link boxes (Durable Objects), R2, expiry alarm
- [x] Files sealed (AES-256-GCM) before upload, key in the link's #fragment, optional password
- [x] Browser viewer at review.forme.md/s/<id>: player, drawing, notes, compare, approve or request changes, optional download
- [x] Client notes pulled into `notes/client-<share>.jsonl`; team replies pushed back to the link
- [x] Live sessions with a client
- [ ] Deploy the service (R2 bucket, `wrangler deploy` from the Studio, review.forme.md)
- [ ] A per-team storage cap

## 0.5 Suite links

- [x] Cerno's Forme pairing card; `cerno://open/<project>/<media>?frame=<n>` links
- [x] Send a frame to a Locus board (a PNG in `From Cerno/`)
- [x] Leave a note for Atrium (post a frame, an approval, a link or client notes to a channel)
- [x] Leave a note for Limn (a card from a note, with the frame as its image)
- [ ] Atrium: handle `from: "cerno"` notes and preview `cerno://` links (atrium repo)
- [ ] Limn: a note inbox that makes cards from Cerno's notes (limn repo)
- [ ] forme.md: `/open/cerno/...` web links that open the app

## Later

- Fold Snapback in
- EXR and OCIO color
- Native decode fallback, if WebView2 turns out too slow on modest laptops

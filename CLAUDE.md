# Cerno — notes for AI agents

Frame-accurate review of shots and versions: scrub frame by frame, draw on a frame, leave notes pinned to it, compare versions, approve, review together live, and send clients a browser link. Folder-based on Drive or Dropbox; originals are never touched. Tauri 2 (Rust) + React/TypeScript, part of the Forme suite. Design and decisions: `docs/plan.md`. What to build next: `docs/roadmap.md` (tick its checklist as items land). Folder and link formats: `docs/format.md`.

## Where code lives

- `src/player/` — the playback engine, shared by the app and the client viewer. `bytes.ts` (byte sources: whole file in memory, or byte ranges through `cmedia://`), `downloads.ts` (whose turn it is to read ahead when several files share a client's connection), `demux.ts` (mp4box reads only the index: each frame's offset, size, keyframe, order), `frames.ts` (WebCodecs decoder, reads and decodes a GOP at a time, ImageBitmap cache near the playhead), `audio.ts` (short items decode their sound once; long ones stream it through a media element and the picture follows it), `segments.ts` (a client's long sound, fed to Media Source from the sealed file), `player.ts` (seek, step, play, J/K/L, loop, scrub proxy while dragging), `useMedia.ts` (React: load a media item's proxies into a Player).
- `src/lib/` — pure logic. `shots.ts` (files and image sequences), `names.ts` (reads a file name) + `versions.ts` (which files are versions of one shot; every rule has a test in `tests/unit/versions.test.ts`), `corrections.ts` (people's corrections, as events), `timecode.ts`, `events.ts` (signed note events), `state.ts` (events → notes, statuses, lists, shares; pure), `folder.ts` (cerno-data paths, AGENTS.md text, `FORMAT_VERSION`), `seal.ts` (AES-GCM files, XChaCha text, key derivations), `sealedSource.ts` (a link's sealed file read a stretch at a time), `live.ts` (live messages, clock sync, follow rule), `share.ts` (client links: manifest, upload in parts, notes back and forth, what a client may do), `account.ts` (Forme email sign-in, attestation), `pairing.ts` (Forme pairing card and notes; docs/forme-pairing.md), `draw.ts` (stroke paths, hit testing, moving), `keymap.ts` (commands, the person's own keys), `prefs.ts`, `exportNotes.ts` (which notes, CSV), `pdf.ts` + `summaryPdf.ts` (the PDF summary: a small PDF writer, Helvetica text and JPEG frames), `zip.ts` (frames ZIP), `mentions.ts` (@Name in note text: team, matching, the picker's query), `reviewable.ts` (what's listed and what's left out, time left), `zoom.ts`, `jump.ts` (go to a frame or timecode), `mockBackend.ts` + `mockScenario.ts` (browser build with the demo project; `?scenario=pending` adds files being prepared and ones that can't be reviewed, `?scenario=versions` adds names that are hard to tell apart, `?scenario=lookalike` a new version that shares the last one's id until it's read through, `?scenario=cloud` review copies online only until a live session fetches them, `?scenario=long` a six-minute cut).
- `src/components/` — React, prop-driven. `ProjectScreen.tsx` is the main screen; `useProject.ts` (scan, ids, proxies, notes, folder watching), `useLive.tsx` (live sessions), `useSessionCopies.ts` (a session's review copies made or downloaded first, "3 of 4 ready"), `useShares.ts` (making links in the background, storage used, pulling client notes), `useReviewKeys.ts` + `playbackKeys.ts` (keys through the keymap), `Shortcuts.tsx` (the Keyboard Shortcuts sheet, where keys are changed), `Viewer.tsx` (frame, compare modes, zoom and pan) + `FrameView.tsx` + `DrawLayer.tsx` + `Guides.tsx`, `useDrawing.ts` (the drawing in progress, undo and redo) + `useNoteDrawing.ts` (changing a saved note's drawing), `useView.ts` (zoom, go to, full screen), `Timeline.tsx` + `Waveform.tsx` + `JumpBox.tsx`, `NotesPanel.tsx` + `Mentions.tsx` (the @ picker), `useNoteMarks.ts` (read marks, mentions of you, notifications), `ShotList.tsx` + `ShotListParts.tsx` (preparing progress, left-out files), `StageWait.tsx` (the stage before a copy is ready), `Resizer.tsx`, `TopBar.tsx`, `ViewControls.tsx`, `MoreMenu.tsx` + `ExportMenu.tsx`, `VersionsDialog.tsx` + `useCorrections.tsx` (combine, separate, renumber), `ShareDialog.tsx`, `SuiteActions.tsx` (Limn, Atrium, Locus).
- `src/viewer/` — the client's browser viewer (`viewer.html`, built with `npm run build:viewer` into `dist-viewer/`). Reuses the player and most components. `useShareLink.ts` (opens the link), `pool.ts` (downloaded copies kept for a while), `download.ts` (saving a copy).
- `src/styles.css` — `@import` barrel; real CSS in `src/styles/*.css`.
- `src-tauri/src/` — `lib.rs` (commands, `cmedia://` protocol, deep links), `store.rs` (device key, config, safe folder reads and writes), `scan.rs` (walk, online-only check), `ids.rs` (content ids) + `hash.rs` (full hashes in the background, for files that share an id), `ffmpeg.rs` (finding ffmpeg, encoder choice, probe, waveform peaks), `proxy.rs` (the line of review copies to make, claim files) + `upgrade.rs` (scrub copy, waveform or hash added to older copies), `check.rs` (does a movie have a picture), `copies.rs` (a live session's copies downloaded first), `watch.rs`, `pairing.rs`, `menu.rs`, `tests.rs`.
- `service/` — the review service at review.forme.md: `core.ts` (API, shared), `worker.ts` (Cloudflare Worker, Durable Objects incl. the storage `Ledger`, R2), `dev-server.ts` (local). See `service/README.md`.
- `scripts/` — `fetch-ffmpeg.mjs` + `build-ffmpeg-mac.sh` (bundled LGPL ffmpeg), `make-demo-media.mjs` (demo project for the browser build and tests), app-kit release scripts.

## Rules

- **Originals are never touched.** Cerno reads media and writes only inside `cerno-data/`. Rust enforces it (`store::safe_join`, `media_file`, `write_text`).
- **Each computer writes only its own files**: `cerno-data/notes/<its key>.jsonl` (append only) and `media/<id>/` for proxies it claimed. Client notes go to `notes/client-<share>.jsonl`, written only by the computer that made the link.
- **Every event is signed.** Never trust one whose signature fails; only the author may edit or delete a note (`state.ts`).
- **The review service never sees the work.** Files are sealed before upload and the key rides in the link's `#fragment`; live messages and link notes are sealed text. Keep sealing in `seal.ts`.
- **Never read an online-only media file in the background**, and never transcode one unless the person chose Download and prepare. Small files Cerno needs (notes, meta.json, posters) are read even when online only. Only proxies leave the folder, and only through a client link the person made.
- When the event or folder format changes, update `AGENTS_MD` in `src/lib/folder.ts`, `docs/format.md`, and bump `FORMAT_VERSION`.
- The frame number is the address: frames are 0-based indexes into the proxy, shown +1.
- ffmpeg stays LGPL: never bundle a build with `--enable-gpl` or `--enable-nonfree` (`fetch-ffmpeg.mjs` refuses them).
- Keys: add a command to `COMMANDS` in `lib/keymap.ts`, never a hard-coded key.
- Personal state (theme, Quiet mode, read marks, keymap, panel widths) stays on the device.
- Keep files under ~600 lines. Relative value imports use a `.js` extension; type-only imports omit it.

## Branding

Follow **[evanviera/forme-brand](https://github.com/evanviera/forme-brand)**. `src/styles/tokens.css` is a copy of its `tokens/ui.css`; change forme-brand first. Blue only for the playhead, the next action, selection, focus and unread dots. Drawing colors are user content (`brand-ignore`). Never name the studio behind the apps. Before finishing visual work: `node scripts/check.mjs ../cerno` from a forme-brand checkout.

## Verify after changes

```sh
npm run build:web && npm run check:service && npm run test:unit
(cd src-tauri && cargo test)        # needs ffmpeg on PATH for the proxy tests
npx playwright test --trace off     # in the cloud: PW_CHROMIUM=/opt/pw-browsers/chromium
```
